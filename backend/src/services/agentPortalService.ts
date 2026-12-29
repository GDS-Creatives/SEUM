import bcrypt from 'bcrypt';
import PDFDocument from 'pdfkit';
import { query, queryOne } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';
import { registerUser } from './authService';
import { getVehicleManifest } from './legVehicleManifestService';
import { generateInvoicePdf, getInvoiceDetail } from './invoiceService';
import { registerSeumPdfFonts, seumFont, pdfSafe } from '../utils/pdfFonts';
import type {
  AgentInvoicesQuery,
  AgentPaymentsQuery,
  AgentPortalLoginInput,
  AgentRequestCreateInput,
  AgentTripsQuery,
} from '../validators/agentPortal';

export interface AgentContext {
  id: string;
  name: string;
  companyName: string | null;
  displayName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  userId: string;
  userName: string;
  userEmail: string;
}

function jsonArray(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Resolve the agent (company customer) linked to the signed-in user.
 * Every portal query is scoped by this agent id + the user's tenant.
 */
export async function getAgentContext(tenantId: string, userId: string): Promise<AgentContext> {
  const row = await queryOne<any>(
    `SELECT c.id, c.name, c.company_name, c.phone, c.email, c.address,
            u.id AS user_id, u.name AS user_name, u.email AS user_email
       FROM users u
       JOIN customers c
         ON c.id = u.agent_id AND c.tenant_id = u.tenant_id AND c.deleted_at IS NULL
      WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true AND c.is_company = true`,
    [userId, tenantId],
  );
  if (!row) {
    throw new ForbiddenError('No agent account is linked to this login');
  }
  return {
    id: row.id,
    name: row.name,
    companyName: row.company_name || null,
    displayName: row.company_name || row.name,
    phone: row.phone || null,
    email: row.email || null,
    address: row.address || null,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
  };
}

export async function getAgentProfile(tenantId: string, userId: string) {
  return getAgentContext(tenantId, userId);
}

const IN_PROGRESS_STATUSES = new Set(['en_route', 'at_pickup', 'picked_up', 'in_progress']);

function mapAgentLeg(row: any) {
  const vehicles = jsonArray(row.vehicles_json).map((v: any) => ({
    plateNumber: v.plateNumber ?? v.plate_number ?? null,
    vehicleType: v.vehicleType ?? v.vehicle_type ?? null,
    driverName: v.driverName ?? v.driver_name ?? null,
  }));
  return {
    id: row.id,
    legNo: row.leg_no,
    legCode: row.leg_code || null,
    origin: row.origin,
    destination: row.destination,
    legDate: row.leg_date,
    departureTime: row.departure_time || null,
    arrivalTime: row.arrival_time || null,
    pickupAt: row.pickup_at || null,
    landingTime: row.landing_time || null,
    status: row.status || 'scheduled',
    preDelayStatus: row.pre_delay_status || null,
    delayReason: row.delay_reason || null,
    estimatedAt: row.estimated_at || null,
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    paxPlanned: row.pax_planned === null || row.pax_planned === undefined ? null : Number(row.pax_planned),
    paxActual: row.pax_actual === null || row.pax_actual === undefined ? null : Number(row.pax_actual),
    flightNumber: row.flight_number || null,
    flightAirline: row.flight_airline || null,
    vehicles,
    vehicleCount: vehicles.length,
    manifestAvailable: vehicles.length > 0,
  };
}

function summarizeLegs(legs: ReturnType<typeof mapAgentLeg>[]) {
  const count = (predicate: (leg: ReturnType<typeof mapAgentLeg>) => boolean) =>
    legs.filter(predicate).length;
  return {
    total: legs.length,
    scheduled: count((l) => !IN_PROGRESS_STATUSES.has(l.status) && l.status !== 'completed' && l.status !== 'delayed' && l.status !== 'cancelled'),
    inProgress: count((l) => IN_PROGRESS_STATUSES.has(l.status)),
    completed: count((l) => l.status === 'completed'),
    delayed: count((l) => l.status === 'delayed'),
    cancelled: count((l) => l.status === 'cancelled'),
  };
}

function mapAgentTrip(row: any, legs: ReturnType<typeof mapAgentLeg>[]) {
  return {
    id: row.id,
    bookingId: row.booking_id || null,
    tripNumber: row.trip_number || null,
    tripTitle: row.trip_title || null,
    scheduledDate: row.scheduled_date,
    scheduledStartTime: row.scheduled_start_time || null,
    noOfPax: row.no_of_pax === null || row.no_of_pax === undefined ? null : Number(row.no_of_pax),
    status: row.status,
    programStatus: row.program_status || null,
    opsStatus: row.ops_status || null,
    closingStatus: row.closing_status || null,
    vehicleType: row.vehicle_type || null,
    vehicleCount: row.vehicle_count === null || row.vehicle_count === undefined ? null : Number(row.vehicle_count),
    groupLeader: row.group_leader || null,
    groupLeaderNo: row.group_leader_no || null,
    sellingPrice: row.selling_price === null || row.selling_price === undefined ? null : Number(row.selling_price),
    legs,
    legSummary: summarizeLegs(legs),
  };
}

const AGENT_LEGS_SQL = `
  SELECT tl.*,
         COALESCE(agg.vehicles_json, '[]'::json) AS vehicles_json
    FROM trip_legs tl
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object(
               'plateNumber', COALESCE(b.plate_number, pv.plate_number),
               'vehicleType', COALESCE(b.vehicle_type, pv.vehicle_type),
               'driverName', COALESCE(du.name, pd.name)
             ) ORDER BY COALESCE(b.plate_number, pv.plate_number)) AS vehicles_json
        FROM trip_leg_assignments a
        LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
        LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
        LEFT JOIN users du ON du.id = a.driver_id AND du.tenant_id = a.tenant_id
        LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
       WHERE a.trip_leg_id = tl.id AND a.tenant_id = tl.tenant_id
    ) agg ON true
`;

export async function listAgentTrips(tenantId: string, userId: string, params: AgentTripsQuery) {
  const agent = await getAgentContext(tenantId, userId);
  const conditions = ['t.tenant_id = $1', 't.deleted_at IS NULL', 't.agent_id = $2'];
  const values: any[] = [tenantId, agent.id];
  let idx = 3;

  if (params.status) { conditions.push(`t.status = $${idx++}`); values.push(params.status); }
  if (params.from) { conditions.push(`t.scheduled_date >= $${idx++}`); values.push(params.from); }
  if (params.to) { conditions.push(`t.scheduled_date <= $${idx++}`); values.push(params.to); }

  const rows = await query<any>(
    `SELECT t.* FROM trips t
      WHERE ${conditions.join(' AND ')}
      ORDER BY t.scheduled_date DESC, t.scheduled_start_time DESC NULLS LAST, t.created_at DESC`,
    values,
  );
  const tripIds = rows.map((r: any) => r.id);
  let legRows: any[] = [];
  if (tripIds.length > 0) {
    legRows = await query<any>(
      `${AGENT_LEGS_SQL}
        WHERE tl.tenant_id = $1 AND tl.trip_id = ANY($2::uuid[])
        ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no`,
      [tenantId, tripIds],
    );
  }
  const legsByTrip = new Map<string, ReturnType<typeof mapAgentLeg>[]>();
  for (const leg of legRows) {
    const list = legsByTrip.get(leg.trip_id) || [];
    list.push(mapAgentLeg(leg));
    legsByTrip.set(leg.trip_id, list);
  }
  return rows.map((row: any) => mapAgentTrip(row, legsByTrip.get(row.id) || []));
}

export async function getAgentTrip(tenantId: string, userId: string, tripId: string) {
  const agent = await getAgentContext(tenantId, userId);
  const row = await queryOne<any>(
    `SELECT t.* FROM trips t
      WHERE t.id = $1 AND t.tenant_id = $2 AND t.agent_id = $3 AND t.deleted_at IS NULL`,
    [tripId, tenantId, agent.id],
  );
  if (!row) throw new NotFoundError('Trip not found');
  const legRows = await query<any>(
    `${AGENT_LEGS_SQL}
      WHERE tl.tenant_id = $1 AND tl.trip_id = $2
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no`,
    [tenantId, tripId],
  );
  return mapAgentTrip(row, legRows.map(mapAgentLeg));
}

async function assertAgentLeg(tenantId: string, agentId: string, legId: string) {
  const row = await queryOne<any>(
    `SELECT tl.id, tl.trip_id, tl.leg_code
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
      WHERE tl.id = $1 AND tl.tenant_id = $2 AND t.agent_id = $3`,
    [legId, tenantId, agentId],
  );
  if (!row) throw new NotFoundError('Trip leg not found');
  return row;
}

export async function getAgentLegManifest(tenantId: string, userId: string, legId: string) {
  const agent = await getAgentContext(tenantId, userId);
  await assertAgentLeg(tenantId, agent.id, legId);
  return getVehicleManifest(tenantId, legId);
}

function drawRow(doc: PDFKit.PDFDocument, cells: Array<{ text: string; x: number; width: number }>, y: number) {
  for (const cell of cells) {
    doc.text(pdfSafe(cell.text), cell.x, y, { width: cell.width, lineBreak: false });
  }
}

function buildManifestPdf(manifest: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      registerSeumPdfFonts(doc);
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      const leg = manifest.leg || {};
      const left = 40;
      doc.fontSize(18).font(seumFont(doc, true)).fillColor('#000').text('TRIP MANIFEST', left, 40);
      doc.fontSize(10).font(seumFont(doc, false)).fillColor('#444');
      doc.text(pdfSafe(`Trip: ${leg.tripNumber || '—'}${leg.tripTitle ? ` — ${leg.tripTitle}` : ''}`), left, 66);
      doc.text(pdfSafe(`Leg: ${leg.legCode || '—'} · ${leg.origin || ''} → ${leg.destination || ''}`), left, 80);
      doc.text(pdfSafe(`Date: ${leg.legDate || '—'} · Departure: ${leg.departureTime || '—'} · Arrival: ${leg.arrivalTime || '—'}`), left, 94);
      doc.text(pdfSafe(`Agent: ${leg.agentName || '—'} · Group leader: ${leg.groupLeader || '—'}${leg.groupLeaderNo ? ` (${leg.groupLeaderNo})` : ''}`), left, 108);
      doc.text(pdfSafe(`Total passengers: ${manifest.totalPassengers ?? 0} · Vehicles: ${(manifest.vehicles || []).length}`), left, 122);
      doc.moveTo(left, 140).lineTo(555, 140).strokeColor('#cccccc').stroke();

      let y = 152;
      const vehicles = Array.isArray(manifest.vehicles) ? manifest.vehicles : [];
      if (vehicles.length === 0) {
        doc.fontSize(10).font(seumFont(doc, false)).fillColor('#666').text('No vehicles are assigned to this leg yet.', left, y);
      }
      for (const vehicle of vehicles) {
        if (y > 720) { doc.addPage(); y = 50; }
        doc.fontSize(12).font(seumFont(doc, true)).fillColor('#000')
          .text(pdfSafe(`Vehicle: ${vehicle.plateNumber || '—'}${vehicle.driverName ? ` · Driver: ${vehicle.driverName}` : ''}`), left, y);
        y += 16;
        doc.fontSize(9).font(seumFont(doc, false)).fillColor('#444')
          .text(pdfSafe(`Allocated passengers: ${vehicle.passengerCount ?? 0}${vehicle.isPartner ? ` · Partner: ${vehicle.partnerCompanyName || '—'}` : ''}`), left, y);
        y += 16;

        const passengers = Array.isArray(vehicle.passengers) ? vehicle.passengers : [];
        if (passengers.length === 0) {
          doc.fontSize(9).font(seumFont(doc, false)).fillColor('#666')
            .text('Passenger names were not assigned to this vehicle (count-only split).', left, y);
          y += 22;
          continue;
        }
        const columns = [
          { key: 'seatNumber', label: 'Seat', x: 40, width: 40 },
          { key: 'passengerName', label: 'Passenger', x: 84, width: 150 },
          { key: 'passengerIdNumber', label: 'ID number', x: 238, width: 110 },
          { key: 'contactNumber', label: 'Contact', x: 352, width: 100 },
          { key: 'bookingReference', label: 'Booking', x: 456, width: 95 },
        ];
        doc.rect(left, y, 515, 16).fill('#f3f4f6');
        doc.fontSize(8).font(seumFont(doc, true)).fillColor('#000');
        drawRow(doc, columns.map((c) => ({ text: c.label, x: c.x, width: c.width })), y + 4);
        y += 20;
        doc.font(seumFont(doc, false)).fontSize(8);
        for (const passenger of passengers) {
          if (y > 770) {
            doc.addPage();
            y = 50;
            doc.rect(left, y, 515, 16).fill('#f3f4f6');
            doc.fontSize(8).font(seumFont(doc, true)).fillColor('#000');
            drawRow(doc, columns.map((c) => ({ text: c.label, x: c.x, width: c.width })), y + 4);
            y += 20;
            doc.font(seumFont(doc, false)).fontSize(8);
          }
          drawRow(
            doc,
            columns.map((c) => ({ text: String(passenger[c.key] ?? '—'), x: c.x, width: c.width })),
            y,
          );
          y += 14;
        }
        y += 14;
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export async function generateAgentLegManifestPdf(tenantId: string, userId: string, legId: string) {
  const manifest = await getAgentLegManifest(tenantId, userId, legId);
  return buildManifestPdf(manifest);
}

const AGENT_INVOICE_SCOPE = `
  i.tenant_id = $1 AND i.deleted_at IS NULL AND (
    i.agent_id = $2
    OR EXISTS (
      SELECT 1 FROM trips t
       WHERE t.tenant_id = i.tenant_id AND t.deleted_at IS NULL AND t.agent_id = $2
         AND (
           t.id = ANY(COALESCE(i.reference_trip_ids, '{}'::uuid[]))
           OR EXISTS (SELECT 1 FROM invoice_line_items li WHERE li.invoice_id = i.id AND li.trip_id = t.id)
         )
    )
  )
`;

async function assertAgentInvoice(tenantId: string, agentId: string, invoiceId: string) {
  const row = await queryOne<any>(
    `SELECT i.id FROM invoices i WHERE i.id = $3 AND ${AGENT_INVOICE_SCOPE}`,
    [tenantId, agentId, invoiceId],
  );
  if (!row) throw new NotFoundError('Invoice not found');
  return row;
}

function mapAgentInvoice(r: any) {
  const total = Number(r.total || 0);
  const paidAmount = Number(r.paid_amount || 0);
  return {
    id: r.id,
    invoiceNumber: r.invoice_number,
    customerName: r.customer_name,
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    subtotal: Number(r.subtotal || 0),
    taxAmount: Number(r.tax_amount || 0),
    total,
    paidAmount,
    balance: round2(Math.max(total - paidAmount, 0)),
    status: r.status,
    notes: r.notes || null,
    referenceTripIds: r.reference_trip_ids || [],
    lineCount: Number(r.line_count || 0),
    createdAt: r.created_at,
  };
}

function mapAgentPayment(r: any) {
  return {
    id: r.id,
    invoiceId: r.invoice_id || null,
    invoiceNumber: r.invoice_number || null,
    invoiceStatus: r.invoice_status || null,
    amount: Number(r.amount || 0),
    method: r.method,
    reference: r.reference || null,
    receivedAt: r.received_at,
    notes: r.notes || null,
    createdAt: r.created_at,
  };
}

export async function listAgentInvoices(tenantId: string, userId: string, params: AgentInvoicesQuery) {
  const agent = await getAgentContext(tenantId, userId);
  const conditions = [AGENT_INVOICE_SCOPE];
  const values: any[] = [tenantId, agent.id];
  let idx = 3;

  if (params.status) { conditions.push(`i.status = $${idx++}`); values.push(params.status); }
  if (params.from) { conditions.push(`i.invoice_date >= $${idx++}`); values.push(params.from); }
  if (params.to) { conditions.push(`i.invoice_date <= $${idx++}`); values.push(params.to); }

  const where = conditions.join(' AND ');
  const countRow = await queryOne<{ count: string }>(
    `SELECT COUNT(*) AS count FROM invoices i WHERE ${where}`,
    values,
  );
  const total = parseInt(countRow?.count || '0', 10);
  const offset = (params.page - 1) * params.pageSize;
  const rows = await query<any>(
    `SELECT i.*, COALESCE(lines.line_count, 0)::int AS line_count
       FROM invoices i
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS line_count FROM invoice_line_items WHERE invoice_id = i.id
       ) lines ON true
      WHERE ${where}
      ORDER BY i.invoice_date DESC, i.created_at DESC
      LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset],
  );
  return {
    data: rows.map(mapAgentInvoice),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getAgentInvoiceDetail(tenantId: string, userId: string, invoiceId: string) {
  const agent = await getAgentContext(tenantId, userId);
  await assertAgentInvoice(tenantId, agent.id, invoiceId);
  const detail = await getInvoiceDetail(tenantId, invoiceId);
  const paymentRows = await query<any>(
    `SELECT p.*, i.invoice_number, i.status AS invoice_status
       FROM payments p
       LEFT JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id
      WHERE p.tenant_id = $1 AND p.invoice_id = $2
      ORDER BY p.received_at DESC, p.created_at DESC`,
    [tenantId, invoiceId],
  );
  const total = Number(detail.total || 0);
  const paidAmount = Number(detail.paidAmount || 0);
  return {
    ...detail,
    balance: round2(Math.max(total - paidAmount, 0)),
    payments: paymentRows.map(mapAgentPayment),
  };
}

export async function generateAgentInvoicePdf(tenantId: string, userId: string, invoiceId: string) {
  const agent = await getAgentContext(tenantId, userId);
  await assertAgentInvoice(tenantId, agent.id, invoiceId);
  return generateInvoicePdf(tenantId, invoiceId);
}

export async function listAgentPayments(tenantId: string, userId: string, params: AgentPaymentsQuery) {
  const agent = await getAgentContext(tenantId, userId);
  const conditions = [
    `p.tenant_id = $1`,
    `(
      p.agent_id = $2
      OR (
        p.invoice_id IS NOT NULL AND i.id IS NOT NULL AND (
          i.agent_id = $2
          OR EXISTS (
            SELECT 1 FROM trips t
             WHERE t.tenant_id = i.tenant_id AND t.deleted_at IS NULL AND t.agent_id = $2
               AND (
                 t.id = ANY(COALESCE(i.reference_trip_ids, '{}'::uuid[]))
                 OR EXISTS (SELECT 1 FROM invoice_line_items li WHERE li.invoice_id = i.id AND li.trip_id = t.id)
               )
          )
        )
      )
    )`,
  ];
  const values: any[] = [tenantId, agent.id];
  let idx = 3;
  if (params.from) { conditions.push(`p.received_at >= $${idx++}`); values.push(params.from); }
  if (params.to) { conditions.push(`p.received_at <= $${idx++}`); values.push(params.to); }

  const rows = await query<any>(
    `SELECT p.*, i.invoice_number, i.status AS invoice_status
       FROM payments p
       LEFT JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id AND i.deleted_at IS NULL
      WHERE ${conditions.join(' AND ')}
      ORDER BY p.received_at DESC, p.created_at DESC`,
    values,
  );
  const data = rows.map(mapAgentPayment);
  const totalAmount = round2(data.reduce((sum, payment) => sum + payment.amount, 0));
  return {
    data,
    summary: { count: data.length, totalAmount },
  };
}

export async function provisionAgentLogin(
  tenantId: string,
  agentId: string,
  input: AgentPortalLoginInput,
  actor: { userId: string; ipAddress?: string | null; userAgent?: string | null },
) {
  const agent = await queryOne<any>(
    `SELECT id, name, company_name FROM customers
      WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL AND is_company = true`,
    [agentId, tenantId],
  );
  if (!agent) throw new NotFoundError('Agent not found or not a company customer');

  const displayName = input.name?.trim() || agent.company_name || agent.name;
  const existing = await queryOne<any>(
    `SELECT id, email, name FROM users
      WHERE tenant_id = $1 AND agent_id = $2 AND deleted_at IS NULL
      LIMIT 1`,
    [tenantId, agentId],
  );

  if (existing) {
    if (input.email !== existing.email) {
      const dup = await queryOne<{ id: string }>(
        'SELECT id FROM users WHERE email = $1 AND id <> $2 AND deleted_at IS NULL',
        [input.email, existing.id],
      );
      if (dup) throw new ConflictError('A user with this email already exists');
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    await query(
      `UPDATE users
          SET email = $1, name = $2, password_hash = $3, is_active = true,
              failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
        WHERE id = $4`,
      [input.email, displayName, passwordHash, existing.id],
    );
    await query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, r.id FROM roles r WHERE r.name = 'agent'
       ON CONFLICT DO NOTHING`,
      [existing.id],
    );
    await query(
      `UPDATE sessions SET is_revoked = true, revoked_at = NOW()
        WHERE user_id = $1 AND is_revoked = false`,
      [existing.id],
    );
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'agent.portal_login.reset',
      resource: 'customers',
      resourceId: agentId,
      oldValue: { userId: existing.id, email: existing.email },
      newValue: { userId: existing.id, email: input.email },
      ipAddress: actor.ipAddress || null,
      userAgent: actor.userAgent || null,
    });
    return {
      userId: existing.id,
      agentId,
      email: input.email,
      name: displayName,
      created: false,
    };
  }

  const dup = await queryOne<{ id: string }>(
    'SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL',
    [input.email],
  );
  if (dup) throw new ConflictError('A user with this email already exists');

  const created = await registerUser(tenantId, input.email, input.password, displayName, ['agent'], agentId);
  await createAuditLog({
    tenantId,
    actorId: actor.userId,
    action: 'agent.portal_login.create',
    resource: 'customers',
    resourceId: agentId,
    oldValue: null,
    newValue: { userId: created.id, email: input.email },
    ipAddress: actor.ipAddress || null,
    userAgent: actor.userAgent || null,
  });
  return {
    userId: created.id,
    agentId,
    email: input.email,
    name: displayName,
    created: true,
  };
}

// ─── D9: agent's own bookings, programme confirmation and office requests ───

function dateOnly(value: any): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function parseObject(value: any): Record<string, any> | null {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

const AGENT_BOOKING_SELECT = `
  SELECT bk.*,
         t.trip_number, t.trip_title, t.status AS trip_status,
         t.program_status AS trip_program_status,
         COALESCE(legs.legs_total, 0)::int AS legs_total,
         COALESCE(legs.legs_assigned, 0)::int AS legs_assigned,
         legs.arrival_date, legs.departure_date
    FROM bookings bk
    LEFT JOIN trips t ON t.id = bk.trip_id AND t.tenant_id = bk.tenant_id AND t.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE tl.status <> 'cancelled')::int AS legs_total,
             COUNT(*) FILTER (
               WHERE tl.status <> 'cancelled' AND EXISTS (
                 SELECT 1 FROM trip_leg_assignments a
                  WHERE a.trip_leg_id = tl.id AND a.tenant_id = tl.tenant_id
                    AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
                    AND (a.bus_id IS NOT NULL OR a.driver_id IS NOT NULL
                         OR a.partner_vehicle_id IS NOT NULL OR a.partner_driver_id IS NOT NULL)
               )
             )::int AS legs_assigned,
             MIN(tl.leg_date) FILTER (WHERE tl.status <> 'cancelled') AS arrival_date,
             MAX(tl.leg_date) FILTER (WHERE tl.status <> 'cancelled') AS departure_date
        FROM trip_legs tl
       WHERE tl.trip_id = t.id AND tl.tenant_id = t.tenant_id
    ) legs ON true
`;

function mapAgentBooking(r: any) {
  const total = round2(Number(r.total_amount || 0));
  const paid = round2(Number(r.paid_amount || 0));
  const programme = parseObject(r.programme_json);
  return {
    id: r.id,
    bookingReference: r.booking_reference || null,
    bookingType: r.booking_type || 'seat',
    status: r.status,
    paymentStatus: r.payment_status || null,
    customerId: r.customer_id,
    tripId: r.trip_id || null,
    tripNumber: r.trip_number || null,
    tripTitle: r.trip_title || null,
    tripStatus: r.trip_status || null,
    tripProgramStatus: r.trip_program_status || null,
    groupName: r.group_name || programme?.groupName || null,
    groupNo: r.group_no || null,
    nusukGroupNo: r.nusuk_group_no || null,
    supervisorName: r.supervisor_name || null,
    supervisorPhone: r.supervisor_phone || null,
    numberOfPassengers: Number(r.number_of_passengers || programme?.noOfPax || 0),
    totalAmount: total,
    paidAmount: paid,
    balance: round2(Math.max(total - paid, 0)),
    legsTotal: Number(r.legs_total || 0),
    legsAssigned: Number(r.legs_assigned || 0),
    arrivalDate: dateOnly(r.arrival_date),
    departureDate: dateOnly(r.departure_date),
    flights: jsonArray(r.flights),
    hotels: jsonArray(r.hotels),
    bookingDate: r.booking_date || null,
    notes: r.notes || null,
    language: r.language || 'en',
    createdAt: r.created_at,
  };
}

function mapAgentRequest(r: any) {
  return {
    id: r.id,
    requestType: r.request_type,
    status: r.status,
    bookingId: r.booking_id || null,
    tripId: r.trip_id || null,
    bookingReference: r.booking_reference || null,
    tripNumber: r.trip_number || null,
    payload: parseObject(r.payload) || {},
    reason: r.reason || null,
    decisionNote: r.decision_note || null,
    decidedAt: r.decided_at || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at || r.created_at || null,
  };
}

export async function listAgentBookings(tenantId: string, userId: string) {
  const agent = await getAgentContext(tenantId, userId);
  const rows = await query<any>(
    `${AGENT_BOOKING_SELECT}
      WHERE bk.tenant_id = $1 AND bk.customer_id = $2 AND bk.deleted_at IS NULL
      ORDER BY bk.created_at DESC`,
    [tenantId, agent.id],
  );
  return rows.map(mapAgentBooking);
}

export async function getAgentBooking(tenantId: string, userId: string, bookingId: string) {
  const agent = await getAgentContext(tenantId, userId);
  const row = await queryOne<any>(
    `${AGENT_BOOKING_SELECT}
      WHERE bk.id = $1 AND bk.tenant_id = $2 AND bk.customer_id = $3 AND bk.deleted_at IS NULL`,
    [bookingId, tenantId, agent.id],
  );
  if (!row) throw new NotFoundError('Booking not found');
  const booking = mapAgentBooking(row);
  let trip: ReturnType<typeof mapAgentTrip> | null = null;
  if (row.trip_id) {
    const tripRow = await queryOne<any>(
      `SELECT t.* FROM trips t
        WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
      [row.trip_id, tenantId],
    );
    if (tripRow) {
      const legRows = await query<any>(
        `${AGENT_LEGS_SQL}
          WHERE tl.tenant_id = $1 AND tl.trip_id = $2
          ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no`,
        [tenantId, row.trip_id],
      );
      trip = mapAgentTrip(tripRow, legRows.map(mapAgentLeg));
    }
  }
  return { ...booking, trip };
}

export async function listAgentRequests(tenantId: string, userId: string) {
  const agent = await getAgentContext(tenantId, userId);
  const rows = await query<any>(
    `SELECT ar.*, b.booking_reference, t.trip_number
       FROM agent_requests ar
       LEFT JOIN bookings b ON b.id = ar.booking_id AND b.tenant_id = ar.tenant_id
       LEFT JOIN trips t ON t.id = ar.trip_id AND t.tenant_id = ar.tenant_id
      WHERE ar.tenant_id = $1 AND ar.agent_id = $2
      ORDER BY ar.created_at DESC`,
    [tenantId, agent.id],
  );
  return rows.map(mapAgentRequest);
}

async function assertAgentTrip(tenantId: string, agentId: string, tripId: string) {
  const trip = await queryOne<any>(
    `SELECT t.id FROM trips t
      WHERE t.id = $1 AND t.tenant_id = $2 AND t.agent_id = $3 AND t.deleted_at IS NULL`,
    [tripId, tenantId, agentId],
  );
  if (!trip) throw new NotFoundError('Trip not found');
  return trip;
}

export async function createAgentRequest(
  tenantId: string,
  userId: string,
  input: AgentRequestCreateInput,
  meta?: { ipAddress?: string | null; userAgent?: string | null },
) {
  const agent = await getAgentContext(tenantId, userId);
  const payload = (input.payload || {}) as Record<string, any>;
  const requestType = input.requestType || 'new_booking';
  let bookingId: string | null = input.bookingId || null;
  let tripId: string | null = input.tripId || null;

  if (requestType === 'new_booking') {
    const bookingType = payload.bookingType === 'seat' ? 'seat' : 'programme';
    const groupName = typeof payload.groupName === 'string' ? payload.groupName.trim() : '';
    if (bookingType === 'seat') {
      if (!tripId) {
        throw new ValidationError([{ field: 'tripId', message: 'Choose a trip for a seat booking request' }]);
      }
    } else if (!groupName) {
      throw new ValidationError([{ field: 'groupName', message: 'Group name is required for a booking request' }]);
    }
    if (payload.noOfPax !== undefined && payload.noOfPax !== null && payload.noOfPax !== '') {
      const pax = Number(payload.noOfPax);
      if (!Number.isInteger(pax) || pax < 1 || pax > 1000) {
        throw new ValidationError([{ field: 'noOfPax', message: 'Number of passengers must be between 1 and 1000' }]);
      }
    }
    if (tripId) await assertAgentTrip(tenantId, agent.id, tripId);
    bookingId = null;
  } else if (requestType === 'change_request') {
    const reason = (input.reason || '').trim();
    const changes = payload.changes ?? payload.notes ?? payload.description;
    const hasChanges = typeof changes === 'string'
      ? changes.trim().length > 0
      : changes !== undefined && changes !== null;
    if (!bookingId && !tripId) {
      throw new ValidationError([{ field: 'bookingId', message: 'Choose a booking or trip for the change request' }]);
    }
    if (!reason && !hasChanges) {
      throw new ValidationError([{ field: 'reason', message: 'Describe the change you are requesting' }]);
    }
    if (bookingId) {
      const booking = await queryOne<any>(
        `SELECT b.id FROM bookings b
          WHERE b.id = $1 AND b.tenant_id = $2 AND b.customer_id = $3 AND b.deleted_at IS NULL`,
        [bookingId, tenantId, agent.id],
      );
      if (!booking) throw new NotFoundError('Booking not found');
    }
    if (tripId) await assertAgentTrip(tenantId, agent.id, tripId);
  } else {
    throw new ValidationError([{ field: 'requestType', message: 'Unsupported request type' }]);
  }

  const row = await queryOne<any>(
    `INSERT INTO agent_requests (tenant_id, agent_id, requested_by, request_type, booking_id, trip_id, payload, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      tenantId,
      agent.id,
      userId,
      requestType,
      bookingId,
      tripId,
      JSON.stringify(payload),
      input.reason?.trim() || null,
    ],
  );
  await createAuditLog({
    tenantId,
    actorId: userId,
    action: 'agent.request.create',
    resource: 'agent_requests',
    resourceId: row.id,
    oldValue: null,
    newValue: { requestType, bookingId, tripId },
    ipAddress: meta?.ipAddress || null,
    userAgent: meta?.userAgent || null,
  });
  return mapAgentRequest(row);
}

export async function cancelAgentRequest(tenantId: string, userId: string, requestId: string) {
  const agent = await getAgentContext(tenantId, userId);
  const row = await queryOne<any>(
    `UPDATE agent_requests
        SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND agent_id = $3 AND status = 'pending'
      RETURNING *`,
    [requestId, tenantId, agent.id],
  );
  if (!row) {
    const existing = await queryOne<any>(
      `SELECT id, status FROM agent_requests
        WHERE id = $1 AND tenant_id = $2 AND agent_id = $3`,
      [requestId, tenantId, agent.id],
    );
    if (!existing) throw new NotFoundError('Request not found');
    throw new ConflictError('Only pending requests can be cancelled');
  }
  return mapAgentRequest(row);
}

function buildTripConfirmationPdf(trip: any, version: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      registerSeumPdfFonts(doc);
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      const left = 40;
      doc.fontSize(18).font(seumFont(doc, true)).fillColor('#000')
        .text('PROGRAMME CONFIRMATION', left, 40);
      doc.fontSize(9).font(seumFont(doc, false)).fillColor('#666')
        .text(pdfSafe(`Version ${version}`), left, 64);
      doc.fontSize(10).font(seumFont(doc, false)).fillColor('#444');
      doc.text(pdfSafe(`Trip: ${trip.tripNumber || '—'}${trip.tripTitle ? ` — ${trip.tripTitle}` : ''}`), left, 82);
      doc.text(pdfSafe(`Date: ${trip.scheduledDate || '—'}${trip.scheduledStartTime ? ` · ${trip.scheduledStartTime}` : ''} · Passengers: ${trip.noOfPax ?? '—'}`), left, 96);
      doc.text(pdfSafe(`Vehicles: ${trip.vehicleType || '—'}${trip.vehicleCount ? ` x ${trip.vehicleCount}` : ''}`), left, 110);
      if (trip.groupLeader) {
        doc.text(pdfSafe(`Group leader: ${trip.groupLeader}`), left, 124);
      }
      const legs: any[] = Array.isArray(trip.legs) ? trip.legs : [];
      doc.text(pdfSafe(`Legs: ${legs.length}`), left, trip.groupLeader ? 138 : 124);
      const headerY = trip.groupLeader ? 160 : 146;
      doc.moveTo(left, headerY - 6).lineTo(555, headerY - 6).strokeColor('#cccccc').stroke();

      let y = headerY;
      if (legs.length === 0) {
        doc.fontSize(10).font(seumFont(doc, false)).fillColor('#666')
          .text('No legs have been scheduled yet.', left, y);
      }
      for (const leg of legs) {
        if (y > 740) {
          doc.addPage();
          y = 50;
        }
        doc.fontSize(11).font(seumFont(doc, true)).fillColor('#000')
          .text(pdfSafe(`${leg.legCode || `Leg ${leg.legNo}`} · ${leg.origin} → ${leg.destination}`), left, y);
        y += 15;
        const timeText = [leg.departureTime, leg.arrivalTime].filter(Boolean).join(' – ');
        const flightText = [leg.flightNumber, leg.flightAirline].filter(Boolean).join(' · ');
        const vehicleText = (leg.vehicles || []).length === 0
          ? 'No vehicle assigned yet'
          : leg.vehicles
              .map((v: any) => [v.plateNumber || '—', v.driverName].filter(Boolean).join(' / '))
              .join(' · ');
        doc.fontSize(9).font(seumFont(doc, false)).fillColor('#444')
          .text(pdfSafe(`Date: ${leg.legDate || '—'}${timeText ? ` · ${timeText}` : ''}${flightText ? ` · Flight: ${flightText}` : ''}`), left, y);
        y += 13;
        doc.text(pdfSafe(`Status: ${leg.status || 'scheduled'} · Vehicles: ${vehicleText}`), left, y);
        y += 20;
      }

      doc.fontSize(8).font(seumFont(doc, false)).fillColor('#888')
        .text(pdfSafe(`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`), left, 790);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Agent-facing programme confirmation PDF. Uses the latest versioned
 * programme_confirmation version when present (D23) so the version number the
 * office generated matches the download.
 */
export async function generateAgentTripConfirmationPdf(tenantId: string, userId: string, tripId: string) {
  const agent = await getAgentContext(tenantId, userId);
  await assertAgentTrip(tenantId, agent.id, tripId);
  const row = await queryOne<any>(
    `SELECT t.* FROM trips t
      WHERE t.id = $1 AND t.tenant_id = $2 AND t.agent_id = $3 AND t.deleted_at IS NULL`,
    [tripId, tenantId, agent.id],
  );
  if (!row) throw new NotFoundError('Trip not found');
  const legRows = await query<any>(
    `${AGENT_LEGS_SQL}
      WHERE tl.tenant_id = $1 AND tl.trip_id = $2
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no`,
    [tenantId, tripId],
  );
  const trip = mapAgentTrip(row, legRows.map(mapAgentLeg));
  let version = 1;
  const docRow = await queryOne<{ version: number }>(
    `SELECT version FROM leg_documents
      WHERE tenant_id = $1 AND scope_key = $2
        AND doc_type IN ('programme_confirmation', 'trip_confirmation')
      ORDER BY version DESC LIMIT 1`,
    [tenantId, `trip:${tripId}`],
  );
  if (docRow?.version) version = Number(docRow.version);
  return buildTripConfirmationPdf(trip, version);
}

import bcrypt from 'bcrypt';
import PDFDocument from 'pdfkit';
import { query, queryOne } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors';
import { registerUser } from './authService';
import { getVehicleManifest } from './legVehicleManifestService';
import { generateInvoicePdf, getInvoiceDetail } from './invoiceService';
import type {
  AgentInvoicesQuery,
  AgentPaymentsQuery,
  AgentPortalLoginInput,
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
    doc.text(cell.text, cell.x, y, { width: cell.width, lineBreak: false });
  }
}

function buildManifestPdf(manifest: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      const leg = manifest.leg || {};
      const left = 40;
      doc.fontSize(18).font('Helvetica-Bold').fillColor('#000').text('TRIP MANIFEST', left, 40);
      doc.fontSize(10).font('Helvetica').fillColor('#444');
      doc.text(`Trip: ${leg.tripNumber || '—'}${leg.tripTitle ? ` — ${leg.tripTitle}` : ''}`, left, 66);
      doc.text(`Leg: ${leg.legCode || '—'} · ${leg.origin || ''} → ${leg.destination || ''}`, left, 80);
      doc.text(`Date: ${leg.legDate || '—'} · Departure: ${leg.departureTime || '—'} · Arrival: ${leg.arrivalTime || '—'}`, left, 94);
      doc.text(`Agent: ${leg.agentName || '—'} · Group leader: ${leg.groupLeader || '—'}${leg.groupLeaderNo ? ` (${leg.groupLeaderNo})` : ''}`, left, 108);
      doc.text(`Total passengers: ${manifest.totalPassengers ?? 0} · Vehicles: ${(manifest.vehicles || []).length}`, left, 122);
      doc.moveTo(left, 140).lineTo(555, 140).strokeColor('#cccccc').stroke();

      let y = 152;
      const vehicles = Array.isArray(manifest.vehicles) ? manifest.vehicles : [];
      if (vehicles.length === 0) {
        doc.fontSize(10).font('Helvetica').fillColor('#666').text('No vehicles are assigned to this leg yet.', left, y);
      }
      for (const vehicle of vehicles) {
        if (y > 720) { doc.addPage(); y = 50; }
        doc.fontSize(12).font('Helvetica-Bold').fillColor('#000')
          .text(`Vehicle: ${vehicle.plateNumber || '—'}${vehicle.driverName ? ` · Driver: ${vehicle.driverName}` : ''}`, left, y);
        y += 16;
        doc.fontSize(9).font('Helvetica').fillColor('#444')
          .text(`Allocated passengers: ${vehicle.passengerCount ?? 0}${vehicle.isPartner ? ` · Partner: ${vehicle.partnerCompanyName || '—'}` : ''}`, left, y);
        y += 16;

        const passengers = Array.isArray(vehicle.passengers) ? vehicle.passengers : [];
        if (passengers.length === 0) {
          doc.fontSize(9).font('Helvetica-Oblique').fillColor('#666')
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
        doc.fontSize(8).font('Helvetica-Bold').fillColor('#000');
        drawRow(doc, columns.map((c) => ({ text: c.label, x: c.x, width: c.width })), y + 4);
        y += 20;
        doc.font('Helvetica').fontSize(8);
        for (const passenger of passengers) {
          if (y > 770) {
            doc.addPage();
            y = 50;
            doc.rect(left, y, 515, 16).fill('#f3f4f6');
            doc.fontSize(8).font('Helvetica-Bold').fillColor('#000');
            drawRow(doc, columns.map((c) => ({ text: c.label, x: c.x, width: c.width })), y + 4);
            y += 20;
            doc.font('Helvetica').fontSize(8);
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

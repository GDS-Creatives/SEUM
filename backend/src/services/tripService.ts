import { v4 as uuid } from 'uuid';
import { query, queryOne, transaction } from '../db';
import { NotFoundError, ConflictError, CodedError, ForbiddenError } from '../utils/errors';
import { config } from '../config';
import { logger } from '../utils/logger';
import { createNotification, emailChannelEnabled } from './notificationService';
import { checkBusReadiness } from './fleetService';
import { getTripSettings } from './companySettingsService';
import { progressFromCounts, syncTripRollup, syncTripScheduleFromEarliestLeg, findScheduleConflictsForLegChanges, type ScheduleConflict } from './tripLegService';
import { emitToTenant, REALTIME_EVENTS } from '../realtime/socket';
import { sendTripDelayAlerts } from './customerCommunicationService';
import { createAuditLog } from '../middleware/audit';
import type { StatusActor } from './tripLegWorkflowService';
import * as rateCardService from './rateCardService';
import { routeTypeForLeg, pricingLegType, resolvePlaceCity, splitVat } from '@seum/shared';
import { parseJsonArray, normalizeStops, normalizeVehicleRequirements, recalcTripAutoLegs, applyLegTimestamps, toLegDrafts, type TripLegDraftWithId } from './tripAutoLegService';
import { assertTripCanBeConfirmed } from './tripSaveCheckService';
import { notifyLegEvent } from './legMessageService';
import type { CreateTripInput, UpdateTripInput, DelayTripInput, CancelTripInput, TripQuery, AddPassengerInput, ProgramStatusInput } from '../validators/operations';

// Default usable seat capacities per vehicle type (minus 1 guide seat on Bus/Coaster for assignment)
const DEFAULT_SEAT_CAPACITY: Record<string, number> = { Bus: 45, Coaster: 22, Hiace: 11, Staria: 8, GMC: 6, Sedan: 4 };

/** Required vehicles from pax and the trip vehicle type's usable seats. */
export function requiredVehiclesForPax(pax: number | null | undefined, vehicleType: string | null | undefined): number | null {
  const count = Number(pax || 0);
  if (!vehicleType || count <= 0) return null;
  const wanted = vehicleType.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const entry = Object.entries(DEFAULT_SEAT_CAPACITY).find(
    ([name]) => name.toLowerCase().replace(/[^a-z0-9]/g, '') === wanted
  );
  if (!entry) return null;
  return Math.max(1, Math.ceil(count / entry[1]));
}

/**
 * Keep the trip, its legs and every downstream screen on one required vehicle
 * count. `overrideCount` is the value a planner typed on the trip; when absent
 * the count is derived from pax ÷ usable seats. The same pax/count is written
 * to every open leg, manual or auto, so Dispatch and the Assign dialog agree.
 */
export async function syncVehicleRequirementsForTrip(
  tenantId: string,
  tripId: string,
  overrideCount?: number | null
): Promise<void> {
  const trip = await queryOne<{ no_of_pax: number | null; vehicle_type: string | null }>(
    'SELECT no_of_pax, vehicle_type FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId]
  );
  if (!trip) return;

  const computed = requiredVehiclesForPax(trip.no_of_pax, trip.vehicle_type);
  const count = overrideCount != null ? overrideCount : computed;
  if (count == null) return;

  await query(
    `UPDATE trips SET vehicle_count = $1, updated_at = NOW()
      WHERE id = $2 AND tenant_id = $3 AND vehicle_count IS DISTINCT FROM $1`,
    [count, tripId, tenantId]
  );

  // A leg-only vehicle type (locally hired minibus) is preserved, but pax and
  // the required count always follow the trip manifest (B4, 13 Dec report).
  // D15: a leg with explicit mixed vehicle requirements (e.g. 1 Bus + 1 Hiace)
  // keeps its own required count/type/pax; trip-level sync must not flatten it.
  await query(
    `UPDATE trip_legs
        SET pax_planned = $3,
            vehicle_type = COALESCE(vehicle_type, $4),
            required_vehicle_count = $5,
            updated_at = NOW()
      WHERE trip_id = $1 AND tenant_id = $2
        AND status NOT IN ('completed', 'cancelled')
        AND (vehicle_requirements IS NULL OR jsonb_typeof(vehicle_requirements) <> 'array' OR jsonb_array_length(vehicle_requirements) = 0)`,
    [tripId, tenantId, trip.no_of_pax, trip.vehicle_type, count]
  );
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface TripRow {
  id: string; tenant_id: string; route_id: string | null; bus_id: string | null;
  driver_id: string | null; trip_type: string; trip_number: string | null;
  scheduled_date: string;
  scheduled_start_time: string; scheduled_end_time: string | null;
  actual_start_time: string | null; actual_end_time: string | null;
  status: string; delay_minutes: number | null; delay_reason: string | null;
  notes: string | null; rejection_reason: string | null;
  driver_confirmation_status: string;
  created_by: string | null; approved_by: string | null;
  trip_title: string | null; vehicle_type: string | null;
  vehicle_count: number | null;
  group_leader: string | null; group_leader_no: string | null;
  nationality: string | null; agent: string | null; group_no: string | null;
  no_of_pax: number | null; selling_price: number | null; unpriced: boolean;
  closing_status: string | null;
  program_status?: string | null;
  booking_id?: string | null;
  updated_by?: string | null;
  nusuk_info: any; groups: any; flights: any; hotels: any;
  created_at: string; updated_at: string; deleted_at: string | null;
}

/** D2: a closed trip is read-only until a manager reopens it with a reason. */
function assertTripWritable(trip: { closing_status?: string | null }) {
  if (trip.closing_status === 'closed') {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }
}

interface TripLegRow {
  id: string; trip_id: string; leg_no: number; leg_code: string | null;
  origin: string; destination: string;
  leg_date: string; departure_time: string | null; arrival_time: string | null;
  overnight_flag: boolean; route_type: string | null; notes: string | null;
  status: string | null; required_vehicle_count: number | null; vehicle_type: string | null;
  source: string | null; src_id: string | null; auto_key: string | null; auto_sig: string | null;
  started_at: string | null; completed_at: string | null;
  pax_planned: number | null;
  pax_actual?: number | null;
  flight_number?: string | null;
  flight_airline?: string | null;
  landing_time?: string | Date | null;
  pickup_at?: string | Date | null;
  luggage?: string | null;
  special_requests?: string | null;
  stops?: any;
  pickup_point?: string | null;
  pickup_map_link?: string | null;
  flight_terminal?: string | null;
  vehicle_requirements?: any;
  edited_manually?: boolean;
}

/** Next trip number TR-YYYY-NNNN per tenant (mirrors invoice numbering). */
export async function nextTripNumber(tenantId: string): Promise<string> {
  const year = new Date().getFullYear();
  const last = await queryOne<{ trip_number: string }>(
    `SELECT trip_number FROM trips WHERE tenant_id = $1 AND trip_number LIKE $2
     ORDER BY trip_number DESC LIMIT 1`,
    [tenantId, `TR-${year}-%`]
  );
  let seq = 1;
  if (last?.trip_number) {
    const parts = last.trip_number.split('-');
    const n = parseInt(parts[parts.length - 1], 10);
    if (Number.isFinite(n)) seq = n + 1;
  }
  return `TR-${year}-${String(seq).padStart(4, '0')}`;
}

interface PassengerRow {
  id: string; trip_id: string; passenger_name: string;
  passenger_id_number: string | null; contact_number: string | null;
  seat_number: string | null; booking_reference: string | null;
  created_at: string;
}

function mapLeg(
  row: TripLegRow,
  tripDefaults?: { vehicleCount: number | null; noOfPax: number | null; vehicleType: string | null },
) {
  return {
    id: row.id, tripId: row.trip_id, legNo: row.leg_no,
    legCode: row.leg_code || null,
    origin: row.origin, destination: row.destination,
    legDate: row.leg_date, departureTime: row.departure_time,
    arrivalTime: row.arrival_time, overnightFlag: row.overnight_flag,
    routeType: row.route_type || undefined,
    notes: row.notes,
    status: row.status || 'scheduled',
    requiredVehicleCount: row.required_vehicle_count ?? tripDefaults?.vehicleCount ?? null,
    passengerCount: Number(row.pax_planned ?? tripDefaults?.noOfPax ?? 0),
    paxActual: row.pax_actual ?? null,
    vehicleType: row.vehicle_type || tripDefaults?.vehicleType || null,
    source: row.source || null,
    srcId: row.src_id || null,
    autoKey: row.auto_key || null,
    autoSig: row.auto_sig || null,
    flightNumber: row.flight_number || null,
    flightAirline: row.flight_airline || null,
    landingTime: row.landing_time || null,
    pickupAt: row.pickup_at || null,
    luggage: row.luggage ?? null,
    specialRequests: row.special_requests ?? null,
    stops: normalizeStops(row.stops),
    pickupPoint: row.pickup_point ?? null,
    pickupMapLink: row.pickup_map_link ?? null,
    flightTerminal: row.flight_terminal ?? null,
    vehicleRequirements: (() => {
      const reqs = normalizeVehicleRequirements(row.vehicle_requirements);
      return reqs.length > 0 ? reqs : null;
    })(),
    editedManually: Boolean(row.edited_manually),
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    assignments: [] as any[],
  };
}

function mapManifest(row: TripRow) {
  return {
    tripTitle: row.trip_title, vehicleType: row.vehicle_type,
    vehicleCount: row.vehicle_count,
    tripNumber: (row as any).trip_number || null,
    groupLeader: row.group_leader, groupLeaderNo: row.group_leader_no,
    nationality: row.nationality, agent: row.agent, groupNo: row.group_no,
    noOfPax: row.no_of_pax, sellingPrice: row.selling_price ?? null,
    nusukInfo: row.nusuk_info,
    groups: row.groups || [],
    flights: row.flights, hotels: row.hotels,
  };
}

function mapAgent(row: any) {
  if (!row.agent_id) return {};
  return {
    agentId: row.agent_id,
    agentName: row.agent_name || null,
    agentCompanyName: row.agent_company_name || null,
    agentPhone: row.agent_phone || null,
    agentEmail: row.agent_email || null,
  };
}

async function resolveAgent(tenantId: string, agentId: string): Promise<{ id: string; displayName: string }> {
  const customer = await queryOne<any>(
    'SELECT id, name, company_name FROM customers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL AND is_company = true',
    [agentId, tenantId]
  );
  if (!customer) throw new NotFoundError('Agent not found or not a company customer');
  return { id: customer.id, displayName: customer.company_name || customer.name };
}

function mapTrip(row: TripRow, extra?: { routeName?: string; busPlate?: string; driverName?: string; stops?: any[]; passengers?: any[] }) {
  return {
    id: row.id, tenantId: row.tenant_id, routeId: row.route_id, busId: row.bus_id,
    driverId: row.driver_id, tripType: row.trip_type,
    scheduledDate: row.scheduled_date, scheduledStartTime: row.scheduled_start_time,
    scheduledEndTime: row.scheduled_end_time, actualStartTime: row.actual_start_time,
    actualEndTime: row.actual_end_time, status: row.status,
    delayMinutes: row.delay_minutes, delayReason: row.delay_reason,
    notes: row.notes, rejectionReason: row.rejection_reason,
    driverConfirmationStatus: row.driver_confirmation_status,
    createdBy: row.created_by, approvedBy: row.approved_by,
    ...mapManifest(row),
    createdAt: row.created_at, updatedAt: row.updated_at,
    ...extra,
  };
}

function mapPassenger(row: PassengerRow) {
  return {
    id: row.id, tripId: row.trip_id, passengerName: row.passenger_name,
    passengerIdNumber: row.passenger_id_number, contactNumber: row.contact_number,
    seatNumber: row.seat_number, bookingReference: row.booking_reference,
    createdAt: row.created_at,
  };
}

async function getTripExtras(tenantId: string, tripId: string): Promise<{ stops: any[]; passengers: any[]; routeName: string | null; busPlate: string | null; driverName: string | null }> {
  const [routeRes, stops, passengers] = await Promise.all([
    queryOne<any>('SELECT r.name FROM routes r JOIN trips t ON t.route_id = r.id WHERE t.id = $1 AND t.tenant_id = $2', [tripId, tenantId]),
    query<any>('SELECT * FROM route_stops WHERE route_id = (SELECT route_id FROM trips WHERE id = $1) ORDER BY stop_order', [tripId]),
    query<PassengerRow>('SELECT * FROM trip_passengers WHERE trip_id = $1 ORDER BY seat_number NULLS LAST, passenger_name', [tripId]),
  ]);
  const busRes = await queryOne<any>('SELECT b.plate_number FROM buses b JOIN trips t ON t.bus_id = b.id WHERE t.id = $1', [tripId]);
  const driverRes = await queryOne<any>("SELECT u.name FROM users u JOIN trips t ON t.driver_id = u.id WHERE t.id = $1", [tripId]);
  return {
    stops: stops.map(mapPassenger), // caller doesn't use stops from here
    passengers: passengers.map(mapPassenger),
    routeName: routeRes?.name || null,
    busPlate: busRes?.plate_number || null,
    driverName: driverRes?.name || null,
  };
}

// ─── CRUD ───

export async function createTrip(tenantId: string, userId: string, input: CreateTripInput) {
  if (input.routeId) {
    const route = await queryOne('SELECT id FROM routes WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [input.routeId, tenantId]);
    if (!route) throw new NotFoundError('Route not found');
  }
  if (input.busId) {
    const bus = await queryOne('SELECT id FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true', [input.busId, tenantId]);
    if (!bus) throw new NotFoundError('Bus not found');
    logger.debug({ busId: input.busId, tenantId }, 'Checking bus readiness before trip creation');
    await checkBusReadiness(input.busId, tenantId);
  }

  // Resolve agent linkage: if agentId provided, validate and derive display name
  let resolvedAgentId: string | null = null;
  let resolvedAgentDisplay: string | null = (input as any).agent || null;
  if ((input as any).agentId) {
    const resolved = await resolveAgent(tenantId, (input as any).agentId);
    resolvedAgentId = resolved.id;
    resolvedAgentDisplay = resolved.displayName;
  }

  const tripId = uuid();
  const tripType = input.tripType || 'single';
  const tripNumber = await nextTripNumber(tenantId);

  // Flat manifest fallback from first group (legacy readers use flat columns)
  const firstGroup = (Array.isArray((input as any).groups) && (input as any).groups.length > 0)
    ? (input as any).groups[0] : null;
  const effGroupLeader = input.groupLeader || firstGroup?.groupLeader || null;
  const effGroupLeaderNo = input.groupLeaderNo || firstGroup?.groupLeaderNo || null;
  const effNationality = input.nationality || firstGroup?.nationality || null;
  const effGroupNo = input.groupNo || firstGroup?.groupNo || null;
  const effNoOfPax = input.noOfPax ?? firstGroup?.noOfPax ?? null;
  const effNusukInfo = (input as any).nusukInfo || firstGroup?.nusukInfo || null;

  // Calculate vehicles_required from pax ÷ usable seats of vehicle type.
  // An explicit planner override wins, but it is still propagated to legs so
  // the trip, leg, dispatch and assign dialog all show the same number.
  const vehiclesRequired = input.vehicleCount ?? requiredVehiclesForPax(effNoOfPax, input.vehicleType);

  // Normalise incoming leg drafts and persist pickup_at/landing_time so the new
  // trip starts with the same timestamps later recalculations and reports use.
  let legsToInsert: TripLegDraftWithId[] = [];
  if (Array.isArray((input as any).legs) && (input as any).legs.length > 0) {
    const settings = await getTripSettings(tenantId);
    legsToInsert = applyLegTimestamps(
      toLegDrafts((input as any).legs),
      input.flights,
      settings?.timezone || 'Asia/Riyadh',
    );
  }

  await transaction(async (client) => {
    const res = await client.query(
      `INSERT INTO trips (id, tenant_id, route_id, bus_id, driver_id, trip_type, trip_number, scheduled_date,
        scheduled_start_time, scheduled_end_time, notes, created_by,
        trip_title, vehicle_type, vehicle_count, group_leader, group_leader_no, nationality,
        agent, agent_id, group_no, no_of_pax, selling_price, nusuk_info, groups, flights, hotels)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27) RETURNING *`,
      [tripId, tenantId, input.routeId || null, input.busId || null, input.driverId || null,
       tripType, tripNumber, input.scheduledDate, input.scheduledStartTime, input.scheduledEndTime || null,
       input.notes || null, userId,
       input.tripTitle || null, input.vehicleType || null, vehiclesRequired,
       effGroupLeader, effGroupLeaderNo, effNationality, resolvedAgentDisplay || null,
       resolvedAgentId, effGroupNo, effNoOfPax, (input as any).sellingPrice ?? null,
       effNusukInfo ? JSON.stringify(effNusukInfo) : null,
       (input as any).groups ? JSON.stringify((input as any).groups) : null,
       input.flights ? JSON.stringify(input.flights) : null,
       input.hotels ? JSON.stringify(input.hotels) : null]
    );
    const createdRow = Array.isArray(res) ? res[0] : res?.rows?.[0];
    if (!createdRow) throw new Error('Failed to create trip');

    if (legsToInsert.length > 0) {
      for (let i = 0; i < legsToInsert.length; i++) {
        const leg: any = legsToInsert[i];
        const reqs = normalizeVehicleRequirements(leg.vehicleRequirements);
        const legVehicleType = reqs.length > 0 ? reqs[0].vehicleType : (leg.vehicleType ?? (input.vehicleType || null));
        const legPax = leg.paxPlanned ?? (leg as any).passengerCount ?? effNoOfPax;
        const legVehiclesRequired = reqs.length > 0
          ? reqs.reduce((sum, r) => sum + r.count, 0)
          : (leg.requiredVehicleCount ?? vehiclesRequired ?? requiredVehiclesForPax(legPax, legVehicleType));
        const stops = normalizeStops(leg.stops);
        await client.query(
          `INSERT INTO trip_legs (id, tenant_id, trip_id, leg_no, leg_code, origin, destination,
            leg_date, departure_time, arrival_time, overnight_flag, route_type, notes,
            status, required_vehicle_count, vehicle_type, source, src_id, auto_key, auto_sig, pax_planned,
            pickup_at, landing_time, luggage, special_requests, stops, pickup_point, pickup_map_link,
            flight_terminal, vehicle_requirements, edited_manually)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                   $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)`,
          [uuid(), tenantId, tripId, i + 1, `${tripNumber}-S${i + 1}`, leg.origin, leg.destination,
           leg.legDate, leg.departureTime || null, leg.arrivalTime || null,
           leg.overnightFlag ?? false, (leg.routeType || null) as any, leg.notes || null,
           leg.status || 'scheduled', legVehiclesRequired,
           legVehicleType, leg.source || 'manual',
           leg.srcId || null, leg.autoKey || null, leg.autoSig || null, legPax,
           leg.pickupAt || null, leg.landingTime || null,
           leg.luggage ?? null, leg.specialRequests ?? null, JSON.stringify(stops),
           leg.pickupPoint ?? null, leg.pickupMapLink ?? null, leg.flightTerminal ?? null,
           reqs.length > 0 ? JSON.stringify(reqs) : null, Boolean(leg.editedManually)]
        );
      }
    }
  });

  const created = await getTripById(tenantId, tripId);

  // Auto-generate rough draft invoice + notify company admin & finance.
  // Best-effort and AFTER the read above (keeps DB-call ordering deterministic):
  // invoice failure must never break trip creation.
  void autoDraftInvoiceForTrip(tenantId, tripId, {
    tripTitle: input.tripTitle || null,
    tripType, scheduledDate: input.scheduledDate,
    scheduledStartTime: input.scheduledStartTime,
    vehicleType: input.vehicleType || null,
    vehicleCount: (input as any).vehicleCount ?? null,
    noOfPax: effNoOfPax,
    agentName: resolvedAgentDisplay,
    groupLeader: effGroupLeader,
    sellingPrice: (input as any).sellingPrice ?? null,
  }).catch((err) => logger.warn({ err, tripId }, 'Auto draft invoice failed'));

  return created;
}

/**
 * Client requirement: when a trip is created, a rough total invoice is
 * generated (draft, amount 0 pending finance pricing via supervisor review)
 * and sent to company admin + finance. Manual trips only — pattern
 * auto-generation skips this to avoid invoice spam.
 */
async function autoDraftInvoiceForTrip(
  tenantId: string,
  tripId: string,
  info: {
    tripTitle: string | null; tripType: string; scheduledDate: string;
    scheduledStartTime: string; vehicleType: string | null;
    vehicleCount: number | null; noOfPax: number | null;
    agentName: string | null; groupLeader: string | null;
    sellingPrice: number | null;
  },
): Promise<void> {
  // If selling price is empty or zero, warn instead of creating a SAR 0 invoice
  if (!info.sellingPrice || info.sellingPrice <= 0) {
    logger.warn({ tripId }, 'Cannot create draft invoice: selling_price is empty or zero. Set price first.');
    return;
  }

  const { createInvoice } = await import('./invoiceService');
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
  const customer = info.agentName || info.groupLeader || info.tripTitle || 'Trip customer';
  const scopeBits = [
    info.tripTitle || info.tripType,
    `${info.scheduledDate}${info.scheduledStartTime ? ' ' + info.scheduledStartTime : ''}`,
    `${info.noOfPax ?? 0} pax`,
    `${info.vehicleCount ?? 1}x ${info.vehicleType || 'vehicle'}`,
  ];
  const quantity = info.vehicleCount ?? 1;
  const unitPrice = info.sellingPrice ? info.sellingPrice / quantity : 0;

  const invoice: any = await createInvoice(tenantId, {
    customer_name: customer,
    invoice_date: today,
    due_date: due,
    notes: info.sellingPrice
      ? 'Auto-generated invoice on trip creation.'
      : 'Auto-generated rough invoice on trip creation — amount pending finance pricing (supervisor review).',
    reference_trip_ids: [tripId],
    line_items: [{
      description: `Trip service — ${scopeBits.join(' — ')}`,
      quantity,
      unit_price: unitPrice,
      trip_id: tripId,
    }],
  }, undefined);
  const invNo = (invoice as any)?.invoiceNumber || (invoice as any)?.invoice_number
    || (invoice as any)?.id || tripId.slice(0, 8);
  const staff = await query<{ id: string }>(
    `SELECT DISTINCT u.id FROM users u
      JOIN user_roles ur ON ur.user_id = u.id
      JOIN roles r ON r.id = ur.role_id
     WHERE u.tenant_id = $1 AND u.is_active = true
       AND r.name IN ('company_admin', 'finance_accountant')`,
    [tenantId],
  );
  for (const s of staff) {
    await createNotification({
      tenantId, userId: s.id, type: 'trip_invoice_draft',
      title: 'Rough invoice generated',
      message: `Draft invoice ${invNo} created for trip "${info.tripTitle || tripId.slice(0, 8)}" — needs finance pricing.`,
      resource: 'invoice', resourceId: invoice?.id || null,
    });
  }
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Recompute an invoice header from the line items currently stored on it. */
async function recomputeInvoiceTotals(invoiceId: string): Promise<void> {
  const totals = await queryOne<{ net: string | number | null; vat: string | number | null }>(
    `SELECT COALESCE(SUM(total), 0) AS net, COALESCE(SUM(vat_amount), 0) AS vat
       FROM invoice_line_items WHERE invoice_id = $1`,
    [invoiceId]
  );
  const net = round2(Number(totals?.net || 0));
  const vat = round2(Number(totals?.vat || 0));
  await query(
    `UPDATE invoices
        SET subtotal = $1, tax_amount = $2, total = $3, updated_at = NOW()
      WHERE id = $4`,
    [net, vat, round2(net + vat), invoiceId]
  );
}

interface TripPriceRow {
  id: string; selling_price: number | null; vehicle_count: number | null; no_of_pax: number | null;
  trip_number: string | null; trip_title: string | null; trip_type: string | null;
  scheduled_date: string | null; scheduled_start_time: string | null;
  vehicle_type: string | null; agent: string | null; group_leader: string | null;
}

/**
 * Push a trip's current selling price onto one draft invoice.
 *
 * Only lines linked to this trip are rewritten; other lines keep their own
 * values and the invoice header is recomputed from every line, so a draft
 * that covers several trips stays consistent. Applies to manual drafts too
 * (the client edits the price on the trip, so the trip lines must follow).
 * Returns false when the invoice is not an editable draft or has no trip line.
 */
export async function syncDraftInvoiceForTrip(
  tenantId: string,
  invoiceId: string,
  tripId: string,
): Promise<boolean> {
  const trip = await queryOne<TripPriceRow>(
    `SELECT id, selling_price, vehicle_count, no_of_pax, trip_number, trip_title, trip_type,
            scheduled_date, scheduled_start_time, vehicle_type, agent, group_leader
       FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [tripId, tenantId]
  );
  if (!trip) return false;

  const sellingPrice = trip.selling_price ? Number(trip.selling_price) : null;
  if (sellingPrice === null || sellingPrice <= 0) return false;

  const inv = await queryOne<{ id: string; status: string; price_includes_vat: boolean | null }>(
    `SELECT id, status, price_includes_vat FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [invoiceId, tenantId]
  );
  if (!inv || inv.status !== 'draft') return false;

  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  // C4: an explicit per-invoice choice wins over the company default.
  const priceIncludesVat = inv.price_includes_vat ?? settings.priceIncludesVat ?? false;
  // B19: one VAT split for trip prices, invoices and PDFs.
  const { net: subtotal, vat: taxAmount } = splitVat(sellingPrice, vatRate, priceIncludesVat);

  // Prefer the lines explicitly linked to this trip. A legacy/manual draft may
  // reference the trip in the header only; a single-line draft is safe to adopt.
  let lines = await query<{ id: string; quantity: string | number }>(
    `SELECT id, quantity FROM invoice_line_items
      WHERE invoice_id = $1 AND trip_id = $2 ORDER BY id`,
    [invoiceId, tripId]
  );
  if (!lines.length) {
    const all = await query<{ id: string; quantity: string | number; trip_id: string | null }>(
      `SELECT id, quantity, trip_id FROM invoice_line_items WHERE invoice_id = $1 ORDER BY id`,
      [invoiceId]
    );
    if (all.length === 1 && !all[0].trip_id) {
      await query(`UPDATE invoice_line_items SET trip_id = $1 WHERE id = $2`, [tripId, all[0].id]);
      lines = [{ id: all[0].id, quantity: all[0].quantity }];
    }
  }
  if (!lines.length) {
    logger.warn({ invoiceId, tripId }, 'Draft invoice references the trip but has no trip line to refresh');
    return false;
  }

  // Duplicate trip lines are unusual but possible: split the amount evenly so
  // the invoice total still equals the trip selling price.
  const shareGross = sellingPrice / lines.length;
  const shareSubtotal = subtotal / lines.length;
  const shareTax = taxAmount / lines.length;
  for (const line of lines) {
    const qty = Number(line.quantity) || 1;
    await query(
      `UPDATE invoice_line_items
          SET unit_price = $1, total = $2, vat_rate = $3, vat_amount = $4
        WHERE id = $5`,
      [round2(shareGross / qty), round2(shareSubtotal), vatRate, round2(shareTax), line.id]
    );
  }
  await recomputeInvoiceTotals(invoiceId);
  return true;
}

/** B2: outcome of refreshing a trip's draft invoice after a price change. */
export interface TripInvoiceSyncResult {
  status: 'updated' | 'created' | 'credit_note_required' | 'no_price' | 'not_updated' | 'not_found' | 'failed';
  invoiceId?: string | null;
  invoiceNumber?: string | null;
}

/**
 * Refresh the draft invoice for a trip when selling_price changes.
 * Updates the existing draft invoice line items and totals.
 * If selling_price is empty/null, logs a warning and does NOT create/update.
 * When the only invoice is already issued, logs that a credit note is needed.
 * Returns what happened so the UI can tell the user (B2).
 */
export async function refreshDraftInvoiceForTrip(
  tenantId: string,
  tripId: string,
): Promise<TripInvoiceSyncResult> {
  const trip = await queryOne<TripPriceRow>(
    `SELECT id, selling_price, vehicle_count, no_of_pax, trip_number, trip_title, trip_type,
            scheduled_date, scheduled_start_time, vehicle_type, agent, group_leader
       FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [tripId, tenantId]
  );
  if (!trip) return { status: 'not_found' };

  const sellingPrice = trip.selling_price ? Number(trip.selling_price) : null;
  if (sellingPrice === null || sellingPrice <= 0) {
    logger.warn({ tripId }, 'Cannot refresh draft invoice: selling_price is empty or zero');
    return { status: 'no_price' };
  }

  const quantity = trip.vehicle_count || 1;
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  // The line keeps the entered selling price; createInvoice applies the shared
  // VAT split using the company setting (or an explicit invoice override).
  const enteredUnitPrice = sellingPrice / quantity;

  // Latest draft for this trip. Manual drafts are included: the price was
  // edited on the trip, so its trip lines must follow, whatever created them.
  const inv = await queryOne<{ id: string; notes: string | null; invoice_number: string }>(
    `SELECT id, notes, invoice_number FROM invoices
      WHERE tenant_id = $1 AND status = 'draft' AND deleted_at IS NULL
        AND (reference_trip_ids::text LIKE '%' || $2::text || '%' OR EXISTS (
          SELECT 1 FROM invoice_line_items li WHERE li.invoice_id = invoices.id AND li.trip_id = $2::uuid
        ))
      ORDER BY created_at DESC LIMIT 1`,
    [tenantId, tripId]
  );

  if (inv) {
    const updated = await syncDraftInvoiceForTrip(tenantId, inv.id, tripId);
    if (updated) {
      await query(
        `UPDATE invoices
            SET notes = CASE WHEN notes IS NULL OR notes = '' THEN $1 ELSE notes END,
                updated_at = NOW()
          WHERE id = $2`,
        ['Auto-generated invoice updated with trip selling price.', inv.id]
      );
      return { status: 'updated', invoiceId: inv.id, invoiceNumber: inv.invoice_number };
    }
    return { status: 'not_updated', invoiceId: inv.id, invoiceNumber: inv.invoice_number };
  }

  // No draft left to edit: tell the operator a credit note is required.
  const issued = await queryOne<{ invoice_number: string }>(
    `SELECT invoice_number FROM invoices
      WHERE tenant_id = $1 AND status IN ('issued', 'paid', 'overdue') AND deleted_at IS NULL
        AND (reference_trip_ids::text LIKE '%' || $2::text || '%' OR EXISTS (
          SELECT 1 FROM invoice_line_items li WHERE li.invoice_id = invoices.id AND li.trip_id = $2::uuid
        ))
      ORDER BY created_at DESC LIMIT 1`,
    [tenantId, tripId]
  );
  if (issued) {
    logger.warn(
      { tripId, invoiceNumber: issued.invoice_number },
      'Trip price changed after the invoice was issued — issue a credit note to correct it'
    );
    return { status: 'credit_note_required', invoiceNumber: issued.invoice_number };
  }

  // Price was added after trip creation and no draft exists: create it now.
  const { createInvoice } = await import('./invoiceService');
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
  const customer = trip.agent || trip.group_leader || trip.trip_title || 'Trip customer';
  const description = [
    trip.trip_title || trip.trip_type || 'Trip service',
    trip.scheduled_date ? `${trip.scheduled_date}${trip.scheduled_start_time ? ' ' + trip.scheduled_start_time : ''}` : null,
    `${trip.no_of_pax ?? 0} pax`,
    `${quantity}x ${trip.vehicle_type || 'vehicle'}`,
  ].filter(Boolean).join(' — ');

  const createdInvoice: any = await createInvoice(tenantId, {
    customer_name: customer,
    invoice_date: today,
    due_date: due,
    notes: 'Auto-generated invoice created when trip selling price was set.',
    reference_trip_ids: [tripId],
    line_items: [{ description, quantity, unit_price: enteredUnitPrice, vat_rate: vatRate, trip_id: tripId }],
  });
  return {
    status: 'created',
    invoiceId: createdInvoice?.id ?? null,
    invoiceNumber: createdInvoice?.invoiceNumber ?? createdInvoice?.invoice_number ?? null,
  };
}

export async function listTrips(tenantId: string, queryParams: TripQuery) {
  const conditions = ['t.tenant_id = $1', 't.deleted_at IS NULL'];
  const params: any[] = [tenantId];
  let idx = 2;

  const mapFilter = (field: string) => (val: string | undefined) => {
    if (val) { conditions.push(`t.${field} = $${idx++}`); params.push(val); }
  };
  mapFilter('status')(queryParams.status);
  mapFilter('trip_type')(queryParams.tripType);
  // B28: trips open for booking = future, not-yet-started, scheduled trips.
  if (queryParams.bookable) {
    conditions.push(
      "t.status = 'scheduled'",
      't.scheduled_date >= CURRENT_DATE',
      't.actual_start_time IS NULL',
    );
  }
  // B8: a bus's trips include trips where the bus is assigned to any leg, not
  // only the legacy trips.bus_id column (used by the breakdown report form).
  if (queryParams.busId) {
    conditions.push(`(t.bus_id = $${idx} OR EXISTS (
      SELECT 1 FROM trip_legs tl
      JOIN trip_leg_assignments a ON a.trip_leg_id = tl.id
      WHERE tl.trip_id = t.id AND a.bus_id = $${idx}
    ))`);
    params.push(queryParams.busId);
    idx++;
  }
  mapFilter('route_id')(queryParams.routeId);
  mapFilter('driver_id')(queryParams.driverId);
  mapFilter('agent_id')(queryParams.agentId);
  if (queryParams.startDate) { conditions.push(`t.scheduled_date >= $${idx++}`); params.push(queryParams.startDate); }
  if (queryParams.endDate) { conditions.push(`t.scheduled_date <= $${idx++}`); params.push(queryParams.endDate); }
  if (queryParams.search) {
    conditions.push(`(t.notes ILIKE $${idx} OR t.trip_type ILIKE $${idx} OR t.trip_title ILIKE $${idx} OR t.group_leader ILIKE $${idx} OR t.trip_number ILIKE $${idx})`);
    params.push(`%${queryParams.search}%`);
    idx++;
  }

  const where = conditions.join(' AND ');
  const countResult = await queryOne<{ count: number }>(`SELECT COUNT(*)::int AS count FROM trips t WHERE ${where}`, params);
  const total = countResult?.count ?? 0;

  const offset = (queryParams.page - 1) * queryParams.pageSize;
  params.push(queryParams.pageSize, offset);
  const rows = await query<any>(
     `SELECT t.*, r.name AS route_name,
            COALESCE(r.origin, leg_route.origin) AS origin,
            COALESCE(r.destination, leg_route.destination) AS destination,
            b.plate_number,
            u.name AS driver_name,
            c.id AS agent_id, c.name AS agent_name, c.company_name AS agent_company_name,
            c.phone AS agent_phone, c.email AS agent_email,
            (SELECT COUNT(*)::int FROM trip_legs tl WHERE tl.trip_id = t.id) AS leg_count,
            (SELECT COUNT(*)::int FROM trip_legs tl WHERE tl.trip_id = t.id AND tl.status <> 'cancelled') AS leg_total,
            (SELECT COUNT(*)::int FROM trip_legs tl WHERE tl.trip_id = t.id AND tl.status = 'completed') AS leg_completed,
            (SELECT COUNT(*)::int FROM trip_legs tl WHERE tl.trip_id = t.id AND tl.status = 'cancelled') AS leg_cancelled,
            (SELECT COUNT(*)::int FROM trip_legs tl
              WHERE tl.trip_id = t.id AND tl.status <> 'cancelled'
                AND EXISTS (SELECT 1 FROM trip_leg_assignments a WHERE a.trip_leg_id = tl.id AND (a.driver_id IS NOT NULL OR a.partner_driver_id IS NOT NULL))
            ) AS leg_assigned
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN LATERAL (
       SELECT
         (SELECT tl.origin FROM trip_legs tl
           WHERE tl.trip_id = t.id AND tl.status <> 'cancelled'
           ORDER BY tl.leg_no ASC, tl.leg_date ASC LIMIT 1) AS origin,
         (SELECT tl.destination FROM trip_legs tl
           WHERE tl.trip_id = t.id AND tl.status <> 'cancelled'
           ORDER BY tl.leg_no DESC, tl.leg_date DESC LIMIT 1) AS destination
     ) leg_route ON true
     LEFT JOIN buses b ON b.id = t.bus_id
     LEFT JOIN users u ON u.id = t.driver_id
     LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
     WHERE ${where}
     ORDER BY t.scheduled_date ${queryParams.bookable ? 'ASC' : 'DESC'}, t.scheduled_start_time ASC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    params
  );

  return {
    data: rows.map((r: any) => {
      const origin = r.origin || null;
      const destination = r.destination || null;
      const routeName = r.route_name || (origin && destination ? `${origin} → ${destination}` : null);
      return {
        id: r.id, routeId: r.route_id, busId: r.bus_id, driverId: r.driver_id,
        tripType: r.trip_type, scheduledDate: r.scheduled_date,
        scheduledStartTime: r.scheduled_start_time, scheduledEndTime: r.scheduled_end_time,
        actualStartTime: r.actual_start_time, actualEndTime: r.actual_end_time,
        status: r.status, delayMinutes: r.delay_minutes, delayReason: r.delay_reason,
        notes: r.notes, rejectionReason: r.rejection_reason,
        createdAt: r.created_at, updatedAt: r.updated_at,
        routeName, origin, destination,
        busPlate: r.plate_number, driverName: r.driver_name,
        tripTitle: r.trip_title, groupLeader: r.group_leader, groupNo: r.group_no,
        noOfPax: r.no_of_pax, legCount: r.leg_count || 0,
        vehicleType: r.vehicle_type, vehicleCount: r.vehicle_count,
        tripNumber: r.trip_number || null,
        agent: r.agent, agentId: r.agent_id, agentName: r.agent_name,
        agentCompanyName: r.agent_company_name, agentPhone: r.agent_phone, agentEmail: r.agent_email,
        ...progressFromCounts(r),
        progress: progressFromCounts(r),
      };
    }),
    meta: { total, page: queryParams.page, pageSize: queryParams.pageSize },
  };
}

export async function getTripById(tenantId: string, tripId: string) {
  const row = await queryOne<any>(
     `SELECT t.*, r.name AS route_name, r.origin, r.destination,
            b.plate_number, u.name AS driver_name,
            u2.name AS updated_by_name,
            c.id AS agent_id, c.name AS agent_name, c.company_name AS agent_company_name,
            c.phone AS agent_phone, c.email AS agent_email
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses b ON b.id = t.bus_id
     LEFT JOIN users u ON u.id = t.driver_id
     LEFT JOIN users u2 ON u2.id = t.updated_by
     LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
     WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
    [tripId, tenantId]
  );
  if (!row) throw new NotFoundError('Trip not found');

  const stops = await query<any>('SELECT * FROM route_stops WHERE route_id = $1 ORDER BY stop_order', [row.route_id]);
  const passengers = await query<PassengerRow>('SELECT * FROM trip_passengers WHERE trip_id = $1 ORDER BY seat_number NULLS LAST, passenger_name', [tripId]);
  const legs = await query<any>(
    `SELECT tl.*, agg.assignment_json
       FROM trip_legs tl
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'id', a.id, 'busId', a.bus_id,
                  'plateNumber', COALESCE(b.plate_number, pv.plate_number),
                  'make', COALESCE(b.make, pv.make), 'model', COALESCE(b.model, pv.model),
                  'vehicleType', COALESCE(b.vehicle_type, pv.vehicle_type),
                  'capacitySeated', COALESCE(b.capacity_seated, pv.capacity_seated, 0),
                  'driverId', a.driver_id,
                  'driverName', COALESCE(du.name, pd.name),
                  'driverLicenseExpiry', COALESCE(d.license_expiry, pd.license_expiry),
                  'notes', a.notes,
                  'isPartner', a.partner_vehicle_id IS NOT NULL,
                  'partnerCompanyId', a.partner_company_id,
                  'partnerCompanyName', pc.name,
                  'partnerVehicleId', a.partner_vehicle_id,
                  'partnerDriverId', a.partner_driver_id,
                  'partnerDriverName', pd.name,
                  'partnerCost', a.partner_cost,
                  'partnerCurrency', a.partner_currency
                ) ORDER BY COALESCE(b.plate_number, pv.plate_number)) AS assignment_json
           FROM trip_leg_assignments a
           LEFT JOIN buses b ON b.id = a.bus_id
           LEFT JOIN users du ON du.id = a.driver_id
           LEFT JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
           LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
           LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
           LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
          WHERE a.trip_leg_id = tl.id
       ) agg ON true
      WHERE tl.trip_id = $1
      ORDER BY tl.leg_no`,
    [tripId],
  );
  const legList = legs || [];
  const progress = progressFromCounts({
    leg_total: legList.length,
    leg_completed: legList.filter((l: any) => l.status === 'completed').length,
    leg_cancelled: legList.filter((l: any) => l.status === 'cancelled').length,
    leg_assigned: legList.filter((l: any) =>
      l.status !== 'cancelled'
      && Array.isArray(l.assignment_json)
      && l.assignment_json.some((a: any) => a.driverId || a.partnerDriverId),
    ).length,
  });

  return {
    id: row.id, tenantId: row.tenant_id, routeId: row.route_id, busId: row.bus_id,
    driverId: row.driver_id, tripType: row.trip_type,
    bookingId: row.booking_id || null,
    scheduledDate: row.scheduled_date, scheduledStartTime: row.scheduled_start_time,
    scheduledEndTime: row.scheduled_end_time, actualStartTime: row.actual_start_time,
    actualEndTime: row.actual_end_time, status: row.status,
    closing_status: row.closing_status || 'open',
    closingStatus: row.closing_status || 'open',
    delayMinutes: row.delay_minutes, delayReason: row.delay_reason,
    notes: row.notes, rejectionReason: row.rejection_reason,
    driverConfirmationStatus: row.driver_confirmation_status,
    createdBy: row.created_by, approvedBy: row.approved_by,
    updatedBy: row.updated_by || null,
    updatedByName: row.updated_by_name || null,
    programStatus: row.program_status || null,
    ...mapManifest(row),
    ...mapAgent(row),
    createdAt: row.created_at, updatedAt: row.updated_at,
    routeName: row.route_name, origin: row.origin, destination: row.destination,
    busPlate: row.plate_number, driverName: row.driver_name,
    stops: (stops || []).map((s: any) => ({
      id: s.id, stopName: s.stop_name, stopOrder: s.stop_order,
      latitude: s.latitude ? parseFloat(s.latitude) : null,
      longitude: s.longitude ? parseFloat(s.longitude) : null,
      estimatedArrivalMinutes: s.estimated_arrival_minutes,
    })),
    passengers: (passengers || []).map(mapPassenger),
    legs: legList.map((l: any) => ({
      ...mapLeg(l, {
        vehicleCount: row.vehicle_count ?? row.vehicles_required ?? null,
        noOfPax: row.no_of_pax ?? null,
        vehicleType: row.vehicle_type ?? null,
      }),
      assignments: Array.isArray(l.assignment_json) ? l.assignment_json : [],
    })),
    legCount: legList.length,
    ...progress,
    progress,
    sellingPrice: row.selling_price,
    unpriced: row.unpriced,
  };
}

interface TripLegChange {
  legId: string;
  legCode: string | null;
  origin: string;
  destination: string;
  before: { legDate: string; departureTime: string | null; arrivalTime: string | null };
  after: { legDate: string; departureTime: string | null; arrivalTime: string | null };
}

const legDateKey = (value: any) => String(value || '').slice(0, 10);

/**
 * Identity of an auto-generated leg ignoring its date. Auto keys look like
 * `flight|type|flightNo|date|from|to` and `hotel|city|hotel|date|roomKey`,
 * so a flight moved to another day still matches its existing leg row.
 */
function autoKeyIdentity(key: unknown): string | null {
  const parts = String(key || '').split('|');
  if (parts[0] === 'flight' && parts.length >= 6) {
    return ['flight', parts[1], parts[2], parts[4], parts[5]].join('|');
  }
  if (parts[0] === 'hotel' && parts.length >= 5) {
    return ['hotel', parts[1], parts[2], parts[4]].join('|');
  }
  return null;
}
const legTimeKey = (value: any): string | null => {
  if (!value) return null;
  const raw = String(value);
  const time = raw.includes('T') ? raw.split('T')[1] : raw;
  return time.slice(0, 5) || null;
};

/**
 * Which nullable/detail leg fields were explicitly present on the incoming raw
 * leg object. `toLegDrafts` materialises omitted fields as null, so clearing a
 * field (null / '' / []) can only be told apart from "omitted" using the raw
 * request leg before it is normalised.
 */
const EMPTY_LEG_PROVIDED = {
  luggage: false,
  specialRequests: false,
  stops: false,
  pickupPoint: false,
  pickupMapLink: false,
  flightTerminal: false,
  vehicleRequirements: false,
  notes: false,
  pickupAt: false,
  landingTime: false,
};

const hasOwn = (obj: any, key: string) => obj != null && Object.prototype.hasOwnProperty.call(obj, key);
const ownDefined = (obj: any, key: string) => hasOwn(obj, key) && obj[key] !== undefined;

function providedDetailFlagsOf(raw: any) {
  return {
    luggage: ownDefined(raw, 'luggage'),
    specialRequests: ownDefined(raw, 'specialRequests') || ownDefined(raw, 'special_requests'),
    stops: ownDefined(raw, 'stops'),
    pickupPoint: ownDefined(raw, 'pickupPoint') || ownDefined(raw, 'pickup_point'),
    pickupMapLink: ownDefined(raw, 'pickupMapLink') || ownDefined(raw, 'pickup_map_link'),
    flightTerminal: ownDefined(raw, 'flightTerminal') || ownDefined(raw, 'flight_terminal'),
    vehicleRequirements: ownDefined(raw, 'vehicleRequirements') || ownDefined(raw, 'vehicle_requirements'),
    notes: ownDefined(raw, 'notes'),
    pickupAt: ownDefined(raw, 'pickupAt') || ownDefined(raw, 'pickup_at'),
    landingTime: ownDefined(raw, 'landingTime') || ownDefined(raw, 'landing_time'),
  };
}

function legMatchKeys(leg: any): string[] {
  const keys: string[] = [];
  const id = leg?.id ?? leg?.legId ?? leg?.leg_id;
  if (id) keys.push(`id:${id}`);
  const srcId = leg?.srcId ?? leg?.src_id;
  if (srcId) keys.push(`src:${srcId}`);
  const autoKey = leg?.autoKey ?? leg?.auto_key;
  if (autoKey) keys.push(`auto:${autoKey}`);
  const legDate = String(leg?.legDate ?? leg?.leg_date ?? '').slice(0, 10);
  const departure = String(leg?.departureTime ?? leg?.departure_time ?? '').slice(0, 5);
  keys.push(`route:${leg?.origin ?? ''}|${leg?.destination ?? ''}|${legDate}|${departure}`);
  return keys;
}

/** Attach raw-leg presence flags (+ raw reference for explicit pickup clears). */
function attachProvidedDetailFlags(drafts: any[], rawLegs: any[] | null) {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0) {
    for (const draft of drafts || []) {
      draft.__provided = { ...EMPTY_LEG_PROVIDED };
      draft.__rawLeg = null;
    }
    return;
  }
  const byKey = new Map<string, any>();
  for (const raw of rawLegs) {
    if (!raw || typeof raw !== 'object') continue;
    for (const key of legMatchKeys(raw)) {
      if (!byKey.has(key)) byKey.set(key, raw);
    }
  }
  for (const draft of drafts || []) {
    let matched: any = null;
    for (const key of legMatchKeys(draft)) {
      if (byKey.has(key)) { matched = byKey.get(key); break; }
    }
    draft.__rawLeg = matched;
    draft.__provided = matched ? providedDetailFlagsOf(matched) : { ...EMPTY_LEG_PROVIDED };
  }
}

/** Shared incoming→existing leg matcher (apply + B17 time-change preview). */
function matchIncomingLeg(existingLegs: any[], used: Set<string>, leg: any) {
  const sameDate = (a: any, b: any) => String(a || '').slice(0, 10) === String(b || '').slice(0, 10);
  const incomingId = leg.id || leg.legId;
  let match = incomingId
    ? existingLegs.find((e) => e.id === incomingId && !used.has(e.id))
    : null;
  if (!match && leg.srcId) {
    match = existingLegs.find((e) => e.src_id && e.src_id === leg.srcId && !used.has(e.id));
  }
  if (!match && leg.autoSig) {
    match = existingLegs.find((e) => e.auto_sig && e.auto_sig === leg.autoSig && !used.has(e.id));
  }
  if (!match && leg.autoKey) {
    match = existingLegs.find((e) => e.auto_key && e.auto_key === leg.autoKey && !used.has(e.id));
  }
  if (!match && leg.autoKey) {
    const wanted = autoKeyIdentity(leg.autoKey);
    if (wanted) {
      match = existingLegs.find((e) => !used.has(e.id) && e.auto_key && autoKeyIdentity(e.auto_key) === wanted);
    }
  }
  if (!match) {
    match = existingLegs.find((e) =>
      !used.has(e.id)
      && (e.route_type || null) === (leg.routeType || null)
      && e.origin === leg.origin
      && e.destination === leg.destination
      && sameDate(e.leg_date, leg.legDate)
    );
  }
  return match;
}

/** B17(1): compute leg pickup/date moves before anything is written. */
async function previewTripLegTimeChanges(
  tenantId: string,
  tripId: string,
  incomingLegs: any[],
): Promise<Array<TripLegChange & { assigned: boolean }>> {
  const existingLegs = await query<any>(
    `SELECT tl.id, tl.leg_no, tl.leg_code, tl.src_id, tl.auto_key, tl.auto_sig, tl.origin, tl.destination,
            tl.leg_date, tl.departure_time, tl.arrival_time, tl.route_type, tl.status,
            (SELECT COUNT(*)::int FROM trip_leg_assignments a WHERE a.trip_leg_id = tl.id) AS assignment_count
       FROM trip_legs tl WHERE tl.trip_id = $1 AND tl.tenant_id = $2 ORDER BY tl.leg_no`,
    [tripId, tenantId]
  );
  const used = new Set<string>();
  const changes: Array<TripLegChange & { assigned: boolean }> = [];
  for (const leg of incomingLegs || []) {
    const match = matchIncomingLeg(existingLegs || [], used, leg);
    if (!match) continue;
    used.add(match.id);
    const before = {
      legDate: legDateKey(match.leg_date),
      departureTime: legTimeKey(match.departure_time),
      arrivalTime: legTimeKey(match.arrival_time),
    };
    const after = {
      legDate: legDateKey(leg.legDate),
      departureTime: legTimeKey(leg.departureTime),
      arrivalTime: legTimeKey(leg.arrivalTime),
    };
    if (before.legDate !== after.legDate || before.departureTime !== after.departureTime) {
      changes.push({
        legId: match.id,
        legCode: match.leg_code || null,
        origin: leg.origin,
        destination: leg.destination,
        before,
        after,
        assigned: Number(match.assignment_count || 0) > 0,
      });
    }
  }
  return changes;
}

/**
 * Merge incoming legs into the trip by identity/source instead of deleting the
 * whole set. Existing IDs survive whenever the same leg is still present, so
 * assignments, expenses, status and history remain attached. Only unassigned
 * scheduled/cancelled legs that were genuinely removed are deleted.
 */
async function applyTripLegs(tenantId: string, tripId: string, incomingLegs: any[]) {
  const parent = await queryOne<{ trip_number: string | null; no_of_pax: number | null; vehicle_type: string | null }>(
    'SELECT trip_number, no_of_pax, vehicle_type FROM trips WHERE id = $1 AND tenant_id = $2', [tripId, tenantId]
  );
  const parentNo = parent?.trip_number || `TRIP-${tripId.slice(0, 8)}`;
  const incoming = incomingLegs || [];
  const changes: TripLegChange[] = [];

  await transaction(async (client) => {
    const existingRes = await client.query(
      `SELECT tl.id, tl.leg_no, tl.leg_code, tl.src_id, tl.auto_key, tl.auto_sig, tl.origin, tl.destination,
              tl.leg_date, tl.departure_time, tl.arrival_time, tl.route_type, tl.status,
              (SELECT COUNT(*)::int FROM trip_leg_assignments a WHERE a.trip_leg_id = tl.id) AS assignment_count
         FROM trip_legs tl WHERE tl.trip_id = $1 ORDER BY tl.leg_no`,
      [tripId]
    );
    const existingLegs: any[] = Array.isArray(existingRes) ? existingRes : (existingRes.rows || []);
    const used = new Set<string>();

    // UNIQUE(trip_id, leg_no) is checked row-by-row. Move existing rows out
    // of the positive number space first, otherwise renumbering S1→S2 while
    // S2 still exists raises a 409 even though the final set would be valid.
    await client.query('UPDATE trip_legs SET leg_no = -leg_no WHERE trip_id = $1', [tripId]);

    // Codes are stable identifiers, not positions: matched legs keep their
    // existing code; new legs get the next free suffix, never a reused one.
    let nextCodeNo = existingLegs.reduce((max, leg) => {
      const suffix = String(leg.leg_code || '').match(/-S(\d+)$/i);
      return Math.max(max, suffix ? Number(suffix[1]) : Number(leg.leg_no || 0));
    }, 0) + 1;

    for (let i = 0; i < incoming.length; i++) {
      const leg = incoming[i] as any;
      const legVehicleType = leg.vehicleType ?? parent?.vehicle_type ?? null;
      const legPax = leg.paxPlanned ?? leg.passengerCount ?? parent?.no_of_pax ?? null;
      const legVehiclesRequired = leg.requiredVehicleCount ?? requiredVehiclesForPax(legPax, legVehicleType);
      const match = matchIncomingLeg(existingLegs, used, leg);
      if (match) {
        used.add(match.id);
        const before = {
          legDate: legDateKey(match.leg_date),
          departureTime: legTimeKey(match.departure_time),
          arrivalTime: legTimeKey((match as any).arrival_time),
        };
        const after = {
          legDate: legDateKey(leg.legDate),
          departureTime: legTimeKey(leg.departureTime),
          arrivalTime: legTimeKey(leg.arrivalTime),
        };
        if (before.legDate !== after.legDate || before.departureTime !== after.departureTime) {
          changes.push({
            legId: match.id,
            legCode: match.leg_code || null,
            origin: leg.origin,
            destination: leg.destination,
            before,
            after,
          });
        }
        const provided = leg.__provided || EMPTY_LEG_PROVIDED;
        const rawLeg = leg.__rawLeg || null;
        const reqs = normalizeVehicleRequirements(leg.vehicleRequirements ?? leg.vehicle_requirements);
        const clearingReqs = Boolean(provided.vehicleRequirements) && reqs.length === 0;
        const effVehicleType = reqs.length > 0
          ? reqs[0].vehicleType
          : clearingReqs
            ? (leg.vehicleType ?? null)
            : legVehicleType;
        const effVehiclesRequired = reqs.length > 0
          ? reqs.reduce((sum, r) => sum + r.count, 0)
          : clearingReqs
            ? (leg.requiredVehicleCount ?? null)
            : legVehiclesRequired;
        const stopsJson = JSON.stringify(normalizeStops(leg.stops));
        const reqsJson = reqs.length > 0 ? JSON.stringify(reqs) : null;
        const rawPickupNull = Boolean(rawLeg) && (
          (hasOwn(rawLeg, 'pickupAt') && rawLeg.pickupAt === null)
          || (hasOwn(rawLeg, 'pickup_at') && rawLeg.pickup_at === null)
        );
        const rawLandingNull = Boolean(rawLeg) && (
          (hasOwn(rawLeg, 'landingTime') && rawLeg.landingTime === null)
          || (hasOwn(rawLeg, 'landing_time') && rawLeg.landing_time === null)
        );
        const rawPickupExplicit = rawPickupNull
          || Boolean(rawLeg && (hasOwn(rawLeg, 'pickupAt') || hasOwn(rawLeg, 'pickup_at')));
        let pickupProvided = Boolean(provided.pickupAt) || leg.pickupAt !== undefined || leg.pickup_at !== undefined;
        const landingProvided = Boolean(provided.landingTime) || leg.landingTime !== undefined || leg.landing_time !== undefined;
        let pickupValue = rawPickupNull ? null : (leg.pickupAt ?? leg.pickup_at ?? null);
        const landingValue = rawLandingNull ? null : (leg.landingTime ?? leg.landing_time ?? null);
        // B32: when the leg date/time moved but the payload did not pass an
        // explicit pickup timestamp, recompute pickup_at from the new wall-clock
        // (applyLegTimestamps already aligned leg.pickupAt; null when no time).
        const legTimeChanged =
          before.legDate !== after.legDate || before.departureTime !== after.departureTime;
        if (legTimeChanged && !rawPickupExplicit) {
          pickupProvided = true;
          pickupValue = leg.pickupAt ?? null;
        }
        await client.query(
          `UPDATE trip_legs
              SET leg_no = $1, leg_code = COALESCE(leg_code, $2), origin = $3, destination = $4, leg_date = $5,
                  departure_time = $6, arrival_time = $7, overnight_flag = $8,
                  route_type = $9, notes = CASE WHEN $37 THEN $10 ELSE notes END,
                  status = CASE WHEN status = 'cancelled' THEN status ELSE COALESCE($11, status) END,
                  required_vehicle_count = COALESCE($12, required_vehicle_count),
                  vehicle_type = COALESCE($13, vehicle_type),
                  source = COALESCE($14, source), src_id = COALESCE($15, src_id),
                  auto_key = COALESCE($16, auto_key), auto_sig = COALESCE($17, auto_sig),
                  pax_planned = COALESCE($18, pax_planned),
                  pickup_at = CASE WHEN $38 THEN $19 ELSE pickup_at END,
                  landing_time = CASE WHEN $39 THEN $20 ELSE landing_time END,
                  updated_at = NOW(),
                  luggage = CASE WHEN $30 THEN $22 ELSE luggage END,
                  special_requests = CASE WHEN $31 THEN $23 ELSE special_requests END,
                  stops = CASE WHEN $32 THEN $24::jsonb ELSE stops END,
                  pickup_point = CASE WHEN $33 THEN $25 ELSE pickup_point END,
                  pickup_map_link = CASE WHEN $34 THEN $26 ELSE pickup_map_link END,
                  flight_terminal = CASE WHEN $35 THEN $27 ELSE flight_terminal END,
                  vehicle_requirements = CASE WHEN $36 THEN $28::jsonb ELSE vehicle_requirements END,
                  edited_manually = (edited_manually OR $29::boolean)
            WHERE id = $21 AND $40::uuid = id`,
          [i + 1, match.leg_code || `${parentNo}-S${i + 1}`, leg.origin, leg.destination, leg.legDate,
           leg.departureTime || null, leg.arrivalTime || null, leg.overnightFlag ?? false,
           leg.routeType || null, leg.notes ?? null,
           leg.status || null, effVehiclesRequired,
           effVehicleType, leg.source || null, leg.srcId || null,
           leg.autoKey || null, leg.autoSig || null, legPax,
           pickupValue, landingValue, match.id,
           leg.luggage ?? null,
           leg.specialRequests ?? null,
           stopsJson,
           leg.pickupPoint ?? null,
           leg.pickupMapLink ?? null,
           leg.flightTerminal ?? null,
           reqsJson,
           Boolean(leg.editedManually),
           Boolean(provided.luggage),
           Boolean(provided.specialRequests),
           Boolean(provided.stops),
           Boolean(provided.pickupPoint),
           Boolean(provided.pickupMapLink),
           Boolean(provided.flightTerminal),
           Boolean(provided.vehicleRequirements),
           Boolean(provided.notes),
           pickupProvided,
           landingProvided,
           match.id]
        );
        // D27: a time change asks the driver to confirm receipt again.
        if (before.legDate !== after.legDate || before.departureTime !== after.departureTime) {
          await client.query(
            `UPDATE trip_leg_assignments SET driver_received_at = NULL
              WHERE trip_leg_id = $1 AND tenant_id = $2 AND driver_received_at IS NOT NULL`,
            [match.id, tenantId]
          );
        }
      } else {
        const newLegCode = `${parentNo}-S${nextCodeNo++}`;
        const reqs = normalizeVehicleRequirements(leg.vehicleRequirements ?? leg.vehicle_requirements);
        const effVehicleType = reqs.length > 0 ? reqs[0].vehicleType : legVehicleType;
        const effVehiclesRequired = reqs.length > 0
          ? reqs.reduce((sum, r) => sum + r.count, 0)
          : legVehiclesRequired;
        await client.query(
          `INSERT INTO trip_legs (id, tenant_id, trip_id, leg_no, leg_code, origin, destination,
            leg_date, departure_time, arrival_time, overnight_flag, route_type, notes,
            status, required_vehicle_count, vehicle_type, source, src_id, auto_key, auto_sig, pax_planned,
            pickup_at, landing_time, luggage, special_requests, stops, pickup_point, pickup_map_link,
            flight_terminal, vehicle_requirements, edited_manually)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                   $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
                   $24, $25, $26, $27, $28, $29, $30, $31)`,
          [uuid(), tenantId, tripId, i + 1, newLegCode, leg.origin, leg.destination,
           leg.legDate, leg.departureTime || null, leg.arrivalTime || null,
           leg.overnightFlag ?? false, (leg.routeType || null) as any, leg.notes || null,
           leg.status || 'scheduled', effVehiclesRequired,
           effVehicleType, leg.source || 'manual',
           leg.srcId || null, leg.autoKey || null, leg.autoSig || null, legPax,
           leg.pickupAt || null, leg.landingTime || null,
           leg.luggage ?? null, leg.specialRequests ?? null,
           JSON.stringify(normalizeStops(leg.stops)),
           leg.pickupPoint ?? null, leg.pickupMapLink ?? null, leg.flightTerminal ?? null,
           reqs.length > 0 ? JSON.stringify(reqs) : null, Boolean(leg.editedManually)]
        );
      }
    }

    // Delete only genuinely removed, unassigned open legs. Never silently
    // destroy dispatch work or execution history.
    for (const oldLeg of existingLegs) {
      if (used.has(oldLeg.id)) continue;
      if (Number(oldLeg.assignment_count || 0) > 0 || !['scheduled', 'cancelled'].includes(oldLeg.status)) {
        throw new ConflictError(
          `Cannot remove leg ${oldLeg.leg_no} because it has assignments or execution history`
        );
      }
      await client.query('DELETE FROM trip_legs WHERE id = $1', [oldLeg.id]);
    }

    // B32: keep trips.scheduled_date/scheduled_start_time in step with the
    // earliest non-cancelled leg after the leg changes are applied.
    await client.query(
      `UPDATE trips t
          SET scheduled_date = sub.leg_date,
              scheduled_start_time = sub.departure_time,
              updated_at = NOW()
         FROM (SELECT $1::uuid AS trip_id) target
         LEFT JOIN LATERAL (
           SELECT l.leg_date, l.departure_time
             FROM trip_legs l
            WHERE l.trip_id = target.trip_id AND l.tenant_id = $2
              AND l.status <> 'cancelled'
            ORDER BY l.leg_date ASC, l.departure_time ASC NULLS LAST, l.leg_no ASC
            LIMIT 1
         ) sub ON true
        WHERE t.id = target.trip_id
          AND t.tenant_id = $2
          AND sub.leg_date IS NOT NULL
          AND (t.scheduled_date IS DISTINCT FROM sub.leg_date
               OR t.scheduled_start_time IS DISTINCT FROM sub.departure_time)`,
      [tripId, tenantId],
    );
  });
  await syncTripRollup(tenantId, tripId);
  return { changes };
}

/** Notify drivers assigned to legs whose pickup date/time moved after a flight change. */
async function notifyLegScheduleChanges(tenantId: string, tripId: string, changes: TripLegChange[]) {
  if (changes.length === 0) return;
  const byLeg = new Map(changes.map((change) => [change.legId, change]));
  const assignments = await query<{ trip_leg_id: string; driver_id: string }>(
    `SELECT DISTINCT a.trip_leg_id, a.driver_id
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
      WHERE tl.trip_id = $1 AND tl.tenant_id = $2 AND a.driver_id IS NOT NULL`,
    [tripId, tenantId]
  );
  for (const assignment of assignments || []) {
    const change = byLeg.get(assignment.trip_leg_id);
    if (!change) continue;
    const from = `${change.before.legDate} ${change.before.departureTime || '—'}`;
    const to = `${change.after.legDate} ${change.after.departureTime || '—'}`;
    await createNotification({
      tenantId,
      userId: assignment.driver_id,
      type: 'trip_schedule_changed',
      title: `Pickup time changed: ${change.legCode || change.legId.slice(0, 8)}`,
      message: `Flight time changed. ${change.origin} → ${change.destination}: pickup moved from ${from} to ${to}.`,
      data: {
        legId: change.legId,
        legCode: change.legCode,
        tripId,
        previousDate: change.before.legDate,
        previousDepartureTime: change.before.departureTime,
        legDate: change.after.legDate,
        departureTime: change.after.departureTime,
      },
      resource: 'trip_leg',
      resourceId: change.legId,
    });
  }
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tripId,
    reason: 'legs_rescheduled',
    changes: changes.map((change) => ({
      legId: change.legId,
      legCode: change.legCode,
      legDate: change.after.legDate,
      departureTime: change.after.departureTime,
    })),
  });
}

/**
 * D23: after a trip save moved leg schedules, refresh each changed leg's work
 * order and send the automatic "time changed" message to the agent + drivers.
 * Best-effort: a messaging failure must never fail the trip update.
 */
async function notifyLegDocumentScheduleChanges(
  tenantId: string,
  legIds: string[],
  actorId: string | null,
): Promise<void> {
  for (const legId of Array.from(new Set(legIds))) {
    try {
      // B37: fire-and-forget after the trip save committed so updateTrip
      // returns without waiting for SMTP/WhatsApp delivery.
      const pending = notifyLegEvent(tenantId, { legId, eventType: 'time_changed', actorId });
      Promise.resolve(pending).catch((err) => {
        logger.warn({ err, tenantId, legId }, 'Failed to send leg time-changed message');
      });
    } catch (err) {
      logger.warn({ err, tenantId, legId }, 'Failed to send leg time-changed message');
    }
  }
}

export async function updateTrip(
  tenantId: string,
  tripId: string,
  input: UpdateTripInput,
  actor?: { userId?: string | null; roles?: string[] }
) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status, vehicle_type, flights, hotels, updated_at, updated_by, program_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);
  if (existing.status === 'completed' || existing.status === 'cancelled') {
    throw new ConflictError(`Cannot edit a ${existing.status} trip`);
  }

  // D16: optimistic concurrency — refuse a stale save and name who changed it.
  const expectedUpdatedAt = (input as any).expectedUpdatedAt;
  delete (input as any).expectedUpdatedAt;
  if ((input as any).program_status !== undefined && (input as any).programStatus === undefined) {
    (input as any).programStatus = (input as any).program_status;
  }
  delete (input as any).program_status;
  if (expectedUpdatedAt && existing.updated_at) {
    const expectedMs = new Date(expectedUpdatedAt).getTime();
    const actualMs = new Date(existing.updated_at).getTime();
    if (Number.isFinite(expectedMs) && Number.isFinite(actualMs) && Math.abs(actualMs - expectedMs) > 1000) {
      let changedBy: string | null = null;
      if (existing.updated_by) {
        const user = await queryOne<{ name: string | null }>(
          'SELECT name FROM users WHERE id = $1 AND tenant_id = $2',
          [existing.updated_by, tenantId],
        );
        changedBy = user?.name || null;
      }
      throw new ConflictError(
        `This trip was changed by ${changedBy || 'another user'} at ${new Date(existing.updated_at).toISOString()}. Reload the trip before saving.`,
      );
    }
  }

  // Prevent reassignment to a non-ready bus
  const newBusId = (input as any).busId;
  if (newBusId !== undefined && newBusId !== null) {
    if (newBusId) {
      const bus = await queryOne('SELECT id FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true', [newBusId, tenantId]);
      if (!bus) throw new NotFoundError('Bus not found');
      logger.debug({ busId: newBusId, tenantId, tripId }, 'Checking bus readiness before trip update');
      await checkBusReadiness(newBusId, tenantId);
    }
  }

  // Handle agent linkage: if agentId provided, validate and set display cache
  const agentIdInput = (input as any).agentId;
  if (agentIdInput !== undefined) {
    if (agentIdInput) {
      const resolved = await resolveAgent(tenantId, agentIdInput);
      await query(
        `UPDATE trips SET agent_id = $1, agent = $2, updated_at = NOW() WHERE id = $3 AND tenant_id = $4 AND deleted_at IS NULL`,
        [resolved.id, resolved.displayName, tripId, tenantId]
      );
      if ((input as any).agent !== undefined) delete (input as any).agent;
    } else if (agentIdInput === null || agentIdInput === '') {
      await query(
        `UPDATE trips SET agent_id = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
        [tripId, tenantId]
      );
    }
    delete (input as any).agentId;
  }

  const fieldMap: Record<string, string> = {
    busId: 'bus_id',
    tripType: 'trip_type', scheduledDate: 'scheduled_date',
    scheduledStartTime: 'scheduled_start_time', scheduledEndTime: 'scheduled_end_time',
    notes: 'notes', driverId: 'driver_id',
    tripTitle: 'trip_title', vehicleType: 'vehicle_type',
    vehicleCount: 'vehicle_count',
    groupLeader: 'group_leader', groupLeaderNo: 'group_leader_no',
    nationality: 'nationality', agent: 'agent', groupNo: 'group_no',
    noOfPax: 'no_of_pax', sellingPrice: 'selling_price',
    nusukInfo: 'nusuk_info', groups: 'groups',
  };
  const fields: string[] = [];
  const params: any[] = [];
  let idx = 1;
  for (const [key, col] of Object.entries(fieldMap)) {
    if ((input as any)[key] !== undefined) {
      fields.push(`${col} = $${idx++}`);
      const val = (input as any)[key];
      if (col === 'nusuk_info' || col === 'groups') params.push(val ? JSON.stringify(val) : null);
      else params.push(val);
    }
  }
  if (input.flights !== undefined) {
    fields.push(`flights = $${idx++}`);
    params.push(input.flights ? JSON.stringify(input.flights) : null);
  }
  if (input.hotels !== undefined) {
    fields.push(`hotels = $${idx++}`);
    params.push(input.hotels ? JSON.stringify(input.hotels) : null);
  }

  // D5 — whenever flights/hotels change, the API recalculates the derived
  // legs itself (same shared generator + tenant buffers as the web form).
  // Clients may also send `legs`; recalculating on top keeps them consistent
  // and still preserves manual legs, assignments and leg history.
  const flightsChanged = input.flights !== undefined || input.hotels !== undefined;
  let scheduleConflicts: ScheduleConflict[] = [];
  // D23: legs whose date/departure changed in applyTripLegs; messaged after all writes.
  const rescheduledLegIds: string[] = [];
  // D16/FIX 7: program status is never written directly here — it goes through
  // the gated setProgramStatus() after the normal trip + leg updates succeed.
  const requestedProgramStatus = (input as any).programStatus as ProgramStatusInput['targetStatus'] | undefined;
  if (input.legs !== undefined || flightsChanged) {
    let legsToApply: any[] = input.legs || [];
    let recalculated = false;

    if (flightsChanged) {
      const currentLegs = input.legs !== undefined
        ? input.legs
        : await query<any>(
            `SELECT id, leg_no, leg_code, origin, destination, leg_date, departure_time, arrival_time,
                    overnight_flag, route_type, notes, status, vehicle_type, required_vehicle_count,
                    pax_planned, source, src_id, auto_key, auto_sig, pickup_at, landing_time
               FROM trip_legs WHERE trip_id = $1 AND tenant_id = $2 ORDER BY leg_no`,
            [tripId, tenantId]
          );
      const effectiveFlights = input.flights !== undefined ? input.flights : parseJsonArray((existing as any).flights);
      const effectiveHotels = input.hotels !== undefined ? input.hotels : parseJsonArray((existing as any).hotels);
      legsToApply = await recalcTripAutoLegs(tenantId, {
        vehicleType: (input as any).vehicleType ?? existing.vehicle_type ?? null,
        flights: effectiveFlights,
        hotels: effectiveHotels,
        currentLegs,
      });
      recalculated = true;
    } else if (input.legs !== undefined) {
      // No flight/hotel change, but keep pickup_at aligned with any leg time edits.
      const settings = await getTripSettings(tenantId);
      legsToApply = applyLegTimestamps(
        toLegDrafts(input.legs),
        (existing as any).flights,
        settings?.timezone || 'Asia/Riyadh',
      );
    }

    // B17(1): never move a leg (especially an assigned one) silently. The
    // client must review the exact before/after times and resubmit with
    // `confirmLegTimeChanges: true` before any row is written.
    const timeChanges = await previewTripLegTimeChanges(tenantId, tripId, legsToApply);
    if (timeChanges.length > 0 && !(input as any).confirmLegTimeChanges) {
      throw new CodedError(
        'LEG_TIME_CHANGES_CONFIRMATION_REQUIRED',
        409,
        'Leg pickup times will change. Review the new times and confirm before saving.',
        undefined,
        { changes: timeChanges },
      );
    }

    attachProvidedDetailFlags(legsToApply, Array.isArray(input.legs) ? input.legs : null);
    const applied = await applyTripLegs(tenantId, tripId, legsToApply);
    for (const change of applied.changes) rescheduledLegIds.push(change.legId);
    if (recalculated) {
      await notifyLegScheduleChanges(tenantId, tripId, applied.changes);
      if (applied.changes.length > 0) {
        await createAuditLog({
          tenantId,
          actorId: actor?.userId ?? '',
          action: 'trip.flights_rescheduled',
          resource: 'trip',
          resourceId: tripId,
          oldValue: {
            legs: applied.changes.map((c) => ({
              legId: c.legId, legCode: c.legCode,
              legDate: c.before.legDate, departureTime: c.before.departureTime,
            })),
          },
          newValue: {
            legs: applied.changes.map((c) => ({
              legId: c.legId, legCode: c.legCode,
              legDate: c.after.legDate, departureTime: c.after.departureTime,
            })),
          },
          ipAddress: null,
          userAgent: null,
        });
        // D5: warn when a recalculated pickup now overlaps another leg of the
        // same bus or driver. Warnings are returned, never blocking the save.
        scheduleConflicts = await findScheduleConflictsForLegChanges(
          tenantId,
          applied.changes.map((change) => ({
            legId: change.legId,
            legDate: change.after.legDate,
            departureTime: change.after.departureTime,
            arrivalTime: change.after.arrivalTime,
            origin: change.origin,
            destination: change.destination,
          })),
        );
      }
    }
  }

  if (fields.length > 0 || actor?.userId) {
    if (actor?.userId) {
      fields.push(`updated_by = $${idx++}`);
      params.push(actor.userId);
    }
    fields.push('updated_at = NOW()');
    params.push(tripId, tenantId);
    await query(`UPDATE trips SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1} AND deleted_at IS NULL`, params);
  }

  // B32: legs applied above already synced the cached start from the earliest
  // non-cancelled leg. Re-assert it here so a client-supplied scheduledDate /
  // scheduledStartTime (e.g. derived from a cancelled first leg) cannot
  // overwrite the true earliest-leg values.
  if (input.legs !== undefined || flightsChanged) {
    await syncTripScheduleFromEarliestLeg(tenantId, tripId);
  }

  // Keep pax/type/count changes in step across the trip and its auto legs.
  if (input.noOfPax !== undefined || input.vehicleType !== undefined || input.vehicleCount !== undefined) {
    await syncVehicleRequirementsForTrip(tenantId, tripId, input.vehicleCount ?? null);
  }

  // B2: report the draft-invoice outcome so the user is not left with a stale
  // invoice (or an issued invoice that now needs a credit note) silently.
  let invoiceSync: TripInvoiceSyncResult | undefined;
  if ((input as any).sellingPrice !== undefined) {
    try {
      invoiceSync = await refreshDraftInvoiceForTrip(tenantId, tripId);
    } catch (err) {
      logger.warn({ err, tripId }, 'Failed to refresh draft invoice after trip update');
      invoiceSync = { status: 'failed' };
    }
  }

  // FIX 7: route program status through the gated transition (transitions,
  // confirm validation, audit + realtime). No-op when unchanged.
  let updatedTrip: any;
  if (requestedProgramStatus) {
    const currentProgramStatus = (existing as any).program_status || 'draft';
    if (requestedProgramStatus !== currentProgramStatus) {
      updatedTrip = await setProgramStatus(
        tenantId,
        tripId,
        { targetStatus: requestedProgramStatus },
        actor?.userId ? { userId: actor.userId, roles: actor.roles || [] } : undefined,
      );
    }
  }
  if (!updatedTrip) updatedTrip = await getTripById(tenantId, tripId);
  // All trip + leg writes are committed; now issue versioned work orders and
  // automatic messages for any leg whose schedule changed (best-effort).
  await notifyLegDocumentScheduleChanges(tenantId, rescheduledLegIds, actor?.userId ?? null);
  // `invoiceSync` stays undefined (and is omitted from JSON) when the price was
  // not part of this edit; the type always exposes it for API consumers.
  const withInvoiceSync = { ...updatedTrip, invoiceSync };
  return scheduleConflicts.length > 0 ? { ...withInvoiceSync, scheduleWarnings: scheduleConflicts } : withInvoiceSync;
}

export async function cancelTrip(
  tenantId: string,
  tripId: string,
  input: CancelTripInput,
  actor?: { userId?: string | null },
) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);
  if (existing.status === 'completed') throw new ConflictError('Cannot cancel a completed trip');

  await query(
    `UPDATE trips SET status = 'cancelled', rejection_reason = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
    [input.rejectionReason, tripId, tenantId]
  );
  const cancelled = await getTripById(tenantId, tripId);
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, status: cancelled.status, rejectionReason: input.rejectionReason,
  });
  // D23: every open leg of the cancelled trip sends the automatic cancellation
  // message (with that leg's current work order version attached).
  const cancelledLegs: any[] = Array.isArray((cancelled as any)?.legs) ? (cancelled as any).legs : [];
  const cancelledLegIds: string[] = cancelledLegs
    .filter((leg: any) => leg && leg.id && leg.status !== 'completed' && leg.status !== 'cancelled')
    .map((leg: any) => String(leg.id));
  for (const legId of Array.from(new Set(cancelledLegIds))) {
    try {
      // B37: D23 cancellation messages are dispatched detached after commit.
      const pending = notifyLegEvent(tenantId, { legId, eventType: 'leg_cancelled', actorId: actor?.userId ?? null });
      Promise.resolve(pending).catch((err) => {
        logger.warn({ err, tenantId, legId }, 'Failed to send leg cancelled message');
      });
    } catch (err) {
      logger.warn({ err, tenantId, legId }, 'Failed to send leg cancelled message');
    }
  }
  return cancelled;
}

// ─── Status Transitions ───

export async function startTrip(tenantId: string, tripId: string) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);
  if (existing.status !== 'scheduled') throw new ConflictError(`Cannot start trip with status "${existing.status}"`);

  await query(
    `UPDATE trips SET status = 'en_route', actual_start_time = NOW(), updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
    [tripId, tenantId]
  );
  const started = await getTripById(tenantId, tripId);
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, status: started.status, actualStartTime: started.actualStartTime,
  });
  return started;
}

export async function completeTrip(tenantId: string, tripId: string) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);
  if (existing.status !== 'en_route') throw new ConflictError(`Cannot complete trip with status "${existing.status}"`);

  // A trip follows its legs: it can only be completed when every leg is
  // completed or cancelled, and at least one leg actually ran.
  const counts = await query<{ total: number; completed: number; cancelled: number }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
       FROM trip_legs
      WHERE trip_id = $1 AND tenant_id = $2`,
    [tripId, tenantId],
  );
  const countRow = counts?.[0];
  const total = Number(countRow?.total || 0);
  const completedLegs = Number(countRow?.completed || 0);
  const cancelledLegs = Number(countRow?.cancelled || 0);
  const openLegs = total - completedLegs - cancelledLegs;
  if (total > 0 && (openLegs > 0 || completedLegs === 0)) {
    throw new ConflictError(
      `Cannot complete this trip: ${openLegs} leg(s) are still open. Complete or cancel every leg first.`,
    );
  }

  await query(
    `UPDATE trips SET status = 'completed', actual_end_time = NOW(), updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
    [tripId, tenantId]
  );

  const completed = await getTripById(tenantId, tripId);
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, status: completed.status, actualEndTime: completed.actualEndTime,
  });
  return completed;
}

/** Close a trip: locks it after all checklist items pass. */
export async function closeTrip(tenantId: string, tripId: string, actorId: string) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId],
  );
  if (!existing) throw new NotFoundError('Trip not found');
  if (existing.closing_status === 'closed') throw new ConflictError('Trip is already closed');

  // All legs must be completed or cancelled, and every completed leg needs its
  // actual passenger count (the driver enters it before "picked up").
  const counts = await queryOne<{ total: number; completed: number; cancelled: number; missing_pax: number }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            COUNT(*) FILTER (WHERE status = 'completed' AND pax_actual IS NULL)::int AS missing_pax
       FROM trip_legs
      WHERE trip_id = $1 AND tenant_id = $2`,
    [tripId, tenantId],
  );
  const countRow = counts;
  const total = Number(countRow?.total || 0);
  const completedLegs = Number(countRow?.completed || 0);
  const cancelledLegs = Number(countRow?.cancelled || 0);
  const openLegs = total - completedLegs - cancelledLegs;
  if (total > 0 && openLegs > 0) {
    throw new ConflictError(`Cannot close trip: ${openLegs} leg(s) are not completed or cancelled.`);
  }
  const missingPax = Number(countRow?.missing_pax || 0);
  if (missingPax > 0) {
    throw new ConflictError(`Cannot close trip: actual pax is missing on ${missingPax} completed leg(s).`);
  }

  // No pending expenses.
  const pendingExp = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM expenses WHERE trip_id = $1 AND tenant_id = $2 AND status = 'pending'`,
    [tripId, tenantId],
  );
  if (Number(pendingExp?.cnt || 0) > 0) {
    throw new ConflictError('Cannot close trip: pending expenses must be approved or rejected first.');
  }

  // Invoice must be issued.
  const invCount = await queryOne<{ cnt: number }>(
    `SELECT COUNT(DISTINCT i.id)::int AS cnt
       FROM invoices i
       JOIN invoice_line_items li ON li.invoice_id = i.id
      WHERE i.tenant_id = $1 AND li.trip_id = $2 AND i.status = 'issued'`,
    [tenantId, tripId],
  );
  if (Number(invCount?.cnt || 0) === 0) {
    throw new ConflictError('Cannot close trip: no issued invoice found for this trip.');
  }

  // Driver allowances must exist for every completed leg that had a driver.
  const missingAllowances = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
       FROM trip_legs tl
      WHERE tl.trip_id = $1 AND tl.tenant_id = $2 AND tl.status = 'completed'
        AND EXISTS (
          SELECT 1 FROM trip_leg_assignments a
           WHERE a.trip_leg_id = tl.id AND a.driver_id IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM driver_allowances da
           WHERE da.leg_id = tl.id AND da.tenant_id = $2
        )`,
    [tripId, tenantId],
  );
  if (Number(missingAllowances?.cnt || 0) > 0) {
    throw new ConflictError('Cannot close trip: driver allowances have not been created for every completed leg.');
  }

  await query(
    `UPDATE trips SET closing_status = 'closed', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
    [tripId, tenantId],
  );

  await createAuditLog({
    tenantId,
    actorId,
    action: 'trip.close',
    resource: 'trip',
    resourceId: tripId,
    oldValue: { closing_status: 'open' },
    newValue: { closing_status: 'closed' },
    ipAddress: null,
    userAgent: null,
  });

  return getTripById(tenantId, tripId);
}

/** Reopen a closed trip (finance/manager role only) with an audited reason. */
export async function reopenTrip(tenantId: string, tripId: string, actorId: string, reason: string) {
  if (!reason || reason.trim().length < 3) {
    throw new CodedError('REOPEN_REASON_REQUIRED', 422, 'Enter a reason for reopening the trip.');
  }
  const existing = await queryOne<TripRow>(
    'SELECT id, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId],
  );
  if (!existing) throw new NotFoundError('Trip not found');
  if (existing.closing_status === 'open') throw new ConflictError('Trip is not closed');

  await query(
    `UPDATE trips SET closing_status = 'open', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
    [tripId, tenantId],
  );

  await createAuditLog({
    tenantId,
    actorId,
    action: 'trip.reopen',
    resource: 'trip',
    resourceId: tripId,
    oldValue: { closing_status: 'closed' },
    newValue: { closing_status: 'open', reason: reason.trim() },
    ipAddress: null,
    userAgent: null,
  });

  return getTripById(tenantId, tripId);
}

export async function delayTrip(tenantId: string, tripId: string, input: DelayTripInput) {
  const existing = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);
  if (!['scheduled', 'en_route'].includes(existing.status)) {
    throw new ConflictError(`Cannot delay trip with status "${existing.status}"`);
  }

  await query(
    `UPDATE trips SET status = 'delayed', delay_minutes = $1, delay_reason = $2, updated_at = NOW() WHERE id = $3 AND tenant_id = $4`,
    [input.delayMinutes, input.delayReason, tripId, tenantId]
  );
  sendTripDelayAlerts(tenantId, tripId, input.delayMinutes, input.delayReason).catch(() => {});
  const delayed = await getTripById(tenantId, tripId);
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, status: delayed.status,
    delayMinutes: input.delayMinutes, delayReason: input.delayReason,
  });
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_DELAYED, {
    tenantId, tripId, status: delayed.status,
    delayMinutes: input.delayMinutes, delayReason: input.delayReason,
  });
  return delayed;
}

// ─── Vehicle suggestion ───

/** Suggest vehicles that can seat the given passenger count and are available
 * on the given date/time window.
 *
 * B12 fixes:
 *  - The SQL had an unused `$1` parameter, so PostgreSQL failed with
 *    "could not determine data type of parameter $1" (500).
 *  - Only active buses (not maintenance/out-of-service) without open
 *    maintenance tasks are eligible.
 *  - One conflict query checks all candidate buses instead of one per bus.
 *  - Combined capacity is considered: two 45-seat buses can cover 50 pax.
 *  - `suggestedSet` is the smallest set covering the pax, and a clear
 *    `message` explains when no free bus / not enough combined seats exist.
 */
export async function suggestVehicles(
  tenantId: string,
  input: {
    pax: number;
    vehicleType?: string | null;
    legDate: string;
    departureTime?: string | null;
    arrivalTime?: string | null;
    excludeLegId?: string | null;
  }
) {
  const pax = Math.max(0, Number(input.pax) || 0);

  // Preferred type narrows the search; otherwise search the configured fleet types.
  const preferredType = input.vehicleType && input.vehicleType.trim() ? input.vehicleType.trim() : null;
  const candidateTypes = preferredType ? [preferredType] : Object.keys(DEFAULT_SEAT_CAPACITY);

  if (candidateTypes.length === 0) {
    return {
      pax,
      enoughCapacity: false,
      totalSeats: 0,
      suggestedVehicles: [],
      suggestedSet: [],
      best: null,
      message: 'No vehicle types configured',
    };
  }

  // B16: free buses + their same-day conflicting assignments in one query
  // (previously two sequential round-trips). Type matching is case-insensitive.
  const buses = await query<any>(
    `SELECT b.id, b.plate_number, b.make, b.model, b.vehicle_type, b.capacity_seated, b.status,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', tl.id,
                'leg_code', tl.leg_code,
                'departure_time', tl.departure_time,
                'arrival_time', tl.arrival_time
              ))
                FROM trip_leg_assignments a
                JOIN trip_legs tl ON tl.id = a.trip_leg_id
               WHERE a.bus_id = b.id
                 AND a.tenant_id = $1
                 AND tl.tenant_id = $1
                 AND tl.leg_date = $3
                 AND tl.status NOT IN ('completed', 'cancelled')
                 AND ($4::uuid IS NULL OR tl.id <> $4)
                 AND tl.departure_time IS NOT NULL
                 AND tl.arrival_time IS NOT NULL
            ), '[]'::json) AS conflicts
       FROM buses b
      WHERE b.tenant_id = $1
        AND b.is_active = true
        AND b.status = 'active'
        AND LOWER(b.vehicle_type) = ANY($2::text[])
        AND NOT EXISTS (
          SELECT 1 FROM maintenance_tasks mt
           WHERE mt.bus_id = b.id
             AND mt.tenant_id = $1
             AND mt.status IN ('scheduled', 'in_progress')
             AND mt.deleted_at IS NULL
        )
      ORDER BY b.capacity_seated ASC`,
    [tenantId, candidateTypes.map((t) => t.toLowerCase()), input.legDate, input.excludeLegId || null]
  );

  const availableBuses: any[] = [];
  for (const bus of buses) {
    const cap = Number(bus.capacity_seated || DEFAULT_SEAT_CAPACITY[bus.vehicle_type] || 0);
    const conflicts: any[] = Array.isArray(bus.conflicts) ? bus.conflicts : [];
    let conflict = false;
    if (input.departureTime && input.arrivalTime && conflicts.length > 0) {
      const newStart = toMinutes(input.departureTime);
      const newEnd = toMinutes(input.arrivalTime);
      for (const c of conflicts) {
        const cStart = toMinutes(c.departure_time);
        const cEnd = toMinutes(c.arrival_time);
        if (newStart < cEnd && cStart < newEnd) {
          conflict = true;
          break;
        }
      }
    }

    if (!conflict) {
      availableBuses.push({
        id: bus.id,
        plateNumber: bus.plate_number,
        make: bus.make,
        model: bus.model,
        vehicleType: bus.vehicle_type,
        capacitySeated: cap,
        seats: cap,
        surplus: cap - pax,
      });
    }
  }

  availableBuses.sort((a: any, b: any) => a.surplus - b.surplus);

  const totalSeats = availableBuses.reduce((sum, b) => sum + Number(b.seats || 0), 0);
  const enoughCapacity = availableBuses.length > 0 && totalSeats >= pax;

  // Closest single bus that fits all passengers.
  const fittingBuses = availableBuses
    .filter((b) => Number(b.seats || 0) >= pax)
    .sort((a, b) => a.surplus - b.surplus || String(a.plateNumber).localeCompare(String(b.plateNumber)));
  const best = fittingBuses[0] || null;

  // Smallest set covering all passengers: closest single fit if one exists,
  // otherwise take the largest buses until combined seats reach pax.
  let suggestedSet: any[] = [];
  if (enoughCapacity) {
    if (best) {
      suggestedSet = [best];
    } else if (pax <= 0) {
      suggestedSet = [availableBuses[0]];
    } else {
      const byLargest = [...availableBuses].sort(
        (a, b) => b.seats - a.seats || String(a.plateNumber).localeCompare(String(b.plateNumber)),
      );
      let covered = 0;
      for (const bus of byLargest) {
        suggestedSet.push(bus);
        covered += Number(bus.seats || 0);
        if (covered >= pax) break;
      }
    }
  }

  let message: string | null = null;
  if (availableBuses.length === 0) {
    message = preferredType
      ? `No free ${preferredType} is available for this leg on ${input.legDate}`
      : `No free vehicle is available for this leg on ${input.legDate}`;
  } else if (!enoughCapacity) {
    message = `Insufficient combined capacity: ${totalSeats} seats across ${availableBuses.length} free vehicle(s) for ${pax} passengers`;
  }

  return {
    pax,
    enoughCapacity,
    totalSeats,
    suggestedVehicles: availableBuses,
    suggestedSet,
    best,
    message,
  };
}

function toMinutes(t: string | null): number {
  if (!t) return 0;
  const [h, m] = String(t).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// ─── Program Status Transitions ───

/** Allowed program status transitions. */
const PROGRAM_TRANSITIONS: Record<string, string[]> = {
  // Confirming a programme straight from draft is allowed; the confirm check
  // still gates it. quoted → confirmed remains supported.
  draft: ['quoted', 'confirmed', 'cancelled'],
  quoted: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['closed'],
  closed: [],
  cancelled: [],
};

/** Transition a trip's program_status with server-enforced gates and audit. */
export async function setProgramStatus(
  tenantId: string,
  tripId: string,
  input: ProgramStatusInput,
  actor?: StatusActor
) {
  const existing = await queryOne<{ id: string; program_status: string; trip_number: string | null; closing_status: string | null }>(
    'SELECT id, program_status, trip_number, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);

  const allowed = PROGRAM_TRANSITIONS[existing.program_status];
  if (!allowed || !allowed.includes(input.targetStatus)) {
    throw new CodedError(
      'INVALID_PROGRAM_TRANSITION',
      409,
      `Cannot move program status from "${existing.program_status}" to "${input.targetStatus}"`,
    );
  }

  if (input.targetStatus === 'confirmed') {
    await assertTripCanBeConfirmed(tenantId, tripId);
  }

  await query(
    `UPDATE trips SET program_status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
    [input.targetStatus, tripId, tenantId]
  );

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'trip.program_status_changed',
      resource: 'trip',
      resourceId: tripId,
      oldValue: { program_status: existing.program_status },
      newValue: { program_status: input.targetStatus, reason: input.reason || null },
      ipAddress: null,
      userAgent: null,
    });
  }

  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, programStatus: input.targetStatus,
    tripNumber: existing.trip_number, reason: input.reason || null,
  });

  return getTripById(tenantId, tripId);
}

// ─── Trip Pricing ───

interface PreviewLegInput {
  origin: string;
  destination: string;
  legDate?: string | null;
  routeType?: string | null;
  vehicleType?: string | null;
  requiredVehicleCount?: number | null;
  paxPlanned?: number | null;
}

interface PlaceHotelInput {
  hotel?: string | null;
  name?: string | null;
  city?: string | null;
}

/**
 * Price draft legs without saving anything. Used by New Trip / Edit Trip to
 * suggest the price: each leg's rate card (season resolved from its date, agent
 * override honoured) × the leg's required vehicles.
 *
 * B6: hotel names in `origin`/`destination` are resolved to their city via the
 * trip's `hotels` list before matching rate cards; "transfer" legs are priced
 * with the intercity rate card.
 */
export async function previewTripPrice(
  tenantId: string,
  input: {
    legs: PreviewLegInput[];
    hotels?: PlaceHotelInput[] | null;
    vehicleType?: string | null;
    vehicleCount?: number | null;
    agentId?: string | null;
  },
) {
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  const priceIncludesVat = settings.priceIncludesVat ?? false;

  let subtotal = 0;
  let pricedLegCount = 0;
  const legPrices: any[] = [];
  const hotels = input.hotels || [];

  for (const leg of input.legs) {
    const vehicleType = leg.vehicleType || input.vehicleType || null;
    const vehicleCount = leg.requiredVehicleCount
      ?? input.vehicleCount
      ?? requiredVehiclesForPax(leg.paxPlanned ?? null, vehicleType)
      ?? 1;
    const rawRouteType = leg.routeType || routeTypeForLeg(leg.origin, leg.destination);
    const legType = pricingLegType(rawRouteType);
    const fromCity = resolvePlaceCity(leg.origin, hotels);
    const toCity = resolvePlaceCity(leg.destination, hotels);
    const rateCard = vehicleType
      ? await rateCardService.findRateCard(tenantId, {
          legType,
          fromCity,
          toCity,
          vehicleType,
          date: leg.legDate || null,
          agentId: input.agentId || null,
        })
      : null;

    const lineTotal = rateCard ? Math.round(rateCard.pricePerVehicle * vehicleCount * 100) / 100 : null;
    if (lineTotal != null) {
      subtotal += lineTotal;
      pricedLegCount++;
    }
    legPrices.push({
      origin: leg.origin,
      destination: leg.destination,
      fromCity,
      toCity,
      legDate: leg.legDate || null,
      routeType: rawRouteType,
      legType,
      vehicleType,
      vehicleCount,
      pricePerVehicle: rateCard?.pricePerVehicle ?? null,
      seasonId: rateCard?.seasonId ?? null,
      lineTotal,
      priced: rateCard != null,
      message: rateCard
        ? null
        : !vehicleType
          ? 'Vehicle type is required to price this leg'
          : `No active rate card for ${legType} ${fromCity} → ${toCity} (${vehicleType})`,
    });
  }

  // Rate-card prices follow the company VAT basis: when "Selling prices
  // include VAT" is on they are gross, otherwise VAT is added on top (B19).
  const enteredPrice = round2(subtotal);
  const split = splitVat(enteredPrice, vatRate, priceIncludesVat);
  return {
    subtotal: split.net,
    vatAmount: split.vat,
    total: split.total,
    /** Value to put in the trip selling-price field (entered VAT basis). */
    suggestedPrice: enteredPrice,
    vatRate,
    priceIncludesVat,
    unpriced: pricedLegCount !== input.legs.length,
    pricedLegCount,
    legCount: input.legs.length,
    legs: legPrices,
  };
}

/** Calculate trip price from legs using rate cards.
 * Returns the total price with per-leg breakdown.
 * Marks trip as unpriced if any leg has no matching rate card. */
export async function calculateTripPrice(tenantId: string, tripId: string) {
  const trip = await queryOne<{ id: string; no_of_pax: number | null; vehicle_type: string | null; vehicles_required: number | null; agent_id: string | null; hotels?: unknown }>(
    'SELECT id, no_of_pax, vehicle_type, vehicles_required, agent_id, hotels FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');
  const hotels = parseJsonArray((trip as any).hotels);
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  const priceIncludesVat = settings.priceIncludesVat ?? false;

  const legs = await query<any>(
    'SELECT tl.* FROM trip_legs tl WHERE tl.trip_id = $1 ORDER BY tl.leg_no',
    [tripId]
  );

  let totalPrice = 0;
  let allPriced = true;
  const legPrices: any[] = [];

  for (const leg of legs) {
    const rawRouteType = leg.route_type || routeTypeForLeg(leg.origin, leg.destination);
    const legType = pricingLegType(rawRouteType);
    const fromCity = resolvePlaceCity(leg.origin, hotels);
    const toCity = resolvePlaceCity(leg.destination, hotels);
    const rateCard = await rateCardService.findRateCard(tenantId, {
      legType,
      fromCity,
      toCity,
      vehicleType: leg.vehicle_type || trip.vehicle_type,
      date: leg.leg_date || null,
      agentId: trip.agent_id || null,
    });

    if (!rateCard) {
      allPriced = false;
      legPrices.push({
        legId: leg.id,
        legCode: leg.leg_code,
        origin: leg.origin,
        destination: leg.destination,
        fromCity,
        toCity,
        legType,
        pricePerVehicle: null,
        vehicleCount: leg.required_vehicle_count || 1,
        lineTotal: null,
        priced: false,
      });
      continue;
    }

    const vehicleCount = leg.required_vehicle_count || 1;
    const lineTotal = rateCard.pricePerVehicle * vehicleCount;
    totalPrice += lineTotal;

    legPrices.push({
      legId: leg.id,
      legCode: leg.leg_code,
      origin: leg.origin,
      destination: leg.destination,
      fromCity,
      toCity,
      legType,
      pricePerVehicle: rateCard.pricePerVehicle,
      vehicleCount,
      lineTotal,
      priced: true,
    });
  }

  // Store the selling price in the company's entered VAT basis. Storing the
  // VAT-inclusive total here would make the draft invoice add VAT twice when
  // the company prices exclude VAT (B19).
  const enteredPrice = round2(totalPrice);
  const split = splitVat(enteredPrice, vatRate, priceIncludesVat);

  // Update trip with calculated price and unpriced flag
  await query(
    `UPDATE trips SET selling_price = $1, unpriced = $2, updated_at = NOW() WHERE id = $3 AND tenant_id = $4`,
    [enteredPrice, !allPriced, tripId, tenantId]
  );

  return {
    tripId,
    subtotal: split.net,
    vatAmount: split.vat,
    total: split.total,
    suggestedPrice: enteredPrice,
    vatRate,
    priceIncludesVat,
    unpriced: !allPriced,
    legs: legPrices,
  };
}

/** Set trip price with finance-only override. Requires finance/company_admin/super_admin role. */
export async function setTripPrice(
  tenantId: string,
  tripId: string,
  input: { sellingPrice: number; reason: string },
  actor?: StatusActor
) {
  const financeRoles = ['finance_accountant', 'company_admin', 'super_admin'];
  if (!actor?.roles.some((r) => financeRoles.includes(r))) {
    throw new ForbiddenError('Only finance roles can override trip price');
  }

  const existing = await queryOne<{ id: string; selling_price: number | null; unpriced: boolean; closing_status: string | null }>(
    'SELECT id, selling_price, unpriced, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [tripId, tenantId]
  );
  if (!existing) throw new NotFoundError('Trip not found');
  assertTripWritable(existing);

  const sellingPrice = input.sellingPrice;

  await query(
    `UPDATE trips SET selling_price = $1, unpriced = false, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
    [sellingPrice, tripId, tenantId]
  );

  // Refresh the draft invoice with the new selling price (best-effort)
  let invoiceSync: TripInvoiceSyncResult | undefined;
  try {
    invoiceSync = await refreshDraftInvoiceForTrip(tenantId, tripId);
  } catch (err) {
    logger.warn({ err, tripId }, 'Failed to refresh draft invoice');
    invoiceSync = { status: 'failed' };
  }

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'trip.price_override',
      resource: 'trip',
      resourceId: tripId,
      oldValue: { selling_price: existing.selling_price, unpriced: existing.unpriced },
      newValue: { selling_price: sellingPrice, unpriced: false, reason: input.reason },
      ipAddress: null,
      userAgent: null,
    });
  }

  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, sellingPrice, reason: input.reason,
  });

  const updatedTrip = await getTripById(tenantId, tripId);
  return { ...updatedTrip, invoiceSync };
}

// ─── Passengers ───

export async function addPassenger(tenantId: string, tripId: string, input: AddPassengerInput) {
  const trip = await queryOne<TripRow>(
    'SELECT id, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');
  assertTripWritable(trip);

  const id = uuid();
  const row = await queryOne<PassengerRow>(
    `INSERT INTO trip_passengers (id, trip_id, passenger_name, passenger_id_number, contact_number, seat_number, booking_reference)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [id, tripId, input.passengerName, input.passengerIdNumber || null,
     input.contactNumber || null, input.seatNumber || null, input.bookingReference || null]
  );
  if (!row) throw new Error('Failed to add passenger');
  return mapPassenger(row);
}

export async function removePassenger(tenantId: string, tripId: string, passengerId: string) {
  const trip = await queryOne<TripRow>(
    'SELECT id, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');
  assertTripWritable(trip);

  const passenger = await queryOne<PassengerRow>(
    'SELECT id FROM trip_passengers WHERE id = $1 AND trip_id = $2', [passengerId, tripId]
  );
  if (!passenger) throw new NotFoundError('Passenger not found');

  await query('DELETE FROM trip_passengers WHERE id = $1', [passengerId]);
  return { id: passengerId, deleted: true };
}

// ─── Calendar ───

export async function getTripCalendar(tenantId: string, startDate: string, endDate: string) {
  const legRows = await query<any>(
    `SELECT tl.id AS leg_id, tl.trip_id, tl.leg_no, tl.leg_code, tl.origin, tl.destination,
            tl.leg_date, tl.departure_time, tl.arrival_time, tl.route_type,
            tl.status AS leg_status,
            t.trip_number, t.trip_title, t.status AS trip_status, t.trip_type,
            t.bus_id, t.route_id, t.driver_id,
            r.name AS route_name, b.plate_number, u.name AS driver_name,
            agg.assignment_json
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN routes r ON r.id = t.route_id
       LEFT JOIN buses b ON b.id = t.bus_id
       LEFT JOIN users u ON u.id = t.driver_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'id', a.id, 'busId', a.bus_id,
                  'plateNumber', COALESCE(b2.plate_number, pv.plate_number),
                  'driverId', a.driver_id,
                  'driverName', COALESCE(du.name, pd.name),
                  'isPartner', a.partner_vehicle_id IS NOT NULL,
                  'partnerCompanyId', a.partner_company_id,
                  'partnerCompanyName', pc.name,
                  'partnerVehicleId', a.partner_vehicle_id,
                  'partnerDriverId', a.partner_driver_id,
                  'partnerDriverName', pd.name,
                  'partnerCost', a.partner_cost,
                  'partnerCurrency', a.partner_currency
                ) ORDER BY COALESCE(b2.plate_number, pv.plate_number)) AS assignment_json
           FROM trip_leg_assignments a
           LEFT JOIN buses b2 ON b2.id = a.bus_id
           LEFT JOIN users du ON du.id = a.driver_id
           LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
           LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
           LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
          WHERE a.trip_leg_id = tl.id
       ) agg ON true
      WHERE tl.tenant_id = $1 AND tl.leg_date >= $2 AND tl.leg_date <= $3
        AND tl.status <> 'cancelled'
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST, t.trip_number, tl.leg_no`,
    [tenantId, startDate, endDate],
  );

  // Trips without leg rows still appear on their scheduled date (legacy data).
  const tripRows = await query<any>(
    `SELECT t.id AS trip_id, t.scheduled_date, t.scheduled_start_time, t.scheduled_end_time,
            t.status AS trip_status, t.trip_type, t.trip_number, t.trip_title,
            t.bus_id, t.route_id, t.driver_id,
            r.name AS route_name, r.origin, r.destination,
            b.plate_number, u.name AS driver_name
       FROM trips t
       LEFT JOIN routes r ON r.id = t.route_id
       LEFT JOIN buses b ON b.id = t.bus_id
       LEFT JOIN users u ON u.id = t.driver_id
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
        AND t.scheduled_date >= $2 AND t.scheduled_date <= $3
        AND NOT EXISTS (SELECT 1 FROM trip_legs tl WHERE tl.trip_id = t.id)
      ORDER BY t.scheduled_date, t.scheduled_start_time`,
    [tenantId, startDate, endDate],
  );

  const legs = (legRows || []).map((r: any) => ({
    id: r.leg_id,
    legId: r.leg_id,
    tripId: r.trip_id,
    tripNumber: r.trip_number,
    tripTitle: r.trip_title,
    legNo: r.leg_no,
    legCode: r.leg_code,
    legDate: r.leg_date,
    scheduledDate: r.leg_date,
    departureTime: r.departure_time,
    arrivalTime: r.arrival_time,
    origin: r.origin,
    destination: r.destination,
    routeType: r.route_type,
    status: r.leg_status,
    legStatus: r.leg_status,
    tripStatus: r.trip_status,
    tripType: r.trip_type,
    busId: r.bus_id,
    routeId: r.route_id,
    driverId: r.driver_id,
    routeName: r.route_name,
    busPlate: r.plate_number,
    driverName: r.driver_name,
    assignments: r.assignment_json || [],
  }));

  const synthetic = (tripRows || []).map((r: any) => ({
    id: `trip-${r.trip_id}`,
    legId: null,
    tripId: r.trip_id,
    tripNumber: r.trip_number,
    tripTitle: r.trip_title,
    legNo: 1,
    legCode: r.trip_number ? `${r.trip_number}-S1` : null,
    legDate: r.scheduled_date,
    scheduledDate: r.scheduled_date,
    departureTime: r.scheduled_start_time,
    arrivalTime: r.scheduled_end_time,
    origin: r.origin,
    destination: r.destination,
    routeType: null,
    status: r.trip_status,
    legStatus: null,
    tripStatus: r.trip_status,
    tripType: r.trip_type,
    busId: r.bus_id,
    routeId: r.route_id,
    driverId: r.driver_id,
    routeName: r.route_name,
    busPlate: r.plate_number,
    driverName: r.driver_name,
    assignments: [],
  }));

  return [...legs, ...synthetic].sort((a, b) =>
    `${a.legDate} ${a.departureTime || ''}`.localeCompare(`${b.legDate} ${b.departureTime || ''}`),
  );
}

// ─── Driver Assignment ───

export async function assignDriver(tenantId: string, tripId: string, driverId: string) {
  const trip = await queryOne<TripRow>(
    'SELECT id, status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');
  assertTripWritable(trip);
  if (['completed', 'cancelled'].includes(trip.status)) throw new ConflictError('Cannot assign driver to a completed/cancelled trip');

  const driver = await queryOne<any>(
    'SELECT id, name FROM users WHERE id = $1 AND tenant_id = $2 AND is_active = true', [driverId, tenantId]
  );
  if (!driver) throw new NotFoundError('Driver not found');

  await query(
    `UPDATE trips SET driver_id = $1, driver_confirmation_status = 'pending', updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
    [driverId, tripId, tenantId]
  );

  createNotification({
    tenantId,
    userId: driverId,
    type: 'trip_assigned',
    title: 'New Trip Assigned',
    message: `You have been assigned to a new trip. Please confirm your availability.`,
    resource: 'trip',
    resourceId: tripId,
  }).catch(() => {});

  const tripForEmail = await queryOne<any>(
    `SELECT t.scheduled_date, t.scheduled_start_time, t.driver_confirmation_status,
            r.origin, r.destination, r.name AS route_name, bus.plate_number
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses bus ON bus.id = t.bus_id
     WHERE t.id = $1 AND t.tenant_id = $2`,
    [tripId, tenantId]
  );
  if (tripForEmail && driver.email && (await emailChannelEnabled(tenantId, driverId, 'trip_assigned'))) {
    import('./emailService').then(({ sendEmailAsync }) => {
      const date = tripForEmail.scheduled_date
        ? new Date(tripForEmail.scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—';
      sendEmailAsync({
        to: driver.email,
        subject: 'You have been assigned to a trip',
        preheader: 'A new trip has been assigned to you. Confirm your availability.',
        heading: 'New trip assigned',
        bodyHtml: `<p>Hi ${escapeHtml(driver.name)}, you have been assigned to a new trip.</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:4px 0 6px 0;">
            <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:110px;">Route</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(tripForEmail.origin || '—')} → ${escapeHtml(tripForEmail.destination || '—')}</td></tr>
            <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:110px;">Date</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${date}</td></tr>
            <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:110px;">Time</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(tripForEmail.scheduled_start_time || '—')}</td></tr>
            <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:110px;">Bus</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(tripForEmail.plate_number || '—')}</td></tr>
          </table>`,
        action: {
          label: 'View my trips',
          url: `${config.appUrl}/dashboard/trips`,
        },
        note: 'Please confirm your availability in the SEUM app before the scheduled departure.',
      });
    });
  }

  return getTripById(tenantId, tripId);
}

export async function getAvailableDrivers(tenantId: string, date?: string) {
  const dateFilter = date || new Date().toISOString().slice(0, 10);
  const rows = await query<any>(
    `SELECT DISTINCT u.id, u.email, u.name,
            COALESCE(
              (SELECT array_agg(r.name ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id),
              '{}'
            ) as roles
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE u.tenant_id = $1 AND u.is_active = true
       AND r.name = 'driver'
       AND u.id NOT IN (
         SELECT t.driver_id FROM trips t
         WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
           AND t.scheduled_date = $2 AND t.status NOT IN ('completed', 'cancelled')
           AND t.driver_id IS NOT NULL
       )
     ORDER BY u.name`,
    [tenantId, dateFilter]
  );
  return rows.map((r: any) => ({
    id: r.id, email: r.email, name: r.name, roles: r.roles,
  }));
}

export async function driverConfirmTrip(tenantId: string, tripId: string, status: 'accepted' | 'rejected', rejectionReason?: string) {
  const trip = await queryOne<TripRow>(
    'SELECT id, status, driver_id, driver_confirmation_status, closing_status FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');
  assertTripWritable(trip);
  if (trip.driver_confirmation_status === 'accepted') throw new ConflictError('Trip already accepted');
  if (trip.driver_confirmation_status === 'rejected') throw new ConflictError('Trip already rejected');

  await query(
    `UPDATE trips SET driver_confirmation_status = $1, rejection_reason = $2, updated_at = NOW() WHERE id = $3 AND tenant_id = $4`,
    [status, rejectionReason || null, tripId, tenantId]
  );
  const confirmed = await getTripById(tenantId, tripId);
  emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
    tenantId, tripId, status: confirmed.status,
    driverConfirmationStatus: status, rejectionReason: rejectionReason || null,
  });
  return confirmed;
}

export async function getDriverSchedule(tenantId: string, driverId: string, startDate?: string, endDate?: string) {
  const conditions = ['t.tenant_id = $1', 't.deleted_at IS NULL', 't.driver_id = $2'];
  const params: any[] = [tenantId, driverId];
  let idx = 3;

  if (startDate) { conditions.push(`t.scheduled_date >= $${idx++}`); params.push(startDate); }
  if (endDate) { conditions.push(`t.scheduled_date <= $${idx++}`); params.push(endDate); }

  const where = conditions.join(' AND ');
  const rows = await query<any>(
    `SELECT t.*, r.name AS route_name, r.origin, r.destination,
            b.plate_number
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses b ON b.id = t.bus_id
     WHERE ${where} ORDER BY t.scheduled_date, t.scheduled_start_time`,
    params
  );
  return rows.map((r: any) => ({
    id: r.id, routeId: r.route_id, busId: r.bus_id, driverId: r.driver_id,
    tripType: r.trip_type, scheduledDate: r.scheduled_date,
    scheduledStartTime: r.scheduled_start_time, scheduledEndTime: r.scheduled_end_time,
    actualStartTime: r.actual_start_time, actualEndTime: r.actual_end_time,
    status: r.status, driverConfirmationStatus: r.driver_confirmation_status,
    delayMinutes: r.delay_minutes, delayReason: r.delay_reason,
    notes: r.notes, rejectionReason: r.rejection_reason,
    routeName: r.route_name, origin: r.origin, destination: r.destination,
    busPlate: r.plate_number,
  }));
}

export async function getDriverLegs(tenantId: string, driverId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const rows = await query<any>(
    `SELECT tl.id, tl.trip_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.origin, tl.destination, tl.status,
            tl.pax_planned, tl.pax_actual, tl.flight_number, tl.flight_airline, tl.landing_time,
            tl.delay_reason, tl.estimated_at, tl.pre_delay_status,
            t.trip_number, t.trip_title, t.group_leader, t.group_leader_no,
            c.phone AS agent_phone,
            ol.pickup_point,
            b.plate_number as bus_plate
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
      LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
       LEFT JOIN locations ol ON ol.id = tl.origin_location_id
       WHERE a.driver_id = $1 AND tl.tenant_id = $2
        AND tl.leg_date >= $3 AND tl.leg_date <= $4
        AND tl.status NOT IN ('cancelled')
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST`,
    [driverId, tenantId, today, tomorrow]
  );

  return rows.map((r: any) => ({
    legId: r.id,
    tripId: r.trip_id,
    legCode: r.leg_code,
    legDate: r.leg_date,
    departureTime: r.departure_time,
    arrivalTime: r.arrival_time,
    origin: r.origin,
    destination: r.destination,
    pickupPoint: r.pickup_point || null,
    status: r.status,
    paxPlanned: r.pax_planned,
    paxActual: r.pax_actual,
    flightNumber: r.flight_number,
    flightAirline: r.flight_airline,
    landingTime: r.landing_time,
    delayReason: r.delay_reason,
    estimatedAt: r.estimated_at,
    preDelayStatus: r.pre_delay_status,
    tripNumber: r.trip_number,
    tripTitle: r.trip_title,
    groupLeader: r.group_leader,
    groupLeaderNo: r.group_leader_no,
    agentPhone: r.agent_phone,
    busPlate: r.bus_plate,
  }));
}

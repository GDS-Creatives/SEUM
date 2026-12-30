import { v4 as uuid } from 'uuid';
import PDFDocument from 'pdfkit';
import { query, queryOne } from '../db';
import { NotFoundError } from '../utils/errors';
import { registerSeumPdfFonts, seumFont, pdfSafe } from '../utils/pdfFonts';
import { getTripSettings } from './companySettingsService';
import { getAgentContext } from './agentPortalService';

/**
 * D23 — versioned leg documents (driver work orders + agent programme
 * confirmations).
 *
 * Storage: `leg_documents` (phase 25 migration). Versions are per
 * (tenant_id, scope_key, doc_type):
 *   - work_order            scope `leg:<legId>`
 *   - programme_confirmation scope `trip:<tripId>`
 *
 * A new version is written ONLY when the stable part of the freshly built
 * snapshot differs from the latest stored version. Volatile fields
 * (`updatedAt`, `generatedAt`) are ignored for the comparison.
 *
 * Snapshots NEVER contain prices, costs, selling prices or partner costs.
 * The driver-facing work order also omits internal notes.
 */

export const WORK_ORDER_DOC_TYPE = 'work_order';
export const PROGRAMME_CONFIRMATION_DOC_TYPE = 'programme_confirmation';

export function workOrderScopeKey(legId: string): string {
  return `leg:${legId}`;
}

export function programmeScopeKey(tripId: string): string {
  return `trip:${tripId}`;
}

export type LegDocumentLanguage = 'en' | 'ar';

export interface LegDocument {
  id: string;
  tenantId: string;
  scopeKey: string;
  docType: string;
  version: number;
  language: LegDocumentLanguage;
  tripId: string | null;
  tripLegId: string | null;
  snapshot: Record<string, unknown>;
  createdAt: unknown;
  createdBy: string | null;
}

export interface EnsureDocumentOptions {
  language?: LegDocumentLanguage;
  actorId?: string | null;
}

interface DocumentRow {
  id: string;
  tenant_id: string;
  trip_id: string | null;
  trip_leg_id: string | null;
  scope_key: string;
  doc_type: string;
  version: number;
  language: string;
  snapshot: unknown;
  created_by: string | null;
  created_at: unknown;
}

const DOC_COLUMNS =
  'id, tenant_id, trip_id, trip_leg_id, scope_key, doc_type, version, language, snapshot, created_by, created_at';

const VOLATILE_SNAPSHOT_KEYS = new Set(['updatedAt', 'generatedAt']);

// ─── Small normalisers ───

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Normalise a timestamptz value (Date from pg or string from fixtures) to ISO-8601. */
function isoString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  const s = String(value);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

/** DATE columns are YYYY-MM-DD strings (pg date parser configured in db.ts). */
function dateOnly(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value);
  const m = s.match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : s;
}

/** TIME columns come back as HH:MM:SS; snapshots/docs use HH:MM. */
function clockTime(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(11, 16);
  const s = String(value);
  if (s.includes('T')) {
    const t = s.split('T')[1] || '';
    const m = t.match(/^\d{2}:\d{2}/);
    return m ? m[0] : s;
  }
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : s;
}

function jsonValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

function jsonArray(value: unknown): unknown[] {
  const parsed = jsonValue(value);
  return Array.isArray(parsed) ? parsed : [];
}

function jsonObject(value: unknown): Record<string, unknown> | null {
  const parsed = jsonValue(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

export function normalizeDocumentLanguage(value: unknown): LegDocumentLanguage {
  return String(value ?? '').trim().toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

// ─── B39: flight enrichment from trips.flights / bookings.flights ───

interface ResolvedLegFlightInfo {
  flightNumber: string | null;
  flightAirline: string | null;
  flightTerminal: string | null;
}

/** Extract the Asia/Riyadh wall-clock date + HH:MM for an instant/string. */
function riyadhClockParts(value: unknown): { date: string; time: string } | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) {
    // Wall-clock string without an offset — compare its literal date/time.
    return { date: value.slice(0, 10), time: value.slice(11, 16) };
  }
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${hour}:${get('minute')}`,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve flight number / airline / terminal when the leg row itself is
 * missing them, using the trip's or booking's flight manifest. Arrival flights
 * (or rows without a type) win; leg date and landing date+time break ties.
 */
function resolveLegFlightInfo(
  leg: {
    leg_date?: unknown;
    landing_time?: unknown;
    flight_number?: unknown;
    flight_airline?: unknown;
    flight_terminal?: unknown;
    route_type?: unknown;
    leg_type?: unknown;
  },
  ...flightSources: unknown[]
): ResolvedLegFlightInfo {
  const explicit: ResolvedLegFlightInfo = {
    flightNumber: text(leg.flight_number),
    flightAirline: text(leg.flight_airline),
    flightTerminal: text(leg.flight_terminal),
  };
  if (explicit.flightNumber && explicit.flightAirline && explicit.flightTerminal) return explicit;

  // Only arrival / departure legs (or legacy legs with a landing time and no
  // route type) belong to a flight. Hotel transfers, ziyarah and intercity
  // legs must never inherit the group's arrival flight.
  const rawType = (text(leg.route_type) || text(leg.leg_type) || '').toLowerCase().trim();
  let kind: 'arrival' | 'departure' | null = null;
  if (rawType === 'departure') kind = 'departure';
  else if (rawType === 'arrival') kind = 'arrival';
  else if (!rawType && leg.landing_time) kind = 'arrival';
  if (!kind) return explicit;

  const candidates: Array<ResolvedLegFlightInfo & { type: string; date: string | null; time: string | null }> = [];
  const seen = new Set<string>();
  for (const source of flightSources) {
    for (const raw of jsonArray(source)) {
      if (!raw || typeof raw !== 'object') continue;
      const key = JSON.stringify(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      const obj = raw as Record<string, unknown>;
      const type = String(text(pickFirst(obj, ['flightType', 'flight_type', 'type'])) || '').toLowerCase();
      const flightNo = text(pickFirst(obj, ['flightNo', 'flightNumber', 'flight_number', 'flight', 'number', 'no']));
      const airline = text(pickFirst(obj, ['airline', 'flightAirline', 'flight_airline']));
      const terminal = text(pickFirst(obj, ['terminal', 'flightTerminal', 'flight_terminal']));
      const date = dateOnly(pickFirst(obj, ['date', 'flightDate', 'flight_date']));
      const time = clockTime(pickFirst(obj, ['time', 'departureTime', 'flight_time']));
      if (!flightNo && !airline && !terminal && !date && !time) continue;
      candidates.push({
        flightNumber: flightNo,
        flightAirline: airline,
        flightTerminal: terminal,
        type,
        date,
        time,
      });
    }
  }
  if (candidates.length === 0) return explicit;

  // Match the leg's direction: arrival legs take arrival/untyped flights,
  // departure legs take departure/untyped flights. Never mix the two.
  const pool = candidates.filter((c) => !c.type || c.type === kind);
  if (pool.length === 0) return explicit;

  const legDate = dateOnly(leg.leg_date);
  const landingParts = riyadhClockParts(leg.landing_time);
  const landingRaw = leg.landing_time ? String(leg.landing_time) : '';
  const score = (c: (typeof candidates)[number]): number => {
    let total = 0;
    if (c.type === kind) total += 20;
    if (legDate && c.date && c.date === legDate) total += 40;
    if (kind === 'arrival' && leg.landing_time) {
      if (landingParts && c.date && c.time && c.date === landingParts.date && c.time === landingParts.time) {
        total += 200;
      } else if (landingParts && c.time && c.time === landingParts.time) {
        total += 80;
      }
      if (c.date && c.time && (landingRaw.includes(`${c.date}T${c.time}`) || landingRaw.includes(`${c.date} ${c.time}`))) {
        total += 200;
      } else if (c.time && (landingRaw.includes(`T${c.time}`) || landingRaw.includes(` ${c.time}`))) {
        total += 80;
      }
    }
    return total;
  };

  let best = pool[0];
  let bestScore = score(best);
  for (const candidate of pool.slice(1)) {
    const candidateScore = score(candidate);
    if (candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
    }
  }

  return {
    flightNumber: explicit.flightNumber || best.flightNumber || null,
    flightAirline: explicit.flightAirline || best.flightAirline || null,
    flightTerminal: explicit.flightTerminal || best.flightTerminal || null,
  };
}

// ─── Stable snapshot comparison ───

/**
 * Deep clone a snapshot with object keys sorted and volatile fields
 * (`updatedAt`, `generatedAt`) removed. Used to decide whether a genuinely
 * new document version is needed.
 */
export function stableSnapshot(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stableSnapshot(item));
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (VOLATILE_SNAPSHOT_KEYS.has(key)) continue;
      const v = source[key];
      if (v === undefined) continue;
      out[key] = stableSnapshot(v);
    }
    return out;
  }
  return value;
}

/** Alias kept explicit for callers that want to document the intent. */
export function stripVolatileFields(value: unknown): unknown {
  return stableSnapshot(value);
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(stableSnapshot(value));
}

export function snapshotsEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function parseSnapshot(value: unknown): Record<string, unknown> {
  const parsed = jsonValue(value);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: string }).code === '23505');
}

// ─── Snapshot builders ───

export interface WorkOrderAssignmentSnapshot {
  plateNumber: string | null;
  vehicleType: string | null;
  driverName: string | null;
  driverPhone: string | null;
  secondDriverName: string | null;
  secondDriverPhone: string | null;
  isPartner: boolean;
  partnerCompanyName: string | null;
}

export interface WorkOrderPassengerSnapshot {
  name: string;
  seatNumber?: string;
}

export interface WorkOrderSnapshot {
  docType: 'work_order';
  legId: string;
  legCode: string | null;
  legNo: number | null;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  groupLeader: string | null;
  groupLeaderPhone: string | null;
  agentName: string | null;
  legDate: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  pickupPoint: string | null;
  pickupAt: string | null;
  origin: string | null;
  destination: string | null;
  flightNumber: string | null;
  flightAirline: string | null;
  flightTerminal: string | null;
  landingTime: string | null;
  status: string | null;
  vehicleType: string | null;
  requiredVehicles: number | null;
  vehicleRequirements: unknown;
  assignments: WorkOrderAssignmentSnapshot[];
  passengers: WorkOrderPassengerSnapshot[];
  passengerCount: number;
  luggage: string | null;
  specialRequests: string | null;
  updatedAt: string | null;
}

export interface ProgrammeLegVehicleSnapshot {
  plateNumber: string | null;
  vehicleType: string | null;
  driverName: string | null;
  secondDriverName: string | null;
  isPartner: boolean;
  partnerCompanyName: string | null;
}

export interface ProgrammeLegSnapshot {
  legCode: string | null;
  legNo: number | null;
  legDate: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string | null;
  destination: string | null;
  status: string | null;
  flightNumber: string | null;
  flightAirline: string | null;
  flightTerminal: string | null;
  pickupPoint: string | null;
  vehicles: ProgrammeLegVehicleSnapshot[];
  paxPlanned: number | null;
}

export interface ProgrammeConfirmationSnapshot {
  docType: 'programme_confirmation';
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  groupName: string | null;
  nusukGroupNo: string | null;
  agentName: string | null;
  supervisorName: string | null;
  scheduledDate: string | null;
  scheduledStartTime: string | null;
  noOfPax: number | null;
  vehicleType: string | null;
  vehicleCount: number | null;
  flights: unknown[];
  hotels: unknown[];
  legs: ProgrammeLegSnapshot[];
  updatedAt: string | null;
}

/** Explicit column list: no price/cost/notes columns are ever read for snapshots. */
const WORK_ORDER_LEG_SQL = `
  SELECT tl.id, tl.tenant_id, tl.trip_id, tl.leg_no, tl.leg_code, tl.origin, tl.destination,
         tl.leg_date, tl.departure_time, tl.arrival_time, tl.pickup_point, tl.pickup_at,
         tl.flight_number, tl.flight_airline, tl.flight_terminal, tl.landing_time,
         tl.route_type, tl.leg_type,
         tl.status, tl.vehicle_type, tl.required_vehicle_count, tl.vehicle_requirements,
         tl.pax_planned, tl.pax_actual, tl.luggage, tl.special_requests, tl.updated_at,
         t.trip_number, t.trip_title, t.group_no, t.group_leader, t.group_leader_no,
         t.agent_id, t.agent, t.no_of_pax, t.booking_id,
         t.vehicle_type AS trip_vehicle_type, t.vehicle_count AS trip_vehicle_count,
         t.scheduled_date, t.scheduled_start_time, t.status AS trip_status,
         t.flights AS trip_flights, t.hotels AS trip_hotels,
         b.group_name AS booking_group_name, b.group_no AS booking_group_no,
         b.nusuk_group_no AS booking_nusuk_group_no, b.supervisor_name AS booking_supervisor_name,
         b.flights AS booking_flights, b.hotels AS booking_hotels,
         c.name AS agent_customer_name, c.company_name AS agent_company_name
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
    LEFT JOIN customers c ON c.id = t.agent_id AND c.tenant_id = t.tenant_id AND c.deleted_at IS NULL
    LEFT JOIN bookings b ON b.id = t.booking_id AND b.tenant_id = t.tenant_id
   WHERE tl.id = $1 AND tl.tenant_id = $2
`;

const LEG_ASSIGNMENTS_SQL = `
  SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id,
         a.partner_vehicle_id, a.partner_driver_id, a.partner_company_id,
         COALESCE(b.plate_number, pv.plate_number) AS plate_number,
         COALESCE(b.vehicle_type, pv.vehicle_type) AS vehicle_type,
         COALESCE(b.make, pv.make) AS make, COALESCE(b.model, pv.model) AS model,
         du.name AS driver_name, du.phone AS driver_phone,
         su.name AS second_driver_name, su.phone AS second_driver_phone,
         pd.name AS partner_driver_name, pd.phone AS partner_driver_phone,
         pc.name AS partner_company_name
    FROM trip_leg_assignments a
    LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
    LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc
      ON pc.id = COALESCE(a.partner_company_id, pv.partner_company_id) AND pc.tenant_id = a.tenant_id
    LEFT JOIN users du ON du.id = a.driver_id AND du.tenant_id = a.tenant_id
    LEFT JOIN users su ON su.id = a.second_driver_id AND su.tenant_id = a.tenant_id
    LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
   WHERE a.trip_leg_id = $1 AND a.tenant_id = $2
     AND COALESCE(a.approval_status, 'approved') = 'approved'
   ORDER BY COALESCE(b.plate_number, pv.plate_number) NULLS LAST, a.id
`;

const TRIP_ASSIGNMENTS_SQL = `
  SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id,
         a.partner_vehicle_id, a.partner_driver_id, a.partner_company_id,
         COALESCE(b.plate_number, pv.plate_number) AS plate_number,
         COALESCE(b.vehicle_type, pv.vehicle_type) AS vehicle_type,
         COALESCE(b.make, pv.make) AS make, COALESCE(b.model, pv.model) AS model,
         du.name AS driver_name, su.name AS second_driver_name,
         pd.name AS partner_driver_name, pc.name AS partner_company_name
    FROM trip_leg_assignments a
    LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
    LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc
      ON pc.id = COALESCE(a.partner_company_id, pv.partner_company_id) AND pc.tenant_id = a.tenant_id
    LEFT JOIN users du ON du.id = a.driver_id AND du.tenant_id = a.tenant_id
    LEFT JOIN users su ON su.id = a.second_driver_id AND su.tenant_id = a.tenant_id
    LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
   WHERE a.tenant_id = $1 AND a.trip_leg_id = ANY($2::uuid[])
     AND COALESCE(a.approval_status, 'approved') = 'approved'
   ORDER BY a.trip_leg_id, COALESCE(b.plate_number, pv.plate_number) NULLS LAST, a.id
`;

const TRIP_CONFIRMATION_SQL = `
  SELECT t.id, t.tenant_id, t.trip_number, t.trip_title, t.group_no, t.group_leader, t.group_leader_no,
         t.agent_id, t.agent, t.scheduled_date, t.scheduled_start_time, t.no_of_pax,
         t.vehicle_type, t.vehicle_count, t.flights, t.hotels, t.nusuk_info, t.booking_id,
         t.status, t.updated_at,
         c.name AS agent_customer_name, c.company_name AS agent_company_name,
         b.group_name AS booking_group_name, b.group_no AS booking_group_no,
         b.nusuk_group_no AS booking_nusuk_group_no, b.supervisor_name AS booking_supervisor_name,
         b.flights AS booking_flights, b.hotels AS booking_hotels
    FROM trips t
    LEFT JOIN customers c ON c.id = t.agent_id AND c.tenant_id = t.tenant_id AND c.deleted_at IS NULL
    LEFT JOIN bookings b ON b.id = t.booking_id AND b.tenant_id = t.tenant_id
   WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL
`;

const TRIP_LEGS_SQL = `
  SELECT tl.id, tl.leg_no, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
         tl.origin, tl.destination, tl.status, tl.flight_number, tl.flight_airline, tl.flight_terminal,
         tl.landing_time, tl.route_type, tl.leg_type, tl.pickup_point, tl.pickup_at, tl.pax_planned, tl.vehicle_type,
         tl.required_vehicle_count, tl.updated_at
    FROM trip_legs tl
   WHERE tl.trip_id = $1 AND tl.tenant_id = $2
   ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no, tl.id
`;

function mapAssignmentPhone(row: any): WorkOrderAssignmentSnapshot {
  const isPartner = Boolean(row.partner_vehicle_id || row.partner_driver_id || row.partner_company_id);
  return {
    plateNumber: text(row.plate_number),
    vehicleType: text(row.vehicle_type),
    driverName: text(row.driver_name) || text(row.partner_driver_name),
    driverPhone: text(row.driver_phone) || text(row.partner_driver_phone),
    secondDriverName: text(row.second_driver_name),
    secondDriverPhone: text(row.second_driver_phone),
    isPartner,
    partnerCompanyName: text(row.partner_company_name),
  };
}

function mapProgrammeVehicle(row: any): ProgrammeLegVehicleSnapshot {
  const isPartner = Boolean(row.partner_vehicle_id || row.partner_driver_id || row.partner_company_id);
  return {
    plateNumber: text(row.plate_number),
    vehicleType: text(row.vehicle_type),
    driverName: text(row.driver_name) || text(row.partner_driver_name),
    secondDriverName: text(row.second_driver_name),
    isPartner,
    partnerCompanyName: text(row.partner_company_name),
  };
}

function legCodeFor(row: any, tripNumber: string | null): string | null {
  return text(row.leg_code) || (tripNumber && row.leg_no != null ? `${tripNumber}-S${row.leg_no}` : null);
}

/**
 * Driver-facing work order snapshot for one leg. Contains timing, pickup,
 * destination, flight, group, leader phone, agent name, vehicles + drivers and
 * passenger names — never prices, costs or internal notes.
 */
export async function buildWorkOrderSnapshot(tenantId: string, legId: string): Promise<WorkOrderSnapshot> {
  const leg = await queryOne<any>(WORK_ORDER_LEG_SQL, [legId, tenantId]);
  if (!leg) throw new NotFoundError('Trip leg not found');

  const [assignmentRows, passengerRows] = await Promise.all([
    query<any>(LEG_ASSIGNMENTS_SQL, [legId, tenantId]),
    query<any>(
      `SELECT passenger_name, seat_number
         FROM trip_passengers
        WHERE trip_id = $1
        ORDER BY seat_number NULLS LAST, passenger_name, id`,
      [leg.trip_id],
    ),
  ]);

  const tripNumber = text(leg.trip_number);
  const assignments = (assignmentRows || []).map(mapAssignmentPhone);
  const passengers: WorkOrderPassengerSnapshot[] = (passengerRows || [])
    .map((p: any) => {
      const name = text(p.passenger_name);
      if (!name) return null;
      const seatNumber = text(p.seat_number);
      return seatNumber != null ? { name, seatNumber } : { name };
    })
    .filter((p: WorkOrderPassengerSnapshot | null): p is WorkOrderPassengerSnapshot => p !== null);

  const plannedPax = num(leg.pax_planned) ?? num(leg.no_of_pax) ?? 0;
  const resolvedFlight = resolveLegFlightInfo(leg, leg.trip_flights, leg.booking_flights);

  return {
    docType: 'work_order',
    legId: leg.id,
    legCode: legCodeFor(leg, tripNumber),
    legNo: num(leg.leg_no),
    tripId: leg.trip_id,
    tripNumber,
    tripTitle: text(leg.trip_title) || text(leg.booking_group_name),
    groupNo: text(leg.group_no) || text(leg.booking_group_no),
    groupLeader: text(leg.group_leader),
    groupLeaderPhone: text(leg.group_leader_no),
    agentName: text(leg.agent_company_name) || text(leg.agent_customer_name) || text(leg.agent),
    legDate: dateOnly(leg.leg_date),
    departureTime: clockTime(leg.departure_time),
    arrivalTime: clockTime(leg.arrival_time),
    pickupPoint: text(leg.pickup_point),
    pickupAt: isoString(leg.pickup_at),
    origin: text(leg.origin),
    destination: text(leg.destination),
    flightNumber: resolvedFlight.flightNumber,
    flightAirline: resolvedFlight.flightAirline,
    flightTerminal: resolvedFlight.flightTerminal,
    landingTime: isoString(leg.landing_time),
    status: text(leg.status) || 'scheduled',
    vehicleType: text(leg.vehicle_type) || text(leg.trip_vehicle_type),
    requiredVehicles: num(leg.required_vehicle_count) ?? num(leg.trip_vehicle_count),
    vehicleRequirements: jsonValue(leg.vehicle_requirements) ?? null,
    assignments,
    passengers,
    passengerCount: passengers.length > 0 ? passengers.length : plannedPax,
    luggage: text(leg.luggage),
    specialRequests: text(leg.special_requests),
    updatedAt: isoString(leg.updated_at),
  };
}

/**
 * Agent-facing programme confirmation snapshot for one trip: every leg with
 * assigned vehicles + drivers, flights and hotels. Never includes prices.
 */
export async function buildProgrammeConfirmationSnapshot(
  tenantId: string,
  tripId: string,
): Promise<ProgrammeConfirmationSnapshot> {
  const trip = await queryOne<any>(TRIP_CONFIRMATION_SQL, [tripId, tenantId]);
  if (!trip) throw new NotFoundError('Trip not found');

  const legRows = (await query<any>(TRIP_LEGS_SQL, [tripId, tenantId])) || [];
  const legIds = legRows.map((leg: any) => leg.id).filter(Boolean);
  let assignmentRows: any[] = [];
  if (legIds.length > 0) {
    assignmentRows = (await query<any>(TRIP_ASSIGNMENTS_SQL, [tenantId, legIds])) || [];
  }

  const vehiclesByLeg = new Map<string, ProgrammeLegVehicleSnapshot[]>();
  for (const row of assignmentRows) {
    const list = vehiclesByLeg.get(row.trip_leg_id) || [];
    list.push(mapProgrammeVehicle(row));
    vehiclesByLeg.set(row.trip_leg_id, list);
  }

  const tripNumber = text(trip.trip_number);
  const tripFlights = jsonArray(trip.flights);
  const tripHotels = jsonArray(trip.hotels);
  const nusukInfo = jsonObject(trip.nusuk_info);

  const legs: ProgrammeLegSnapshot[] = legRows.map((leg: any) => {
    const resolvedFlight = resolveLegFlightInfo(leg, tripFlights, jsonArray(trip.booking_flights));
    return {
      legCode: legCodeFor(leg, tripNumber),
      legNo: num(leg.leg_no),
      legDate: dateOnly(leg.leg_date),
      departureTime: clockTime(leg.departure_time),
      arrivalTime: clockTime(leg.arrival_time),
      origin: text(leg.origin),
      destination: text(leg.destination),
      status: text(leg.status) || 'scheduled',
      flightNumber: resolvedFlight.flightNumber,
      flightAirline: resolvedFlight.flightAirline,
      flightTerminal: resolvedFlight.flightTerminal,
      pickupPoint: text(leg.pickup_point),
      vehicles: vehiclesByLeg.get(leg.id) || [],
      paxPlanned: num(leg.pax_planned),
    };
  });

  // B32: programme confirmation must show the actual start of the earliest
  // non-cancelled leg (so an accepted time change shows the new start time),
  // with the trip row only as fallback.
  const scheduleLegs = legs.filter((leg) => leg.status !== 'cancelled');
  const orderedScheduleLegs = (scheduleLegs.length > 0 ? scheduleLegs : legs).slice().sort((a, b) => {
    const dateCmp = String(a.legDate || '9999-12-31').localeCompare(String(b.legDate || '9999-12-31'));
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = String(a.departureTime || '99:99').localeCompare(String(b.departureTime || '99:99'));
    if (timeCmp !== 0) return timeCmp;
    return (a.legNo ?? Number.MAX_SAFE_INTEGER) - (b.legNo ?? Number.MAX_SAFE_INTEGER);
  });
  const earliestLeg = orderedScheduleLegs[0] || null;

  const stamps = [isoString(trip.updated_at), ...legRows.map((leg: any) => isoString(leg.updated_at))]
    .filter((s: string | null): s is string => Boolean(s))
    .sort();

  return {
    docType: 'programme_confirmation',
    tripId: trip.id,
    tripNumber,
    tripTitle: text(trip.trip_title) || text(trip.booking_group_name),
    groupNo: text(trip.group_no) || text(trip.booking_group_no),
    groupName: text(trip.booking_group_name),
    nusukGroupNo: text(trip.booking_nusuk_group_no) || text(nusukInfo?.groupNo),
    agentName: text(trip.agent_company_name) || text(trip.agent_customer_name) || text(trip.agent),
    supervisorName: text(trip.booking_supervisor_name) || text(trip.group_leader),
    scheduledDate: earliestLeg?.legDate || dateOnly(trip.scheduled_date),
    scheduledStartTime: earliestLeg?.departureTime || clockTime(trip.scheduled_start_time),
    noOfPax: num(trip.no_of_pax),
    vehicleType: text(trip.vehicle_type),
    vehicleCount: num(trip.vehicle_count),
    flights: tripFlights.length > 0 ? tripFlights : jsonArray(trip.booking_flights),
    hotels: tripHotels.length > 0 ? tripHotels : jsonArray(trip.booking_hotels),
    legs,
    updatedAt: stamps.length > 0 ? stamps[stamps.length - 1] : null,
  };
}

// ─── Versioned document persistence ───

function mapDocumentRow(row: DocumentRow): LegDocument {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    scopeKey: row.scope_key,
    docType: row.doc_type,
    version: Number(row.version),
    language: normalizeDocumentLanguage(row.language),
    tripId: row.trip_id || null,
    tripLegId: row.trip_leg_id || null,
    snapshot: parseSnapshot(row.snapshot),
    createdAt: row.created_at,
    createdBy: row.created_by || null,
  };
}

async function getLatestDocumentRow(
  tenantId: string,
  scopeKey: string,
  docType: string,
): Promise<DocumentRow | null> {
  return queryOne<DocumentRow>(
    `SELECT ${DOC_COLUMNS}
       FROM leg_documents
      WHERE tenant_id = $1 AND scope_key = $2 AND doc_type = $3
      ORDER BY version DESC LIMIT 1`,
    [tenantId, scopeKey, docType],
  );
}

async function insertDocumentRow(params: {
  tenantId: string;
  scopeKey: string;
  docType: string;
  version: number;
  language: LegDocumentLanguage;
  snapshot: Record<string, unknown>;
  tripId: string | null;
  tripLegId: string | null;
  actorId: string | null;
}): Promise<DocumentRow | null> {
  return queryOne<DocumentRow>(
    `INSERT INTO leg_documents
        (id, tenant_id, trip_id, trip_leg_id, scope_key, doc_type, version, language, snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
     RETURNING ${DOC_COLUMNS}`,
    [
      uuid(),
      params.tenantId,
      params.tripId,
      params.tripLegId,
      params.scopeKey,
      params.docType,
      params.version,
      params.language,
      JSON.stringify(params.snapshot),
      params.actorId,
    ],
  );
}

function snapshotRef(snapshot: Record<string, unknown>, key: string): string | null {
  const value = snapshot[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export interface EnsureDocumentInput {
  docType: string;
  scopeKey: string;
  tripId?: string | null;
  tripLegId?: string | null;
  builder: () => Promise<Record<string, unknown>>;
  language?: LegDocumentLanguage | string;
  actorId?: string | null;
}

/**
 * Ensure the latest version of a document matches the freshly built snapshot.
 * - no row yet          → insert version 1
 * - stable snapshot same → return latest (no new version)
 * - snapshot changed    → insert version latest + 1
 * A concurrent unique conflict is retried once against the new max version.
 */
export async function ensureDocument(tenantId: string, input: EnsureDocumentInput): Promise<LegDocument> {
  const latest = await getLatestDocumentRow(tenantId, input.scopeKey, input.docType);
  const fresh = await input.builder();
  const language = normalizeDocumentLanguage(input.language ?? latest?.language ?? 'en');
  const tripId = input.tripId ?? snapshotRef(fresh, 'tripId') ?? latest?.trip_id ?? null;
  const tripLegId =
    input.tripLegId ?? snapshotRef(fresh, 'legId') ?? snapshotRef(fresh, 'tripLegId') ?? latest?.trip_leg_id ?? null;
  const actorId = input.actorId ?? null;

  if (!latest) {
    try {
      const inserted = await insertDocumentRow({
        tenantId,
        scopeKey: input.scopeKey,
        docType: input.docType,
        version: 1,
        language,
        snapshot: fresh,
        tripId,
        tripLegId,
        actorId,
      });
      if (!inserted) throw new Error('Failed to create leg document');
      return mapDocumentRow(inserted);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Another request created version 1 first: adopt it when identical,
      // otherwise insert the next version.
      const current = await getLatestDocumentRow(tenantId, input.scopeKey, input.docType);
      if (current && snapshotsEqual(current.snapshot, fresh)) {
        return mapDocumentRow(current);
      }
      const retried = await insertDocumentRow({
        tenantId,
        scopeKey: input.scopeKey,
        docType: input.docType,
        version: current ? Number(current.version) + 1 : 1,
        language,
        snapshot: fresh,
        tripId,
        tripLegId,
        actorId,
      });
      if (!retried) throw new Error('Failed to create leg document');
      return mapDocumentRow(retried);
    }
  }

  if (snapshotsEqual(latest.snapshot, fresh)) {
    return mapDocumentRow(latest);
  }

  try {
    const inserted = await insertDocumentRow({
      tenantId,
      scopeKey: input.scopeKey,
      docType: input.docType,
      version: Number(latest.version) + 1,
      language,
      snapshot: fresh,
      tripId,
      tripLegId,
      actorId,
    });
    if (!inserted) throw new Error('Failed to create leg document version');
    return mapDocumentRow(inserted);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Another request created this version first: re-read and retry once.
    const current = await getLatestDocumentRow(tenantId, input.scopeKey, input.docType);
    if (current && snapshotsEqual(current.snapshot, fresh)) {
      return mapDocumentRow(current);
    }
    const nextVersion = current ? Number(current.version) + 1 : Number(latest.version) + 2;
    const retried = await insertDocumentRow({
      tenantId,
      scopeKey: input.scopeKey,
      docType: input.docType,
      version: nextVersion,
      language,
      snapshot: fresh,
      tripId,
      tripLegId,
      actorId,
    });
    if (!retried) throw new Error('Failed to create leg document version');
    return mapDocumentRow(retried);
  }
}

export async function ensureWorkOrderDocument(
  tenantId: string,
  legId: string,
  opts: EnsureDocumentOptions = {},
): Promise<LegDocument> {
  return ensureDocument(tenantId, {
    docType: WORK_ORDER_DOC_TYPE,
    scopeKey: workOrderScopeKey(legId),
    tripLegId: legId,
    builder: async () => (await buildWorkOrderSnapshot(tenantId, legId)) as unknown as Record<string, unknown>,
    language: opts.language,
    actorId: opts.actorId ?? null,
  });
}

export async function ensureProgrammeConfirmationDocument(
  tenantId: string,
  tripId: string,
  opts: EnsureDocumentOptions = {},
): Promise<LegDocument> {
  return ensureDocument(tenantId, {
    docType: PROGRAMME_CONFIRMATION_DOC_TYPE,
    scopeKey: programmeScopeKey(tripId),
    tripId,
    builder: async () =>
      (await buildProgrammeConfirmationSnapshot(tenantId, tripId)) as unknown as Record<string, unknown>,
    language: opts.language,
    actorId: opts.actorId ?? null,
  });
}

export interface ListDocumentsFilter {
  tripId?: string;
  tripLegId?: string;
  scopeKey?: string;
  docType?: string;
  limit?: number;
}

export async function listDocumentVersions(
  tenantId: string,
  filter: ListDocumentsFilter = {},
): Promise<LegDocument[]> {
  const conditions = ['tenant_id = $1'];
  const values: unknown[] = [tenantId];
  let idx = 2;
  if (filter.tripId) {
    conditions.push(`trip_id = $${idx++}`);
    values.push(filter.tripId);
  }
  if (filter.tripLegId) {
    conditions.push(`trip_leg_id = $${idx++}`);
    values.push(filter.tripLegId);
  }
  if (filter.scopeKey) {
    conditions.push(`scope_key = $${idx++}`);
    values.push(filter.scopeKey);
  }
  if (filter.docType) {
    conditions.push(`doc_type = $${idx++}`);
    values.push(filter.docType);
  }
  let limitSql = '';
  if (typeof filter.limit === 'number' && filter.limit > 0) {
    limitSql = ` LIMIT $${idx++}`;
    values.push(Math.floor(filter.limit));
  }
  const rows = await query<DocumentRow>(
    `SELECT ${DOC_COLUMNS}
       FROM leg_documents
      WHERE ${conditions.join(' AND ')}
      ORDER BY version DESC, created_at DESC${limitSql}`,
    values,
  );
  return (rows || []).map(mapDocumentRow);
}

// ─── PDF rendering (English labels: standard PDF fonts cannot shape Arabic) ───

const PAGE_LEFT = 40;
const PAGE_WIDTH = 515;
const PAGE_TOP = 50;
const PAGE_BOTTOM = 770;

const COLORS = {
  ink: '#0f172a',
  muted: '#475569',
  light: '#64748b',
  line: '#cbd5e1',
  softLine: '#e2e8f0',
  band: '#f1f5f9',
  accent: '#1d4ed8',
};

interface PdfBranding {
  companyName: string;
  timeZone: string;
  generatedAt: string;
}

async function resolvePdfBranding(tenantId: string): Promise<{ companyName: string; timeZone: string }> {
  try {
    const settings = await getTripSettings(tenantId);
    return {
      companyName: settings?.sellerLegalName || 'SEUM',
      timeZone: settings?.timezone || 'Asia/Riyadh',
    };
  } catch {
    return { companyName: 'SEUM', timeZone: 'Asia/Riyadh' };
  }
}

function joinNonEmpty(parts: Array<string | null | undefined>, separator: string): string | null {
  const clean = parts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
  return clean.length > 0 ? clean.join(separator) : null;
}

function formatDateTime(value: string | null | undefined, timeZone: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
  } catch {
    return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

function formatRequirements(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' · ');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== null && v !== undefined && v !== false && v !== '',
    );
    if (entries.length === 0) return null;
    return entries
      .map(([k, v]) => `${k}: ${v && typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(' · ');
  }
  return String(value);
}

function ensureSpace(doc: PDFKit.PDFDocument, y: number, needed: number): number {
  if (y + needed > PAGE_BOTTOM) {
    doc.addPage();
    return PAGE_TOP;
  }
  return y;
}

function drawTitleBlock(
  doc: PDFKit.PDFDocument,
  title: string,
  version: number,
  companyName: string,
  subtitle: string | null,
): number {
  const safeTitle = pdfSafe(title);
  const safeSubtitle = subtitle ? pdfSafe(subtitle) : null;
  const safeCompany = pdfSafe(companyName);
  doc.font(seumFont(doc, true)).fontSize(19).fillColor(COLORS.ink);
  const titleHeight = Math.max(doc.heightOfString(safeTitle, { width: 400 }), 22);
  doc.text(safeTitle, PAGE_LEFT, 40, { width: 400 });
  doc.font(seumFont(doc, true)).fontSize(11).fillColor(COLORS.accent)
    .text(pdfSafe(`Version ${version}`), PAGE_LEFT + 400, 44, { width: PAGE_WIDTH - 400, align: 'right' });

  const subY = 40 + titleHeight + 4;
  doc.font(seumFont(doc, false)).fontSize(10).fillColor(COLORS.muted);
  if (safeSubtitle) doc.text(safeSubtitle, PAGE_LEFT, subY, { width: 340 });
  doc.text(safeCompany, PAGE_LEFT + 340, subY, { width: PAGE_WIDTH - 340, align: 'right' });

  const lineY = subY + 20;
  doc.moveTo(PAGE_LEFT, lineY).lineTo(PAGE_LEFT + PAGE_WIDTH, lineY)
    .strokeColor(COLORS.line).lineWidth(1).stroke();
  return lineY + 14;
}

function drawSectionTitle(doc: PDFKit.PDFDocument, title: string, y: number): number {
  let yy = ensureSpace(doc, y, 30);
  doc.font(seumFont(doc, true)).fontSize(10.5).fillColor(COLORS.accent)
    .text(pdfSafe(title).toUpperCase(), PAGE_LEFT, yy, { width: PAGE_WIDTH });
  yy += 16;
  doc.moveTo(PAGE_LEFT, yy - 4).lineTo(PAGE_LEFT + PAGE_WIDTH, yy - 4)
    .strokeColor(COLORS.line).lineWidth(0.6).stroke();
  return yy + 4;
}

function drawKeyValueGrid(
  doc: PDFKit.PDFDocument,
  entries: Array<[string, string | null | undefined]>,
  y: number,
): number {
  const filtered = entries
    .map(([label, value]) => {
      const normalized = text(value);
      return [pdfSafe(label).toUpperCase(), normalized === null ? null : pdfSafe(normalized)] as [
        string,
        string | null,
      ];
    })
    .filter((entry): entry is [string, string] => entry[1] !== null);
  const colWidth = PAGE_WIDTH / 2;
  let yy = y;

  for (let i = 0; i < filtered.length; i += 2) {
    const pair = filtered.slice(i, i + 2);
    let rowHeight = 28;
    for (const [label, value] of pair) {
      doc.font(seumFont(doc, true)).fontSize(8);
      const labelHeight = doc.heightOfString(label, { width: colWidth - 14 });
      doc.font(seumFont(doc, false)).fontSize(10);
      const valueHeight = doc.heightOfString(value, { width: colWidth - 14 });
      rowHeight = Math.max(rowHeight, labelHeight + valueHeight + 8);
    }
    yy = ensureSpace(doc, yy, rowHeight);
    pair.forEach(([label, value], colIndex) => {
      const x = PAGE_LEFT + colIndex * colWidth;
      doc.font(seumFont(doc, true)).fontSize(8).fillColor(COLORS.light)
        .text(label, x, yy + 2, { width: colWidth - 14 });
      doc.font(seumFont(doc, false)).fontSize(10).fillColor(COLORS.ink)
        .text(value, x, yy + 14, { width: colWidth - 14 });
    });
    yy += rowHeight;
  }
  return yy + 4;
}

interface PdfColumn {
  label: string;
  width: number;
}

function drawTable(doc: PDFKit.PDFDocument, columns: PdfColumn[], rows: string[][], y: number): number {
  const drawHeader = (yy: number): number => {
    doc.rect(PAGE_LEFT, yy, PAGE_WIDTH, 18).fill(COLORS.band);
    doc.font(seumFont(doc, true)).fontSize(8).fillColor(COLORS.ink);
    let x = PAGE_LEFT + 4;
    for (const col of columns) {
      doc.text(pdfSafe(col.label), x, yy + 5, { width: col.width - 8, lineBreak: false });
      x += col.width;
    }
    return yy + 18;
  };

  let yy = ensureSpace(doc, y, 40);
  yy = drawHeader(yy) + 4;
  for (const row of rows) {
    const safeRow = columns.map((_, i) => pdfSafe(row[i] || '—'));
    let rowHeight = 12;
    for (let i = 0; i < columns.length; i += 1) {
      doc.font(seumFont(doc, false)).fontSize(8.5);
      rowHeight = Math.max(rowHeight, doc.heightOfString(safeRow[i], { width: columns[i].width - 8 }));
    }
    rowHeight += 6;
    if (yy + rowHeight > PAGE_BOTTOM) {
      doc.addPage();
      yy = drawHeader(PAGE_TOP) + 4;
    }
    let x = PAGE_LEFT + 4;
    for (let i = 0; i < columns.length; i += 1) {
      doc.font(seumFont(doc, false)).fontSize(8.5).fillColor(COLORS.ink)
        .text(safeRow[i], x, yy, { width: columns[i].width - 8 });
      x += columns[i].width;
    }
    yy += rowHeight;
    doc.moveTo(PAGE_LEFT, yy - 2).lineTo(PAGE_LEFT + PAGE_WIDTH, yy - 2)
      .strokeColor(COLORS.softLine).lineWidth(0.5).stroke();
  }
  return yy + 6;
}

function writeParagraph(
  doc: PDFKit.PDFDocument,
  content: string,
  y: number,
  opts: { bold?: boolean; italic?: boolean; size?: number; color?: string; x?: number; width?: number; gap?: number } = {},
): number {
  // Amiri has no true italic; italic text falls back to the regular weight.
  const font = seumFont(doc, Boolean(opts.bold));
  const safeContent = pdfSafe(content);
  const size = opts.size ?? 9.5;
  const x = opts.x ?? PAGE_LEFT;
  const width = opts.width ?? PAGE_WIDTH;
  doc.font(font).fontSize(size);
  const height = doc.heightOfString(safeContent, { width });
  const yy = ensureSpace(doc, y, height);
  doc.font(font).fontSize(size).fillColor(opts.color ?? COLORS.ink).text(safeContent, x, yy, { width });
  return yy + height + (opts.gap ?? 2);
}

function stampFooters(doc: PDFKit.PDFDocument, version: number, generatedAt: string): void {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font(seumFont(doc, false)).fontSize(8).fillColor(COLORS.light)
      .text(pdfSafe(`Version ${version} · generated ${generatedAt}`), PAGE_LEFT, 806, {
        width: PAGE_WIDTH,
        align: 'center',
        lineBreak: false,
      });
    doc.page.margins.bottom = bottomMargin;
  }
}

function renderToBuffer(
  paint: (doc: PDFKit.PDFDocument, branding: PdfBranding) => void,
  branding: { companyName: string; timeZone: string },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: PAGE_LEFT, bufferPages: true });
      registerSeumPdfFonts(doc);
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err: Error) => reject(err));
      const generatedAt = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
      paint(doc, { ...branding, generatedAt });
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function paintWorkOrderPdf(doc: PDFKit.PDFDocument, document: LegDocument, branding: PdfBranding): void {
  const s = (document.snapshot || {}) as unknown as Partial<WorkOrderSnapshot>;
  const legCode = s.legCode || document.tripLegId || 'Leg';
  let y = drawTitleBlock(
    doc,
    `WORK ORDER — ${legCode}`,
    document.version,
    branding.companyName,
    joinNonEmpty([s.tripNumber, s.tripTitle], ' · '),
  );

  // Leg details
  y = drawSectionTitle(doc, 'Leg details', y);
  const details: Array<[string, string | null]> = [
    ['Trip', joinNonEmpty([s.tripNumber, s.tripTitle], ' · ')],
    ['Group', s.groupNo || null],
    ['Group leader', joinNonEmpty([s.groupLeader, s.groupLeaderPhone], ' · ')],
    ['Agent', s.agentName || null],
    ['Date', s.legDate || null],
    [
      'Times',
      joinNonEmpty(
        [
          s.departureTime ? `Departure ${s.departureTime}` : null,
          s.arrivalTime ? `Arrival ${s.arrivalTime}` : null,
        ],
        ' · ',
      ),
    ],
    ['Pickup point', s.pickupPoint || null],
    ['Pickup time', formatDateTime(s.pickupAt, branding.timeZone)],
    ['Route', joinNonEmpty([s.origin, s.destination], ' → ')],
    [
      'Flight',
      joinNonEmpty(
        [
          s.flightNumber || null,
          s.flightAirline || null,
          s.flightTerminal ? `Terminal ${s.flightTerminal}` : null,
          s.landingTime ? `Landing ${formatDateTime(s.landingTime, branding.timeZone)}` : null,
        ],
        ' · ',
      ),
    ],
    ['Status', s.status ? String(s.status).replace(/_/g, ' ') : null],
    ['Vehicle type', s.vehicleType || null],
    ['Required vehicles', s.requiredVehicles != null ? String(s.requiredVehicles) : null],
    ['Luggage', s.luggage || null],
    ['Special requests', s.specialRequests || null],
  ];
  y = drawKeyValueGrid(doc, details, y);

  // Vehicle requirements
  const requirements = formatRequirements(s.vehicleRequirements);
  if (requirements) {
    y = drawSectionTitle(doc, 'Vehicle requirements', y);
    y = writeParagraph(doc, requirements, y, { size: 9.5, color: COLORS.ink, gap: 8 });
  }

  // Vehicles & drivers
  y = drawSectionTitle(doc, 'Vehicles & drivers', y);
  const assignments = Array.isArray(s.assignments) ? s.assignments : [];
  if (assignments.length === 0) {
    y = writeParagraph(doc, 'No vehicle or driver assigned yet.', y, {
      italic: true,
      color: COLORS.light,
      gap: 8,
    });
  } else {
    const vehicleColumns: PdfColumn[] = [
      { label: 'Plate', width: 78 },
      { label: 'Vehicle', width: 62 },
      { label: 'Driver', width: 125 },
      { label: 'Second driver', width: 125 },
      { label: 'Partner', width: 125 },
    ];
    const rows = assignments.map((a) => [
      a.plateNumber || '—',
      a.vehicleType || '—',
      joinNonEmpty([a.driverName, a.driverPhone], '\n') || '—',
      joinNonEmpty([a.secondDriverName, a.secondDriverPhone], '\n') || '—',
      a.isPartner ? a.partnerCompanyName || 'Partner' : '—',
    ]);
    y = drawTable(doc, vehicleColumns, rows, y) + 4;
  }

  // Passengers
  const passengers = Array.isArray(s.passengers) ? s.passengers : [];
  const passengerCount = s.passengerCount != null ? Number(s.passengerCount) : passengers.length;
  y = drawSectionTitle(doc, `Passengers (${Number.isFinite(passengerCount) ? passengerCount : passengers.length})`, y);
  if (passengers.length === 0) {
    y = writeParagraph(doc, 'Passenger names not provided.', y, {
      italic: true,
      color: COLORS.light,
      gap: 8,
    });
  } else {
    const passengerColumns: PdfColumn[] = [
      { label: 'Seat', width: 70 },
      { label: 'Passenger', width: 445 },
    ];
    const rows = passengers.map((p, index) => [p.seatNumber || `#${index + 1}`, p.name || '—']);
    y = drawTable(doc, passengerColumns, rows, y) + 4;
  }

  stampFooters(doc, document.version, branding.generatedAt);
}

function pickFirst(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = obj[key];
    if (value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return null;
}

function formatFlight(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string') return item;
  if (typeof item !== 'object') return String(item);
  const obj = item as Record<string, unknown>;
  const flightNo = text(pickFirst(obj, ['flightNo', 'flightNumber', 'flight_number', 'flight', 'number', 'no']));
  const airline = text(pickFirst(obj, ['airline', 'flightAirline', 'flight_airline']));
  const from = text(pickFirst(obj, ['from', 'origin', 'departure']));
  const to = text(pickFirst(obj, ['to', 'destination', 'arrival']));
  const date = text(pickFirst(obj, ['date', 'flightDate', 'flight_date']));
  const time = text(pickFirst(obj, ['time', 'departureTime', 'flight_time']));
  const type = text(pickFirst(obj, ['flightType', 'flight_type', 'type']));

  const parts: string[] = [];
  const first = joinNonEmpty([flightNo, airline], ' · ');
  if (first) parts.push(first);
  if (from || to) parts.push(`${from || '—'} → ${to || '—'}`);
  const when = joinNonEmpty([date, time], ' ');
  if (when) parts.push(when);
  if (type) parts.push(`(${type})`);
  return parts.join(' · ') || JSON.stringify(item);
}

function formatHotel(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string') return item;
  if (typeof item !== 'object') return String(item);
  const obj = item as Record<string, unknown>;
  const city = text(pickFirst(obj, ['city']));
  const hotel = text(pickFirst(obj, ['hotel', 'hotelName', 'hotel_name', 'name']));
  const from = text(pickFirst(obj, ['from', 'checkIn', 'check_in']));
  const to = text(pickFirst(obj, ['to', 'checkOut', 'check_out']));
  return (
    joinNonEmpty([joinNonEmpty([city, hotel], ' · '), joinNonEmpty([from, to], ' → ')], ' · ') ||
    JSON.stringify(item)
  );
}

function paintProgrammeConfirmationPdf(doc: PDFKit.PDFDocument, document: LegDocument, branding: PdfBranding): void {
  const s = (document.snapshot || {}) as unknown as Partial<ProgrammeConfirmationSnapshot>;
  let y = drawTitleBlock(
    doc,
    'PROGRAMME CONFIRMATION',
    document.version,
    branding.companyName,
    joinNonEmpty([s.tripNumber, s.tripTitle], ' · '),
  );

  // Trip summary
  y = drawSectionTitle(doc, 'Trip details', y);
  const legs = Array.isArray(s.legs) ? s.legs : [];
  const flights = Array.isArray(s.flights) ? s.flights : [];
  const hotels = Array.isArray(s.hotels) ? s.hotels : [];
  const details: Array<[string, string | null]> = [
    ['Trip number', s.tripNumber || null],
    ['Trip title', s.tripTitle || null],
    ['Agent', s.agentName || null],
    ['Group no', s.groupNo || null],
    ['Group name', s.groupName || null],
    ['Nusuk group no', s.nusukGroupNo || null],
    ['Supervisor', s.supervisorName || null],
    ['Date', s.scheduledDate || null],
    ['Start time', s.scheduledStartTime || null],
    ['Passengers', s.noOfPax != null ? String(s.noOfPax) : null],
    ['Vehicles', joinNonEmpty([s.vehicleType, s.vehicleCount != null ? `${s.vehicleCount} vehicle(s)` : null], ' · ')],
    ['Legs', String(legs.length)],
  ];
  y = drawKeyValueGrid(doc, details, y);

  // Flights
  y = drawSectionTitle(doc, 'Flights', y);
  if (flights.length === 0) {
    y = writeParagraph(doc, 'No flights listed.', y, { italic: true, color: COLORS.light, gap: 8 });
  } else {
    for (const flight of flights) {
      const line = formatFlight(flight);
      if (line) y = writeParagraph(doc, `• ${line}`, y, { size: 9.5, x: PAGE_LEFT + 4, width: PAGE_WIDTH - 4, gap: 2 });
    }
    y += 6;
  }

  // Hotels
  y = drawSectionTitle(doc, 'Hotels', y);
  if (hotels.length === 0) {
    y = writeParagraph(doc, 'No hotels listed.', y, { italic: true, color: COLORS.light, gap: 8 });
  } else {
    for (const hotel of hotels) {
      const line = formatHotel(hotel);
      if (line) y = writeParagraph(doc, `• ${line}`, y, { size: 9.5, x: PAGE_LEFT + 4, width: PAGE_WIDTH - 4, gap: 2 });
    }
    y += 6;
  }

  // Legs
  y = drawSectionTitle(doc, `Legs (${legs.length})`, y);
  if (legs.length === 0) {
    y = writeParagraph(doc, 'No legs have been scheduled yet.', y, {
      italic: true,
      color: COLORS.light,
      gap: 8,
    });
  }
  for (const leg of legs) {
    y = ensureSpace(doc, y, 56);
    const legTitle = `${leg.legCode || (leg.legNo != null ? `Leg ${leg.legNo}` : 'Leg')} · ${leg.origin || '—'} → ${leg.destination || '—'}`;
    y = writeParagraph(doc, legTitle, y, { bold: true, size: 10.5, color: COLORS.ink, gap: 2 });

    const timing = [
      `Date: ${leg.legDate || '—'}`,
      leg.departureTime ? `Departure ${leg.departureTime}` : null,
      leg.arrivalTime ? `Arrival ${leg.arrivalTime}` : null,
      leg.status ? `Status: ${String(leg.status).replace(/_/g, ' ')}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    y = writeParagraph(doc, timing, y, { size: 9, color: COLORS.muted, gap: 2 });

    const flightText = joinNonEmpty(
      [leg.flightNumber || null, leg.flightAirline || null, leg.flightTerminal ? `Terminal ${leg.flightTerminal}` : null],
      ' · ',
    );
    const extra = [
      flightText ? `Flight: ${flightText}` : null,
      leg.pickupPoint ? `Pickup: ${leg.pickupPoint}` : null,
      leg.paxPlanned != null ? `Pax: ${leg.paxPlanned}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    if (extra) y = writeParagraph(doc, extra, y, { size: 9, color: COLORS.muted, gap: 3 });

    const vehicles = Array.isArray(leg.vehicles) ? leg.vehicles : [];
    if (vehicles.length === 0) {
      y = writeParagraph(doc, 'No vehicle assigned yet.', y, {
        italic: true,
        size: 9,
        color: COLORS.light,
        x: PAGE_LEFT + 8,
        width: PAGE_WIDTH - 8,
        gap: 2,
      });
    } else {
      for (const vehicle of vehicles) {
        const line = `• ${vehicle.plateNumber || '—'} · ${vehicle.vehicleType || '—'} · Driver: ${vehicle.driverName || '—'}${
          vehicle.secondDriverName ? ` · 2nd driver: ${vehicle.secondDriverName}` : ''
        }${vehicle.isPartner ? ` · Partner: ${vehicle.partnerCompanyName || 'Partner'}` : ''}`;
        y = writeParagraph(doc, line, y, {
          size: 9,
          color: COLORS.ink,
          x: PAGE_LEFT + 8,
          width: PAGE_WIDTH - 8,
          gap: 1,
        });
      }
    }
    y += 8;
  }

  stampFooters(doc, document.version, branding.generatedAt);
}

export interface GeneratedPdfFile {
  buffer: Buffer;
  document: LegDocument;
}

/**
 * Ensure the latest work order, render it as an A4 PDF and return both the
 * buffer and the document metadata (for the download filename).
 */
export async function generateWorkOrderPdfFile(
  tenantId: string,
  legId: string,
  opts: EnsureDocumentOptions = {},
): Promise<GeneratedPdfFile> {
  const document = await ensureWorkOrderDocument(tenantId, legId, opts);
  const branding = await resolvePdfBranding(tenantId);
  const buffer = await renderToBuffer((doc, b) => paintWorkOrderPdf(doc, document, b), branding);
  return { buffer, document };
}

export async function generateWorkOrderPdf(
  tenantId: string,
  legId: string,
  opts: EnsureDocumentOptions = {},
): Promise<Buffer> {
  const { buffer } = await generateWorkOrderPdfFile(tenantId, legId, opts);
  return buffer;
}

export async function generateProgrammeConfirmationPdfFile(
  tenantId: string,
  tripId: string,
  opts: EnsureDocumentOptions = {},
): Promise<GeneratedPdfFile> {
  const document = await ensureProgrammeConfirmationDocument(tenantId, tripId, opts);
  const branding = await resolvePdfBranding(tenantId);
  const buffer = await renderToBuffer((doc, b) => paintProgrammeConfirmationPdf(doc, document, b), branding);
  return { buffer, document };
}

export async function generateProgrammeConfirmationPdf(
  tenantId: string,
  tripId: string,
  opts: EnsureDocumentOptions = {},
): Promise<Buffer> {
  const { buffer } = await generateProgrammeConfirmationPdfFile(tenantId, tripId, opts);
  return buffer;
}

// ─── Recipient-scoped access for automatic-message PDF links (D23) ───

/**
 * A driver may download only the work orders of legs where they hold an
 * approved assignment (primary or second driver). Everyone else gets a 404 so
 * leg ids cannot be probed.
 */
export async function assertDriverLegAccess(tenantId: string, legId: string, userId: string): Promise<void> {
  const row = await queryOne<{ allowed: number }>(
    `SELECT 1 AS allowed
       FROM trip_leg_assignments
      WHERE trip_leg_id = $1 AND tenant_id = $2
        AND COALESCE(approval_status, 'approved') = 'approved'
        AND (driver_id = $3 OR second_driver_id = $3)
      LIMIT 1`,
    [legId, tenantId, userId],
  );
  if (!row) throw new NotFoundError('Leg not found');
}

/**
 * An agent login may download only the programme confirmation of trips that
 * belong to the agent (company customer) linked to that login.
 */
export async function assertAgentTripAccess(
  tenantId: string,
  tripId: string,
  userId: string,
): Promise<{ agentId: string }> {
  const agent = await getAgentContext(tenantId, userId);
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM trips
      WHERE tenant_id = $1 AND id = $2 AND agent_id = $3 AND deleted_at IS NULL
      LIMIT 1`,
    [tenantId, tripId, agent.id],
  );
  if (!row) throw new NotFoundError('Trip not found');
  return { agentId: String(agent.id) };
}

export async function generateDriverWorkOrderPdfFile(
  tenantId: string,
  legId: string,
  userId: string,
  opts: EnsureDocumentOptions = {},
): Promise<GeneratedPdfFile> {
  await assertDriverLegAccess(tenantId, legId, userId);
  return generateWorkOrderPdfFile(tenantId, legId, opts);
}

export async function generateAgentProgrammeConfirmationPdfFile(
  tenantId: string,
  tripId: string,
  userId: string,
  opts: EnsureDocumentOptions = {},
): Promise<GeneratedPdfFile> {
  await assertAgentTripAccess(tenantId, tripId, userId);
  return generateProgrammeConfirmationPdfFile(tenantId, tripId, opts);
}

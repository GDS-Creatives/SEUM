import { v4 as uuid } from 'uuid';
import { query, transaction } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ValidationError } from '../utils/errors';
import { emitToTenant, REALTIME_EVENTS } from '../realtime/socket';
import { syncTripRollup, syncTripScheduleFromEarliestLeg } from './tripLegService';
import { recalcTripOpsStatus } from './tripLegWorkflowService';

/**
 * D25 — Live operations screen by leg.
 *
 * One screen for the day's operations, grouped into:
 *  - runningNow : legs currently in progress (en_route / at_pickup / picked_up / delayed)
 *  - late       : not-started legs (scheduled / assigned) whose pickup/effective start
 *                 has already passed — minutes late, minimum 1
 *  - next2h     : scheduled / assigned legs whose effective start is in [now, now + 2h]
 *  - unassigned : scheduled / assigned legs on the selected date with zero active assignments
 *  - notClosed  : earlier-day legs that are still open (capped at 50)
 *
 * Timezone: Riyadh is UTC+3 with no DST. All scheduled wall-clock values
 * (leg_date + departure_time / arrival_time) are interpreted as Riyadh local
 * time; pickup_at is an absolute TIMESTAMPTZ when present.
 *
 * "lateMinutes" (deterministic, client clarification 27 Dec 2026):
 *   Only for not-started legs (status 'scheduled' or 'assigned') whose
 *   effective start is already in the past:
 *     max(1, floor((now - effectiveStart) / 60000))
 *   Running legs are never in `late` and always have lateMinutes = 0; a
 *   delayed running leg is shown through its 'delayed' status badge instead.
 *
 * "timeLeftSeconds":
 *   - running legs  -> seconds until scheduled arrival (0 once past it)
 *   - scheduled/assigned legs -> seconds until effective start (0 once past it)
 *   - null when the needed timestamp is unavailable.
 *
 * Data is loaded in at most 3 batched queries (legs, assignments+vehicles,
 * latest GPS position per assigned bus) to avoid N+1.
 */

export const RIYADH_TIMEZONE = 'Asia/Riyadh';
export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
export const NEXT_WINDOW_MS = 2 * 60 * 60 * 1000;
export const NOT_CLOSED_LIMIT = 50;

const RUNNING_STATUSES = new Set(['en_route', 'at_pickup', 'picked_up', 'delayed']);
const UPCOMING_STATUSES = new Set(['scheduled', 'assigned']);
const CLOSED_STATUSES = new Set(['completed', 'cancelled']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface LivePosition {
  latitude: number;
  longitude: number;
  recordedAt: string;
  ageSeconds: number;
  source: string | null;
}

export interface LiveVehicle {
  busId: string | null;
  plateNumber: string;
  vehicleType: string | null;
  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  secondDriverId: string | null;
  secondDriverName: string | null;
  secondDriverPhone: string | null;
  isPartner: boolean;
  partnerCompanyName: string | null;
}

export interface LiveOperationRow {
  legId: string;
  legCode: string | null;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  legDate: string;
  origin: string;
  destination: string;
  departureTime: string | null;
  arrivalTime: string | null;
  effectiveStart: string | null;
  status: string;
  paxPlanned: number | null;
  paxActual: number | null;
  delayReason: string | null;
  requiredVehicles: number;
  vehicles: LiveVehicle[];
  lastPosition: LivePosition | null;
  timeLeftSeconds: number | null;
  lateMinutes: number;
  notClosed: boolean;
}

export interface LiveOperationsSummary {
  runningNow: number;
  late: number;
  next2h: number;
  unassigned: number;
  notClosed: number;
}

export interface LiveOperationsResult {
  date: string;
  now: string;
  timezone: typeof RIYADH_TIMEZONE;
  summary: LiveOperationsSummary;
  runningNow: LiveOperationRow[];
  late: LiveOperationRow[];
  next2h: LiveOperationRow[];
  unassigned: LiveOperationRow[];
  notClosed: LiveOperationRow[];
}

// ─── pure helpers (exported for tests) ───

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function toIsoDate(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

/** Today's calendar date in Riyadh (UTC+3, no DST) as YYYY-MM-DD. */
export function riyadhDateString(now: Date = new Date()): string {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  return new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

/** Normalize a DB time value ("08:00:00", "8:00") to "HH:MM"; null when invalid/empty. */
export function normalizeTimeString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return `${pad2(value.getUTCHours())}:${pad2(value.getUTCMinutes())}`;
  }
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

/** Convert a Riyadh wall-clock date + time to a UTC epoch millisecond value. */
export function riyadhDateTimeToMs(legDate: unknown, time: unknown): number | null {
  const day = toIsoDate(legDate);
  if (!isValidIsoDate(day)) return null;
  const normalized = normalizeTimeString(time);
  if (!normalized) return null;
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = normalized.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - RIYADH_OFFSET_MS;
}

function toInstantMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = new Date(String(value)).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export interface ClassifyLegTimeInput {
  legDate: unknown;
  departureTime?: unknown;
  arrivalTime?: unknown;
  pickupAt?: unknown;
  status?: string | null;
}

export interface LegTimeClassification {
  effectiveStartMs: number | null;
  scheduledEndMs: number | null;
  effectiveStart: string | null;
  scheduledEnd: string | null;
  isRunning: boolean;
  isScheduledStatus: boolean;
  /** True when a scheduled/assigned leg is past its pickup/effective start. */
  isLateNotStarted: boolean;
  isInNext2h: boolean;
  lateMinutes: number;
  timeLeftSeconds: number | null;
}

/**
 * Pure D25 time classifier. `now` may be a Date or epoch ms so tests stay
 * deterministic without mocking the clock.
 */
export function classifyRiyadhTime(
  leg: ClassifyLegTimeInput,
  now: Date | number = new Date(),
): LegTimeClassification {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const status = String(leg.status || 'scheduled');
  const isRunning = RUNNING_STATUSES.has(status);
  const isScheduledStatus = UPCOMING_STATUSES.has(status);

  const pickupMs = toInstantMs(leg.pickupAt);
  const departure = normalizeTimeString(leg.departureTime);
  const arrival = normalizeTimeString(leg.arrivalTime);
  const scheduledStartMs = departure ? riyadhDateTimeToMs(leg.legDate, departure) : null;
  const effectiveStartMs = pickupMs !== null ? pickupMs : scheduledStartMs;
  const scheduledEndMs = arrival
    ? riyadhDateTimeToMs(leg.legDate, arrival)
    : departure
      ? riyadhDateTimeToMs(leg.legDate, departure)
      : null;

  // "Late" = pickup/effective start has passed while the leg is still not
  // started (scheduled / assigned). Minimum 1 minute once pickup time passes.
  // Running legs (including delayed) are never late here.
  const isLateNotStarted =
    isScheduledStatus
    && effectiveStartMs !== null
    && effectiveStartMs < nowMs;
  const lateMinutes = isLateNotStarted
    ? Math.max(1, Math.floor((nowMs - (effectiveStartMs as number)) / 60000))
    : 0;

  let timeLeftSeconds: number | null = null;
  if (isRunning && scheduledEndMs !== null) {
    timeLeftSeconds = Math.max(0, Math.round((scheduledEndMs - nowMs) / 1000));
  } else if (isScheduledStatus && effectiveStartMs !== null) {
    timeLeftSeconds = Math.max(0, Math.round((effectiveStartMs - nowMs) / 1000));
  }

  const isInNext2h =
    isScheduledStatus
    && effectiveStartMs !== null
    && effectiveStartMs >= nowMs
    && effectiveStartMs <= nowMs + NEXT_WINDOW_MS;

  return {
    effectiveStartMs,
    scheduledEndMs,
    effectiveStart: effectiveStartMs !== null ? new Date(effectiveStartMs).toISOString() : null,
    scheduledEnd: scheduledEndMs !== null ? new Date(scheduledEndMs).toISOString() : null,
    isRunning,
    isScheduledStatus,
    isLateNotStarted,
    isInNext2h,
    lateMinutes,
    timeLeftSeconds,
  };
}

// ─── batched queries ───

const LEGS_SQL = `
  SELECT tl.id, tl.trip_id, tl.leg_no, tl.leg_code, tl.origin, tl.destination,
         tl.leg_date, tl.departure_time, tl.arrival_time, tl.pickup_at,
         tl.started_at, tl.estimated_at, tl.status, tl.delay_reason,
         tl.pax_planned, tl.pax_actual,
         t.trip_number, t.trip_title, t.group_no,
         t.vehicle_count AS trip_vehicle_count
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
   WHERE tl.tenant_id = $1
     AND tl.status NOT IN ('completed', 'cancelled')
     AND t.status NOT IN ('cancelled', 'completed')
     AND (
       tl.status IN ('en_route', 'at_pickup', 'picked_up', 'delayed')
       OR tl.leg_date <= $2::date
       OR (
         tl.status IN ('scheduled', 'assigned')
         AND COALESCE(tl.pickup_at, (tl.leg_date + tl.departure_time) AT TIME ZONE 'Asia/Riyadh')
             <= $3::timestamptz
       )
     )
   ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no
`;

const ASSIGNMENTS_SQL = `
  SELECT a.trip_leg_id, a.id AS assignment_id,
         a.bus_id, a.driver_id, a.second_driver_id,
         a.partner_vehicle_id, a.partner_driver_id,
         b.plate_number AS bus_plate_number, b.vehicle_type AS bus_vehicle_type,
         pv.plate_number AS partner_plate_number, pv.vehicle_type AS partner_vehicle_type,
         u.name AS driver_user_name, u.phone AS driver_user_phone,
         u2.name AS second_driver_name, u2.phone AS second_driver_phone,
         pd.name AS partner_driver_name, pd.phone AS partner_driver_phone,
         COALESCE(pc.name, pc2.name) AS partner_company_name
    FROM trip_leg_assignments a
    LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
    LEFT JOIN users u ON u.id = a.driver_id AND u.tenant_id = a.tenant_id
    LEFT JOIN users u2 ON u2.id = a.second_driver_id AND u2.tenant_id = a.tenant_id
    LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
    LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc2 ON pc2.id = pv.partner_company_id AND pc2.tenant_id = pv.tenant_id
   WHERE a.tenant_id = $1
     AND a.trip_leg_id = ANY($2::uuid[])
     AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
   ORDER BY a.trip_leg_id, a.id
`;

const POSITIONS_SQL = `
  SELECT DISTINCT ON (p.bus_id) p.bus_id, p.latitude, p.longitude, p.recorded_at, p.source
    FROM gps_positions p
   WHERE p.tenant_id = $1
     AND p.bus_id = ANY($2::uuid[])
   ORDER BY p.bus_id, p.recorded_at DESC
`;

function mapAssignmentToVehicle(row: any): LiveVehicle {
  const isPartner = Boolean(row.partner_vehicle_id || row.partner_driver_id || row.partner_company_name);
  const usePartnerVehicle = Boolean(row.partner_vehicle_id);
  const plateNumber = String(
    usePartnerVehicle
      ? (row.partner_plate_number || row.bus_plate_number || '')
      : (row.bus_plate_number || row.partner_plate_number || ''),
  );
  const vehicleType = (
    usePartnerVehicle
      ? (row.partner_vehicle_type || row.bus_vehicle_type)
      : (row.bus_vehicle_type || row.partner_vehicle_type)
  ) || null;

  const ownDriverName = row.driver_user_name || null;
  const ownDriverPhone = row.driver_user_phone || null;
  const partnerDriverName = row.partner_driver_name || null;
  const partnerDriverPhone = row.partner_driver_phone || null;

  let driverId: string | null = null;
  let driverName: string | null = null;
  let driverPhone: string | null = null;
  if (row.driver_id) {
    driverId = String(row.driver_id);
    driverName = ownDriverName;
    driverPhone = ownDriverPhone;
  } else if (row.partner_driver_id) {
    driverId = String(row.partner_driver_id);
    driverName = partnerDriverName;
    driverPhone = partnerDriverPhone;
  }

  return {
    busId: row.bus_id ? String(row.bus_id) : null,
    plateNumber,
    vehicleType,
    driverId,
    driverName,
    driverPhone,
    secondDriverId: row.second_driver_id ? String(row.second_driver_id) : null,
    secondDriverName: row.second_driver_name || null,
    secondDriverPhone: row.second_driver_phone || null,
    isPartner,
    partnerCompanyName: isPartner ? (row.partner_company_name || null) : null,
  };
}

function mapPositionRow(row: any, nowMs: number): LivePosition | null {
  const recordedMs = toInstantMs(row.recorded_at);
  const latitude = Number(row.latitude);
  const longitude = Number(row.longitude);
  if (recordedMs === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    latitude,
    longitude,
    recordedAt: new Date(recordedMs).toISOString(),
    ageSeconds: Math.max(0, Math.round((nowMs - recordedMs) / 1000)),
    source: row.source ?? null,
  };
}

interface Entry {
  row: LiveOperationRow;
  timing: LegTimeClassification;
  legNo: number;
  legDate: string;
  startedAtMs: number | null;
}

function compareStarted(a: Entry, b: Entry): number {
  const ka = a.startedAtMs ?? a.timing.effectiveStartMs ?? Number.POSITIVE_INFINITY;
  const kb = b.startedAtMs ?? b.timing.effectiveStartMs ?? Number.POSITIVE_INFINITY;
  if (ka !== kb) return ka - kb;
  if (a.legDate !== b.legDate) return a.legDate < b.legDate ? -1 : 1;
  return a.legNo - b.legNo;
}

function compareEffectiveStart(a: Entry, b: Entry): number {
  const ka = a.timing.effectiveStartMs ?? Number.POSITIVE_INFINITY;
  const kb = b.timing.effectiveStartMs ?? Number.POSITIVE_INFINITY;
  if (ka !== kb) return ka - kb;
  if (a.legDate !== b.legDate) return a.legDate < b.legDate ? -1 : 1;
  return a.legNo - b.legNo;
}

function compareNotClosed(a: Entry, b: Entry): number {
  if (a.legDate !== b.legDate) return a.legDate < b.legDate ? 1 : -1;
  return a.legNo - b.legNo;
}

// ─── main service ───

export async function getLiveOperations(
  tenantId: string,
  params: { date?: string; now?: Date } = {},
): Promise<LiveOperationsResult> {
  const nowDate = params.now instanceof Date && !Number.isNaN(params.now.getTime())
    ? params.now
    : new Date();
  const selectedDate = params.date === undefined || params.date === null
    ? riyadhDateString(nowDate)
    : String(params.date).trim();
  if (!isValidIsoDate(selectedDate)) {
    throw new ValidationError([{ field: 'date', message: 'Date must be a valid YYYY-MM-DD date' }]);
  }

  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const windowEndIso = new Date(nowMs + NEXT_WINDOW_MS).toISOString();

  const legRows = (await query<any>(LEGS_SQL, [tenantId, selectedDate, windowEndIso])) || [];
  const legIds = legRows
    .map((row) => (row?.id ? String(row.id) : ''))
    .filter((id): id is string => id.length > 0);

  let assignmentRows: any[] = [];
  let positionRows: any[] = [];
  if (legIds.length > 0) {
    assignmentRows = (await query<any>(ASSIGNMENTS_SQL, [tenantId, legIds])) || [];
    const busIds = Array.from(new Set(
      assignmentRows
        .map((row) => (row?.bus_id ? String(row.bus_id) : ''))
        .filter((id): id is string => id.length > 0),
    ));
    if (busIds.length > 0) {
      positionRows = (await query<any>(POSITIONS_SQL, [tenantId, busIds])) || [];
    }
  }

  const vehiclesByLeg = new Map<string, LiveVehicle[]>();
  for (const row of assignmentRows) {
    if (!row?.trip_leg_id) continue;
    const legId = String(row.trip_leg_id);
    const list = vehiclesByLeg.get(legId) || [];
    list.push(mapAssignmentToVehicle(row));
    vehiclesByLeg.set(legId, list);
  }

  const positionByBus = new Map<string, LivePosition>();
  for (const row of positionRows) {
    if (!row?.bus_id) continue;
    const position = mapPositionRow(row, nowMs);
    if (position) positionByBus.set(String(row.bus_id), position);
  }

  const entries: Entry[] = [];
  for (const dbRow of legRows) {
    if (!dbRow?.id) continue;
    const legDate = toIsoDate(dbRow.leg_date);
    const status = String(dbRow.status || 'scheduled');
    if (CLOSED_STATUSES.has(status)) continue;

    const legId = String(dbRow.id);
    const vehicles = vehiclesByLeg.get(legId) || [];

    // Freshest latest-position among the own-fleet buses assigned to this leg.
    let lastPosition: LivePosition | null = null;
    for (const vehicle of vehicles) {
      if (!vehicle.busId) continue;
      const position = positionByBus.get(vehicle.busId);
      if (!position) continue;
      if (!lastPosition || position.recordedAt > lastPosition.recordedAt) {
        lastPosition = position;
      }
    }

    const timing = classifyRiyadhTime(
      {
        legDate,
        departureTime: dbRow.departure_time,
        arrivalTime: dbRow.arrival_time,
        pickupAt: dbRow.pickup_at,
        status,
      },
      nowMs,
    );

    const tripVehicleCount = Number(dbRow.trip_vehicle_count);
    const requiredVehicles = Number.isFinite(tripVehicleCount) && tripVehicleCount >= 1
      ? Math.floor(tripVehicleCount)
      : 1;

    const row: LiveOperationRow = {
      legId,
      legCode: dbRow.leg_code || null,
      tripId: String(dbRow.trip_id),
      tripNumber: dbRow.trip_number ?? null,
      tripTitle: dbRow.trip_title ?? null,
      groupNo: dbRow.group_no ?? null,
      legDate,
      origin: dbRow.origin || '',
      destination: dbRow.destination || '',
      departureTime: normalizeTimeString(dbRow.departure_time),
      arrivalTime: normalizeTimeString(dbRow.arrival_time),
      effectiveStart: timing.effectiveStart,
      status,
      paxPlanned: dbRow.pax_planned === null || dbRow.pax_planned === undefined ? null : Number(dbRow.pax_planned),
      paxActual: dbRow.pax_actual === null || dbRow.pax_actual === undefined ? null : Number(dbRow.pax_actual),
      delayReason: dbRow.delay_reason ?? null,
      requiredVehicles,
      vehicles,
      lastPosition,
      timeLeftSeconds: timing.timeLeftSeconds,
      lateMinutes: timing.lateMinutes,
      notClosed: legDate < selectedDate,
    };

    entries.push({
      row,
      timing,
      legNo: Number(dbRow.leg_no) || 0,
      legDate,
      startedAtMs: toInstantMs(dbRow.started_at),
    });
  }

  const runningEntries = entries
    .filter((entry) => entry.timing.isRunning)
    .sort(compareStarted);
  const lateEntries = entries
    .filter((entry) => entry.timing.isLateNotStarted)
    .sort(compareEffectiveStart);
  const next2hEntries = entries
    .filter((entry) => entry.timing.isInNext2h)
    .sort(compareEffectiveStart);
  const unassignedEntries = entries
    .filter(
      (entry) =>
        entry.row.legDate === selectedDate
        && UPCOMING_STATUSES.has(entry.row.status)
        && entry.row.vehicles.length === 0,
    )
    .sort(compareEffectiveStart);
  const notClosedEntries = entries
    .filter((entry) => entry.row.legDate < selectedDate)
    .sort(compareNotClosed)
    .slice(0, NOT_CLOSED_LIMIT);

  const runningNow = runningEntries.map((entry) => entry.row);
  const late = lateEntries.map((entry) => entry.row);
  const next2h = next2hEntries.map((entry) => entry.row);
  const unassigned = unassignedEntries.map((entry) => entry.row);
  const notClosed = notClosedEntries.map((entry) => ({ ...entry.row, notClosed: true }));

  return {
    date: selectedDate,
    now: nowIso,
    timezone: RIYADH_TIMEZONE,
    summary: {
      runningNow: runningNow.length,
      late: late.length,
      next2h: next2h.length,
      unassigned: unassigned.length,
      notClosed: notClosed.length,
    },
    runningNow,
    late,
    next2h,
    unassigned,
    notClosed,
  };
}

// ─── Bulk close of old unclosed legs ───

export const DEFAULT_CLOSE_OLD_LEGS_REASON = 'Closed as old unclosed leg';
export const MAX_CLOSE_REASON_LENGTH = 500;

export interface CloseOldLegsInput {
  /** Explicit tenant-scoped leg ids; when non-empty, olderThanDate is ignored. */
  legIds?: string[];
  /** Close open legs with leg_date strictly before this Riyadh calendar date. */
  olderThanDate?: string;
  reason?: string;
}

export interface CloseOldLegsResult {
  closed: number;
  legIds: string[];
}

function resultRows(result: any): any[] {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.rows)) return result.rows;
  return [];
}

/**
 * B39: one-step bulk close of old unclosed legs. Cancels the legs as company,
 * records assignment history for the freed buses/drivers, removes the active
 * assignments and writes an audit log row.
 */
export async function closeOldLegs(
  tenantId: string,
  actor: { userId: string },
  input: CloseOldLegsInput = {},
): Promise<CloseOldLegsResult> {
  const errors: { field?: string; message: string }[] = [];

  let reason = input.reason === undefined || input.reason === null ? '' : String(input.reason).trim();
  if (!reason) reason = DEFAULT_CLOSE_OLD_LEGS_REASON;
  if (reason.length > MAX_CLOSE_REASON_LENGTH) {
    errors.push({
      field: 'reason',
      message: `Reason must be ${MAX_CLOSE_REASON_LENGTH} characters or fewer`,
    });
  }

  const olderThanDate =
    input.olderThanDate === undefined || input.olderThanDate === null
      ? riyadhDateString()
      : String(input.olderThanDate).trim();
  if (!isValidIsoDate(olderThanDate)) {
    errors.push({ field: 'olderThanDate', message: 'Date must be a valid YYYY-MM-DD date' });
  }

  let legIds: string[] | null = null;
  if (input.legIds !== undefined && input.legIds !== null) {
    if (!Array.isArray(input.legIds)) {
      errors.push({ field: 'legIds', message: 'legIds must be an array of leg ids' });
    } else {
      const cleaned = input.legIds
        .map((id) => (id === null || id === undefined ? '' : String(id).trim()))
        .filter((id) => id.length > 0);
      if (cleaned.length > 0) legIds = Array.from(new Set(cleaned));
    }
  }

  if (errors.length > 0) throw new ValidationError(errors);

  const explicit = legIds !== null && legIds.length > 0;
  // Closed trips are read-only (same rule as leg save/assign endpoints).
  // trip_legs has no deleted_at column — only trips/bookings/customers do.
  const targetRows = explicit
    ? await query<any>(
        `SELECT tl.id, tl.trip_id
           FROM trip_legs tl
           JOIN trips t
             ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
          WHERE tl.tenant_id = $1
            AND COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')
            AND t.status NOT IN ('cancelled', 'completed')
            AND tl.status NOT IN ('completed', 'cancelled')
            AND tl.id = ANY($2::uuid[])
          ORDER BY tl.id`,
        [tenantId, legIds],
      )
    : await query<any>(
        `SELECT tl.id, tl.trip_id
           FROM trip_legs tl
           JOIN trips t
             ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
          WHERE tl.tenant_id = $1
            AND COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')
            AND t.status NOT IN ('cancelled', 'completed')
            AND tl.status NOT IN ('completed', 'cancelled')
            AND tl.leg_date < $2::date
          ORDER BY tl.id`,
        [tenantId, olderThanDate],
      );

  const targetList = resultRows(targetRows)
    .map((row) => ({
      id: row?.id ? String(row.id) : '',
      tripId: row?.trip_id ? String(row.trip_id) : '',
    }))
    .filter((row): row is { id: string; tripId: string } => row.id.length > 0);
  const targetIds = targetList.map((row) => row.id);
  if (targetIds.length === 0) return { closed: 0, legIds: [] };

  const closedIds = await transaction(async (client) => {
    const updateResult = await client.query(
      `UPDATE trip_legs
          SET status = 'cancelled',
              cancel_reason = $2,
              cancelled_by = $3,
              cancelled_by_type = 'company',
              cancelled_at = NOW(),
              pre_delay_status = NULL,
              updated_at = NOW()
        WHERE tenant_id = $1
          AND id = ANY($4::uuid[])
          AND status NOT IN ('completed', 'cancelled')
        RETURNING id`,
      [tenantId, reason, actor.userId, targetIds],
    );
    const updatedIds = resultRows(updateResult)
      .map((row) => (row?.id ? String(row.id) : ''))
      .filter((id): id is string => id.length > 0);
    if (updatedIds.length === 0) return updatedIds;

    const assignmentResult = await client.query(
      `SELECT id, trip_leg_id, bus_id, driver_id, second_driver_id,
              partner_vehicle_id, partner_driver_id
         FROM trip_leg_assignments
        WHERE tenant_id = $1 AND trip_leg_id = ANY($2::uuid[])`,
      [tenantId, updatedIds],
    );
    const assignments = resultRows(assignmentResult);
    for (const assignment of assignments) {
      await client.query(
        `INSERT INTO trip_leg_assignment_history
           (id, tenant_id, trip_leg_id, assignment_id, action, bus_id, driver_id,
            second_driver_id, partner_vehicle_id, partner_driver_id, reason, actor_id, snapshot)
         VALUES ($1, $2, $3, $4, 'cancelled', $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          uuid(),
          tenantId,
          assignment.trip_leg_id,
          assignment.id ?? null,
          assignment.bus_id ?? null,
          assignment.driver_id ?? null,
          assignment.second_driver_id ?? null,
          assignment.partner_vehicle_id ?? null,
          assignment.partner_driver_id ?? null,
          reason,
          actor.userId,
          JSON.stringify({ source: 'live_operations.close_old_legs', reason }),
        ],
      );
    }

    await client.query(
      `DELETE FROM trip_leg_assignments
        WHERE tenant_id = $1 AND trip_leg_id = ANY($2::uuid[])`,
      [tenantId, updatedIds],
    );

    return updatedIds;
  });

  await createAuditLog({
    tenantId,
    actorId: actor.userId,
    action: 'liveops.close_old_legs',
    resource: 'trip_legs',
    resourceId: null,
    oldValue: null,
    newValue: { count: closedIds.length, legIds: closedIds },
    ipAddress: null,
    userAgent: null,
  });

  // Keep the parent trips consistent after their legs were cancelled and the
  // assignments freed: legacy rollup, operations status and cached schedule
  // (earliest remaining open leg), then notify connected screens.
  const closedSet = new Set(closedIds);
  const tripIds = Array.from(new Set(
    targetList.filter((row) => closedSet.has(row.id) && row.tripId).map((row) => row.tripId),
  ));
  for (const tripId of tripIds) {
    try {
      await syncTripRollup(tenantId, tripId);
      await recalcTripOpsStatus(tenantId, tripId);
      await syncTripScheduleFromEarliestLeg(tenantId, tripId);
    } catch {
      // Best-effort consistency refresh — the legs are already cancelled.
    }
    emitToTenant(tenantId, REALTIME_EVENTS.TRIP_STATUS_CHANGED, {
      tripId,
      reason: 'legs_bulk_closed',
      legIds: targetList.filter((row) => closedSet.has(row.id) && row.tripId === tripId).map((row) => row.id),
    });
  }

  return { closed: closedIds.length, legIds: closedIds };
}

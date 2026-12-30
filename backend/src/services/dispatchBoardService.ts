import { query } from '../db';
import { ValidationError } from '../utils/errors';

/**
 * D19 — Dispatch timeline board for one calendar day (Riyadh, UTC+3, no DST).
 *
 * Read-only projection used by the drag-and-drop timeline board and by the
 * dispatch page's day counters / fleet stats. Writes (drops) go through the
 * existing assignment endpoints so every server-side rule (availability,
 * maintenance, conflicts, capacity, approvals) still runs.
 *
 * Data is loaded in at most 7 batched, tenant-scoped queries:
 *   1. day legs (+ trip / agent)
 *   2. active assignments for those legs (+ bus / driver / partner labels)
 *   3. active buses (+ latest readiness)
 *   4. maintenance tasks scheduled on the day
 *   5. active drivers (users with the driver role)
 *   6. approved driver leaves covering the day
 *   7. nearest earlier / later day with legs
 */

export const DISPATCH_BOARD_TIMEZONE = 'Asia/Riyadh' as const;
export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const IN_PROGRESS_STATUSES = new Set(['en_route', 'at_pickup', 'picked_up', 'delayed']);
/** Not completed / not cancelled. */
const OPEN_STATUSES = new Set(['scheduled', 'assigned', 'en_route', 'at_pickup', 'picked_up', 'delayed']);

export type DispatchBoardBlockKind = 'leg' | 'maintenance' | 'conflict' | 'leave';

export interface DispatchBoardAssignment {
  id: string;
  busId: string | null;
  plateNumber: string | null;
  vehicleType: string | null;
  driverId: string | null;
  driverName: string | null;
  secondDriverId: string | null;
  secondDriverName: string | null;
  partnerVehicleId: string | null;
  partnerPlate: string | null;
  partnerDriverId: string | null;
  partnerDriverName: string | null;
  partnerCompanyName: string | null;
  approvalStatus: string;
}

export interface DispatchBoardLeg {
  legId: string;
  legCode: string | null;
  legNo: number | null;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  agentName: string | null;
  legType: string | null;
  origin: string;
  destination: string;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  startAt: string;
  endAt: string;
  status: string;
  paxPlanned: number | null;
  requiredVehicles: number;
  vehicleType: string | null;
  assignments: DispatchBoardAssignment[];
}

export interface DispatchBoardBlock {
  id: string;
  kind: DispatchBoardBlockKind;
  legId?: string;
  assignmentId?: string;
  busId?: string | null;
  driverId?: string | null;
  role?: 'driver' | 'second_driver';
  label: string;
  origin?: string | null;
  destination?: string | null;
  startAt: string;
  endAt: string;
  status?: string;
  legType?: string | null;
  approvalStatus?: string | null;
  conflictWithLegId?: string;
  conflictWithLegCode?: string | null;
}

export interface DispatchBoardBus {
  id: string;
  plateNumber: string;
  make: string | null;
  model: string | null;
  vehicleType: string | null;
  capacitySeated: number;
  status: string;
  readinessStatus: string | null;
  hasExpiredDocs: boolean;
  defaultDriverId: string | null;
  available: boolean;
  blocks: DispatchBoardBlock[];
}

export interface DispatchBoardLeave {
  id: string;
  startDate: string;
  endDate: string;
  type: string | null;
}

export interface DispatchBoardDriver {
  id: string;
  name: string;
  baseCity: string | null;
  onLeave: boolean;
  leave: DispatchBoardLeave | null;
  available: boolean;
  unavailableReason: string | null;
  blocks: DispatchBoardBlock[];
}

export interface DispatchBoardCounters {
  all: number;
  unassigned: number;
  partly: number;
  waitingApproval: number;
  conflicts: number;
  inProgress: number;
  completed: number;
}

export interface DispatchBoardStats {
  totalVehicles: number;
  freeVehicles: number;
  totalDrivers: number;
  freeDrivers: number;
  remainingVehicleSlots: number;
  remainingDriverSlots: number;
  shortVehicles: number;
  shortDrivers: number;
}

export interface DispatchBoardNearestDays {
  previous: string | null;
  next: string | null;
}

export interface DispatchBoardResult {
  date: string;
  now: string;
  timezone: typeof DISPATCH_BOARD_TIMEZONE;
  counters: DispatchBoardCounters;
  stats: DispatchBoardStats;
  nearestDays: DispatchBoardNearestDays;
  buses: DispatchBoardBus[];
  drivers: DispatchBoardDriver[];
  unassignedLegs: DispatchBoardLeg[];
  legs: DispatchBoardLeg[];
}

// ─── pure helpers (exported for tests) ───

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isValidDispatchDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function riyadhDayBounds(date: string): { startMs: number; endMs: number } {
  const [y, m, d] = date.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - RIYADH_OFFSET_MS;
  return { startMs, endMs: startMs + DAY_MS };
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function parseTimeParts(value: unknown): { hh: number; mm: number; ss: number } | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { hh: value.getUTCHours(), mm: value.getUTCMinutes(), ss: value.getUTCSeconds() };
  }
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return { hh, mm, ss };
}

function parsePickupMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(String(value));
  return Number.isNaN(ms) ? null : ms;
}

function timeOffsetMs(value: unknown): number | null {
  const parts = parseTimeParts(value);
  if (!parts) return null;
  return ((parts.hh * 60 + parts.mm) * 60 + parts.ss) * 1000;
}

function displayTime(value: unknown): string | null {
  const parts = parseTimeParts(value);
  return parts ? `${pad2(parts.hh)}:${pad2(parts.mm)}` : null;
}

function dateOnly(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

export interface LegTiming {
  startAt: string;
  endAt: string;
  startMs: number;
  endMs: number;
}

/**
 * Leg block timing in Riyadh wall-clock time:
 *   start = pickup_at (absolute) ?? leg_date + departure_time (Asia/Riyadh) ?? 00:00
 *   end   = leg_date + arrival_time; missing arrival => start + 1h;
 *           end <= start (overnight / arrival before departure) => end + 1 day.
 */
export function computeLegTiming(input: {
  legDate: string;
  departureTime?: unknown;
  arrivalTime?: unknown;
  pickupAt?: unknown;
}): LegTiming {
  if (!isValidDispatchDate(input.legDate)) {
    throw new ValidationError([{ field: 'legDate', message: 'Leg date must be a valid YYYY-MM-DD date' }]);
  }
  const { startMs: dayStart } = riyadhDayBounds(input.legDate);
  const departureOffset = timeOffsetMs(input.departureTime);
  const arrivalOffset = timeOffsetMs(input.arrivalTime);
  const pickupMs = parsePickupMs(input.pickupAt);

  const startMs = pickupMs !== null
    ? pickupMs
    : departureOffset !== null
      ? dayStart + departureOffset
      : dayStart;

  let endMs: number;
  if (arrivalOffset !== null) {
    endMs = dayStart + arrivalOffset;
    if (endMs <= startMs) endMs += DAY_MS;
  } else {
    endMs = startMs + HOUR_MS;
  }

  return {
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(endMs).toISOString(),
    startMs,
    endMs,
  };
}

// ─── batched queries ───

const DAY_LEGS_SQL = `
  SELECT tl.id, tl.trip_id, tl.leg_no, tl.leg_code, tl.origin, tl.destination,
         tl.leg_date, tl.departure_time, tl.arrival_time, tl.pickup_at,
         tl.route_type, tl.leg_type, tl.status, tl.pax_planned,
         tl.required_vehicle_count, tl.vehicle_type,
         t.trip_number, t.trip_title, t.group_no, t.status AS trip_status,
         c.name AS agent_name
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
    LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
   WHERE tl.tenant_id = $1
     AND tl.leg_date = $2
     AND tl.status <> 'cancelled'
     AND t.status <> 'cancelled'
   ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no, tl.id
`;

const ASSIGNMENTS_SQL = `
  SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id,
         a.partner_vehicle_id, a.partner_driver_id, a.partner_company_id,
         COALESCE(a.approval_status, 'approved') AS approval_status,
         b.plate_number AS bus_plate_number, b.vehicle_type AS bus_vehicle_type,
         pv.plate_number AS partner_plate_number, pv.vehicle_type AS partner_vehicle_type,
         du.name AS driver_name, du2.name AS second_driver_name,
         pd.name AS partner_driver_name,
         COALESCE(pc.name, pc2.name) AS partner_company_name
    FROM trip_leg_assignments a
    LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
    LEFT JOIN users du ON du.id = a.driver_id
    LEFT JOIN users du2 ON du2.id = a.second_driver_id
    LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
    LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
    LEFT JOIN partner_companies pc2 ON pc2.id = pv.partner_company_id AND pc2.tenant_id = pv.tenant_id
   WHERE a.tenant_id = $1
     AND a.trip_leg_id = ANY($2::uuid[])
     AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
   ORDER BY a.trip_leg_id, a.created_at, a.id
`;

const BUSES_SQL = `
  SELECT b.id, b.plate_number, b.make, b.model, b.vehicle_type, b.capacity_seated,
         b.status, b.default_driver_id,
         (SELECT r.status FROM bus_readiness r
           WHERE r.bus_id = b.id AND r.tenant_id = b.tenant_id
           ORDER BY r.checked_at DESC LIMIT 1) AS readiness_status,
         EXISTS (SELECT 1 FROM bus_documents d
                  WHERE d.bus_id = b.id AND d.tenant_id = b.tenant_id
                    AND d.expiry_date < $2 AND d.status = 'approved') AS has_expired_docs
    FROM buses b
   WHERE b.tenant_id = $1
     AND b.is_active = true
   ORDER BY b.plate_number
`;

const MAINTENANCE_SQL = `
  SELECT m.id, m.bus_id, m.task_type, m.description, m.status, m.scheduled_date
    FROM maintenance_tasks m
   WHERE m.tenant_id = $1
     AND m.status IN ('scheduled', 'in_progress')
     AND m.deleted_at IS NULL
     AND m.scheduled_date = $2
   ORDER BY m.scheduled_date, m.id
`;

const DRIVERS_SQL = `
  SELECT DISTINCT u.id, u.name,
         d.id AS driver_id, d.base_city, d.status AS driver_status,
         d.license_expiry, d.medical_fitness_expiry
    FROM users u
    JOIN user_roles ur ON ur.user_id = u.id
    JOIN roles r ON r.id = ur.role_id
    LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL AND d.tenant_id = u.tenant_id
   WHERE u.tenant_id = $1
     AND u.is_active = true
     AND r.name = 'driver'
   ORDER BY u.name, u.id
`;

const LEAVES_SQL = `
  SELECT l.id, l.driver_id, l.leave_type, l.start_date, l.end_date
    FROM driver_leaves l
   WHERE l.tenant_id = $1
     AND l.status = 'approved'
     AND l.deleted_at IS NULL
     AND l.start_date <= $2
     AND l.end_date >= $2
   ORDER BY l.start_date, l.id
`;

const NEAREST_DAYS_SQL = `
  SELECT
    (SELECT MAX(tl.leg_date)
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
      WHERE tl.tenant_id = $1 AND tl.leg_date < $2 AND tl.status <> 'cancelled'
        AND t.status <> 'cancelled') AS previous_date,
    (SELECT MIN(tl.leg_date)
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
      WHERE tl.tenant_id = $1 AND tl.leg_date > $2 AND tl.status <> 'cancelled'
        AND t.status <> 'cancelled') AS next_date
`;

// ─── row mappers ───

function mapAssignmentRow(row: any): DispatchBoardAssignment {
  const approvalStatus = String(row.approval_status || 'approved');
  return {
    id: String(row.id),
    busId: row.bus_id ?? null,
    plateNumber: row.bus_plate_number ?? row.partner_plate_number ?? null,
    vehicleType: row.bus_vehicle_type ?? row.partner_vehicle_type ?? null,
    driverId: row.driver_id ?? null,
    driverName: row.driver_name ?? row.partner_driver_name ?? null,
    secondDriverId: row.second_driver_id ?? null,
    secondDriverName: row.second_driver_name ?? null,
    partnerVehicleId: row.partner_vehicle_id ?? null,
    partnerPlate: row.partner_plate_number ?? null,
    partnerDriverId: row.partner_driver_id ?? null,
    partnerDriverName: row.partner_driver_name ?? null,
    partnerCompanyName: row.partner_company_name ?? null,
    approvalStatus,
  };
}

function legLabel(leg: { legCode: string | null; legNo: number | null; legId: string }): string {
  if (leg.legCode) return leg.legCode;
  if (leg.legNo !== null && leg.legNo !== undefined) return `S${leg.legNo}`;
  return leg.legId;
}

// ─── block conflict marking ───

function markBlockConflicts(
  blocks: DispatchBoardBlock[],
  openLegIds: Set<string>,
  legCodeById: Map<string, string | null>,
): void {
  const legBlocks = blocks.filter((b) => (b.kind === 'leg' || b.kind === 'conflict') && b.legId);
  for (let i = 0; i < legBlocks.length; i++) {
    for (let j = i + 1; j < legBlocks.length; j++) {
      const a = legBlocks[i];
      const b = legBlocks[j];
      if (!a.legId || !b.legId || a.legId === b.legId) continue;
      if (!openLegIds.has(a.legId) || !openLegIds.has(b.legId)) continue;
      const aS = Date.parse(a.startAt);
      const aE = Date.parse(a.endAt);
      const bS = Date.parse(b.startAt);
      const bE = Date.parse(b.endAt);
      if (!intervalsOverlap(aS, aE, bS, bE)) continue;
      if (a.kind !== 'conflict') {
        a.kind = 'conflict';
        a.conflictWithLegId = b.legId;
        a.conflictWithLegCode = legCodeById.get(b.legId) ?? null;
      }
      if (b.kind !== 'conflict') {
        b.kind = 'conflict';
        b.conflictWithLegId = a.legId;
        b.conflictWithLegCode = legCodeById.get(a.legId) ?? null;
      }
    }
  }
}

/** Legs (open, not cancelled/completed) sharing a bus or driver in overlapping time. */
export function computeConflictLegIds(legs: DispatchBoardLeg[]): Set<string> {
  const conflictIds = new Set<string>();
  const open = legs.filter((leg) => OPEN_STATUSES.has(leg.status));
  interface Entry { legId: string; startMs: number; endMs: number }
  const groups = new Map<string, Entry[]>();
  const add = (key: string, entry: Entry) => {
    const list = groups.get(key) || [];
    if (!list.some((item) => item.legId === entry.legId)) list.push(entry);
    groups.set(key, list);
  };
  for (const leg of open) {
    const startMs = Date.parse(leg.startAt);
    const endMs = Date.parse(leg.endAt);
    for (const a of leg.assignments) {
      if (a.busId) add(`bus:${a.busId}`, { legId: leg.legId, startMs, endMs });
      if (a.driverId) add(`driver:${a.driverId}`, { legId: leg.legId, startMs, endMs });
      if (a.secondDriverId) add(`driver:${a.secondDriverId}`, { legId: leg.legId, startMs, endMs });
    }
  }
  for (const entries of groups.values()) {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        if (a.legId !== b.legId && intervalsOverlap(a.startMs, a.endMs, b.startMs, b.endMs)) {
          conflictIds.add(a.legId);
          conflictIds.add(b.legId);
        }
      }
    }
  }
  return conflictIds;
}

// ─── main service ───

export async function getDispatchBoard(
  tenantId: string,
  params: { date: string; now?: Date },
): Promise<DispatchBoardResult> {
  const selectedDate = typeof params?.date === 'string' ? params.date.trim() : '';
  if (!isValidDispatchDate(selectedDate)) {
    throw new ValidationError([{ field: 'date', message: 'Date must be a valid YYYY-MM-DD date' }]);
  }
  const nowDate = params?.now instanceof Date && !Number.isNaN(params.now.getTime())
    ? params.now
    : new Date();
  const { startMs: dayStartMs, endMs: dayEndMs } = riyadhDayBounds(selectedDate);
  const dayStartIso = new Date(dayStartMs).toISOString();
  const dayEndIso = new Date(dayEndMs).toISOString();

  // Independent day reads run together; assignments are fetched once leg ids are known.
  const [legRowsRaw, busRowsRaw, maintenanceRowsRaw, driverRowsRaw, leaveRowsRaw, nearestRowsRaw] = await Promise.all([
    query<any>(DAY_LEGS_SQL, [tenantId, selectedDate]),
    query<any>(BUSES_SQL, [tenantId, selectedDate]),
    query<any>(MAINTENANCE_SQL, [tenantId, selectedDate]),
    query<any>(DRIVERS_SQL, [tenantId]),
    query<any>(LEAVES_SQL, [tenantId, selectedDate]),
    query<any>(NEAREST_DAYS_SQL, [tenantId, selectedDate]),
  ]);

  // FIX 14: cancelTrip only flips trips.status to 'cancelled', so that trip's
  // legs must never reach the board (legs, counters, blocks or availability).
  // DAY_LEGS_SQL excludes them at SQL level; keep the same guard while mapping
  // so cancelled-trip rows can never leak into the board payload.
  const legRows = (Array.isArray(legRowsRaw) ? legRowsRaw : [])
    .filter((row: any) => String(row?.trip_status ?? '') !== 'cancelled');
  const busRows = Array.isArray(busRowsRaw) ? busRowsRaw : [];
  const maintenanceRows = Array.isArray(maintenanceRowsRaw) ? maintenanceRowsRaw : [];
  const driverRows = Array.isArray(driverRowsRaw) ? driverRowsRaw : [];
  const leaveRows = Array.isArray(leaveRowsRaw) ? leaveRowsRaw : [];
  const nearestRow = Array.isArray(nearestRowsRaw) ? nearestRowsRaw[0] : null;

  const legIds = legRows
    .map((row: any) => (row?.id ? String(row.id) : ''))
    .filter((id: string) => id.length > 0);

  let assignmentRows: any[] = [];
  if (legIds.length > 0) {
    const rows = await query<any>(ASSIGNMENTS_SQL, [tenantId, legIds]);
    assignmentRows = Array.isArray(rows) ? rows : [];
  }

  const assignmentsByLeg = new Map<string, DispatchBoardAssignment[]>();
  for (const row of assignmentRows) {
    if (!row?.trip_leg_id) continue;
    const legId = String(row.trip_leg_id);
    const list = assignmentsByLeg.get(legId) || [];
    list.push(mapAssignmentRow(row));
    assignmentsByLeg.set(legId, list);
  }

  // ── legs ──
  const legs: DispatchBoardLeg[] = [];
  for (const row of legRows) {
    if (!row?.id) continue;
    const legId = String(row.id);
    const legDate = dateOnly(row.leg_date) || selectedDate;
    const timing = computeLegTiming({
      legDate,
      departureTime: row.departure_time,
      arrivalTime: row.arrival_time,
      pickupAt: row.pickup_at,
    });
    const requiredRaw = Number(row.required_vehicle_count);
    const requiredVehicles = Number.isFinite(requiredRaw) && requiredRaw >= 1 ? Math.floor(requiredRaw) : 1;
    const paxRaw = row.pax_planned;
    legs.push({
      legId,
      legCode: row.leg_code ?? null,
      legNo: row.leg_no === null || row.leg_no === undefined ? null : Number(row.leg_no),
      tripId: String(row.trip_id),
      tripNumber: row.trip_number ?? null,
      tripTitle: row.trip_title ?? null,
      groupNo: row.group_no ?? null,
      agentName: row.agent_name ?? null,
      legType: row.leg_type || row.route_type || null,
      origin: row.origin || '',
      destination: row.destination || '',
      legDate,
      departureTime: displayTime(row.departure_time),
      arrivalTime: displayTime(row.arrival_time),
      startAt: timing.startAt,
      endAt: timing.endAt,
      status: String(row.status || 'scheduled'),
      paxPlanned: paxRaw === null || paxRaw === undefined ? null : Number(paxRaw),
      requiredVehicles,
      vehicleType: row.vehicle_type || null,
      assignments: assignmentsByLeg.get(legId) || [],
    });
  }

  const openLegIds = new Set(legs.filter((leg) => OPEN_STATUSES.has(leg.status)).map((leg) => leg.legId));
  const legCodeById = new Map<string, string | null>();
  for (const leg of legs) legCodeById.set(leg.legId, leg.legCode);

  const conflictLegIds = computeConflictLegIds(legs);

  // ── buses ──
  const buses: DispatchBoardBus[] = [];
  const busById = new Map<string, DispatchBoardBus>();
  for (const row of busRows) {
    if (!row?.id) continue;
    const id = String(row.id);
    const bus: DispatchBoardBus = {
      id,
      plateNumber: row.plate_number || '',
      make: row.make ?? null,
      model: row.model ?? null,
      vehicleType: row.vehicle_type ?? null,
      capacitySeated: Number(row.capacity_seated || 0),
      status: String(row.status || 'active'),
      readinessStatus: row.readiness_status ?? null,
      hasExpiredDocs: Boolean(row.has_expired_docs),
      defaultDriverId: row.default_driver_id ?? null,
      available: false,
      blocks: [],
    };
    buses.push(bus);
    busById.set(id, bus);
  }

  for (const leg of legs) {
    const label = legLabel(leg);
    for (const a of leg.assignments) {
      if (!a.busId) continue;
      const bus = busById.get(a.busId);
      if (!bus) continue;
      bus.blocks.push({
        id: `leg:${leg.legId}:bus:${bus.id}`,
        kind: 'leg',
        legId: leg.legId,
        assignmentId: a.id,
        busId: bus.id,
        label,
        origin: leg.origin,
        destination: leg.destination,
        startAt: leg.startAt,
        endAt: leg.endAt,
        status: leg.status,
        legType: leg.legType,
        approvalStatus: a.approvalStatus,
      });
    }
  }

  for (const row of maintenanceRows) {
    if (!row?.bus_id) continue;
    const bus = busById.get(String(row.bus_id));
    if (!bus) continue;
    const detail = row.task_type || row.description || 'Task';
    bus.blocks.push({
      id: `maintenance:${row.id}`,
      kind: 'maintenance',
      busId: bus.id,
      label: `Maintenance: ${detail}`,
      startAt: dayStartIso,
      endAt: dayEndIso,
    });
  }

  for (const bus of buses) {
    markBlockConflicts(bus.blocks, openLegIds, legCodeById);
    bus.blocks.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
    const hasLegBlock = bus.blocks.some((b) => b.kind === 'leg' || b.kind === 'conflict');
    const hasMaintenance = bus.blocks.some((b) => b.kind === 'maintenance');
    bus.available = bus.status === 'active'
      && bus.readinessStatus !== 'out_of_service'
      && bus.readinessStatus !== 'in_maintenance'
      && !bus.hasExpiredDocs
      && !hasLegBlock
      && !hasMaintenance;
  }

  // ── drivers ──
  const leaveByDriverId = new Map<string, any>();
  for (const row of leaveRows) {
    if (row?.driver_id && !leaveByDriverId.has(String(row.driver_id))) {
      leaveByDriverId.set(String(row.driver_id), row);
    }
  }

  const drivers: DispatchBoardDriver[] = [];
  const driverById = new Map<string, DispatchBoardDriver>();
  for (const row of driverRows) {
    if (!row?.id) continue;
    const id = String(row.id);
    const driverRecordId = row.driver_id ? String(row.driver_id) : null;
    const leaveRow = driverRecordId ? leaveByDriverId.get(driverRecordId) : null;
    const leave: DispatchBoardLeave | null = leaveRow
      ? {
          id: String(leaveRow.id),
          startDate: dateOnly(leaveRow.start_date) || selectedDate,
          endDate: dateOnly(leaveRow.end_date) || selectedDate,
          type: leaveRow.leave_type ?? null,
        }
      : null;
    const driverStatus = row.driver_status ? String(row.driver_status) : null;
    const licenseExpiry = dateOnly(row.license_expiry);
    const medicalExpiry = dateOnly(row.medical_fitness_expiry);
    let unavailableReason: string | null = null;
    if (!driverRecordId) {
      // Soft-deleted or missing driver profile (the join hides deleted rows).
      unavailableReason = 'Driver profile is missing or deleted';
    } else if (driverStatus && driverStatus !== 'active') {
      unavailableReason = `Driver is not active (${driverStatus})`;
    } else if (licenseExpiry && licenseExpiry < selectedDate) {
      unavailableReason = `Licence expired on ${licenseExpiry}`;
    } else if (medicalExpiry && medicalExpiry < selectedDate) {
      unavailableReason = `Medical fitness expired on ${medicalExpiry}`;
    } else if (leave) {
      unavailableReason = 'On leave';
    }
    if (driverById.has(id)) continue;
    const driver: DispatchBoardDriver = {
      id,
      name: row.name || '',
      baseCity: row.base_city ?? null,
      onLeave: Boolean(leave),
      leave,
      available: false,
      unavailableReason,
      blocks: [],
    };
    drivers.push(driver);
    driverById.set(id, driver);
  }

  for (const leg of legs) {
    const label = legLabel(leg);
    for (const a of leg.assignments) {
      if (a.driverId) {
        const driver = driverById.get(a.driverId);
        if (driver) {
          driver.blocks.push({
            id: `leg:${leg.legId}:driver:${driver.id}:main`,
            kind: 'leg',
            legId: leg.legId,
            assignmentId: a.id,
            driverId: driver.id,
            role: 'driver',
            label,
            origin: leg.origin,
            destination: leg.destination,
            startAt: leg.startAt,
            endAt: leg.endAt,
            status: leg.status,
            legType: leg.legType,
            approvalStatus: a.approvalStatus,
          });
        }
      }
      if (a.secondDriverId) {
        const second = driverById.get(a.secondDriverId);
        if (second) {
          second.blocks.push({
            id: `leg:${leg.legId}:driver:${second.id}:second`,
            kind: 'leg',
            legId: leg.legId,
            assignmentId: a.id,
            driverId: second.id,
            role: 'second_driver',
            label: `${label} · Driver 2`,
            origin: leg.origin,
            destination: leg.destination,
            startAt: leg.startAt,
            endAt: leg.endAt,
            status: leg.status,
            legType: leg.legType,
            approvalStatus: a.approvalStatus,
          });
        }
      }
    }
  }

  for (const driver of drivers) {
    if (driver.leave) {
      driver.blocks.push({
        id: `leave:${driver.leave.id}`,
        kind: 'leave',
        driverId: driver.id,
        label: 'Leave',
        startAt: dayStartIso,
        endAt: dayEndIso,
      });
    }
    markBlockConflicts(driver.blocks, openLegIds, legCodeById);
    driver.blocks.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
    const hasLegBlock = driver.blocks.some((b) => b.kind === 'leg' || b.kind === 'conflict');
    if (!driver.unavailableReason && hasLegBlock) {
      driver.unavailableReason = 'Assigned to another leg';
    }
    driver.available = !driver.onLeave
      && !hasLegBlock
      && !driver.unavailableReason;
  }

  // ── counters ──
  const counters: DispatchBoardCounters = {
    all: legs.length,
    unassigned: 0,
    partly: 0,
    waitingApproval: 0,
    conflicts: 0,
    inProgress: 0,
    completed: 0,
  };
  for (const leg of legs) {
    const activeCount = leg.assignments.length;
    if (OPEN_STATUSES.has(leg.status)) {
      if (activeCount === 0) counters.unassigned += 1;
      else if (activeCount < leg.requiredVehicles) counters.partly += 1;
      if (leg.assignments.some((a) => a.approvalStatus === 'proposed')) counters.waitingApproval += 1;
      if (conflictLegIds.has(leg.legId)) counters.conflicts += 1;
    }
    if (IN_PROGRESS_STATUSES.has(leg.status)) counters.inProgress += 1;
    if (leg.status === 'completed') counters.completed += 1;
  }

  // ── fleet stats / shortfall ──
  const activeBuses = buses.filter((bus) => bus.status === 'active');
  const freeVehicles = buses.filter((bus) => bus.available).length;
  const freeDrivers = drivers.filter((driver) => driver.available).length;

  let remainingVehicleSlots = 0;
  let remainingDriverSlots = 0;
  for (const leg of legs) {
    if (leg.status !== 'scheduled' && leg.status !== 'assigned') continue;
    const activeCount = leg.assignments.length;
    const driverCount = leg.assignments.filter((a) => a.driverId !== null && a.driverId !== undefined).length;
    remainingVehicleSlots += Math.max(0, leg.requiredVehicles - activeCount);
    remainingDriverSlots += Math.max(0, leg.requiredVehicles - driverCount);
  }

  const stats: DispatchBoardStats = {
    totalVehicles: activeBuses.length,
    freeVehicles,
    totalDrivers: drivers.length,
    freeDrivers,
    remainingVehicleSlots,
    remainingDriverSlots,
    shortVehicles: Math.max(0, remainingVehicleSlots - freeVehicles),
    shortDrivers: Math.max(0, remainingDriverSlots - freeDrivers),
  };

  const unassignedLegs = legs.filter(
    (leg) => (leg.status === 'scheduled' || leg.status === 'assigned')
      && leg.assignments.length < leg.requiredVehicles,
  );

  const nearestDays: DispatchBoardNearestDays = {
    previous: dateOnly(nearestRow?.previous_date),
    next: dateOnly(nearestRow?.next_date),
  };

  return {
    date: selectedDate,
    now: nowDate.toISOString(),
    timezone: DISPATCH_BOARD_TIMEZONE,
    counters,
    stats,
    nearestDays,
    buses,
    drivers,
    unassignedLegs,
    legs,
  };
}

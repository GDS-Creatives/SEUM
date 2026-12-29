/**
 * D19/D22 — shared types and pure helpers for the dispatch timeline board
 * (`/dashboard/trips/dispatch/board`) and the day counters/filters on the
 * dispatch table (`/dashboard/trips/dispatch`).
 *
 * All wall-clock leg times are Riyadh local time (UTC+3, no DST).
 */

export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
export const DISPATCH_BOARD_TIMEZONE = "Asia/Riyadh";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DispatchCounterKey =
  | "all"
  | "unassigned"
  | "partly"
  | "waitingApproval"
  | "conflicts"
  | "inProgress"
  | "completed";

export const IN_PROGRESS_LEG_STATUSES = new Set(["en_route", "at_pickup", "picked_up", "delayed"]);
/** Not completed / not cancelled. */
export const OPEN_LEG_STATUSES = new Set([
  "scheduled",
  "assigned",
  "en_route",
  "at_pickup",
  "picked_up",
  "delayed",
]);

// ─── API payload types ───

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
  id?: string;
  kind: "leg" | "maintenance" | "conflict" | "leave";
  legId?: string;
  assignmentId?: string;
  busId?: string | null;
  driverId?: string | null;
  role?: "driver" | "second_driver";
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
  make?: string | null;
  model?: string | null;
  vehicleType: string | null;
  capacitySeated?: number;
  status: string;
  readinessStatus: string | null;
  hasExpiredDocs?: boolean;
  defaultDriverId?: string | null;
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
  unavailableReason?: string | null;
  blocks: DispatchBoardBlock[];
}

export interface TurnOrderDriver {
  driverId: string;
  name: string;
  phone?: string | null;
  baseCity?: string | null;
  inPickupCity?: boolean;
  lastLegAt?: string | null;
  daysSinceLastLeg?: number | null;
  legsCount?: number;
  available: boolean;
  turnPosition: number | null;
  reason?: string | null;
  unavailableReason?: string | null;
}

export interface DriverTurnOrder {
  legId: string;
  policy?: string;
  drivers: TurnOrderDriver[];
}

export interface DispatchBoardNearestDays {
  previous: string | null;
  next: string | null;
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

export interface DispatchBoardData {
  date: string;
  now: string;
  timezone: string;
  counters: DispatchBoardCounters;
  stats: DispatchBoardStats;
  nearestDays: DispatchBoardNearestDays;
  buses: DispatchBoardBus[];
  drivers: DispatchBoardDriver[];
  unassignedLegs: DispatchBoardLeg[];
  legs: DispatchBoardLeg[];
}

// ─── date / time helpers ───

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Today's calendar date in Riyadh (UTC+3, no DST) as YYYY-MM-DD. */
export function riyadhToday(now: number | Date = Date.now()): string {
  const ms = now instanceof Date ? now.getTime() : now;
  return new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

export function riyadhDayBounds(date: string): { startMs: number; endMs: number } {
  const [y, m, d] = date.split("-").map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - RIYADH_OFFSET_MS;
  return { startMs, endMs: startMs + DAY_MS };
}

export function addDaysIso(date: string, days: number): string {
  if (!isValidIsoDate(date)) return date;
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Position a block (ISO startAt/endAt) on the selected Riyadh day's 24-hour
 * track as percentages. Blocks crossing midnight are clamped to 00:00-24:00.
 */
export function blockPosition(
  startAt: string,
  endAt: string,
  date: string,
): { leftPct: number; widthPct: number } | null {
  if (!isValidIsoDate(date)) return null;
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null;
  const { startMs: dayStart, endMs: dayEnd } = riyadhDayBounds(date);
  const span = dayEnd - dayStart;
  const clampedStart = Math.max(dayStart, Math.min(dayEnd, startMs));
  const clampedEnd = Math.max(dayStart, Math.min(dayEnd, endMs));
  if (clampedEnd <= clampedStart) return null;
  const leftPct = Math.max(0, Math.min(100, ((clampedStart - dayStart) / span) * 100));
  const rawWidth = ((clampedEnd - clampedStart) / span) * 100;
  const widthPct = Math.max(0.6, Math.min(100 - leftPct, rawWidth));
  return { leftPct, widthPct };
}

/** Current-time marker percentage for the selected day, or null when not today in Riyadh. */
export function nowLinePct(nowMs: number, date: string): number | null {
  if (!isValidIsoDate(date) || !Number.isFinite(nowMs)) return null;
  const { startMs, endMs } = riyadhDayBounds(date);
  if (nowMs < startMs || nowMs >= endMs) return null;
  return ((nowMs - startMs) / (endMs - startMs)) * 100;
}

function parseTimeOffsetMs(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return ((hh * 60 + mm) * 60 + ss) * 1000;
}

// ─── counter helpers (same rules as the backend board) ───

export interface CounterAssignment {
  id?: string;
  busId?: string | null;
  bus_id?: string | null;
  driverId?: string | null;
  driver_id?: string | null;
  secondDriverId?: string | null;
  second_driver_id?: string | null;
  approvalStatus?: string | null;
  approval_status?: string | null;
  plateNumber?: string | null;
  plate_number?: string | null;
  driverName?: string | null;
  driver_name?: string | null;
  partnerPlate?: string | null;
  partnerDriverName?: string | null;
  partnerCompanyName?: string | null;
}

export interface CounterLeg {
  id: string;
  legDate?: string | null;
  departureTime?: string | null;
  arrivalTime?: string | null;
  pickupAt?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  status: string;
  requiredVehicleCount?: number | null;
  requiredVehicles?: number | null;
  assignments?: CounterAssignment[] | null;
}

export function assignmentBusId(a: CounterAssignment | null | undefined): string | null {
  return a ? a.busId ?? a.bus_id ?? null : null;
}

export function assignmentDriverId(a: CounterAssignment | null | undefined): string | null {
  return a ? a.driverId ?? a.driver_id ?? null : null;
}

export function assignmentSecondDriverId(a: CounterAssignment | null | undefined): string | null {
  return a ? a.secondDriverId ?? a.second_driver_id ?? null : null;
}

export function assignmentApprovalStatus(a: CounterAssignment | null | undefined): string {
  return (a ? a.approvalStatus ?? a.approval_status : null) || "approved";
}

/** Active assignments = not rejected / withdrawn. */
export function activeAssignmentsOf(leg: Pick<CounterLeg, "assignments"> | null | undefined): CounterAssignment[] {
  const list = leg?.assignments;
  if (!Array.isArray(list)) return [];
  return list.filter((a) => {
    const status = assignmentApprovalStatus(a);
    return status !== "rejected" && status !== "withdrawn";
  });
}

export function requiredVehiclesOf(leg: Pick<CounterLeg, "requiredVehicles" | "requiredVehicleCount">): number {
  const raw = Number(leg.requiredVehicles ?? leg.requiredVehicleCount ?? 1);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
}

/** Resolve a leg's start/end in epoch ms (Riyadh wall-clock fallback). */
export function resolveLegTiming(leg: CounterLeg): { startMs: number; endMs: number } | null {
  if (leg.startAt && leg.endAt) {
    const s = Date.parse(leg.startAt);
    const e = Date.parse(leg.endAt);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) return { startMs: s, endMs: e };
  }
  const date = leg.legDate || "";
  if (!isValidIsoDate(date)) return null;
  const { startMs: dayStart } = riyadhDayBounds(date);
  const dep = parseTimeOffsetMs(leg.departureTime);
  const arr = parseTimeOffsetMs(leg.arrivalTime);
  const pickup = leg.pickupAt ? Date.parse(leg.pickupAt) : NaN;
  const startMs = !Number.isNaN(pickup) ? pickup : dep !== null ? dayStart + dep : dayStart;
  let endMs: number;
  if (arr !== null) {
    endMs = dayStart + arr;
    if (endMs <= startMs) endMs += DAY_MS;
  } else {
    endMs = startMs + HOUR_MS;
  }
  return { startMs, endMs };
}

/**
 * Leg ids with a bus or driver time-overlap conflict against another open leg
 * (not completed / cancelled) in the given list.
 */
export function computeBoardConflictLegIds(legs: CounterLeg[]): Set<string> {
  const conflictIds = new Set<string>();
  const open = legs.filter((leg) => OPEN_LEG_STATUSES.has(leg.status));
  interface Entry { id: string; startMs: number; endMs: number }
  const groups = new Map<string, Entry[]>();
  const add = (key: string, entry: Entry) => {
    const list = groups.get(key) || [];
    if (!list.some((item) => item.id === entry.id)) list.push(entry);
    groups.set(key, list);
  };
  for (const leg of open) {
    const timing = resolveLegTiming(leg);
    if (!timing) continue;
    for (const a of activeAssignmentsOf(leg)) {
      const busId = assignmentBusId(a);
      const driverId = assignmentDriverId(a);
      const secondDriverId = assignmentSecondDriverId(a);
      if (busId) add(`bus:${busId}`, { id: leg.id, ...timing });
      if (driverId) add(`driver:${driverId}`, { id: leg.id, ...timing });
      if (secondDriverId) add(`driver:${secondDriverId}`, { id: leg.id, ...timing });
    }
  }
  for (const entries of groups.values()) {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        if (a.id !== b.id && a.startMs < b.endMs && b.startMs < a.endMs) {
          conflictIds.add(a.id);
          conflictIds.add(b.id);
        }
      }
    }
  }
  return conflictIds;
}

export function matchesCounter(
  leg: CounterLeg,
  counter: DispatchCounterKey,
  conflictIds: Set<string>,
): boolean {
  const active = activeAssignmentsOf(leg);
  const required = requiredVehiclesOf(leg);
  const open = OPEN_LEG_STATUSES.has(leg.status);
  switch (counter) {
    case "unassigned":
      return open && active.length === 0;
    case "partly":
      return open && active.length > 0 && active.length < required;
    case "waitingApproval":
      return open && active.some((a) => assignmentApprovalStatus(a) === "proposed");
    case "conflicts":
      return open && conflictIds.has(leg.id);
    case "inProgress":
      return IN_PROGRESS_LEG_STATUSES.has(leg.status);
    case "completed":
      return leg.status === "completed";
    case "all":
    default:
      return true;
  }
}

/** Counters computed from the same loaded legs universe the list shows. */
export function countDispatchCounters(
  legs: CounterLeg[],
  conflictIds: Set<string>,
): DispatchBoardCounters {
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
    if (matchesCounter(leg, "unassigned", conflictIds)) counters.unassigned += 1;
    if (matchesCounter(leg, "partly", conflictIds)) counters.partly += 1;
    if (matchesCounter(leg, "waitingApproval", conflictIds)) counters.waitingApproval += 1;
    if (matchesCounter(leg, "conflicts", conflictIds)) counters.conflicts += 1;
    if (matchesCounter(leg, "inProgress", conflictIds)) counters.inProgress += 1;
    if (matchesCounter(leg, "completed", conflictIds)) counters.completed += 1;
  }
  return counters;
}

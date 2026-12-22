/**
 * D7 — deterministic dispatch optimisation engine.
 *
 * The engine is pure (no database access) so the hard-rule guarantees and the
 * scoring can be unit-tested directly. `dispatchPlanService` loads the day's
 * legs, fleet, drivers, travel times and route distances and passes them in.
 *
 * Hard rules enforced by both the planner and the approval validator:
 *  - leg is open (not completed/cancelled), trip is not closed, date is not past
 *    (past-date check lives in the service);
 *  - bus is active and not in maintenance / out of service / document expired;
 *  - bus vehicle type matches the leg requirement when both are known;
 *  - total seated capacity of all vehicles on the leg covers its passengers;
 *  - driver is active, not on approved leave and has no expired licence;
 *  - no duplicate bus or driver on the same leg;
 *  - bus and driver are free for the leg window, including travel time between
 *    consecutive legs;
 *  - driver daily driving hours and minimum rest between duties stay inside
 *    the company's driving/rest limits.
 *
 * Soft objectives (never override hard rules):
 *  1. keep the same bus + driver pair on other legs of the same group (trip);
 *  2. reduce estimated empty kilometres (deadhead) by inserting a bus into its
 *     timeline where the travel from the previous drop-off and to the next
 *     pickup is shortest.
 */
import { timeToMinutes } from '../utils/time';

export interface EngineLimits {
  maxDrivingHoursPerDay: number;
  minRestHours: number;
}

export interface EngineExistingAssignment {
  id?: string;
  busId: string | null;
  driverId: string | null;
  isPartner?: boolean;
  plateNumber?: string | null;
  driverName?: string | null;
  vehicleType?: string | null;
  capacitySeated?: number;
  partnerVehicleId?: string | null;
  partnerDriverId?: string | null;
}

export interface EngineLeg {
  id: string;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  legNo: number | null;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  originLocationId: string | null;
  destinationLocationId: string | null;
  passengerCount: number;
  requiredVehicles: number;
  vehicleType: string | null;
  status: string;
  tripStatus: string;
  tripClosingStatus: string | null;
  existingAssignments: EngineExistingAssignment[];
}

export interface EngineBus {
  id: string;
  plateNumber: string;
  vehicleType: string | null;
  capacitySeated: number;
  blocked: boolean;
  blockedReason?: string | null;
  status?: string | null;
}

export interface EngineDriver {
  id: string;
  name: string;
  blocked: boolean;
  blockedReason?: string | null;
  licenseStatus?: string | null;
}

export type TravelMinutesLookup = (
  fromLocationId: string | null,
  toLocationId: string | null,
  vehicleType: string | null,
) => number | null | Promise<number | null>;

export interface EngineBaseInput {
  date: string;
  legs: EngineLeg[];
  /** Existing assignments on neighbouring dates, used only as hard-rule context. */
  contextLegs?: EngineLeg[];
  buses: EngineBus[];
  drivers: EngineDriver[];
  limits: EngineLimits;
  travelMinutes: TravelMinutesLookup;
}

export interface EngineInput extends EngineBaseInput {
  deadheadKm: (fromPlace: string, toPlace: string) => number;
  /** Existing pairs on other dates of the same trip (same-date pairs come from legs). */
  tripPairHistory?: Record<string, Array<{ busId: string; driverId: string }>>;
}

export interface PlanSlot {
  slotIndex: number;
  overallSlotIndex: number;
  busId: string;
  plateNumber: string;
  vehicleType: string | null;
  capacitySeated: number;
  driverId: string;
  driverName: string;
  deadheadKm: number;
  keptPair: boolean;
  keptBus: boolean;
  keptDriver: boolean;
}

export interface PlanExistingSlot {
  assignmentId: string | null;
  busId: string | null;
  plateNumber: string | null;
  driverId: string | null;
  driverName: string | null;
  vehicleType: string | null;
  capacitySeated: number;
  isPartner: boolean;
}

export interface PlanLegShortage {
  /** Vehicle slots still unfilled after the proposal. */
  missingVehicles: number;
  /** Why the remaining slots could not be filled: short_driver · short_bus · no_pair. */
  code: string;
  /** Eligible (free and rule-satisfying) pool sizes at proposal time. */
  availableDrivers: number;
  availableBuses: number;
  /** English fallback message; the UI translates by code when it can. */
  reason: string;
}

export interface PlanLeg {
  legId: string;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  legNo: number | null;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  passengerCount: number;
  requiredVehicles: number;
  vehicleType: string | null;
  existingSlots: PlanExistingSlot[];
  slots: PlanSlot[];
  /** B23: set when the proposal covers fewer vehicles than the leg requires. */
  shortage?: PlanLegShortage | null;
  emptyKm: number;
}

export interface PlanUnassignedLeg {
  legId: string;
  tripId: string;
  tripNumber: string | null;
  legCode: string | null;
  legNo: number | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  passengerCount: number;
  requiredVehicles: number;
  vehicleType: string | null;
  missingSlots: number;
  code: string;
  reason: string;
  /** B23: eligible pool sizes when the engine could compute them. */
  availableDrivers?: number | null;
  availableBuses?: number | null;
}

export interface PlanAlreadyAssignedLeg {
  legId: string;
  tripId: string;
  tripNumber: string | null;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  origin: string;
  destination: string;
  requiredVehicles: number;
  slots: PlanExistingSlot[];
}

export interface EnginePlanResult {
  date: string;
  legs: PlanLeg[];
  unassigned: PlanUnassignedLeg[];
  alreadyAssigned: PlanAlreadyAssignedLeg[];
  emptyKmBefore: number;
  emptyKmAfter: number;
  totalProposedSlots: number;
}

export interface SubmittedSlot {
  busId: string;
  driverId: string;
}

export interface SubmittedLeg {
  legId: string;
  slots: SubmittedSlot[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

interface TimelineEntry {
  legId: string;
  tripId: string;
  tripNumber: string | null;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  originLocationId: string | null;
  destinationLocationId: string | null;
  vehicleType: string | null;
  source: 'existing' | 'proposed';
}

interface PlanState {
  busTimelines: Map<string, TimelineEntry[]>;
  driverTimelines: Map<string, TimelineEntry[]>;
  tripPairs: Map<string, Map<string, number>>;
  tripBuses: Map<string, Map<string, number>>;
  tripDrivers: Map<string, Map<string, number>>;
  globalPairs: Map<string, number>;
}

interface ScheduleLike {
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  originLocationId: string | null;
  destinationLocationId: string | null;
  vehicleType: string | null;
}

const SAME_PAIR_BONUS = 10000;
const SAME_BUS_BONUS = 1000;
const SAME_DRIVER_BONUS = 500;
const GLOBAL_PAIR_BONUS = 250;

export function normalizePlace(value: string | null | undefined): string {
  return String(value || '').trim().toLowerCase();
}

export function vehicleTypesMatch(required: string | null | undefined, actual: string | null | undefined): boolean {
  const a = String(required || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = String(actual || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

function pairKey(busId: string, driverId: string): string {
  return `${busId}|${driverId}`;
}

function bump(map: Map<string, Map<string, number>>, outer: string, inner: string, delta: number) {
  let innerMap = map.get(outer);
  if (!innerMap) {
    innerMap = new Map();
    map.set(outer, innerMap);
  }
  const next = (innerMap.get(inner) || 0) + delta;
  if (next <= 0) innerMap.delete(inner);
  else innerMap.set(inner, next);
}

function countOf(map: Map<string, Map<string, number>>, outer: string, inner: string): number {
  return map.get(outer)?.get(inner) || 0;
}

function updateUsage(state: PlanState, tripId: string, busId: string, driverId: string, delta: number) {
  bump(state.tripPairs, tripId, pairKey(busId, driverId), delta);
  bump(state.tripBuses, tripId, busId, delta);
  bump(state.tripDrivers, tripId, driverId, delta);
  const globalNext = (state.globalPairs.get(pairKey(busId, driverId)) || 0) + delta;
  if (globalNext <= 0) state.globalPairs.delete(pairKey(busId, driverId));
  else state.globalPairs.set(pairKey(busId, driverId), globalNext);
}

function entryOfLeg(
  leg: EngineLeg,
  vehicleType: string | null,
  source: 'existing' | 'proposed',
): TimelineEntry {
  return {
    legId: leg.id,
    tripId: leg.tripId,
    tripNumber: leg.tripNumber,
    legCode: leg.legCode,
    legDate: leg.legDate,
    departureTime: leg.departureTime,
    arrivalTime: leg.arrivalTime,
    origin: leg.origin,
    destination: leg.destination,
    originLocationId: leg.originLocationId,
    destinationLocationId: leg.destinationLocationId,
    vehicleType,
    source,
  };
}

function buildState(input: EngineBaseInput): PlanState {
  const busMap = new Map(input.buses.map((b) => [b.id, b]));
  const state: PlanState = {
    busTimelines: new Map(),
    driverTimelines: new Map(),
    tripPairs: new Map(),
    tripBuses: new Map(),
    tripDrivers: new Map(),
    globalPairs: new Map(),
  };
  for (const leg of [...(input.contextLegs || []), ...input.legs]) {
    if (isLegLocked(leg)) continue;
    for (const assignment of leg.existingAssignments) {
      const bus = assignment.busId ? busMap.get(assignment.busId) : undefined;
      const vehicleType =
        (assignment.busId ? bus?.vehicleType : null)
        || assignment.vehicleType
        || leg.vehicleType
        || null;
      if (assignment.busId) {
        const entry = entryOfLeg(leg, vehicleType, 'existing');
        const list = state.busTimelines.get(assignment.busId) || [];
        list.push(entry);
        state.busTimelines.set(assignment.busId, list);
      }
      if (assignment.driverId) {
        const entry = entryOfLeg(leg, vehicleType, 'existing');
        const list = state.driverTimelines.get(assignment.driverId) || [];
        list.push(entry);
        state.driverTimelines.set(assignment.driverId, list);
      }
      if (assignment.busId && assignment.driverId) {
        updateUsage(state, leg.tripId, assignment.busId, assignment.driverId, 1);
      }
    }
  }
  return state;
}

function addHistoryUsage(state: PlanState, history?: Record<string, Array<{ busId: string; driverId: string }>>) {
  if (!history) return;
  for (const [tripId, pairs] of Object.entries(history)) {
    for (const pair of pairs || []) {
      if (pair?.busId && pair?.driverId) {
        updateUsage(state, tripId, pair.busId, pair.driverId, 1);
      }
    }
  }
}

function addProposedEntries(state: PlanState, leg: EngineLeg, bus: EngineBus, driver: EngineDriver) {
  const entry = entryOfLeg(leg, bus.vehicleType || leg.vehicleType || null, 'proposed');
  const busList = state.busTimelines.get(bus.id) || [];
  busList.push(entry);
  state.busTimelines.set(bus.id, busList);
  const driverList = state.driverTimelines.get(driver.id) || [];
  driverList.push(entry);
  state.driverTimelines.set(driver.id, driverList);
  updateUsage(state, leg.tripId, bus.id, driver.id, 1);
}

function removeProposedEntries(state: PlanState, leg: EngineLeg, slots: Array<{ busId: string; driverId: string }>) {
  for (const slot of slots) {
    const busList = state.busTimelines.get(slot.busId);
    if (busList) {
      state.busTimelines.set(slot.busId, busList.filter((e) => !(e.source === 'proposed' && e.legId === leg.id)));
    }
    const driverList = state.driverTimelines.get(slot.driverId);
    if (driverList) {
      state.driverTimelines.set(
        slot.driverId,
        driverList.filter((e) => !(e.source === 'proposed' && e.legId === leg.id)),
      );
    }
    updateUsage(state, leg.tripId, slot.busId, slot.driverId, -1);
  }
}

function dayNumber(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

function absoluteWindow(leg: ScheduleLike): { start: number; end: number } | null {
  const day = dayNumber(leg.legDate);
  if (day === null) return null;
  const start = timeToMinutes(leg.departureTime);
  if (start === null) return { start: day * 1440, end: (day + 1) * 1440 };
  let end = timeToMinutes(leg.arrivalTime);
  if (end === null) end = start + 120;
  else if (end <= start) end += 1440;
  return { start: day * 1440 + start, end: day * 1440 + end };
}

async function travelMinutesBetween(
  lookup: TravelMinutesLookup,
  fromLocationId: string | null,
  toLocationId: string | null,
  vehicleType: string | null,
): Promise<number> {
  if (!fromLocationId || !toLocationId) return 0;
  const value = await lookup(fromLocationId, toLocationId, vehicleType);
  return value === null || value === undefined ? 0 : Number(value);
}

async function schedulesConflict(
  a: ScheduleLike,
  b: ScheduleLike,
  vehicleType: string | null,
  lookup: TravelMinutesLookup,
): Promise<boolean> {
  const aw = absoluteWindow(a);
  const bw = absoluteWindow(b);
  if (!aw || !bw) return true;
  const travelAToB = await travelMinutesBetween(
    lookup,
    a.destinationLocationId,
    b.originLocationId,
    vehicleType || a.vehicleType || b.vehicleType,
  );
  const travelBToA = await travelMinutesBetween(
    lookup,
    b.destinationLocationId,
    a.originLocationId,
    vehicleType || b.vehicleType || a.vehicleType,
  );
  return bw.start < aw.end + travelAToB && aw.start < bw.end + travelBToA;
}

function drivingDurationMinutes(departureTime: string | null, arrivalTime: string | null): number {
  const start = timeToMinutes(departureTime);
  if (start === null) return 0;
  const arrival = timeToMinutes(arrivalTime);
  if (arrival === null) return 0;
  const end = arrival <= start ? arrival + 1440 : arrival;
  return Math.max(0, end - start);
}

function absoluteDutyWindow(
  legDate: string,
  departureTime: string | null,
  arrivalTime: string | null,
): { start: number; end: number } | null {
  const day = dayNumber(legDate);
  const start = timeToMinutes(departureTime);
  if (day === null || start === null) return null;
  let end = timeToMinutes(arrivalTime);
  if (end === null) end = start + 120;
  else if (end <= start) end += 1440;
  return { start: day * 1440 + start, end: day * 1440 + end };
}

function driverRestIssue(
  driver: EngineDriver,
  leg: EngineLeg,
  existingEntries: TimelineEntry[],
  limits: EngineLimits,
): string | null {
  const otherEntries = existingEntries.filter((entry) => entry.legId !== leg.id);
  const sameDate = otherEntries.filter((entry) => entry.legDate === leg.legDate);

  // Daily driving limit is per calendar date.
  const totalMinutes = sameDate.reduce(
    (sum, entry) => sum + drivingDurationMinutes(entry.departureTime, entry.arrivalTime),
    drivingDurationMinutes(leg.departureTime, leg.arrivalTime),
  );
  if (totalMinutes > limits.maxDrivingHoursPerDay * 60) {
    const hours = (totalMinutes / 60).toFixed(1);
    return `Driver ${driver.name} would exceed the ${limits.maxDrivingHoursPerDay}h daily driving limit (${hours}h)`;
  }

  const candidateWindow = absoluteDutyWindow(leg.legDate, leg.departureTime, leg.arrivalTime);
  if (!candidateWindow) return null;

  const candidateLabel = leg.legCode || leg.tripNumber || leg.id;
  const duties: Array<{ label: string; window: { start: number; end: number }; candidate: boolean }> = [
    { label: candidateLabel, window: candidateWindow, candidate: true },
  ];
  for (const entry of otherEntries) {
    const window = absoluteDutyWindow(entry.legDate, entry.departureTime, entry.arrivalTime);
    if (!window) continue;
    duties.push({
      label: entry.legCode || entry.tripNumber || entry.legId,
      window,
      candidate: false,
    });
  }
  duties.sort((a, b) => a.window.start - b.window.start || Number(a.candidate) - Number(b.candidate));

  for (let index = 0; index < duties.length - 1; index += 1) {
    const previous = duties[index];
    const next = duties[index + 1];
    if (!previous.candidate && !next.candidate) continue;
    const restMinutes = next.window.start - previous.window.end;
    if (restMinutes < limits.minRestHours * 60) {
      return `Driver ${driver.name} would have ${Math.max(0, Math.round(restMinutes))} min rest before ${next.label}, below the ${limits.minRestHours}h minimum`;
    }
  }
  return null;
}

async function findBusConflict(
  bus: EngineBus,
  leg: EngineLeg,
  state: PlanState,
  lookup: TravelMinutesLookup,
): Promise<string | null> {
  const entries = state.busTimelines.get(bus.id) || [];
  for (const entry of entries) {
    if (entry.legId === leg.id) continue;
    if (await schedulesConflict(entry, leg, bus.vehicleType || leg.vehicleType, lookup)) {
      return `Bus ${bus.plateNumber} is already on ${entry.legCode || entry.tripNumber || 'another leg'} around that time`;
    }
  }
  return null;
}

async function findDriverConflict(
  driver: EngineDriver,
  leg: EngineLeg,
  state: PlanState,
  lookup: TravelMinutesLookup,
  limits: EngineLimits,
): Promise<string | null> {
  const entries = state.driverTimelines.get(driver.id) || [];
  for (const entry of entries) {
    if (entry.legId === leg.id) continue;
    if (await schedulesConflict(entry, leg, leg.vehicleType, lookup)) {
      return `Driver ${driver.name} is already on ${entry.legCode || entry.tripNumber || 'another leg'} around that time`;
    }
  }
  return driverRestIssue(driver, leg, entries, limits);
}

function timelineSortKey(entry: { legDate: string; departureTime: string | null; legId: string }): string {
  return `${entry.legDate}|${entry.departureTime || '99:99'}|${entry.legId}`;
}

function deadheadInsertionDelta(
  busId: string,
  leg: EngineLeg,
  state: PlanState,
  deadheadKm: (fromPlace: string, toPlace: string) => number,
): number {
  const entries = (state.busTimelines.get(busId) || [])
    .filter((entry) => entry.legId !== leg.id)
    .sort((a, b) => timelineSortKey(a).localeCompare(timelineSortKey(b)));
  const candidateKey = timelineSortKey({
    legDate: leg.legDate,
    departureTime: leg.departureTime,
    legId: leg.id,
  });
  const previous = [...entries].reverse().find((entry) => timelineSortKey(entry) < candidateKey) || null;
  const next = entries.find((entry) => timelineSortKey(entry) > candidateKey) || null;
  const dh = (from: string, to: string) => {
    if (normalizePlace(from) === normalizePlace(to)) return 0;
    return Number(deadheadKm(from, to) || 0);
  };
  let delta = 0;
  if (previous) delta += dh(previous.destination, leg.origin);
  if (next) delta += dh(leg.destination, next.origin);
  if (previous && next) delta -= dh(previous.destination, next.origin);
  return Math.round(delta * 10) / 10;
}

function pairBonus(
  state: PlanState,
  leg: EngineLeg,
  busId: string,
  driverId: string,
): { bonus: number; keptPair: boolean; keptBus: boolean; keptDriver: boolean } {
  const samePairCount = countOf(state.tripPairs, leg.tripId, pairKey(busId, driverId));
  const sameBusCount = countOf(state.tripBuses, leg.tripId, busId);
  const sameDriverCount = countOf(state.tripDrivers, leg.tripId, driverId);
  const globalPairCount = state.globalPairs.get(pairKey(busId, driverId)) || 0;
  let bonus = 0;
  if (samePairCount > 0) bonus += SAME_PAIR_BONUS;
  else {
    if (sameBusCount > 0) bonus += SAME_BUS_BONUS;
    if (sameDriverCount > 0) bonus += SAME_DRIVER_BONUS;
  }
  if (globalPairCount > 0) bonus += GLOBAL_PAIR_BONUS;
  return {
    bonus,
    keptPair: samePairCount > 0,
    keptBus: sameBusCount > 0,
    keptDriver: sameDriverCount > 0,
  };
}

function totalEmptyKm(
  busTimelines: Map<string, TimelineEntry[]>,
  deadheadKm: (fromPlace: string, toPlace: string) => number,
  includeProposed: boolean,
): number {
  let total = 0;
  for (const entries of busTimelines.values()) {
    const list = entries
      .filter((entry) => includeProposed || entry.source === 'existing')
      .sort((a, b) => timelineSortKey(a).localeCompare(timelineSortKey(b)));
    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1];
      const next = list[index];
      if (normalizePlace(previous.destination) === normalizePlace(next.origin)) continue;
      total += Number(deadheadKm(previous.destination, next.origin) || 0);
    }
  }
  return Math.round(total * 10) / 10;
}

function existingCapacityOf(leg: EngineLeg, busMap: Map<string, EngineBus>): number {
  return leg.existingAssignments.reduce((sum, assignment) => {
    const fromAssignment = Number(assignment.capacitySeated || 0);
    const fromBus = assignment.busId ? Number(busMap.get(assignment.busId)?.capacitySeated || 0) : 0;
    return sum + (fromAssignment || fromBus);
  }, 0);
}

function existingSlotViews(leg: EngineLeg, busMap: Map<string, EngineBus>, driverMap: Map<string, EngineDriver>): PlanExistingSlot[] {
  return leg.existingAssignments.map((assignment) => {
    const bus = assignment.busId ? busMap.get(assignment.busId) : undefined;
    return {
      assignmentId: assignment.id || null,
      busId: assignment.busId,
      plateNumber: assignment.plateNumber || bus?.plateNumber || null,
      driverId: assignment.driverId,
      driverName:
        assignment.driverName
        || (assignment.driverId ? driverMap.get(assignment.driverId)?.name : null)
        || null,
      vehicleType: assignment.vehicleType || bus?.vehicleType || leg.vehicleType || null,
      capacitySeated: Number(
        assignment.capacitySeated
        || bus?.capacitySeated
        || 0,
      ),
      isPartner: Boolean(assignment.isPartner),
    };
  });
}

function legSort(a: { legDate: string; departureTime: string | null; tripNumber: string | null; legNo: number | null; id: string }, b: typeof a): number {
  return (
    a.legDate.localeCompare(b.legDate)
    || (a.departureTime || '99:99').localeCompare(b.departureTime || '99:99')
    || (a.tripNumber || '').localeCompare(b.tripNumber || '')
    || (a.legNo ?? 0) - (b.legNo ?? 0)
    || a.id.localeCompare(b.id)
  );
}

function isLegLocked(leg: EngineLeg): boolean {
  return (
    leg.tripClosingStatus === 'closed'
    || ['completed', 'cancelled'].includes(leg.status)
    || ['completed', 'cancelled'].includes(leg.tripStatus)
  );
}

function unassignedOf(
  leg: EngineLeg,
  code: string,
  reason: string,
  missingSlots: number,
  extras?: Partial<PlanUnassignedLeg>,
): PlanUnassignedLeg {
  return {
    ...extras,
    legId: leg.id,
    tripId: leg.tripId,
    tripNumber: leg.tripNumber,
    legCode: leg.legCode,
    legNo: leg.legNo,
    legDate: leg.legDate,
    departureTime: leg.departureTime,
    arrivalTime: leg.arrivalTime,
    origin: leg.origin,
    destination: leg.destination,
    passengerCount: leg.passengerCount,
    requiredVehicles: leg.requiredVehicles,
    vehicleType: leg.vehicleType,
    missingSlots,
    code,
    reason,
  };
}

function planSlotsOf(
  selected: Array<{
    bus: EngineBus;
    driver: EngineDriver;
    deadheadKm: number;
    keptPair: boolean;
    keptBus: boolean;
    keptDriver: boolean;
  }>,
  existingCount: number,
): PlanSlot[] {
  return selected.map((slot, index) => ({
    slotIndex: index,
    overallSlotIndex: existingCount + index,
    busId: slot.bus.id,
    plateNumber: slot.bus.plateNumber,
    vehicleType: slot.bus.vehicleType,
    capacitySeated: Number(slot.bus.capacitySeated || 0),
    driverId: slot.driver.id,
    driverName: slot.driver.name,
    deadheadKm: slot.deadheadKm,
    keptPair: slot.keptPair,
    keptBus: slot.keptBus,
    keptDriver: slot.keptDriver,
  }));
}

/**
 * Build a full-day assignment proposal. Existing assignments are kept fixed;
 * only missing vehicle slots are proposed. A leg that cannot be completed
 * without breaking a hard rule is left untouched and reported in `unassigned`.
 *
 * B23: when the eligible bus/driver pools are smaller than the required slots,
 * the engine still proposes the slots it can fill and marks the leg with a
 * `shortage` describing the real constraint (e.g. only 1 driver free, 2
 * needed) instead of dropping the whole leg. A leg whose seats cannot cover
 * its passengers is never proposed partially — capacity stays unassigned.
 */
export async function buildOptimisedPlan(input: EngineInput): Promise<EnginePlanResult> {
  const busMap = new Map(input.buses.map((bus) => [bus.id, bus]));
  const driverMap = new Map(input.drivers.map((driver) => [driver.id, driver]));
  const state = buildState(input);
  addHistoryUsage(state, input.tripPairHistory);

  const sortedLegs = [...input.legs].sort(legSort);
  const proposedLegs: PlanLeg[] = [];
  const unassigned: PlanUnassignedLeg[] = [];
  const alreadyAssigned: PlanAlreadyAssignedLeg[] = [];

  for (const leg of sortedLegs) {
    const required = Math.max(1, Number(leg.requiredVehicles || 1) || 1);
    const existing = leg.existingAssignments || [];
    const existingComplete = existing.every((a) => Boolean(a.driverId || a.partnerDriverId));
    const existingViews = existingSlotViews(leg, busMap, driverMap);

    if (isLegLocked(leg)) {
      unassigned.push(unassignedOf(leg, 'locked', 'Trip or leg is closed or cancelled.', 0));
      continue;
    }

    if (existing.length >= required && existingComplete) {
      alreadyAssigned.push({
        legId: leg.id,
        tripId: leg.tripId,
        tripNumber: leg.tripNumber,
        legCode: leg.legCode,
        legDate: leg.legDate,
        departureTime: leg.departureTime,
        origin: leg.origin,
        destination: leg.destination,
        requiredVehicles: required,
        slots: existingViews,
      });
      continue;
    }

    if (!existingComplete) {
      unassigned.push(
        unassignedOf(
          leg,
          'existing_incomplete',
          'An existing assignment on this leg has no driver; finish it manually before planning.',
          Math.max(0, required - existing.length),
        ),
      );
      continue;
    }

    const missingSlots = required - existing.length;
    if (missingSlots <= 0) {
      unassigned.push(unassignedOf(leg, 'over_assigned', 'This leg already has more vehicles than required.', 0));
      continue;
    }

    const existingBusIds = new Set(existing.map((a) => a.busId).filter(Boolean) as string[]);
    const existingDriverIds = new Set(existing.map((a) => a.driverId).filter(Boolean) as string[]);

    const eligibleBuses: EngineBus[] = [];
    for (const bus of input.buses) {
      if (bus.blocked || existingBusIds.has(bus.id)) continue;
      if (!vehicleTypesMatch(leg.vehicleType, bus.vehicleType)) continue;
      const conflict = await findBusConflict(bus, leg, state, input.travelMinutes);
      if (conflict) continue;
      eligibleBuses.push(bus);
    }
    if (eligibleBuses.length === 0) {
      unassigned.push(
        unassignedOf(
          leg,
          'no_bus',
          leg.vehicleType
            ? `No eligible ${leg.vehicleType} is available for this leg.`
            : 'No eligible bus is available for this leg.',
          missingSlots,
          { availableBuses: 0 },
        ),
      );
      continue;
    }

    const eligibleDrivers: EngineDriver[] = [];
    for (const driver of input.drivers) {
      if (driver.blocked || existingDriverIds.has(driver.id)) continue;
      const conflict = await findDriverConflict(driver, leg, state, input.travelMinutes, input.limits);
      if (conflict) continue;
      eligibleDrivers.push(driver);
    }
    if (eligibleDrivers.length === 0) {
      unassigned.push(
        unassignedOf(
          leg,
          'no_driver',
          'No available driver satisfies the schedule and rest rules for this leg.',
          missingSlots,
          { availableDrivers: 0, availableBuses: eligibleBuses.length },
        ),
      );
      continue;
    }

    // B23: when the eligible pools cannot cover every missing slot, remember
    // the real constraint so the proposal (or the unassigned reason) can say
    // e.g. "only 1 driver is available for this leg; 2 needed" instead of the
    // generic "no bus and driver pair satisfies the rules".
    const maxPairs = Math.min(eligibleBuses.length, eligibleDrivers.length);
    let poolShortage: { code: string; reason: string } | null = null;
    if (maxPairs < missingSlots) {
      if (eligibleDrivers.length <= eligibleBuses.length) {
        poolShortage = {
          code: 'short_driver',
          reason: `Only ${eligibleDrivers.length} driver(s) available for this leg; ${missingSlots} needed.`,
        };
      } else {
        poolShortage = {
          code: 'short_bus',
          reason: `Only ${eligibleBuses.length} bus(es) available for this leg; ${missingSlots} needed.`,
        };
      }
    }

    let capacity = existingCapacityOf(leg, busMap);
    const selected: Array<{
      bus: EngineBus;
      driver: EngineDriver;
      deadheadKm: number;
      keptPair: boolean;
      keptBus: boolean;
      keptDriver: boolean;
    }> = [];
    const usedBuses = new Set<string>(existingBusIds);
    const usedDrivers = new Set<string>(existingDriverIds);
    let failure: { code: string; reason: string } | null = null;

    for (let slotIndex = 0; slotIndex < missingSlots; slotIndex += 1) {
      const remainingSlots = missingSlots - slotIndex - 1;
      const candidates: Array<{
        bus: EngineBus;
        driver: EngineDriver;
        deadheadKm: number;
        score: number;
        keptPair: boolean;
        keptBus: boolean;
        keptDriver: boolean;
      }> = [];

      for (const bus of eligibleBuses) {
        if (usedBuses.has(bus.id)) continue;
        const deadhead = deadheadInsertionDelta(bus.id, leg, state, input.deadheadKm);
        for (const driver of eligibleDrivers) {
          if (usedDrivers.has(driver.id)) continue;
          const bonus = pairBonus(state, leg, bus.id, driver.id);
          candidates.push({
            bus,
            driver,
            deadheadKm: deadhead,
            score: deadhead - bonus.bonus,
            keptPair: bonus.keptPair,
            keptBus: bonus.keptBus,
            keptDriver: bonus.keptDriver,
          });
        }
      }

      if (candidates.length === 0) {
        failure = {
          code: 'no_pair',
          reason: 'No remaining bus and driver pair satisfies all hard rules for this leg.',
        };
        break;
      }

      candidates.sort(
        (a, b) =>
          a.score - b.score
          || a.bus.plateNumber.localeCompare(b.bus.plateNumber)
          || a.driver.name.localeCompare(b.driver.name)
          || a.bus.id.localeCompare(b.bus.id)
          || a.driver.id.localeCompare(b.driver.id),
      );

      let chosen: (typeof candidates)[number] | null = null;
      for (const candidate of candidates) {
        const afterCapacity = capacity + Number(candidate.bus.capacitySeated || 0);
        if (remainingSlots === 0) {
          if (leg.passengerCount <= 0 || afterCapacity >= leg.passengerCount) {
            chosen = candidate;
            break;
          }
        } else {
          const otherCapacities = eligibleBuses
            .filter((bus) => bus.id !== candidate.bus.id && !usedBuses.has(bus.id))
            .map((bus) => Number(bus.capacitySeated || 0))
            .sort((a, b) => b - a);
          const maxAdditional = otherCapacities
            .slice(0, remainingSlots)
            .reduce((sum, seats) => sum + seats, 0);
          if (leg.passengerCount <= 0 || afterCapacity + maxAdditional >= leg.passengerCount) {
            chosen = candidate;
            break;
          }
        }
      }

      if (!chosen) {
        failure = {
          code: 'capacity',
          reason: `No available bus combination seats ${leg.passengerCount} passenger(s) on this leg.`,
        };
        break;
      }

      selected.push({
        bus: chosen.bus,
        driver: chosen.driver,
        deadheadKm: chosen.deadheadKm,
        keptPair: chosen.keptPair,
        keptBus: chosen.keptBus,
        keptDriver: chosen.keptDriver,
      });
      usedBuses.add(chosen.bus.id);
      usedDrivers.add(chosen.driver.id);
      capacity += Number(chosen.bus.capacitySeated || 0);
      addProposedEntries(state, leg, chosen.bus, chosen.driver);
    }

    if (failure) {
      if (selected.length > 0 && failure.code !== 'capacity') {
        // B23: keep the slots that do work as a PARTIAL proposal instead of
        // discarding everything, and report the real shortage next to them.
        const partialSlots = planSlotsOf(selected, existing.length);
        proposedLegs.push({
          legId: leg.id,
          tripId: leg.tripId,
          tripNumber: leg.tripNumber,
          tripTitle: leg.tripTitle,
          legNo: leg.legNo,
          legCode: leg.legCode,
          legDate: leg.legDate,
          departureTime: leg.departureTime,
          arrivalTime: leg.arrivalTime,
          origin: leg.origin,
          destination: leg.destination,
          passengerCount: leg.passengerCount,
          requiredVehicles: required,
          vehicleType: leg.vehicleType,
          existingSlots: existingViews,
          slots: partialSlots,
          shortage: {
            missingVehicles: missingSlots - selected.length,
            code: poolShortage?.code || failure.code,
            availableDrivers: eligibleDrivers.length,
            availableBuses: eligibleBuses.length,
            reason: poolShortage?.reason || failure.reason,
          },
          emptyKm: Math.round(partialSlots.reduce((sum, slot) => sum + Number(slot.deadheadKm || 0), 0) * 10) / 10,
        });
        continue;
      }
      removeProposedEntries(state, leg, selected.map((slot) => ({ busId: slot.bus.id, driverId: slot.driver.id })));
      const reason = failure.code === 'capacity'
        ? `No available bus combination seats ${leg.passengerCount} passenger(s) on this leg (${eligibleBuses.length} bus(es) and ${eligibleDrivers.length} driver(s) are free).`
        : poolShortage?.reason || failure.reason;
      unassigned.push(unassignedOf(leg, failure.code, reason, missingSlots, {
        availableDrivers: eligibleDrivers.length,
        availableBuses: eligibleBuses.length,
      }));
      continue;
    }

    const slots = planSlotsOf(selected, existing.length);

    proposedLegs.push({
      legId: leg.id,
      tripId: leg.tripId,
      tripNumber: leg.tripNumber,
      tripTitle: leg.tripTitle,
      legNo: leg.legNo,
      legCode: leg.legCode,
      legDate: leg.legDate,
      departureTime: leg.departureTime,
      arrivalTime: leg.arrivalTime,
      origin: leg.origin,
      destination: leg.destination,
      passengerCount: leg.passengerCount,
      requiredVehicles: required,
      vehicleType: leg.vehicleType,
      existingSlots: existingViews,
      slots,
      shortage: null,
      emptyKm: Math.round(slots.reduce((sum, slot) => sum + Number(slot.deadheadKm || 0), 0) * 10) / 10,
    });
  }

  return {
    date: input.date,
    legs: proposedLegs,
    unassigned,
    alreadyAssigned,
    emptyKmBefore: totalEmptyKm(state.busTimelines, input.deadheadKm, false),
    emptyKmAfter: totalEmptyKm(state.busTimelines, input.deadheadKm, true),
    totalProposedSlots: proposedLegs.reduce((sum, leg) => sum + leg.slots.length, 0),
  };
}

/**
 * Re-check a dispatcher-edited plan before saving. The same hard rules as the
 * planner apply; existing assignments stay fixed and submitted slots are the
 * new slots to insert. Nothing is written unless this returns `ok: true`.
 *
 * B23: a leg may be approved with fewer vehicles than it requires (partial
 * proposal for a driver/bus shortage) as long as the seats still cover every
 * passenger — the capacity check below is the hard gate.
 */
export async function validateSubmittedPlan(
  input: EngineBaseInput,
  submitted: SubmittedLeg[],
): Promise<ValidationResult> {
  const errors: string[] = [];
  const busMap = new Map(input.buses.map((bus) => [bus.id, bus]));
  const driverMap = new Map(input.drivers.map((driver) => [driver.id, driver]));
  const legMap = new Map(input.legs.map((leg) => [leg.id, leg]));
  const state = buildState(input);

  if (!Array.isArray(submitted) || submitted.length === 0) {
    return { ok: false, errors: ['No legs were submitted for approval.'] };
  }

  const seenLegIds = new Set<string>();
  for (const submission of submitted) {
    if (!submission?.legId) {
      errors.push('A submitted leg is missing its leg id.');
      continue;
    }
    if (seenLegIds.has(submission.legId)) {
      errors.push(`Leg ${submission.legId} was submitted more than once.`);
      continue;
    }
    seenLegIds.add(submission.legId);
    const leg = legMap.get(submission.legId);
    if (!leg) {
      errors.push(`Leg ${submission.legId} is not an open leg on ${input.date}.`);
      continue;
    }
    const label = leg.legCode || leg.tripNumber || leg.id.slice(0, 8);
    if (isLegLocked(leg)) {
      errors.push(`Leg ${label} is closed or cancelled.`);
      continue;
    }
    if (leg.legDate !== input.date) {
      errors.push(`Leg ${label} is dated ${leg.legDate}, not ${input.date}.`);
      continue;
    }
    const required = Math.max(1, Number(leg.requiredVehicles || 1) || 1);
    const existing = leg.existingAssignments || [];
    if (!existing.every((a) => Boolean(a.driverId || a.partnerDriverId))) {
      errors.push(`Leg ${label} has an existing assignment without a driver; finish it manually first.`);
      continue;
    }
    if (existing.length >= required) {
      errors.push(`Leg ${label} is already fully assigned.`);
      continue;
    }
    const slots = Array.isArray(submission.slots) ? submission.slots : [];
    if (slots.length === 0) {
      errors.push(`Leg ${label} has no proposed slots.`);
      continue;
    }
    if (existing.length + slots.length > required) {
      errors.push(
        `Leg ${label} needs ${required} vehicle(s) but would have ${existing.length + slots.length} (${existing.length} existing + ${slots.length} proposed).`,
      );
      continue;
    }
    // B23: fewer slots than required are allowed (partial proposal). The
    // seat-capacity check below still blocks any plan that cannot carry the
    // passengers, so a short leg is only approvable when it seats everyone.

    const existingBusIds = new Set(existing.map((a) => a.busId).filter(Boolean) as string[]);
    const existingDriverIds = new Set(existing.map((a) => a.driverId).filter(Boolean) as string[]);
    const legErrors: string[] = [];
    const seenBuses = new Set<string>(existingBusIds);
    const seenDrivers = new Set<string>(existingDriverIds);
    let capacity = existingCapacityOf(leg, busMap);
    const resolvedSlots: Array<{ bus: EngineBus; driver: EngineDriver; slot: SubmittedSlot }> = [];

    for (const slot of slots) {
      if (!slot?.busId || !slot?.driverId) {
        legErrors.push(`Leg ${label} has a slot without both a bus and a driver.`);
        continue;
      }
      if (seenBuses.has(slot.busId)) {
        legErrors.push(`Leg ${label} uses the same bus twice.`);
      }
      if (seenDrivers.has(slot.driverId)) {
        legErrors.push(`Leg ${label} uses the same driver twice.`);
      }
      seenBuses.add(slot.busId);
      seenDrivers.add(slot.driverId);

      const bus = busMap.get(slot.busId);
      if (!bus) {
        legErrors.push(`Leg ${label}: bus ${slot.busId} was not found.`);
        continue;
      }
      if (bus.blocked) {
        legErrors.push(`Leg ${label}: bus ${bus.plateNumber} is not available${bus.blockedReason ? ` (${bus.blockedReason})` : ''}.`);
      }
      if (!vehicleTypesMatch(leg.vehicleType, bus.vehicleType)) {
        legErrors.push(`Leg ${label}: bus ${bus.plateNumber} is a ${bus.vehicleType || 'unknown type'}, not ${leg.vehicleType}.`);
      }
      const driver = driverMap.get(slot.driverId);
      if (!driver) {
        legErrors.push(`Leg ${label}: driver ${slot.driverId} was not found.`);
        continue;
      }
      if (driver.blocked) {
        legErrors.push(`Leg ${label}: driver ${driver.name} is not available${driver.blockedReason ? ` (${driver.blockedReason})` : ''}.`);
      }
      capacity += Number(bus.capacitySeated || 0);
      if (bus && driver) resolvedSlots.push({ bus, driver, slot });
    }

    if (leg.passengerCount > 0 && capacity < leg.passengerCount) {
      legErrors.push(
        `Leg ${label}: seats ${capacity} are below ${leg.passengerCount} passenger(s).`,
      );
    }

    if (legErrors.length > 0) {
      errors.push(...legErrors);
      continue;
    }

    for (const { bus, driver } of resolvedSlots) {
      const busConflict = await findBusConflict(bus, leg, state, input.travelMinutes);
      if (busConflict) errors.push(`Leg ${label}: ${busConflict}.`);
      const driverConflict = await findDriverConflict(driver, leg, state, input.travelMinutes, input.limits);
      if (driverConflict) errors.push(`Leg ${label}: ${driverConflict}.`);
      if (!busConflict && !driverConflict) {
        const entry = entryOfLeg(leg, bus.vehicleType || leg.vehicleType || null, 'proposed');
        const busList = state.busTimelines.get(bus.id) || [];
        busList.push(entry);
        state.busTimelines.set(bus.id, busList);
        const driverList = state.driverTimelines.get(driver.id) || [];
        driverList.push(entry);
        state.driverTimelines.set(driver.id, driverList);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

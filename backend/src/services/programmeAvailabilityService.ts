import { query } from '../db';
import { getTripSettings, resolveSeatCapacity, type TripSettings } from './companySettingsService';

/**
 * D12 — availability check for a whole programme booking (all legs at once).
 *
 * Counts, per leg and inside the leg's time window:
 *  - own-fleet buses that are active, not in maintenance/out of service,
 *    without expired approved documents and without open maintenance tasks;
 *  - existing assignments on other open legs (same date + overlapping window);
 *  - temporary vehicle holds (D13) that are still active and unexpired;
 *  - confirmed programme legs that still need vehicles (not yet assigned);
 *  - active drivers not on approved leave, with valid licence/medical and not
 *    already driving an overlapping open leg, minus unassigned driver demand.
 *
 * Everything is loaded once per check and evaluated in memory so alternatives
 * (another time, another date, another vehicle type, partner vehicle) are cheap.
 */

export type LegAvailabilityStatus = 'available' | 'partly_available' | 'needs_partner' | 'not_available';

export interface AvailabilityLegInput {
  id?: string | null;
  index?: number;
  origin?: string | null;
  destination?: string | null;
  legDate: string;
  departureTime?: string | null;
  arrivalTime?: string | null;
  routeType?: string | null;
  vehicleType?: string | null;
  paxPlanned?: number | null;
  requiredVehicleCount?: number | null;
  requiredVehicles?: number | null;
  notes?: string | null;
}

export interface LegAlternative {
  type: 'time' | 'date' | 'vehicle_type' | 'partner';
  label: string;
  legDate?: string;
  departureTime?: string;
  vehicleType?: string;
  available?: number;
}

export interface LegAvailability {
  index: number;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  routeType: string | null;
  vehicleType: string | null;
  paxPlanned: number;
  requiredVehicles: number;
  vehiclesAvailable: number;
  driversAvailable: number;
  vehiclesShort: number;
  driversShort: number;
  status: LegAvailabilityStatus;
  reason: string | null;
  alternatives: LegAlternative[];
}

export interface ProgrammeAvailabilityResult {
  ok: boolean;
  legs: LegAvailability[];
}

export interface CheckProgrammeAvailabilityInput {
  legs: AvailabilityLegInput[];
  excludeTripId?: string | null;
  excludeBookingId?: string | null;
}

interface NormalizedAssignment {
  busId: string | null;
  driverId: string | null;
  secondDriverId: string | null;
  partnerVehicleId: string | null;
  partnerDriverId: string | null;
  approvalStatus: string;
}

interface NormalizedOpenLeg {
  id: string;
  tripId: string;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  status: string;
  tripStatus: string;
  tripProgramStatus: string;
  vehicleType: string | null;
  requiredVehicles: number;
  tripVehicleCount: number;
  noOfPax: number;
  assignments: NormalizedAssignment[];
}

interface NormalizedHold {
  id: string;
  bookingId: string | null;
  tripId: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  vehicleType: string | null;
  vehicleCount: number;
}

interface NormalizedBus {
  id: string;
  plateNumber: string;
  vehicleType: string | null;
  usable: boolean;
}

interface NormalizedDriver {
  id: string;
  driverRowId: string | null;
  name: string;
  licenseExpiry: string | null;
  medicalExpiry: string | null;
}

interface NormalizedLeave {
  driverId: string;
  startDate: string;
  endDate: string;
}

interface NormalizedPartnerVehicle {
  id: string;
  vehicleType: string | null;
}

interface AvailabilityContext {
  today: string;
  buses: NormalizedBus[];
  openLegs: NormalizedOpenLeg[];
  holds: NormalizedHold[];
  drivers: NormalizedDriver[];
  leaves: NormalizedLeave[];
  partnerVehicles: NormalizedPartnerVehicle[];
  excludeTripId: string | null;
  excludeBookingId: string | null;
}

interface EvalResult {
  required: number;
  vehiclesAvailable: number;
  driversAvailable: number;
  vehiclesShort: number;
  driversShort: number;
  partnerCount: number;
}

/**
 * Fleet/driver capacity consumed by an earlier leg of the SAME programme.
 * `checkProgrammeAvailability` evaluates legs sequentially and passes the
 * accumulated entries as an overlay so overlapping legs of one programme
 * cannot both claim the same free buses/drivers.
 */
export interface ProgrammeConsumption {
  legDate: string;
  start: number;
  end: number;
  busIds: string[];
  driverIds: string[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_RANK: Record<LegAvailabilityStatus, number> = {
  not_available: 0,
  needs_partner: 1,
  partly_available: 2,
  available: 3,
};

// ─── pure helpers (exported for tests) ───

export function normalizeTypeKey(value: string | null | undefined): string {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Does a bus/partner vehicle type serve a leg asking for `requiredType`? */
export function vehicleTypeMatches(candidateType: string | null | undefined, requiredType: string | null | undefined): boolean {
  const required = normalizeTypeKey(requiredType);
  if (!required) return true;
  const candidate = normalizeTypeKey(candidateType);
  if (!candidate) return false;
  return candidate === required;
}

export function vehicleTypesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  return normalizeTypeKey(a) === normalizeTypeKey(b);
}

/** Unassigned demand from another leg with an unknown type still consumes capacity. */
function demandMatches(demandType: string | null | undefined, legType: string | null | undefined): boolean {
  const required = normalizeTypeKey(legType);
  if (!required) return true;
  const demand = normalizeTypeKey(demandType);
  if (!demand) return true;
  return demand === required;
}

export function isoDay(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function shiftDate(iso: string, days: number): string {
  const day = isoDay(iso);
  if (!DATE_RE.test(day)) return day;
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function timeToMinutes(value: string | null | undefined, fallback: number): number {
  if (value == null) return fallback;
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return fallback;
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function legWindow(leg: { departureTime?: string | null; arrivalTime?: string | null }): { start: number; end: number } {
  const hasDeparture = leg.departureTime != null && String(leg.departureTime).trim() !== '';
  const hasArrival = leg.arrivalTime != null && String(leg.arrivalTime).trim() !== '';
  const start = hasDeparture ? timeToMinutes(leg.departureTime, 0) : 0;
  let end = hasArrival ? timeToMinutes(leg.arrivalTime, 1440) : 1440;
  if (!hasArrival || end <= start) end = 1440;
  if (!hasDeparture && !hasArrival) return { start: 0, end: 1440 };
  return { start, end };
}

export function windowsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function resolveRequiredVehicles(
  leg: { requiredVehicleCount?: number | null; requiredVehicles?: number | null; paxPlanned?: number | null; vehicleType?: string | null },
  settings: TripSettings,
): number {
  const explicit = Number(leg.requiredVehicleCount ?? leg.requiredVehicles ?? 0);
  if (Number.isFinite(explicit) && explicit > 0) return Math.max(1, Math.floor(explicit));
  const pax = Number(leg.paxPlanned || 0);
  if (pax > 0) {
    const seats = resolveSeatCapacity(settings, leg.vehicleType);
    if (seats && seats > 0) return Math.max(1, Math.ceil(pax / seats));
  }
  return 1;
}

function resolveOpenLegRequired(leg: NormalizedOpenLeg, settings: TripSettings): number {
  if (leg.requiredVehicles > 0) return Math.max(1, Math.floor(leg.requiredVehicles));
  if (leg.tripVehicleCount > 0) return Math.max(1, Math.floor(leg.tripVehicleCount));
  return resolveRequiredVehicles(
    { paxPlanned: leg.noOfPax, vehicleType: leg.vehicleType },
    settings,
  );
}

function isCountedAssignment(a: NormalizedAssignment): boolean {
  const status = String(a.approvalStatus || 'approved').toLowerCase();
  return status !== 'rejected' && status !== 'withdrawn';
}

function isDriverBlocked(driver: NormalizedDriver, legDate: string, leaves: NormalizedLeave[]): boolean {
  if (driver.licenseExpiry && driver.licenseExpiry < legDate) return true;
  if (driver.medicalExpiry && driver.medicalExpiry < legDate) return true;
  return leaves.some((leave) => {
    if (leave.driverId !== driver.id && (!driver.driverRowId || leave.driverId !== driver.driverRowId)) return false;
    return leave.startDate <= legDate && leave.endDate >= legDate;
  });
}

function formatWhen(legDate: string, departureTime: string | null | undefined): string {
  const day = isoDay(legDate);
  const tm = departureTime != null && String(departureTime).trim() !== ''
    ? minutesToTime(timeToMinutes(departureTime, 0))
    : '00:00';
  if (!DATE_RE.test(day)) return `${day} ${tm}`;
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] || ''} ${tm}`.replace(/\s+/g, ' ').trim();
}

function formatDateLabel(legDate: string): string {
  const day = isoDay(legDate);
  if (!DATE_RE.test(day)) return day;
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] || ''} ${y}`.replace(/\s+/g, ' ').trim();
}

function statusFromEval(result: EvalResult): LegAvailabilityStatus {
  if (result.vehiclesShort === 0 && result.driversShort === 0) return 'available';
  if (result.vehiclesShort === 0) return 'partly_available';
  if (result.partnerCount > 0) return 'needs_partner';
  return 'not_available';
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function shortageReason(leg: AvailabilityLegInput, result: EvalResult): string {
  const vehicles = plural(result.vehiclesAvailable, 'vehicle', 'vehicles');
  const drivers = plural(result.driversAvailable, 'driver', 'drivers');
  return `${vehicles} free (${result.required} needed), ${drivers} free (${result.required} needed) on ${formatWhen(isoDay(leg.legDate), leg.departureTime)}`;
}

// ─── evaluation ───

export function evaluateLeg(
  leg: AvailabilityLegInput,
  context: AvailabilityContext,
  settings: TripSettings,
  overlay: ProgrammeConsumption[] = [],
): EvalResult {
  const legDate = isoDay(leg.legDate);
  const window = legWindow(leg);
  const required = resolveRequiredVehicles(leg, settings);
  const legType = normalizeTypeKey(leg.vehicleType) ? String(leg.vehicleType).trim() : null;

  // Capacity already claimed by earlier legs of this same programme whose
  // window overlaps the current leg's window.
  const consumedBusIds = new Set<string>();
  const consumedDriverIds = new Set<string>();
  for (const entry of overlay) {
    if (entry.legDate !== legDate) continue;
    if (!windowsOverlap(window.start, window.end, entry.start, entry.end)) continue;
    for (const id of entry.busIds) consumedBusIds.add(id);
    for (const id of entry.driverIds) consumedDriverIds.add(id);
  }

  const otherLegs = context.openLegs.filter((other) => {
    if (other.legDate !== legDate) return false;
    if (context.excludeTripId && other.tripId === context.excludeTripId) return false;
    if (leg.id && other.id === leg.id) return false;
    const otherWindow = legWindow(other);
    return windowsOverlap(window.start, window.end, otherWindow.start, otherWindow.end);
  });

  // Buses: usable own-fleet buses matching the requested vehicle type.
  const poolBuses = context.buses.filter((bus) => bus.usable && vehicleTypeMatches(bus.vehicleType, legType));
  const busyBusIds = new Set<string>();
  const busyDriverIds = new Set<string>();
  for (const other of otherLegs) {
    for (const assignment of other.assignments) {
      if (!isCountedAssignment(assignment)) continue;
      if (assignment.busId) busyBusIds.add(assignment.busId);
      if (assignment.driverId) busyDriverIds.add(assignment.driverId);
      if (assignment.secondDriverId) busyDriverIds.add(assignment.secondDriverId);
    }
  }
  let freeBuses = poolBuses.filter(
    (bus) => !busyBusIds.has(bus.id) && !consumedBusIds.has(bus.id),
  ).length;

  // Temporary holds (D13) on overlapping windows reduce the free fleet.
  let heldCount = 0;
  for (const hold of context.holds) {
    if (hold.legDate !== legDate) continue;
    if (context.excludeBookingId && hold.bookingId === context.excludeBookingId) continue;
    if (context.excludeTripId && hold.tripId === context.excludeTripId) continue;
    const holdWindow = legWindow(hold);
    if (!windowsOverlap(window.start, window.end, holdWindow.start, holdWindow.end)) continue;
    if (hold.vehicleType && legType && !vehicleTypesEqual(hold.vehicleType, legType)) continue;
    heldCount += Math.max(0, hold.vehicleCount);
  }
  freeBuses = Math.max(0, freeBuses - heldCount);

  // Confirmed legs not yet assigned reserve their remaining required vehicles/drivers.
  let unassignedVehicleDemand = 0;
  let unassignedDriverDemand = 0;
  for (const other of otherLegs) {
    const program = String(other.tripProgramStatus || 'draft').toLowerCase();
    if (program === 'draft' || program === 'cancelled') continue;
    const tripStatus = String(other.tripStatus || '').toLowerCase();
    if (tripStatus === 'completed' || tripStatus === 'cancelled') continue;
    const otherRequired = resolveOpenLegRequired(other, settings);
    const assignedOwnBuses = new Set(
      other.assignments
        .filter(isCountedAssignment)
        .map((a) => a.busId)
        .filter((id): id is string => Boolean(id)),
    ).size;
    const remaining = Math.max(0, otherRequired - assignedOwnBuses);
    if (remaining === 0) continue;
    unassignedDriverDemand += remaining;
    if (demandMatches(other.vehicleType, legType)) unassignedVehicleDemand += remaining;
  }
  const vehiclesAvailable = Math.max(0, freeBuses - unassignedVehicleDemand);

  // Drivers: active drivers, not on leave, valid documents, not already driving.
  const eligibleDrivers = context.drivers.filter((driver) => !isDriverBlocked(driver, legDate, context.leaves));
  const freeDrivers = eligibleDrivers.filter(
    (driver) => !busyDriverIds.has(driver.id) && !consumedDriverIds.has(driver.id),
  ).length;
  const driversAvailable = Math.max(0, freeDrivers - unassignedDriverDemand);

  const partnerCount = context.partnerVehicles.filter((pv) => vehicleTypeMatches(pv.vehicleType, legType)).length;

  const vehiclesShort = Math.max(0, required - vehiclesAvailable);
  const driversShort = Math.max(0, required - driversAvailable);
  return {
    required,
    vehiclesAvailable,
    driversAvailable,
    vehiclesShort,
    driversShort,
    partnerCount,
  };
}

/**
 * After a leg has been evaluated, reserve up to `required` free buses and
 * drivers for its window so later legs of the same programme whose windows
 * overlap see that capacity as used. Buses matching the leg's vehicle type are
 * preferred; when the leg has no type any usable bus is consumed.
 */
function computeProgrammeConsumption(
  leg: AvailabilityLegInput,
  context: AvailabilityContext,
  overlay: ProgrammeConsumption[],
  evaluation: EvalResult,
): ProgrammeConsumption {
  const legDate = isoDay(leg.legDate);
  const window = legWindow(leg);
  const required = evaluation.required;
  const legType = normalizeTypeKey(leg.vehicleType) ? String(leg.vehicleType).trim() : null;

  const overlappingOther = context.openLegs.filter((other) => {
    if (other.legDate !== legDate) return false;
    if (context.excludeTripId && other.tripId === context.excludeTripId) return false;
    if (leg.id && other.id === leg.id) return false;
    const otherWindow = legWindow(other);
    return windowsOverlap(window.start, window.end, otherWindow.start, otherWindow.end);
  });
  const busyBusIds = new Set<string>();
  const busyDriverIds = new Set<string>();
  for (const other of overlappingOther) {
    for (const assignment of other.assignments) {
      if (!isCountedAssignment(assignment)) continue;
      if (assignment.busId) busyBusIds.add(assignment.busId);
      if (assignment.driverId) busyDriverIds.add(assignment.driverId);
      if (assignment.secondDriverId) busyDriverIds.add(assignment.secondDriverId);
    }
  }
  const consumedBusIds = new Set<string>();
  const consumedDriverIds = new Set<string>();
  for (const entry of overlay) {
    if (entry.legDate !== legDate) continue;
    if (!windowsOverlap(window.start, window.end, entry.start, entry.end)) continue;
    for (const id of entry.busIds) consumedBusIds.add(id);
    for (const id of entry.driverIds) consumedDriverIds.add(id);
  }

  const matchingBusIds = context.buses
    .filter((bus) => bus.usable && vehicleTypeMatches(bus.vehicleType, legType))
    .filter((bus) => !busyBusIds.has(bus.id) && !consumedBusIds.has(bus.id))
    .map((bus) => bus.id);
  const busIds = matchingBusIds.slice(0, Math.min(required, matchingBusIds.length));

  const freeDriverIds = context.drivers
    .filter((driver) => !isDriverBlocked(driver, legDate, context.leaves))
    .filter((driver) => !busyDriverIds.has(driver.id) && !consumedDriverIds.has(driver.id))
    .map((driver) => driver.id);
  const driverIds = freeDriverIds.slice(0, Math.min(required, freeDriverIds.length));

  return {
    legDate,
    start: window.start,
    end: window.end,
    busIds,
    driverIds,
  };
}

function buildAlternatives(
  leg: AvailabilityLegInput,
  base: LegAvailability,
  baseEval: EvalResult,
  context: AvailabilityContext,
  settings: TripSettings,
  overlay: ProgrammeConsumption[] = [],
): LegAlternative[] {
  if (base.status === 'available') return [];
  const baseRank = STATUS_RANK[base.status];
  const alternatives: LegAlternative[] = [];
  const improves = (result: EvalResult) => STATUS_RANK[statusFromEval(result)] > baseRank;

  // (a) another time the same day (+2h, +4h) when the window improves.
  const hasDeparture = leg.departureTime != null && String(leg.departureTime).trim() !== '';
  const departureMinutes = hasDeparture ? timeToMinutes(leg.departureTime, 0) : 0;
  let timeCount = 0;
  for (const shift of [120, 240]) {
    if (timeCount >= 2) break;
    const newDeparture = departureMinutes + shift;
    if (newDeparture >= 1440) continue;
    const candidate: AvailabilityLegInput = { ...leg, departureTime: minutesToTime(newDeparture) };
    if (leg.arrivalTime != null && String(leg.arrivalTime).trim() !== '') {
      const arrivalMinutes = timeToMinutes(leg.arrivalTime, 1439) + shift;
      if (arrivalMinutes >= 1440) continue;
      candidate.arrivalTime = minutesToTime(arrivalMinutes);
    }
    const result = evaluateLeg(candidate, context, settings, overlay);
    if (improves(result)) {
      alternatives.push({
        type: 'time',
        label: `Depart at ${minutesToTime(newDeparture)}`,
        legDate: isoDay(leg.legDate),
        departureTime: minutesToTime(newDeparture),
        available: result.vehiclesAvailable,
      });
      timeCount += 1;
    }
  }

  // (b) another date (next 1..3 days, plus previous day when the leg is in the future).
  const baseDate = isoDay(leg.legDate);
  const offsets = baseDate > context.today ? [-1, 1, 2, 3] : [1, 2, 3];
  let dateCount = 0;
  for (const offset of offsets) {
    if (dateCount >= 2) break;
    const candidateDate = shiftDate(baseDate, offset);
    if (!DATE_RE.test(candidateDate) || candidateDate < context.today) continue;
    const result = evaluateLeg({ ...leg, legDate: candidateDate }, context, settings, overlay);
    if (statusFromEval(result) === 'available') {
      alternatives.push({
        type: 'date',
        label: `Move to ${formatDateLabel(candidateDate)}`,
        legDate: candidateDate,
        available: result.vehiclesAvailable,
      });
      dateCount += 1;
    }
  }

  // (c) another vehicle type that would be available for the same pax.
  const candidateTypes = new Set<string>();
  for (const bus of context.buses) {
    if (bus.usable && bus.vehicleType) candidateTypes.add(bus.vehicleType);
  }
  for (const typeName of Object.keys(settings.seatCapacity || {})) candidateTypes.add(typeName);
  const pax = Number(leg.paxPlanned || 0);
  let typeCount = 0;
  for (const typeName of candidateTypes) {
    if (typeCount >= 2) break;
    if (leg.vehicleType && vehicleTypesEqual(typeName, leg.vehicleType)) continue;
    const seats = resolveSeatCapacity(settings, typeName);
    if (pax > 0 && seats != null && seats < pax) continue;
    const result = evaluateLeg({ ...leg, vehicleType: typeName }, context, settings, overlay);
    if (statusFromEval(result) === 'available') {
      alternatives.push({
        type: 'vehicle_type',
        label: `Use ${typeName} vehicles (${result.vehiclesAvailable} available)`,
        vehicleType: typeName,
        available: result.vehiclesAvailable,
      });
      typeCount += 1;
    }
  }

  // (d) partner vehicle when active partner vehicles of the matching type exist.
  if (baseEval.partnerCount > 0) {
    alternatives.push({
      type: 'partner',
      label: `Use a partner vehicle (${baseEval.partnerCount} available)`,
      available: baseEval.partnerCount,
    });
  }

  return alternatives;
}

// ─── context loading ───

async function loadAvailabilityContext(
  tenantId: string,
  legs: AvailabilityLegInput[],
  excludeTripId: string | null,
  excludeBookingId: string | null,
): Promise<AvailabilityContext> {
  const today = todayIso();
  const validDates = legs.map((leg) => isoDay(leg.legDate)).filter((d) => DATE_RE.test(d)).sort();
  const minDate = shiftDate(validDates[0] || today, -1);
  const maxDate = shiftDate(validDates[validDates.length - 1] || today, 3);

  const [
    busRows,
    readinessRows,
    expiredDocRows,
    maintenanceRows,
    legRows,
    holdRows,
    driverRows,
    leaveRows,
    partnerRows,
  ] = await Promise.all([
    query<any>(
      `SELECT id, plate_number, vehicle_type, capacity_seated, status
         FROM buses
        WHERE tenant_id = $1 AND is_active = true
        ORDER BY plate_number`,
      [tenantId],
    ),
    query<any>(
      `SELECT DISTINCT ON (r.bus_id) r.bus_id, r.status AS readiness_status
         FROM bus_readiness r
        WHERE r.tenant_id = $1
        ORDER BY r.bus_id, r.checked_at DESC`,
      [tenantId],
    ),
    query<any>(
      `SELECT DISTINCT d.bus_id
         FROM bus_documents d
         JOIN buses b ON b.id = d.bus_id
        WHERE b.tenant_id = $1 AND d.expiry_date < $2 AND d.status = 'approved'`,
      [tenantId, today],
    ),
    query<any>(
      `SELECT DISTINCT t.bus_id
         FROM maintenance_tasks t
        WHERE t.tenant_id = $1
          AND t.status IN ('scheduled', 'in_progress')
          AND t.deleted_at IS NULL`,
      [tenantId],
    ),
    query<any>(
      `SELECT tl.id, tl.trip_id, tl.leg_date, tl.departure_time, tl.arrival_time, tl.status,
              tl.required_vehicle_count, tl.vehicle_type AS leg_vehicle_type,
              tl.pax_planned,
              t.status AS trip_status, t.program_status AS trip_program_status,
              t.vehicle_type AS trip_vehicle_type, t.vehicle_count AS trip_vehicle_count,
              t.no_of_pax AS trip_no_of_pax,
              a.id AS assignment_id, a.bus_id, a.driver_id, a.second_driver_id,
              a.partner_vehicle_id, a.partner_driver_id, a.approval_status
         FROM trip_legs tl
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
         LEFT JOIN trip_leg_assignments a ON a.trip_leg_id = tl.id
        WHERE tl.tenant_id = $1
          AND tl.status NOT IN ('completed', 'cancelled')
          AND t.status NOT IN ('completed', 'cancelled')
          AND tl.leg_date BETWEEN $2::date AND $3::date
        ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no`,
      [tenantId, minDate, maxDate],
    ),
    query<any>(
      `SELECT id, booking_id, trip_id, leg_date, departure_time, arrival_time,
              vehicle_type, vehicle_count, status, expires_at
         FROM vehicle_holds
        WHERE tenant_id = $1
          AND status = 'active'
          AND expires_at > NOW()
          AND leg_date BETWEEN $2::date AND $3::date`,
      [tenantId, minDate, maxDate],
    ),
    query<any>(
      `SELECT DISTINCT u.id, u.name,
              d.id AS driver_row_id, d.license_expiry, d.medical_fitness_expiry
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
        WHERE u.tenant_id = $1 AND u.is_active = true AND r.name = 'driver'
        ORDER BY u.name`,
      [tenantId],
    ),
    query<any>(
      `SELECT l.driver_id, l.start_date, l.end_date
         FROM driver_leaves l
        WHERE l.tenant_id = $1
          AND l.status = 'approved'
          AND l.deleted_at IS NULL
          AND l.start_date <= $2
          AND l.end_date >= $3`,
      [tenantId, maxDate, minDate],
    ),
    query<any>(
      `SELECT pv.id, pv.vehicle_type, pv.capacity_seated
         FROM partner_vehicles pv
         JOIN partner_companies pc
           ON pc.id = pv.partner_company_id AND pc.tenant_id = pv.tenant_id
        WHERE pv.tenant_id = $1 AND pv.is_active = true AND pc.is_active = true`,
      [tenantId],
    ),
  ]);

  const readinessByBus = new Map<string, string>();
  for (const row of readinessRows || []) {
    readinessByBus.set(String(row.bus_id), String(row.readiness_status || '').toLowerCase());
  }
  const expiredDocBuses = new Set<string>((expiredDocRows || []).map((row: any) => String(row.bus_id)));
  const maintenanceBuses = new Set<string>((maintenanceRows || []).map((row: any) => String(row.bus_id)));

  const buses: NormalizedBus[] = (busRows || []).map((row: any) => {
    const status = String(row.status || 'active').toLowerCase();
    const readiness = readinessByBus.get(String(row.id)) || '';
    const blocked =
      status !== 'active'
      || readiness === 'out_of_service'
      || readiness === 'in_maintenance'
      || maintenanceBuses.has(String(row.id))
      || expiredDocBuses.has(String(row.id));
    return {
      id: String(row.id),
      plateNumber: row.plate_number || '',
      vehicleType: row.vehicle_type || null,
      usable: !blocked,
    };
  });

  const legMap = new Map<string, NormalizedOpenLeg>();
  for (const row of legRows || []) {
    const id = String(row.id);
    let entry = legMap.get(id);
    if (!entry) {
      entry = {
        id,
        tripId: String(row.trip_id),
        legDate: isoDay(row.leg_date),
        departureTime: row.departure_time || null,
        arrivalTime: row.arrival_time || null,
        status: String(row.status || 'scheduled'),
        tripStatus: String(row.trip_status || ''),
        tripProgramStatus: String(row.trip_program_status || 'draft'),
        vehicleType: row.leg_vehicle_type || row.trip_vehicle_type || null,
        requiredVehicles: Number(row.required_vehicle_count || 0),
        tripVehicleCount: Number(row.trip_vehicle_count || 0),
        noOfPax: Number(row.pax_planned ?? row.trip_no_of_pax ?? 0),
        assignments: [],
      };
      legMap.set(id, entry);
    }
    if (row.assignment_id) {
      entry.assignments.push({
        busId: row.bus_id ? String(row.bus_id) : null,
        driverId: row.driver_id ? String(row.driver_id) : null,
        secondDriverId: row.second_driver_id ? String(row.second_driver_id) : null,
        partnerVehicleId: row.partner_vehicle_id ? String(row.partner_vehicle_id) : null,
        partnerDriverId: row.partner_driver_id ? String(row.partner_driver_id) : null,
        approvalStatus: String(row.approval_status || 'approved'),
      });
    }
  }

  const nowMs = Date.now();
  const holds: NormalizedHold[] = (holdRows || [])
    .filter((row: any) => {
      const status = String(row.status || 'active').toLowerCase();
      if (status !== 'active') return false;
      if (row.expires_at && new Date(row.expires_at).getTime() <= nowMs) return false;
      return true;
    })
    .map((row: any) => ({
      id: String(row.id),
      bookingId: row.booking_id ? String(row.booking_id) : null,
      tripId: row.trip_id ? String(row.trip_id) : null,
      legDate: isoDay(row.leg_date),
      departureTime: row.departure_time || null,
      arrivalTime: row.arrival_time || null,
      vehicleType: row.vehicle_type || null,
      vehicleCount: Math.max(1, Number(row.vehicle_count || 1)),
    }));

  const drivers: NormalizedDriver[] = (driverRows || []).map((row: any) => ({
    id: String(row.id),
    driverRowId: row.driver_row_id ? String(row.driver_row_id) : null,
    name: row.name || '',
    licenseExpiry: row.license_expiry ? isoDay(row.license_expiry) : null,
    medicalExpiry: row.medical_fitness_expiry ? isoDay(row.medical_fitness_expiry) : null,
  }));

  const leaves: NormalizedLeave[] = (leaveRows || []).map((row: any) => ({
    driverId: String(row.driver_id),
    startDate: isoDay(row.start_date),
    endDate: isoDay(row.end_date),
  }));

  const partnerVehicles: NormalizedPartnerVehicle[] = (partnerRows || []).map((row: any) => ({
    id: String(row.id),
    vehicleType: row.vehicle_type || null,
  }));

  return {
    today,
    buses,
    openLegs: [...legMap.values()].filter(
      (leg) => leg.status !== 'completed' && leg.status !== 'cancelled',
    ),
    holds,
    drivers,
    leaves,
    partnerVehicles,
    excludeTripId,
    excludeBookingId,
  };
}

/**
 * Check every programme leg against the fleet/driver availability for its window.
 */
export async function checkProgrammeAvailability(
  tenantId: string,
  input: CheckProgrammeAvailabilityInput,
): Promise<ProgrammeAvailabilityResult> {
  const legs = Array.isArray(input?.legs) ? input.legs : [];
  if (legs.length === 0) return { ok: true, legs: [] };

  const settings = await getTripSettings(tenantId);
  const context = await loadAvailabilityContext(
    tenantId,
    legs,
    input.excludeTripId ? String(input.excludeTripId) : null,
    input.excludeBookingId ? String(input.excludeBookingId) : null,
  );

  // Legs are evaluated sequentially so each leg's consumption is visible to
  // later legs of the same programme whose windows overlap (FIX 9).
  const overlay: ProgrammeConsumption[] = [];
  const results: LegAvailability[] = legs.map((leg, index) => {
    const evaluation = evaluateLeg(leg, context, settings, overlay);
    const status = statusFromEval(evaluation);
    const base: LegAvailability = {
      index: leg.index ?? index,
      legDate: isoDay(leg.legDate),
      departureTime: leg.departureTime != null && String(leg.departureTime).trim() !== ''
        ? minutesToTime(timeToMinutes(leg.departureTime, 0))
        : null,
      arrivalTime: leg.arrivalTime != null && String(leg.arrivalTime).trim() !== ''
        ? minutesToTime(timeToMinutes(leg.arrivalTime, 1440))
        : null,
      routeType: leg.routeType || null,
      vehicleType: leg.vehicleType || null,
      paxPlanned: Number(leg.paxPlanned || 0),
      requiredVehicles: evaluation.required,
      vehiclesAvailable: evaluation.vehiclesAvailable,
      driversAvailable: evaluation.driversAvailable,
      vehiclesShort: evaluation.vehiclesShort,
      driversShort: evaluation.driversShort,
      status,
      reason: status === 'available' ? null : shortageReason(leg, evaluation),
      alternatives: [],
    };
    // Alternatives are checked against previous legs' consumption but not
    // against this leg's own consumption.
    base.alternatives = buildAlternatives(leg, base, evaluation, context, settings, overlay);
    overlay.push(computeProgrammeConsumption(leg, context, overlay, evaluation));
    return base;
  });

  return { ok: results.every((leg) => leg.status === 'available'), legs: results };
}

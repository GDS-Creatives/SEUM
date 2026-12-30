import { v4 as uuid } from 'uuid';
import { departureBufferMinutes, findCity } from '@seum/shared';
import { query, queryOne, transaction } from '../db';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import {
  addMinutes,
  formatFlightDateTime,
  intervalsOverlap,
  parseFlightDateTime,
  scheduleIntervalsOverlap,
} from '../utils/time';
import { createAuditLog } from '../middleware/audit';
import { logger } from '../utils/logger';
import { createNotification } from './notificationService';
import { notifyLegEvent } from './legMessageService';
import {
  assertLegTransition,
  createAllowancesForLeg,
  recalcTripOpsStatus,
  requiredVehicles,
  type LegStatusInput,
  type StatusActor,
  type StatusLeg,
} from './tripLegWorkflowService';
import { getTripSettings, resolveExitBuffer } from './companySettingsService';
import { estimateTravelMinutes, getTravelTimesBatch, lookupTravelTime } from './locationTravelTimeService';
import { normalizeStops, normalizeVehicleRequirements, parseJsonArray } from './tripAutoLegService';
import { autoRecordTurnSkips } from './driverTurnService';
import type {
  BulkLegAssignmentInput,
  BulkTripAssignInput,
  DriverAvailabilityQuery,
  DriverCalendarQuery,
  LegAssignmentInput,
  TripLegQuery,
  UpdateLegAssignmentInput,
  UpdateLegFlightInput,
  UpdateTripLegInput,
} from '../validators/operations';

interface LegRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  leg_no: number;
  leg_code: string | null;
  origin: string;
  destination: string;
  leg_date: string;
  departure_time: string | null;
  arrival_time: string | null;
  overnight_flag: boolean;
  route_type: string | null;
  leg_type: string | null;
  notes: string | null;
  status: string;
  required_vehicle_count: number | null;
  vehicle_type: string | null;
  source: string | null;
  src_id: string | null;
  auto_key: string | null;
  auto_sig: string | null;
  started_at: string | null;
  completed_at: string | null;
  pickup_at: string | null;
  pax_planned: number | null;
  pax_actual: number | null;
  delay_reason: string | null;
  pre_delay_status: string | null;
  estimated_at: string | null;
  at_pickup_at: string | null;
  picked_up_at: string | null;
  cancel_reason: string | null;
  origin_location_id: string | null;
  destination_location_id: string | null;
  trip_number: string | null;
  trip_title: string | null;
  trip_status: string;
  trip_closing_status?: string | null;
  agent_id: string | null;
  agent_name: string | null;
  no_of_pax: number | null;
  group_leader: string | null;
  group_leader_no: string | null;
  trip_vehicle_type: string | null;
  trip_vehicle_count: number | null;
  trip_vehicles_required: number | null;
  route_name: string | null;
  passenger_count: number;
  assigned_bus_count: number;
  assigned_capacity: number;
  assignment_json: any[] | null;
  flight_number: string | null;
  flight_airline: string | null;
  landing_time: string | null;
  luggage?: string | null;
  special_requests?: string | null;
  stops?: any;
  pickup_point?: string | null;
  pickup_map_link?: string | null;
  flight_terminal?: string | null;
  vehicle_requirements?: any;
  edited_manually?: boolean;
  cancelled_by?: string | null;
  cancelled_by_type?: string | null;
  cancelled_at?: string | null;
  cancelled_by_name?: string | null;
}

interface AssignmentRow {
  id: string;
  tenant_id: string;
  trip_leg_id: string;
  bus_id: string;
  driver_id: string | null;
  second_driver_id?: string | null;
  notes: string | null;
  change_reason?: string | null;
  approval_status?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AssignmentHistoryRecord {
  tenantId: string;
  legId: string;
  assignmentId?: string | null;
  action: string;
  busId?: string | null;
  driverId?: string | null;
  secondDriverId?: string | null;
  partnerVehicleId?: string | null;
  partnerDriverId?: string | null;
  reason?: string | null;
  actorId?: string | null;
  snapshot?: any;
}

/** D18: append one row to the per-leg assignment history (tenant scoped). */
export async function recordAssignmentHistory(record: AssignmentHistoryRecord) {
  await query(
    `INSERT INTO trip_leg_assignment_history
       (id, tenant_id, trip_leg_id, assignment_id, action, bus_id, driver_id, second_driver_id,
        partner_vehicle_id, partner_driver_id, reason, actor_id, snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)`,
    [
      uuid(),
      record.tenantId,
      record.legId,
      record.assignmentId ?? null,
      record.action,
      record.busId ?? null,
      record.driverId ?? null,
      record.secondDriverId ?? null,
      record.partnerVehicleId ?? null,
      record.partnerDriverId ?? null,
      record.reason ?? null,
      record.actorId ?? null,
      record.snapshot === undefined || record.snapshot === null ? null : JSON.stringify(record.snapshot),
    ],
  );
}

type LegDocumentEventType = 'assignment_approved' | 'time_changed' | 'assignment_changed' | 'leg_cancelled';

/**
 * D23: best-effort automatic document refresh + message after a committed leg
 * or assignment change. Deduplicates leg ids (strongest event wins) and never
 * lets a messaging failure break the underlying operation.
 */
async function notifyLegDocumentEvents(
  tenantId: string,
  events: Array<{ legId: string; eventType: LegDocumentEventType }>,
  actorId: string | null,
): Promise<void> {
  const rank: Record<LegDocumentEventType, number> = {
    assignment_approved: 1,
    assignment_changed: 2,
    time_changed: 3,
    leg_cancelled: 4,
  };
  const merged = new Map<string, LegDocumentEventType>();
  for (const { legId, eventType } of events) {
    if (!legId) continue;
    const current = merged.get(legId);
    if (!current || rank[eventType] > rank[current]) merged.set(legId, eventType);
  }
  for (const [legId, eventType] of merged) {
    try {
      // B37: document/message dispatch runs detached AFTER the DB change has
      // committed so assignment/accept requests answer fast (no SMTP wait).
      const pending = notifyLegEvent(tenantId, { legId, eventType, actorId });
      Promise.resolve(pending).catch((err) => {
        logger.warn({ err, tenantId, legId, eventType }, 'Failed to send leg document message');
      });
    } catch (err) {
      logger.warn({ err, tenantId, legId, eventType }, 'Failed to send leg document message');
    }
  }
}

/** B32: wall-clock leg date/time in Asia/Riyadh → UTC instant (pickup_at). */
export function pickupAtFromRiyadhWallClock(
  legDate: string | Date | null | undefined,
  departureTime: string | Date | null | undefined,
): string | null {
  if (!legDate || !departureTime) return null;
  const date = legDate instanceof Date ? legDate.toISOString().slice(0, 10) : String(legDate).slice(0, 10);
  const time = String(departureTime).slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const instant = parseFlightDateTime(`${date}T${time}`, 'Asia/Riyadh');
  return instant ? instant.toISOString() : null;
}

/**
 * B32: trips.scheduled_date / scheduled_start_time follow the earliest
 * non-cancelled leg (ORDER BY leg_date, departure_time NULLS LAST, leg_no).
 */
export const SYNC_TRIP_SCHEDULE_FROM_EARLIEST_LEG_SQL = `
  UPDATE trips t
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
          OR t.scheduled_start_time IS DISTINCT FROM sub.departure_time)
`;

export async function syncTripScheduleFromEarliestLeg(
  tenantId: string,
  tripId: string,
  exec: (sql: string, params: any[]) => Promise<any> = query,
): Promise<void> {
  await exec(SYNC_TRIP_SCHEDULE_FROM_EARLIEST_LEG_SQL, [tripId, tenantId]);
}

function mapAssignment(a: any) {
  const isPartner = Boolean(
    a.isPartner ?? a.is_partner ?? a.partnerVehicleId ?? a.partner_vehicle_id
  );
  const partnerCostRaw = a.partnerCost ?? a.partner_cost ?? null;
  const partnerCostNumber = partnerCostRaw === null || partnerCostRaw === undefined
    ? null
    : Number(partnerCostRaw);
  const partnerDriverName = a.partnerDriverName ?? a.partner_driver_name ?? null;
  return {
    id: a.id,
    tripLegId: a.tripLegId ?? a.trip_leg_id,
    busId: a.busId ?? a.bus_id ?? null,
    plateNumber: a.plateNumber ?? a.plate_number ?? null,
    make: a.make ?? null,
    model: a.model ?? null,
    vehicleType: a.vehicleType ?? a.vehicle_type ?? null,
    capacitySeated: Number(a.capacitySeated ?? a.capacity_seated ?? 0),
    driverId: a.driverId ?? a.driver_id ?? null,
    driverName: a.driverName ?? a.driver_name ?? partnerDriverName,
    driverLicenseExpiry: a.licenseExpiry ?? a.driverLicenseExpiry ?? a.license_expiry ?? null,
    notes: a.notes ?? null,
    isPartner,
    partnerCompanyId: a.partnerCompanyId ?? a.partner_company_id ?? null,
    partnerCompanyName: a.partnerCompanyName ?? a.partner_company_name ?? null,
    partnerVehicleId: a.partnerVehicleId ?? a.partner_vehicle_id ?? null,
    partnerDriverId: a.partnerDriverId ?? a.partner_driver_id ?? null,
    partnerDriverName,
    partnerCost: Number.isFinite(partnerCostNumber as number) ? partnerCostNumber : null,
    partnerCurrency: a.partnerCurrency ?? a.partner_currency ?? null,
    capacityOverrideReason: a.capacityOverrideReason ?? a.capacity_override_reason ?? null,
    // D17: proposed / approved / rejected state (defaults to approved for legacy rows).
    approvalStatus: a.approvalStatus ?? a.approval_status ?? 'approved',
    proposedBy: a.proposedBy ?? a.proposed_by ?? null,
    proposedAt: a.proposedAt ?? a.proposed_at ?? null,
    approvedBy: a.approvedBy ?? a.approved_by ?? null,
    approvedAt: a.approvedAt ?? a.approved_at ?? null,
    rejectedReason: a.rejectedReason ?? a.rejected_reason ?? null,
    // D27: when the assigned driver confirmed receiving the leg.
    driverReceivedAt: a.driverReceivedAt ?? a.driver_received_at ?? null,
    secondDriverId: a.secondDriverId ?? a.second_driver_id ?? null,
    secondDriverName: a.secondDriverName ?? a.second_driver_name ?? null,
    secondDriverPhone: a.secondDriverPhone ?? a.second_driver_phone ?? null,
    // Review fix 4: the second driver has his own receipt timestamp.
    secondDriverReceivedAt: a.secondDriverReceivedAt ?? a.second_driver_received_at ?? null,
  };
}

function normalizeVehicleType(value: string | null | undefined): string {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function vehicleTypeMatches(required: string | null | undefined, actual: string | null | undefined): boolean {
  const a = normalizeVehicleType(required);
  const b = normalizeVehicleType(actual);
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

// ─── D15: mixed per-leg vehicle requirements (e.g. 1 Bus + 1 Hiace) ───

export interface LegVehicleRequirement {
  vehicleType: string;
  count: number;
}

/** Requirements on a leg row; empty array means "no explicit requirement". */
export function legVehicleRequirements(leg: { vehicle_requirements?: any } | null | undefined): LegVehicleRequirement[] {
  return normalizeVehicleRequirements(leg?.vehicle_requirements);
}

/** Human label, e.g. "1 Bus + 1 Hiace". */
export function formatVehicleRequirementSummary(reqs: LegVehicleRequirement[]): string {
  return reqs.map((r) => `${r.count} ${r.vehicleType}`).join(' + ');
}

function summarizeVehicleTypes(types: Array<string | null | undefined>): string {
  const grouped = new Map<string, { label: string; count: number }>();
  for (const type of types) {
    const key = normalizeVehicleType(type) || '__unknown__';
    const label = String(type || '').trim() || 'Unknown';
    const existing = grouped.get(key);
    if (existing) existing.count += 1;
    else grouped.set(key, { label, count: 1 });
  }
  if (grouped.size === 0) return 'none';
  return Array.from(grouped.values()).map((g) => `${g.count} ${g.label}`).join(' + ');
}

/** Active assignments (own bus + partner vehicle) reduced to their vehicle types. */
function assignmentVehicleTypes(rows: any[]): Array<string | null | undefined> {
  return (rows || [])
    .filter((a) => {
      const status = a?.approvalStatus ?? a?.approval_status ?? 'approved';
      return status !== 'rejected' && status !== 'withdrawn';
    })
    .map((a) => a?.vehicleType ?? a?.vehicle_type ?? null);
}

/**
 * Full-set rule (assign-slots): the active vehicles must match the required
 * multiset exactly (case-insensitive), e.g. {Bus:1, Hiace:1}.
 */
export function assertVehicleRequirementMultiset(
  reqs: LegVehicleRequirement[],
  actualTypes: Array<string | null | undefined>,
): void {
  const required = new Map<string, number>();
  for (const req of reqs) {
    const key = normalizeVehicleType(req.vehicleType);
    if (!key) continue;
    required.set(key, (required.get(key) || 0) + req.count);
  }
  const actual = new Map<string, number>();
  for (const type of actualTypes) {
    const key = normalizeVehicleType(type) || '__unknown__';
    actual.set(key, (actual.get(key) || 0) + 1);
  }
  let matches = required.size === actual.size;
  if (matches) {
    for (const [key, count] of required) {
      if ((actual.get(key) || 0) !== count) { matches = false; break; }
    }
  }
  if (!matches) {
    throw new ValidationError([{
      field: 'vehicleRequirements',
      message: `This leg needs exactly ${formatVehicleRequirementSummary(reqs)}. Assigned: ${summarizeVehicleTypes(actualTypes)}`,
    }]);
  }
}

/**
 * Partial-fill rule (assign-slots with allowPartial): each vehicle type must
 * be required and must not exceed its required count; partial supersets are OK.
 */
export function assertVehicleRequirementSubset(
  reqs: LegVehicleRequirement[],
  actualTypes: Array<string | null | undefined>,
): void {
  const seen: Array<string | null | undefined> = [];
  for (const type of actualTypes) {
    assertVehicleRequirementAllowsOne(reqs, seen, type);
    seen.push(type);
  }
}

/**
 * Single-row rule (add/update one assignment): the vehicle type must be
 * required and must not exceed its required count. Partial fills are allowed.
 */
export function assertVehicleRequirementAllowsOne(
  reqs: LegVehicleRequirement[],
  existingTypes: Array<string | null | undefined>,
  newVehicleType: string | null | undefined,
): void {
  const key = normalizeVehicleType(newVehicleType);
  const required = reqs.find((r) => normalizeVehicleType(r.vehicleType) === key);
  if (!required) {
    throw new ValidationError([{
      field: 'vehicleRequirements',
      message: `This leg needs exactly ${formatVehicleRequirementSummary(reqs)}. ${String(newVehicleType || 'This vehicle')} is not required.`,
    }]);
  }
  const existingCount = existingTypes
    .filter((t) => normalizeVehicleType(t) === key)
    .length;
  if (existingCount >= required.count) {
    throw new ValidationError([{
      field: 'vehicleRequirements',
      message: `This leg needs exactly ${formatVehicleRequirementSummary(reqs)}. ${required.vehicleType} is already assigned ${existingCount} of ${required.count}.`,
    }]);
  }
}

export function licenseStatus(expiry: string | null | undefined, asOf?: string | null): {
  status: 'valid' | 'expiring_soon' | 'expired' | 'missing';
  label: string;
} {
  if (!expiry) return { status: 'missing', label: 'No license expiry on file' };
  const today = asOf || new Date().toISOString().slice(0, 10);
  if (expiry < today) return { status: 'expired', label: `License expired on ${expiry}` };
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10);
  if (expiry <= soon) return { status: 'expiring_soon', label: `License expires on ${expiry}` };
  return { status: 'valid', label: `License valid until ${expiry}` };
}

/** Medical fitness is treated like the licence: expired blocks assignment. */
export function medicalFitnessStatus(expiry: string | null | undefined, asOf?: string | null): {
  status: 'valid' | 'expiring_soon' | 'expired' | 'missing';
  label: string;
} {
  if (!expiry) return { status: 'missing', label: 'No medical fitness expiry on file' };
  const today = asOf || new Date().toISOString().slice(0, 10);
  if (expiry < today) return { status: 'expired', label: `Medical fitness expired on ${expiry}` };
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10);
  if (expiry <= soon) return { status: 'expiring_soon', label: `Medical fitness expires on ${expiry}` };
  return { status: 'valid', label: `Medical fitness valid until ${expiry}` };
}

/**
 * A leg is fully assigned when every required vehicle is assigned AND each one
 * has a driver. This is the single definition used by the leg view, the
 * assignment sync and the workflow gates.
 */
export function isFullyAssigned(
  assignments: Array<{
    driverId: string | null;
    partnerDriverId?: string | null;
    approvalStatus?: string | null;
  }>,
  requiredVehicles: number | null | undefined
): boolean {
  // D17: a proposed assignment only reserves the bus/driver; the leg becomes
  // fully assigned once those assignments are approved. Rejected/withdrawn
  // rows never count.
  const active = assignments.filter((a) => {
    const status = a.approvalStatus ?? 'approved';
    return status === 'approved';
  });
  const needed = Math.max(1, Number(requiredVehicles ?? 1) || 1);
  return active.length >= needed && active.every((a) => !!(a.driverId || a.partnerDriverId));
}

function legWarnings(row: LegRow, assignments: ReturnType<typeof mapAssignment>[]) {
  const warnings: { code: string; message: string }[] = [];
  const passengerCount = Number(row.passenger_count || 0);
  const capacity = assignments.reduce((s, a) => s + a.capacitySeated, 0);
  const requiredType = row.vehicle_type || row.trip_vehicle_type;
  const requiredCount = row.required_vehicle_count ?? row.trip_vehicle_count;

  if (passengerCount > 0 && capacity < passengerCount) {
    warnings.push({
      code: 'capacity',
      message: `Combined bus capacity ${capacity} is below the ${passengerCount} passengers on this trip.`,
    });
  }
  if (requiredCount && assignments.length < requiredCount) {
    warnings.push({
      code: 'vehicle_count',
      message: `${assignments.length} of ${requiredCount} required vehicles assigned to this leg.`,
    });
  }
  if (requiredType) {
    const mismatched = assignments.filter((a) => a.vehicleType && !vehicleTypeMatches(requiredType, a.vehicleType));
    if (mismatched.length > 0) {
      warnings.push({
        code: 'vehicle_type',
        message: `Vehicle type mismatch: this leg requires ${requiredType}, but ${mismatched
          .map((a) => `${a.plateNumber} (${a.vehicleType})`)
          .join(', ')} assigned.`,
      });
    }
  }
  return warnings;
}

export interface ScheduleConflict {
  code: 'bus_clash' | 'driver_clash';
  busId?: string | null;
  plateNumber?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  isPartner?: boolean;
  partnerVehicleId?: string | null;
  partnerDriverId?: string | null;
  legId: string;
  legCode: string | null;
  tripId: string | null;
  tripNumber: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  message: string;
}

interface ConflictLeg {
  id: string;
  leg_date: string | null;
  departure_time: string | null;
  arrival_time?: string | null;
  origin?: string | null;
  destination?: string | null;
  assignment_json?: any[] | null;
}

function idList(values: any[]): string[] {
  return Array.from(new Set(
    values.filter((value): value is string => typeof value === 'string' && value.length > 0)
  ));
}

function conflictBase(row: any) {
  return {
    legId: row.leg_id,
    legCode: row.leg_code || null,
    tripId: row.trip_id || null,
    tripNumber: row.trip_number || null,
    legDate: String(row.leg_date || '').slice(0, 10),
    departureTime: row.departure_time ? String(row.departure_time).slice(0, 5) : null,
    arrivalTime: row.arrival_time ? String(row.arrival_time).slice(0, 5) : null,
    origin: row.origin || '',
    destination: row.destination || '',
  };
}

/**
 * D5: after a flight-time change, warn when the new pickup window overlaps
 * another open leg assigned to the same bus or the same driver. Returns one
 * entry per clashing resource so dispatch can see both bus and driver clashes.
 */
export async function findLegScheduleConflicts(
  tenantId: string,
  leg: ConflictLeg,
  override: { legDate?: string | null; departureTime?: string | null; arrivalTime?: string | null } = {},
): Promise<ScheduleConflict[]> {
  const assignments = Array.isArray(leg.assignment_json) ? leg.assignment_json : [];
  const busIds = idList(assignments.map((a: any) => a?.busId ?? a?.bus_id));
  const driverIds = idList(assignments.map((a: any) => a?.driverId ?? a?.driver_id));
  const partnerVehicleIds = idList(assignments.map((a: any) => a?.partnerVehicleId ?? a?.partner_vehicle_id));
  const partnerDriverIds = idList(assignments.map((a: any) => a?.partnerDriverId ?? a?.partner_driver_id));
  if (
    busIds.length === 0 && driverIds.length === 0
    && partnerVehicleIds.length === 0 && partnerDriverIds.length === 0
  ) return [];

  const legDate = String(override.legDate ?? leg.leg_date ?? '').slice(0, 10);
  if (!legDate) return [];
  const departureTime = override.departureTime !== undefined ? override.departureTime : leg.departure_time;
  const arrivalTime = override.arrivalTime !== undefined ? override.arrivalTime : (leg.arrival_time ?? null);

  const rows = await query<any>(
    `SELECT DISTINCT tl.id AS leg_id, tl.leg_code, tl.trip_id, tl.leg_date, tl.departure_time,
            tl.arrival_time, tl.origin, tl.destination, t.trip_number,
            a.bus_id, COALESCE(b.plate_number, pv.plate_number) AS plate_number,
            a.driver_id, COALESCE(u.name, pd.name) AS driver_name,
            a.partner_vehicle_id, a.partner_driver_id
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users u ON u.id = a.driver_id
       LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
       LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1
        AND tl.tenant_id = $1
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
        AND tl.id <> $2
        AND tl.status NOT IN ('completed', 'cancelled')
        AND t.status NOT IN ('completed', 'cancelled')
        AND tl.leg_date BETWEEN $3::date - 2 AND $3::date + 2
        AND (
          (cardinality($4::uuid[]) > 0 AND a.bus_id = ANY($4::uuid[]))
          OR (cardinality($5::uuid[]) > 0 AND a.driver_id = ANY($5::uuid[]))
          OR (cardinality($6::uuid[]) > 0 AND a.partner_vehicle_id = ANY($6::uuid[]))
          OR (cardinality($7::uuid[]) > 0 AND a.partner_driver_id = ANY($7::uuid[]))
        )`,
    [tenantId, leg.id, legDate, busIds, driverIds, partnerVehicleIds, partnerDriverIds],
  );

  const conflicts: ScheduleConflict[] = [];
  for (const row of rows || []) {
    if (!scheduleIntervalsOverlap(
      legDate, departureTime, arrivalTime,
      row.leg_date, row.departure_time, row.arrival_time,
    )) continue;

    const base = conflictBase(row);
    if (row.bus_id && busIds.includes(row.bus_id)) {
      const plate = row.plate_number || row.bus_id;
      conflicts.push({
        code: 'bus_clash',
        busId: row.bus_id,
        plateNumber: row.plate_number || null,
        ...base,
        message: `Bus ${plate} is already assigned to ${base.tripNumber || 'a trip'} ${base.legCode || base.legId} (${base.legDate} ${base.departureTime || '—'}, ${base.origin} → ${base.destination})`,
      });
    }
    if (row.partner_vehicle_id && partnerVehicleIds.includes(row.partner_vehicle_id)) {
      const plate = row.plate_number || row.partner_vehicle_id;
      conflicts.push({
        code: 'bus_clash',
        isPartner: true,
        partnerVehicleId: row.partner_vehicle_id,
        plateNumber: row.plate_number || null,
        ...base,
        message: `Partner vehicle ${plate} is already assigned to ${base.tripNumber || 'a trip'} ${base.legCode || base.legId} (${base.legDate} ${base.departureTime || '—'}, ${base.origin} → ${base.destination})`,
      });
    }
    if (row.driver_id && driverIds.includes(row.driver_id)) {
      const driver = row.driver_name || row.driver_id;
      conflicts.push({
        code: 'driver_clash',
        driverId: row.driver_id,
        driverName: row.driver_name || null,
        ...base,
        message: `Driver ${driver} is already assigned to ${base.tripNumber || 'a trip'} ${base.legCode || base.legId} (${base.legDate} ${base.departureTime || '—'}, ${base.origin} → ${base.destination})`,
      });
    }
    if (row.partner_driver_id && partnerDriverIds.includes(row.partner_driver_id)) {
      const driver = row.driver_name || row.partner_driver_id;
      conflicts.push({
        code: 'driver_clash',
        isPartner: true,
        partnerDriverId: row.partner_driver_id,
        driverName: row.driver_name || null,
        ...base,
        message: `Partner driver ${driver} is already assigned to ${base.tripNumber || 'a trip'} ${base.legCode || base.legId} (${base.legDate} ${base.departureTime || '—'}, ${base.origin} → ${base.destination})`,
      });
    }
  }
  return conflicts;
}

export interface LegScheduleChange {
  legId: string;
  legDate: string | null;
  departureTime: string | null;
  arrivalTime?: string | null;
  origin?: string | null;
  destination?: string | null;
}

/** Batch variant used by trip edits: load assignments once, then check each changed leg. */
export async function findScheduleConflictsForLegChanges(
  tenantId: string,
  changes: LegScheduleChange[],
): Promise<ScheduleConflict[]> {
  if (changes.length === 0) return [];
  const legIds = changes.map((change) => change.legId);
  const assignmentRows = await query<any>(
    `SELECT a.trip_leg_id, a.bus_id, COALESCE(b.plate_number, pv.plate_number) AS plate_number,
            a.driver_id, COALESCE(u.name, pd.name) AS driver_name,
            a.partner_vehicle_id, a.partner_driver_id
       FROM trip_leg_assignments a
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users u ON u.id = a.driver_id
       LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
       LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1 AND a.trip_leg_id = ANY($2::uuid[])
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')`,
    [tenantId, legIds],
  );

  const byLeg = new Map<string, any[]>();
  for (const row of assignmentRows || []) {
    const list = byLeg.get(row.trip_leg_id) || [];
    list.push({
      busId: row.bus_id,
      plateNumber: row.plate_number,
      driverId: row.driver_id,
      driverName: row.driver_name,
      partnerVehicleId: row.partner_vehicle_id,
      partnerDriverId: row.partner_driver_id,
    });
    byLeg.set(row.trip_leg_id, list);
  }

  const conflicts: ScheduleConflict[] = [];
  for (const change of changes) {
    const found = await findLegScheduleConflicts(tenantId, {
      id: change.legId,
      leg_date: change.legDate,
      departure_time: change.departureTime,
      arrival_time: change.arrivalTime ?? null,
      origin: change.origin ?? '',
      destination: change.destination ?? '',
      assignment_json: byLeg.get(change.legId) || [],
    });
    conflicts.push(...found);
  }
  return conflicts;
}

function mapLeg(row: LegRow) {
  const assignments = (row.assignment_json || []).map(mapAssignment);
  const passengerCount = Number(row.passenger_count || 0);
  const totalCapacity = assignments.reduce((s, a) => s + a.capacitySeated, 0);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tripId: row.trip_id,
    tripNumber: row.trip_number,
    tripTitle: row.trip_title,
    tripStatus: row.trip_status,
    agentId: row.agent_id,
    agentName: row.agent_name,
    groupLeader: row.group_leader,
    groupLeaderNo: row.group_leader_no,
    routeName: row.route_name,
    legNo: row.leg_no,
    legCode: row.leg_code,
    origin: row.origin,
    destination: row.destination,
    legDate: row.leg_date,
    scheduledDate: row.leg_date,
    departureTime: row.departure_time,
    arrivalTime: row.arrival_time,
    overnightFlag: row.overnight_flag,
    routeType: row.route_type,
    legType: row.leg_type,
    notes: row.notes,
    status: row.status,
    pickupAt: row.pickup_at,
    paxPlanned: row.pax_planned,
    paxActual: row.pax_actual,
    delayReason: row.delay_reason,
    preDelayStatus: row.pre_delay_status ?? null,
    estimatedAt: row.estimated_at,
    atPickupAt: row.at_pickup_at,
    pickedUpAt: row.picked_up_at,
    cancelReason: row.cancel_reason,
    cancelledBy: row.cancelled_by ?? null,
    cancelledByName: row.cancelled_by_name ?? null,
    cancelledByType: row.cancelled_by_type ?? null,
    cancelledAt: row.cancelled_at ?? null,
    flightNumber: row.flight_number,
    flightAirline: row.flight_airline,
    landingTime: row.landing_time,
    // D15: full leg details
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
    requiredVehicleCount: row.required_vehicle_count ?? row.trip_vehicles_required ?? row.trip_vehicle_count ?? null,
    vehicleType: row.vehicle_type || row.trip_vehicle_type || null,
    source: row.source,
    srcId: row.src_id,
    autoKey: row.auto_key,
    autoSig: row.auto_sig,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    passengerCount,
    assignments,
    assignedBusCount: assignments.length,
    assignedDriverCount: assignments.filter((a) => a.driverId).length,
    totalCapacity,
    fullyAssigned: isFullyAssigned(
      assignments,
      row.required_vehicle_count ?? row.trip_vehicles_required ?? 1
    ),
    warnings: legWarnings(row, assignments),
  };
}

const LEG_SELECT = `
  SELECT tl.*, t.trip_number, t.trip_title, t.status AS trip_status,
         t.closing_status AS trip_closing_status, t.no_of_pax,
         t.group_leader, t.group_leader_no,
         t.agent_id AS agent_id, c.name AS agent_name,
         cu.name AS cancelled_by_name,
         t.vehicle_type AS trip_vehicle_type, t.vehicle_count AS trip_vehicle_count,
         t.vehicles_required AS trip_vehicles_required,
         r.name AS route_name,
         COALESCE(NULLIF(pass.passenger_count, 0), t.no_of_pax, 0)::int AS passenger_count,
         COALESCE(agg.assigned_bus_count, 0)::int AS assigned_bus_count,
         COALESCE(agg.assigned_capacity, 0)::int AS assigned_capacity,
         agg.assignment_json
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
    LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
    LEFT JOIN routes r ON r.id = t.route_id
    LEFT JOIN users cu ON cu.id = tl.cancelled_by
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS passenger_count FROM trip_passengers WHERE trip_id = t.id
    ) pass ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS assigned_bus_count,
             COALESCE(SUM(COALESCE(b.capacity_seated, pv.capacity_seated, 0)), 0)::int AS assigned_capacity,
             json_agg(json_build_object(
               'id', a.id, 'tripLegId', a.trip_leg_id, 'busId', a.bus_id,
               'plateNumber', COALESCE(b.plate_number, pv.plate_number),
               'make', COALESCE(b.make, pv.make), 'model', COALESCE(b.model, pv.model),
               'vehicleType', COALESCE(b.vehicle_type, pv.vehicle_type),
               'capacitySeated', COALESCE(b.capacity_seated, pv.capacity_seated, 0),
               'driverId', a.driver_id, 'driverName', COALESCE(du.name, pd.name),
               'licenseExpiry', COALESCE(d.license_expiry, pd.license_expiry), 'notes', a.notes,
               'isPartner', a.partner_vehicle_id IS NOT NULL,
               'partnerCompanyId', a.partner_company_id,
               'partnerCompanyName', pc.name,
               'partnerVehicleId', a.partner_vehicle_id,
               'partnerDriverId', a.partner_driver_id,
               'partnerDriverName', pd.name,
               'partnerCost', a.partner_cost,
               'partnerCurrency', a.partner_currency,
               'capacityOverrideReason', a.capacity_override_reason,
               'approvalStatus', COALESCE(a.approval_status, 'approved'),
               'proposedBy', a.proposed_by,
               'proposedAt', a.proposed_at,
               'approvedBy', a.approved_by,
               'approvedAt', a.approved_at,
               'rejectedReason', a.rejected_reason,
               'driverReceivedAt', a.driver_received_at,
               'secondDriverId', a.second_driver_id,
               'secondDriverName', sd.name,
               'secondDriverPhone', sd.phone,
               'secondDriverReceivedAt', a.second_driver_received_at
             ) ORDER BY COALESCE(b.plate_number, pv.plate_number)) AS assignment_json
        FROM trip_leg_assignments a
        LEFT JOIN buses b ON b.id = a.bus_id
        LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
        LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
        LEFT JOIN users du ON du.id = a.driver_id
        LEFT JOIN users sd ON sd.id = a.second_driver_id AND sd.tenant_id = a.tenant_id
        LEFT JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
        LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
       WHERE a.trip_leg_id = tl.id
         AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
    ) agg ON true
`;

export async function listDispatchLegs(tenantId: string, params: TripLegQuery) {
  const conditions: string[] = ['tl.tenant_id = $1', 't.deleted_at IS NULL'];
  const values: any[] = [tenantId];
  let idx = 2;

  // Optional program status filter — only applied when explicitly requested
  if (params.programStatus) {
    conditions.push(`t.program_status = $${idx++}`);
    values.push(params.programStatus);
  }

  if (params.status) {
    conditions.push(`tl.status = $${idx++}`);
    values.push(params.status);
  } else {
    conditions.push(`tl.status <> 'cancelled'`);
  }
  if (params.tripId) { conditions.push(`tl.trip_id = $${idx++}`); values.push(params.tripId); }
  // Default to every upcoming leg when no date range is given.
  if (!params.date && !params.startDate && !params.endDate) {
    const today = new Date().toISOString().slice(0, 10);
    conditions.push(`tl.leg_date >= $${idx++}`); values.push(today);
  } else {
    if (params.date) {
      conditions.push(`tl.leg_date = $${idx++}`);
      values.push(params.date);
    }
    if (params.startDate) { conditions.push(`tl.leg_date >= $${idx++}`); values.push(params.startDate); }
    if (params.endDate) { conditions.push(`tl.leg_date <= $${idx++}`); values.push(params.endDate); }
  }
  if (params.search) {
    const like = `%${params.search}%`;
    conditions.push(`(t.trip_number ILIKE $${idx} OR tl.leg_code ILIKE $${idx} OR tl.origin ILIKE $${idx}
      OR tl.destination ILIKE $${idx} OR t.trip_title ILIKE $${idx} OR t.group_leader ILIKE $${idx}
      OR c.name ILIKE $${idx})`);
    values.push(like);
    idx++;
  }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;
  // B16: COUNT(*) OVER() returns the filtered total with the rows in one DB
  // round-trip instead of a separate sequential COUNT query.
  const legSelectWithTotal = LEG_SELECT.replace(
    'SELECT ',
    'SELECT COUNT(*) OVER()::int AS _total, ',
  );
  const rows = await query<LegRow & { _total?: number }>(
    `${legSelectWithTotal} WHERE ${where}
     ORDER BY tl.leg_date, tl.departure_time NULLS LAST, t.trip_number, tl.leg_no
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset],
  );

  let total: number;
  if (rows.length > 0 && rows[0]._total !== undefined) {
    total = Number(rows[0]._total || 0);
  } else {
    // Empty page (or a mock without the window column): count only then.
    const countRow = await queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
       WHERE ${where}`,
      values,
    );
    total = countRow?.count ?? 0;
  }

  return {
    data: rows.map(mapLeg),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getLegById(tenantId: string, legId: string) {
  const row = await queryOne<LegRow>(
    `${LEG_SELECT} WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!row) throw new NotFoundError('Trip leg not found');
  return mapLeg(row);
}

/** D2: legs of a closed trip cannot be edited until the trip is reopened. */
function assertLegTripWritable(leg: { trip_closing_status?: string | null }) {
  if (leg.trip_closing_status === 'closed') {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }
}

async function getLegRow(tenantId: string, legId: string) {
  const row = await queryOne<LegRow>(
    `${LEG_SELECT} WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!row) throw new NotFoundError('Trip leg not found');
  return row;
}

export async function updateLeg(
  tenantId: string,
  legId: string,
  input: UpdateTripLegInput,
  actor?: StatusActor,
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot edit a leg on a ${leg.trip_status} trip`);
  }

  const normTime = (value: any) => (value ? String(value).slice(0, 5) : null);
  const normDate = (value: any) => {
    if (!value) return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  };
  const legDateChanged = input.legDate !== undefined && normDate(input.legDate) !== normDate(leg.leg_date);
  const departureTimeChanged =
    input.departureTime !== undefined && normTime(input.departureTime) !== normTime(leg.departure_time);
  const dateOrTimeChanged = legDateChanged || departureTimeChanged;

  const fieldMap: Record<string, string> = {
    origin: 'origin',
    destination: 'destination',
    legDate: 'leg_date',
    departureTime: 'departure_time',
    arrivalTime: 'arrival_time',
    pickupAt: 'pickup_at',
    overnightFlag: 'overnight_flag',
    routeType: 'route_type',
    notes: 'notes',
    requiredVehicleCount: 'required_vehicle_count',
    vehicleType: 'vehicle_type',
    flightNumber: 'flight_number',
    flightAirline: 'flight_airline',
    landingTime: 'landing_time',
    paxPlanned: 'pax_planned',
    luggage: 'luggage',
    specialRequests: 'special_requests',
    pickupPoint: 'pickup_point',
    pickupMapLink: 'pickup_map_link',
    flightTerminal: 'flight_terminal',
  };
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  const incomingReqs = (input as any).vehicleRequirements !== undefined
    ? normalizeVehicleRequirements((input as any).vehicleRequirements)
    : null;
  const reqsOverrideVehicle = Boolean(incomingReqs && incomingReqs.length > 0);
  for (const [key, col] of Object.entries(fieldMap)) {
    if (reqsOverrideVehicle && (key === 'vehicleType' || key === 'requiredVehicleCount')) continue;
    if ((input as any)[key] !== undefined) {
      fields.push(`${col} = $${idx++}`);
      values.push((input as any)[key]);
    }
  }
  // B32: keep pickup_at aligned with a changed leg date/departure time so the
  // work order, driver page and reminders all show the same time.
  if (dateOrTimeChanged && (input as any).pickupAt === undefined) {
    const nextLegDate = input.legDate !== undefined ? normDate(input.legDate) : normDate(leg.leg_date);
    const nextDepartureTime =
      input.departureTime !== undefined ? normTime(input.departureTime) : normTime(leg.departure_time);
    fields.push(`pickup_at = $${idx++}`);
    values.push(pickupAtFromRiyadhWallClock(nextLegDate, nextDepartureTime));
  }
  if ((input as any).stops !== undefined) {
    fields.push(`stops = $${idx++}::jsonb`);
    values.push(JSON.stringify(normalizeStops((input as any).stops)));
  }
  if (incomingReqs !== null) {
    if (incomingReqs.length > 0) {
      fields.push(`vehicle_requirements = $${idx++}::jsonb`);
      values.push(JSON.stringify(incomingReqs));
      fields.push(`vehicle_type = $${idx++}`);
      values.push(incomingReqs[0].vehicleType);
      fields.push(`required_vehicle_count = $${idx++}`);
      values.push(incomingReqs.reduce((sum, r) => sum + r.count, 0));
    } else {
      fields.push('vehicle_requirements = NULL');
    }
  }
  if (fields.length > 0) {
    fields.push('edited_manually = TRUE', 'updated_at = NOW()');
    values.push(legId, tenantId);
    await query(
      `UPDATE trip_legs SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values,
    );
  }

  // D27: a change to the time, date or pickup/drop-off point invalidates the
  // driver's receipt so the driver is asked to confirm the updated leg again.
  const receiptRelevantChange =
    legDateChanged ||
    departureTimeChanged ||
    (input.arrivalTime !== undefined && normTime(input.arrivalTime) !== normTime(leg.arrival_time)) ||
    (input.origin !== undefined && String(input.origin || '').trim() !== String(leg.origin || '').trim()) ||
    (input.destination !== undefined && String(input.destination || '').trim() !== String(leg.destination || '').trim());
  if (dateOrTimeChanged) {
    await syncTripScheduleFromEarliestLeg(tenantId, leg.trip_id);
  }
  if (receiptRelevantChange) {
    await query(
      `UPDATE trip_leg_assignments
          SET driver_received_at = NULL, second_driver_received_at = NULL
        WHERE trip_leg_id = $1 AND tenant_id = $2
          AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
      [legId, tenantId],
    );
  }
  // D23: a leg detail that appears on the work order changed → new version + message.
  const normText = (value: any) => {
    if (value === null || value === undefined) return null;
    const trimmed = String(value).trim();
    return trimmed.length > 0 ? trimmed : null;
  };
  const normStamp = (value: any) => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
  };
  const documentRelevantChange =
    (input.legDate !== undefined && normDate(input.legDate) !== normDate(leg.leg_date)) ||
    (input.departureTime !== undefined && normTime(input.departureTime) !== normTime(leg.departure_time)) ||
    (input.arrivalTime !== undefined && normTime(input.arrivalTime) !== normTime(leg.arrival_time)) ||
    (input.pickupPoint !== undefined && normText(input.pickupPoint) !== normText(leg.pickup_point)) ||
    ((input as any).pickupAt !== undefined && normStamp((input as any).pickupAt) !== normStamp(leg.pickup_at)) ||
    (input.origin !== undefined && normText(input.origin) !== normText(leg.origin)) ||
    (input.destination !== undefined && normText(input.destination) !== normText(leg.destination)) ||
    (input.flightTerminal !== undefined && normText(input.flightTerminal) !== normText(leg.flight_terminal)) ||
    (input.flightNumber !== undefined && normText(input.flightNumber) !== normText(leg.flight_number)) ||
    // Review fix 13b: work-order fields (luggage, requests, stops, pax and
    // vehicle requirements) also produce a new version + time_changed message.
    (input.luggage !== undefined && normText(input.luggage) !== normText(leg.luggage)) ||
    (input.specialRequests !== undefined && normText(input.specialRequests) !== normText(leg.special_requests)) ||
    (input.paxPlanned !== undefined
      && (input.paxPlanned === null ? null : Number(input.paxPlanned))
        !== (leg.pax_planned === null || leg.pax_planned === undefined ? null : Number(leg.pax_planned))) ||
    ((input as any).stops !== undefined
      && JSON.stringify(normalizeStops((input as any).stops)) !== JSON.stringify(normalizeStops(leg.stops))) ||
    ((input as any).vehicleRequirements !== undefined
      && JSON.stringify(normalizeVehicleRequirements((input as any).vehicleRequirements))
        !== JSON.stringify(normalizeVehicleRequirements(leg.vehicle_requirements)));

  const updatedLeg = await getLegById(tenantId, legId);
  if (documentRelevantChange) {
    await notifyLegDocumentEvents(tenantId, [{ legId, eventType: 'time_changed' }], actor?.userId ?? null);
  }
  return updatedLeg;
}

export async function updateLegStatus(
  tenantId: string,
  legId: string,
  input: LegStatusInput,
  actor: StatusActor
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  const status = input.status;

  if (leg.status === 'cancelled' && status !== 'cancelled') {
    throw new ConflictError('Cancelled legs cannot be reopened');
  }

  // Raw assignment_json uses SQL aliases; map it to the StatusLeg contract
  // (driverLicenseExpiry, capacityOverrideReason, ...) before the workflow gate.
  const statusLeg = {
    ...leg,
    assignment_json: (leg.assignment_json || []).map(mapAssignment),
  } as unknown as StatusLeg;
  await assertLegTransition(tenantId, statusLeg, input, actor);

  const assignments = statusLeg.assignment_json || [];
  const required = requiredVehicles(statusLeg);
  const overrideReasons = assignments
    .map((a) => (typeof a.capacityOverrideReason === 'string' ? a.capacityOverrideReason.trim() : ''))
    .filter(Boolean);
  const shortageOverride =
    status === 'en_route' && overrideReasons.length > 0 && assignments.length < required
      ? {
          assignedVehicles: assignments.length,
          requiredVehicles: required,
          reason: overrideReasons[0],
        }
      : null;

  const fields = ['status = $1', 'updated_at = NOW()'];
  const values: any[] = [status];
  let idx = 2;

  // D29: queued offline updates keep the real time the driver pressed the action
  // (clamped to "now" so a wrong phone clock can never stamp the future).
  let occurred: Date | null = input.occurredAt ? new Date(input.occurredAt) : null;
  if (occurred && (Number.isNaN(occurred.getTime()) || occurred.getTime() > Date.now())) {
    occurred = null;
  }
  const eventTime = () => {
    if (!occurred) return 'NOW()';
    values.push(occurred.toISOString());
    return `$${idx++}`;
  };

  if (status === 'en_route') {
    fields.push(`started_at = COALESCE(started_at, ${eventTime()})`, 'pre_delay_status = NULL');
  }
  if (status === 'at_pickup') {
    fields.push(`at_pickup_at = ${eventTime()}`, 'pre_delay_status = NULL');
  }
  if (status === 'picked_up') {
    fields.push('pax_actual = $' + idx++);
    values.push(input.paxActual);
    fields.push(`picked_up_at = ${eventTime()}`, 'pre_delay_status = NULL');
  }
  if (status === 'completed') {
    fields.push(`started_at = COALESCE(started_at, ${eventTime()})`);
    fields.push(`picked_up_at = COALESCE(picked_up_at, ${eventTime()})`);
    fields.push(`completed_at = ${eventTime()}`, 'pre_delay_status = NULL');
  }
  if (status === 'assigned') {
    fields.push('pre_delay_status = NULL');
  }
  if (status === 'delayed') {
    fields.push(
      "pre_delay_status = CASE WHEN status = 'delayed' THEN pre_delay_status ELSE status END"
    );
    fields.push('delay_reason = $' + idx++);
    values.push(input.delayReason);
    fields.push('estimated_at = $' + idx++);
    values.push(input.estimatedAt);
  }
  // D18: who cancelled the leg — an agent or the company.
  const cancelledByType = actor.roles?.includes('agent') ? 'agent' : 'company';
  if (status === 'cancelled') {
    fields.push('cancel_reason = $' + idx++);
    values.push(input.cancelReason);
    fields.push('cancelled_by = $' + idx++);
    values.push(actor.userId || null);
    fields.push('cancelled_by_type = $' + idx++);
    values.push(cancelledByType);
    fields.push('cancelled_at = NOW()');
    fields.push('pre_delay_status = NULL');
  }

  values.push(legId, tenantId);
  await query(
    `UPDATE trip_legs
        SET ${fields.join(', ')}
      WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
    values
  );

  if (status === 'delayed') {
    const driverIds = (leg.assignment_json || [])
      .filter((a: any) => a.driverId)
      .map((a: any) => a.driverId);
    for (const driverId of driverIds) {
      await createNotification({
        tenantId,
        userId: driverId,
        type: 'trip_delayed',
        title: `Leg ${leg.leg_code || legId.slice(0, 8)} delayed`,
        message: `Delayed: ${input.delayReason}. New ETA: ${input.estimatedAt || 'TBD'}.`,
        data: {
          legId,
          legCode: leg.leg_code,
          tripId: leg.trip_id,
          delayReason: input.delayReason,
          estimatedAt: input.estimatedAt,
        },
        resource: 'trip_leg',
        resourceId: legId,
      });
    }
  }

  if (status === 'cancelled') {
    // D18: keep the cancelled assignments in the leg history before freeing
    // the bus and drivers.
    for (const rawAssignment of assignments) {
      const a: any = rawAssignment;
      await recordAssignmentHistory({
        tenantId,
        legId,
        assignmentId: a.id ?? null,
        action: 'cancelled',
        busId: a.busId ?? null,
        driverId: a.driverId ?? null,
        secondDriverId: a.secondDriverId ?? null,
        partnerVehicleId: a.partnerVehicleId ?? null,
        partnerDriverId: a.partnerDriverId ?? null,
        reason: input.cancelReason ?? null,
        actorId: actor.userId || null,
        snapshot: {
          legCode: leg.leg_code,
          legDate: String(leg.leg_date || '').slice(0, 10),
          departureTime: leg.departure_time,
          origin: leg.origin,
          destination: leg.destination,
          cancelledByType,
          old: {
            busId: a.busId ?? null,
            busPlate: a.partnerVehicleId ? a.plateNumber ?? null : a.plateNumber ?? null,
            driverId: a.driverId ?? null,
            driverName: a.driverName ?? null,
            secondDriverId: a.secondDriverId ?? null,
            secondDriverName: a.secondDriverName ?? null,
            partnerVehicleId: a.partnerVehicleId ?? null,
            partnerDriverId: a.partnerDriverId ?? null,
            partnerDriverName: a.partnerDriverName ?? null,
          },
          new: null,
        },
      });
    }
    // A cancelled leg must not hold a bus or driver.
    await query('DELETE FROM trip_leg_assignments WHERE trip_leg_id = $1 AND tenant_id = $2', [
      legId,
      tenantId,
    ]);
    await syncTripRollup(tenantId, leg.trip_id);
    // B32: if the cancelled leg was the earliest one, move the trip's cached
    // start date/time to the next non-cancelled leg.
    await syncTripScheduleFromEarliestLeg(tenantId, leg.trip_id);
  }

  if (status === 'completed') {
    await createAllowancesForLeg(tenantId, leg as unknown as StatusLeg);

    // Variance alert: pax_actual differs from pax_planned by more than 10%
    const paxPlanned = Number(leg.pax_planned || 0);
    const paxActual = Number((input.paxActual ?? leg.pax_actual) || 0);
    if (paxPlanned > 0 && paxActual > 0) {
      const variance = Math.abs(paxActual - paxPlanned) / paxPlanned;
      if (variance > 0.1) {
        const driverIds = (leg.assignment_json || [])
          .filter((a: any) => a.driverId)
          .map((a: any) => a.driverId);
        for (const driverId of driverIds) {
          await createNotification({
            tenantId,
            userId: driverId,
            type: 'pax_variance',
            title: `Pax count variance on leg ${leg.leg_code || legId.slice(0, 8)}`,
            message: `Actual pax (${paxActual}) differs from planned (${paxPlanned}) by ${Math.abs(paxActual - paxPlanned)}.`,
            data: {
              legId,
              legCode: leg.leg_code,
              tripId: leg.trip_id,
              paxPlanned,
              paxActual,
              variance: Math.round(variance * 100),
            },
            resource: 'trip_leg',
            resourceId: legId,
          });
        }
      }
    }
  }

  await recalcTripOpsStatus(tenantId, leg.trip_id);

  await createAuditLog({
    tenantId,
    actorId: actor.userId,
    action: `leg.${status}`,
    resource: 'trip_leg',
    resourceId: legId,
    oldValue: {
      status: leg.status,
      paxActual: leg.pax_actual,
      delayReason: leg.delay_reason,
      estimatedAt: leg.estimated_at,
    },
    newValue: {
      status,
      paxActual: input.paxActual ?? leg.pax_actual,
      delayReason: input.delayReason ?? leg.delay_reason,
      estimatedAt: input.estimatedAt ?? leg.estimated_at,
      cancelReason: input.cancelReason ?? null,
      shortageOverride,
    },
    ipAddress: null,
    userAgent: null,
  });

  const updatedLeg = await getLegById(tenantId, legId);
  // D23: cancellation is committed (assignments freed, history written) → notify.
  if (status === 'cancelled') {
    await notifyLegDocumentEvents(tenantId, [{ legId, eventType: 'leg_cancelled' }], actor?.userId ?? null);
  }
  return updatedLeg;
}

/** IATA code from a city name or a literal 3-letter airport code. */
function airportCodeFromPlace(value: string | null | undefined): string | null {
  const text = String(value || '').trim();
  if (!text) return null;
  const city = findCity(text);
  if (city?.iata) return city.iata.toUpperCase();
  return /^[A-Za-z]{3}$/.test(text) ? text.toUpperCase() : null;
}

/** Resolve a saved location's airport code, falling back to the city text. */
async function resolveAirportCode(
  locationId: string | null | undefined,
  placeText: string | null | undefined
): Promise<string | null> {
  if (locationId) {
    const loc = await queryOne<{ code: string | null }>(
      `SELECT code FROM locations WHERE id = $1`,
      [locationId]
    );
    if (loc?.code) return loc.code.trim().toUpperCase();
  }
  return airportCodeFromPlace(placeText);
}

/** Find the flight row (in trips.flights) that produced an auto leg. */
function findFlightIndexForLeg(leg: LegRow, flights: any[]): number {
  if (!flights.length) return -1;
  const srcId = String(leg.src_id || '');
  if (srcId.startsWith('flight:')) {
    const key = srcId.slice('flight:'.length);
    const byKey = flights.findIndex((f: any) => f && f._key === key);
    if (byKey >= 0) return byKey;
  }
  const norm = (v: any) => String(v ?? '').trim().toLowerCase();
  const keyParts = String(leg.auto_key || '').split('|');
  if (keyParts[0] === 'flight' && keyParts.length >= 6) {
    const [, type, flightNo, date, from, to] = keyParts;
    const matches = (f: any, ignoreDate: boolean) =>
      f
      && norm(f.flightNo) === norm(flightNo)
      && norm(f.from) === norm(from)
      && norm(f.to) === norm(to)
      && (!type || !f.flightType || norm(f.flightType) === norm(type))
      && (ignoreDate || norm(f.date) === norm(date));
    let idx = flights.findIndex((f: any) => matches(f, false));
    if (idx < 0) idx = flights.findIndex((f: any) => matches(f, true));
    if (idx >= 0) return idx;
  }
  const routeType = leg.route_type || leg.leg_type;
  if (leg.flight_number) {
    const byNo = flights.findIndex((f: any) =>
      f
      && norm(f.flightNo) === norm(leg.flight_number)
      && (!routeType || !f.flightType || norm(f.flightType) === norm(routeType))
    );
    if (byNo >= 0) return byNo;
  }
  const typed = flights
    .map((f: any, idx: number) => ({ f, idx }))
    .filter(({ f }) => f && (!routeType || !f.flightType || norm(f.flightType) === norm(routeType)));
  return typed.length === 1 ? typed[0].idx : -1;
}

/** D5: dispatch updates a flight time; the linked leg pickup shifts by the configured buffers. */
export async function updateLegFlight(
  tenantId: string,
  legId: string,
  input: UpdateLegFlightInput,
  actor?: StatusActor
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot edit a leg on a ${leg.trip_status} trip`);
  }

  const settings = await getTripSettings(tenantId);
  const timeZone = settings.timezone || 'Asia/Riyadh';
  const routeType = leg.route_type || leg.leg_type;
  const isDepartureLeg = routeType === 'departure';

  // Trip flights/hotels keep the source flight row in sync so later edits and
  // recalculations don't revert the manual update.
  let tripFlights: any[] = [];
  let tripHotels: any[] = [];
  let flightIndex = -1;
  const touchesFlight = input.flightNumber !== undefined
    || input.flightAirline !== undefined
    || input.landingTime !== undefined
    || input.flightTime !== undefined;
  if (touchesFlight) {
    const tripRow = await queryOne<{ flights: any; hotels: any }>(
      `SELECT flights, hotels FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [leg.trip_id, tenantId]
    );
    tripFlights = parseJsonArray(tripRow?.flights);
    tripHotels = parseJsonArray(tripRow?.hotels);
    flightIndex = findFlightIndexForLeg(leg, tripFlights);
  }
  const originalFlightRow = flightIndex >= 0 ? tripFlights[flightIndex] : null;

  const rawTime = isDepartureLeg
    ? (input.flightTime !== undefined ? input.flightTime : input.landingTime)
    : (input.landingTime !== undefined ? input.landingTime : input.flightTime);
  const timeProvided = rawTime !== undefined;
  let timeComputed = false;
  let flightLocal: { date: string; time: string } | null = null;
  let pickupLocal: { date: string; time: string } | null = null;
  let nextLandingTime: string | null = leg.landing_time;
  let nextLegDate = String(leg.leg_date || '').slice(0, 10);
  let nextDepartureTime: string | null = leg.departure_time
    ? String(leg.departure_time).slice(0, 5)
    : null;
  let nextPickupAt: string | null = leg.pickup_at;

  if (timeProvided && rawTime !== null) {
    const flightInstant = parseFlightDateTime(rawTime as string, timeZone);
    if (!flightInstant) {
      throw new ValidationError([{
        field: isDepartureLeg ? 'flightTime' : 'landingTime',
        message: 'Flight time must be an ISO date-time or YYYY-MM-DD HH:mm',
      }]);
    }
    const matchedFlight = flightIndex >= 0 ? tripFlights[flightIndex] : null;

    if (!isDepartureLeg) {
      const airportCode = await resolveAirportCode(leg.origin_location_id, leg.origin)
        || airportCodeFromPlace(matchedFlight?.to);
      const exitMinutes = resolveExitBuffer(settings, airportCode);
      const pickupInstant = addMinutes(flightInstant, exitMinutes);
      flightLocal = formatFlightDateTime(flightInstant, timeZone);
      pickupLocal = formatFlightDateTime(pickupInstant, timeZone);
      nextLandingTime = flightInstant.toISOString();
      nextLegDate = pickupLocal.date;
      nextDepartureTime = pickupLocal.time;
      nextPickupAt = pickupInstant.toISOString();
      timeComputed = true;
    } else {
      const depAirport = await resolveAirportCode(leg.destination_location_id, leg.destination)
        || airportCodeFromPlace(matchedFlight?.from);
      const arrivalAirport = airportCodeFromPlace(matchedFlight?.to);
      const depMinutes = departureBufferMinutes(depAirport, arrivalAirport, {
        departureBufferMin: settings.departureBufferMin,
      });
      let travelMinutes = 0;
      const hotelRow = tripHotels.find((h: any) =>
        h && (String(h.hotel || '').trim() === String(leg.origin || '').trim()
          || String(h.city || '').trim() === String(leg.origin || '').trim())
      ) || tripHotels.slice(-1)[0];
      const fromPlace = String(hotelRow?.city || leg.origin || '').trim();
      const toPlace = String(matchedFlight?.from || leg.destination || '').trim();
      if (fromPlace && toPlace) {
        try {
          const lookup = await lookupTravelTime(
            tenantId,
            fromPlace,
            toPlace,
            leg.vehicle_type || leg.trip_vehicle_type
          );
          if (lookup?.minutes != null) travelMinutes = Math.max(0, Number(lookup.minutes));
        } catch {
          // Keep going with the buffer alone when no travel time is available.
        }
      }
      const pickupInstant = addMinutes(flightInstant, -(depMinutes + travelMinutes));
      flightLocal = formatFlightDateTime(flightInstant, timeZone);
      pickupLocal = formatFlightDateTime(pickupInstant, timeZone);
      nextLegDate = pickupLocal.date;
      nextDepartureTime = pickupLocal.time;
      nextPickupAt = pickupInstant.toISOString();
      timeComputed = true;
    }
  }

  const oldDepartureTime = leg.departure_time ? String(leg.departure_time).slice(0, 5) : null;
  const oldLandingMs = leg.landing_time ? new Date(leg.landing_time).getTime() : null;
  const nextLandingMs = nextLandingTime ? new Date(nextLandingTime).getTime() : null;
  const oldPickupMs = leg.pickup_at ? new Date(leg.pickup_at).getTime() : null;
  const nextPickupMs = nextPickupAt ? new Date(nextPickupAt).getTime() : null;
  const timeChanged = timeComputed && (
    oldLandingMs !== nextLandingMs
    || String(leg.leg_date || '').slice(0, 10) !== nextLegDate
    || oldDepartureTime !== nextDepartureTime
    || oldPickupMs !== nextPickupMs
  );
  // D23: any pickup/landing/flight detail visible on the work order changed.
  const flightDetailsChanged = timeChanged
    || (!isDepartureLeg && timeProvided && rawTime === null && leg.landing_time != null)
    || (input.flightNumber !== undefined && (input.flightNumber || null) !== (leg.flight_number || null))
    || (input.flightAirline !== undefined && (input.flightAirline || null) !== (leg.flight_airline || null));

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  if (input.flightNumber !== undefined) {
    fields.push(`flight_number = $${idx++}`);
    values.push(input.flightNumber);
  }
  if (input.flightAirline !== undefined) {
    fields.push(`flight_airline = $${idx++}`);
    values.push(input.flightAirline);
  }
  if (!isDepartureLeg && timeProvided && rawTime === null) {
    // Explicitly clearing the landing time leaves the existing pickup untouched.
    nextLandingTime = null;
    fields.push(`landing_time = $${idx++}`);
    values.push(null);
  } else if (timeComputed) {
    if (!isDepartureLeg) {
      fields.push(`landing_time = $${idx++}`);
      values.push(nextLandingTime);
    }
    fields.push(`leg_date = $${idx++}`);
    values.push(nextLegDate);
    fields.push(`departure_time = $${idx++}`);
    values.push(nextDepartureTime);
    fields.push(`pickup_at = $${idx++}`);
    values.push(nextPickupAt);
  }

  if (fields.length > 0) {
    fields.push('edited_manually = TRUE', 'updated_at = NOW()');
    values.push(legId, tenantId);
    await query(
      `UPDATE trip_legs SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values
    );
  }

  // B32: a flight time move shifts the leg date/departure/pickup — keep the
  // trip's start date/time in step with its earliest leg.
  if (timeComputed) {
    await syncTripScheduleFromEarliestLeg(tenantId, leg.trip_id);
  }

  // Keep trips.flights aligned with the leg's flight row (landing/departure time,
  // number, airline). The same flight row drives later legs recalculations.
  if (touchesFlight && flightIndex >= 0) {
    const original = tripFlights[flightIndex];
    const updated = { ...original };
    if (input.flightNumber !== undefined) {
      if (input.flightNumber) updated.flightNo = input.flightNumber;
      else delete updated.flightNo;
    }
    if (input.flightAirline !== undefined) {
      if (input.flightAirline) updated.airline = input.flightAirline;
      else delete updated.airline;
    }
    if (timeComputed && flightLocal) {
      updated.date = flightLocal.date;
      updated.time = flightLocal.time;
    }
    if (!updated._key && String(leg.src_id || '').startsWith('flight:')) {
      const key = String(leg.src_id).slice('flight:'.length);
      if (key && key.length <= 100) updated._key = key;
    }
    if (JSON.stringify(updated) !== JSON.stringify(original)) {
      tripFlights[flightIndex] = updated;
      await query(
        `UPDATE trips SET flights = $1::jsonb, updated_at = NOW()
          WHERE id = $2 AND tenant_id = $3 AND deleted_at IS NULL`,
        [JSON.stringify(tripFlights), leg.trip_id, tenantId]
      );
    }
  }

  // D27: a changed pickup/flight time invalidates the driver's receipt.
  if (timeChanged) {
    await query(
      `UPDATE trip_leg_assignments
          SET driver_received_at = NULL, second_driver_received_at = NULL
        WHERE trip_leg_id = $1 AND tenant_id = $2
          AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
      [legId, tenantId],
    );
  }

  // Alert the assigned drivers when the pickup/flight time actually moved.
  if (timeChanged) {
    const driverIds = Array.from(new Set(
      (leg.assignment_json || [])
        .map((a: any) => a.driverId)
        .filter((id: any): id is string => typeof id === 'string' && id.length > 0)
    ));
    const displayFlightNo = input.flightNumber !== undefined
      ? input.flightNumber
      : leg.flight_number;
    const newPickupLabel = pickupLocal ? `${pickupLocal.date} ${pickupLocal.time}` : '—';
    const oldPickupLabel = `${String(leg.leg_date || '').slice(0, 10)} ${oldDepartureTime || '—'}`;
    for (const driverId of driverIds) {
      await createNotification({
        tenantId,
        userId: driverId,
        type: 'trip_schedule_changed',
        title: `Flight updated: ${leg.leg_code || legId.slice(0, 8)}`,
        message: isDepartureLeg
          ? `Flight ${displayFlightNo || '—'} time updated. New pickup: ${newPickupLabel} (was ${oldPickupLabel}).`
          : `Flight ${displayFlightNo || '—'} landing time updated. New pickup: ${newPickupLabel} (was ${oldPickupLabel}).`,
        data: {
          legId,
          legCode: leg.leg_code,
          tripId: leg.trip_id,
          flightNumber: displayFlightNo || null,
          flightAirline: input.flightAirline !== undefined ? input.flightAirline : leg.flight_airline,
          landingTime: nextLandingTime,
          legDate: nextLegDate,
          departureTime: nextDepartureTime,
          pickupAt: nextPickupAt,
          previousLegDate: String(leg.leg_date || '').slice(0, 10),
          previousDepartureTime: oldDepartureTime,
          previousPickupAt: leg.pickup_at,
        },
        resource: 'trip_leg',
        resourceId: legId,
      });
    }
  }

  await recalcTripOpsStatus(tenantId, leg.trip_id);

  await createAuditLog({
    tenantId,
    actorId: actor?.userId ?? '',
    action: 'leg.flight_updated',
    resource: 'trip_leg',
    resourceId: legId,
    oldValue: {
      flightNumber: leg.flight_number,
      flightAirline: leg.flight_airline,
      landingTime: leg.landing_time,
      flightDateTime: originalFlightRow?.date
        ? `${String(originalFlightRow.date).slice(0, 10)}T${String(originalFlightRow.time || '00:00').slice(0, 5)}`
        : null,
      legDate: String(leg.leg_date || '').slice(0, 10),
      departureTime: oldDepartureTime,
      pickupAt: leg.pickup_at,
    },
    newValue: {
      flightNumber: input.flightNumber !== undefined ? input.flightNumber : leg.flight_number,
      flightAirline: input.flightAirline !== undefined ? input.flightAirline : leg.flight_airline,
      landingTime: nextLandingTime,
      flightDateTime: flightLocal ? `${flightLocal.date}T${flightLocal.time}` : null,
      legDate: nextLegDate,
      departureTime: nextDepartureTime,
      pickupAt: nextPickupAt,
    },
    ipAddress: null,
    userAgent: null,
  });

  const updatedLeg = await getLegById(tenantId, legId);
  // D5: surface a clash with another leg of the same bus/driver after the
  // pickup actually moved. Warnings are additive and do not block the save.
  const scheduleConflicts = timeChanged
    ? await findLegScheduleConflicts(tenantId, leg, {
        legDate: nextLegDate,
        departureTime: nextDepartureTime,
        arrivalTime: leg.arrival_time,
      })
    : [];
  if (flightDetailsChanged) {
    await notifyLegDocumentEvents(tenantId, [{ legId, eventType: 'time_changed' }], actor?.userId ?? null);
  }
  return {
    ...updatedLeg,
    warnings: [...(updatedLeg.warnings || []), ...scheduleConflicts],
    scheduleConflicts,
  };
}

export async function listLegAssignments(tenantId: string, legId: string) {
  const leg = await getLegRow(tenantId, legId);
  return { leg: mapLeg(leg), assignments: (leg.assignment_json || []).map(mapAssignment) };
}

/** D18: assignment + change-request history for one leg, newest first. */
export async function getLegAssignmentHistory(tenantId: string, legId: string) {
  const rows = await query<any>(
    `SELECT h.*,
            b.plate_number AS bus_plate,
            du.name AS driver_name,
            sd.name AS second_driver_name,
            pv.plate_number AS partner_plate,
            pd.name AS partner_driver_name,
            pc.name AS partner_company_name,
            au.name AS actor_name
       FROM trip_leg_assignment_history h
       LEFT JOIN buses b ON b.id = h.bus_id AND b.tenant_id = h.tenant_id
       LEFT JOIN users du ON du.id = h.driver_id
       LEFT JOIN users sd ON sd.id = h.second_driver_id
       LEFT JOIN partner_vehicles pv ON pv.id = h.partner_vehicle_id AND pv.tenant_id = h.tenant_id
       LEFT JOIN partner_drivers pd ON pd.id = h.partner_driver_id AND pd.tenant_id = h.tenant_id
       LEFT JOIN partner_companies pc ON pc.id = pd.partner_company_id AND pc.tenant_id = h.tenant_id
       LEFT JOIN users au ON au.id = h.actor_id
      WHERE h.tenant_id = $1 AND h.trip_leg_id = $2
      ORDER BY h.created_at DESC`,
    [tenantId, legId],
  );
  return (rows || []).map((r: any) => ({
    id: r.id,
    legId: r.trip_leg_id ?? legId,
    assignmentId: r.assignment_id ?? null,
    action: r.action,
    busId: r.bus_id ?? null,
    plateNumber: r.bus_plate ?? null,
    driverId: r.driver_id ?? null,
    driverName: r.driver_name ?? null,
    secondDriverId: r.second_driver_id ?? null,
    secondDriverName: r.second_driver_name ?? null,
    partnerVehicleId: r.partner_vehicle_id ?? null,
    partnerPlate: r.partner_plate ?? null,
    partnerDriverId: r.partner_driver_id ?? null,
    partnerDriverName: r.partner_driver_name ?? null,
    partnerCompanyName: r.partner_company_name ?? null,
    reason: r.reason ?? null,
    actorId: r.actor_id ?? null,
    actorName: r.actor_name ?? null,
    snapshot: r.snapshot ?? null,
    createdAt: r.created_at ?? null,
  }));
}

export async function getTripLegAssignments(tenantId: string, tripId: string) {
  const rows = await query<any>(
    `SELECT a.*, tl.leg_no, tl.leg_code, tl.origin, tl.destination, tl.leg_date,
            COALESCE(b.plate_number, pv.plate_number) AS plate_number,
            COALESCE(b.make, pv.make) AS make, COALESCE(b.model, pv.model) AS model,
            COALESCE(b.vehicle_type, pv.vehicle_type) AS vehicle_type,
            COALESCE(b.capacity_seated, pv.capacity_seated, 0) AS capacity_seated,
            COALESCE(du.name, pd.name) AS driver_name,
            COALESCE(d.license_expiry, pd.license_expiry) AS license_expiry,
            a.partner_vehicle_id IS NOT NULL AS is_partner,
            pc.name AS partner_company_name, pd.name AS partner_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
       LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
       LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
       LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1 AND tl.trip_id = $2
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
      ORDER BY tl.leg_no, COALESCE(b.plate_number, pv.plate_number)`,
    [tenantId, tripId],
  );
  return rows.map((r: any) => ({
    ...mapAssignment(r),
    legNo: r.leg_no,
    legCode: r.leg_code,
    origin: r.origin,
    destination: r.destination,
    legDate: r.leg_date,
  }));
}

interface DriverRow {
  id: string;
  name: string;
  email: string | null;
  driver_id: string | null;
  license_number: string | null;
  license_expiry: string | null;
  license_category: string | null;
  medical_fitness_expiry: string | null;
  driver_status: string | null;
}

export async function getDriverAvailability(tenantId: string, params: DriverAvailabilityQuery) {
  const conditions = [
    'u.tenant_id = $1',
    'u.is_active = true',
    "r.name = 'driver'",
  ];
  const values: any[] = [tenantId];
  let idx = 2;
  if (params.search) {
    conditions.push(`(u.name ILIKE $${idx} OR u.email ILIKE $${idx} OR d.license_number ILIKE $${idx})`);
    values.push(`%${params.search}%`);
    idx++;
  }

  // B16: these four reads are independent; issue them together so the
  // endpoint costs one DB round-trip instead of four sequential ones.
  const [drivers, leaves, legConflicts, tripConflicts] = await Promise.all([
    query<DriverRow>(
      `SELECT DISTINCT u.id, u.name, u.email,
              d.id AS driver_id, d.license_number, d.license_expiry, d.license_category,
              d.medical_fitness_expiry,
              d.status AS driver_status
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
        WHERE ${conditions.join(' AND ')}
        ORDER BY u.name`,
      values,
    ),
    // Approved leaves covering the requested date.
    query<any>(
      `SELECT l.driver_id, l.leave_type, l.start_date, l.end_date
         FROM driver_leaves l
        WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
          AND l.start_date <= $2 AND l.end_date >= $2`,
      [tenantId, params.date],
    ),
    // Leg-level assignments on the same date (excluding the leg being edited).
    query<any>(
      `SELECT a.driver_id, tl.id AS leg_id, tl.leg_code, tl.origin, tl.destination,
              tl.departure_time, tl.arrival_time, t.trip_number
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id
        WHERE a.tenant_id = $1 AND a.driver_id IS NOT NULL
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND tl.leg_date = $2 AND tl.status NOT IN ('completed', 'cancelled')
          AND ($3::uuid IS NULL OR tl.id <> $3)`,
      [tenantId, params.date, params.legId || null],
    ),
    // Legacy trip-level driver assignments on the same date.
    query<any>(
      `SELECT t.driver_id, t.id AS trip_id, t.trip_number, t.scheduled_start_time,
              t.scheduled_end_time, r.origin, r.destination
         FROM trips t
         LEFT JOIN routes r ON r.id = t.route_id
        WHERE t.tenant_id = $1 AND t.driver_id IS NOT NULL
          AND t.scheduled_date = $2 AND t.status NOT IN ('completed', 'cancelled')
          AND ($3::uuid IS NULL OR t.id <> (SELECT trip_id FROM trip_legs WHERE id = $3))`,
      [tenantId, params.date, params.legId || null],
    ),
  ]);
  const leaveByDriver = new Map<string, any>();
  for (const l of leaves) leaveByDriver.set(l.driver_id, l);

  const result = drivers.map((d) => {
    const license = licenseStatus(d.license_expiry);
    const medical = medicalFitnessStatus(d.medical_fitness_expiry);
    const leave = d.driver_id ? leaveByDriver.get(d.driver_id) : null;
    const legConflict = legConflicts.find(
      (c) => c.driver_id === d.id && intervalsOverlap(
        params.startTime, params.endTime, c.departure_time, c.arrival_time,
      ),
    );
    const tripConflict = !legConflict && tripConflicts.find(
      (c) => c.driver_id === d.id && intervalsOverlap(
        params.startTime, params.endTime, c.scheduled_start_time, c.scheduled_end_time,
      ),
    );

    let status: 'available' | 'busy' | 'on_leave' = 'available';
    let conflictingLeg: string | null = null;
    if (leave) {
      status = 'on_leave';
      conflictingLeg = `Approved ${leave.leave_type} leave (${leave.start_date} → ${leave.end_date})`;
    } else if (legConflict) {
      status = 'busy';
      conflictingLeg = `${legConflict.trip_number || 'Trip'} · ${legConflict.leg_code || 'Leg'} — ${legConflict.origin} → ${legConflict.destination}`;
    } else if (tripConflict) {
      status = 'busy';
      conflictingLeg = `${tripConflict.trip_number || 'Trip'} — ${tripConflict.origin || 'Trip'} → ${tripConflict.destination || ''}`.trim();
    }

    return {
      id: d.id,
      driverId: d.driver_id,
      name: d.name,
      email: d.email,
      licenseNumber: d.license_number,
      licenseCategory: d.license_category,
      licenseExpiry: d.license_expiry,
      licenseStatus: license.status,
      licenseLabel: license.label,
      medicalFitnessExpiry: d.medical_fitness_expiry,
      medicalStatus: medical.status,
      medicalLabel: medical.label,
      driverStatus: d.driver_status,
      availability: status,
      conflictingLeg,
    };
  });

  return {
    date: params.date,
    startTime: params.startTime || null,
    endTime: params.endTime || null,
    drivers: result,
  };
}

/**
 * Driver availability calendar over a date range.
 * Returns each active driver with their assigned legs and approved leaves
 * across [startDate, endDate], plus a per-day availability summary.
 */
export async function getDriverCalendar(
  tenantId: string,
  params: DriverCalendarQuery,
) {
  const { startDate, endDate, driverId, search } = params;

  // All active drivers (users with the driver role).
  const driverConditions = [
    'u.tenant_id = $1',
    'u.is_active = true',
    "r.name = 'driver'",
    'd.deleted_at IS NULL',
  ];
  const driverValues: any[] = [tenantId];
  let dIdx = 2;
  if (driverId) {
    driverConditions.push(`u.id = $${dIdx++}`);
    driverValues.push(driverId);
  }
  if (search) {
    driverConditions.push(`(u.name ILIKE $${dIdx} OR u.email ILIKE $${dIdx})`);
    driverValues.push(`%${search}%`);
    dIdx++;
  }

  // Assigned legs across the date range (excluding completed/cancelled).
  const legConditions = [
    'a.tenant_id = $1',
    'a.driver_id IS NOT NULL',
    'tl.tenant_id = $1',
    'tl.leg_date >= $2',
    'tl.leg_date <= $3',
    'tl.status NOT IN (\'completed\', \'cancelled\')',
    'COALESCE(a.approval_status, \'approved\') NOT IN (\'rejected\', \'withdrawn\')',
  ];
  const legValues: any[] = [tenantId, startDate, endDate];
  let lIdx = 4;
  if (driverId) {
    legConditions.push(`a.driver_id = $${lIdx++}`);
    legValues.push(driverId);
  }

  // Approved leaves across the date range.
  const leaveConditions = [
    'l.tenant_id = $1',
    'l.status = \'approved\'',
    'l.deleted_at IS NULL',
    'l.start_date <= $2',
    'l.end_date >= $3',
  ];
  const leaveValues: any[] = [tenantId, endDate, startDate];
  let lvIdx = 4;
  if (driverId) {
    leaveConditions.push(`l.driver_id = $${lvIdx++}`);
    leaveValues.push(driverId);
  }

  // B16: drivers, assigned legs and leaves are independent reads — run them
  // in parallel (one round-trip latency instead of three).
  const [drivers, legs, leaves] = await Promise.all([
    query<any>(
      `SELECT DISTINCT u.id, u.name, u.email,
              d.id AS driver_id, d.employee_code, d.license_number,
              d.license_expiry, d.license_category, d.status AS driver_status
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
        WHERE ${driverConditions.join(' AND ')}
        ORDER BY u.name`,
      driverValues,
    ),
    query<any>(
      `SELECT a.driver_id, tl.id AS leg_id, tl.leg_code, tl.leg_date,
              tl.departure_time, tl.arrival_time, tl.origin, tl.destination, tl.status AS leg_status,
              t.trip_number, t.status AS trip_status,
              b.id AS bus_id, b.plate_number AS bus_plate
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
         LEFT JOIN buses b ON b.id = a.bus_id
        WHERE ${legConditions.join(' AND ')}
        ORDER BY tl.leg_date, tl.departure_time NULLS LAST`,
      legValues,
    ),
    query<any>(
      `SELECT l.driver_id, l.id AS leave_id, l.leave_type, l.start_date, l.end_date, l.reason
         FROM driver_leaves l
        WHERE ${leaveConditions.join(' AND ')}
        ORDER BY l.start_date`,
      leaveValues,
    ),
  ]);

  const legsByDriver = new Map<string, any[]>();
  for (const leg of legs) {
    const arr = legsByDriver.get(leg.driver_id) || [];
    arr.push(leg);
    legsByDriver.set(leg.driver_id, arr);
  }

  const leavesByDriver = new Map<string, any[]>();
  for (const leave of leaves) {
    const arr = leavesByDriver.get(leave.driver_id) || [];
    arr.push(leave);
    leavesByDriver.set(leave.driver_id, arr);
  }

  // Build a set of dates in range for the day-by-day summary.
  const dateSet = new Set<string>();
  let cur = new Date(startDate);
  const end = new Date(endDate);
  while (cur <= end) {
    dateSet.add(cur.toISOString().slice(0, 10));
    cur = new Date(cur.setDate(cur.getDate() + 1));
  }

  const result = drivers.map((d: any) => {
    const driverLegs = (legsByDriver.get(d.id) || []).sort(
      (a: any, b: any) => (a.leg_date || '').localeCompare(b.leg_date || '')
        || ((a.departure_time || '').localeCompare(b.departure_time || '')),
    );
    const driverLeaves = (leavesByDriver.get(d.driver_id) || []).sort(
      (a: any, b: any) => (a.start_date || '').localeCompare(b.start_date || ''),
    );

    const license = licenseStatus(d.license_expiry);
    const medical = medicalFitnessStatus(d.medical_fitness_expiry);

    // Days in range that have at least one leg or leave → not "free".
    const busyDates = new Set<string>();
    for (const leg of driverLegs) busyDates.add(leg.leg_date);
    for (const leave of driverLeaves) {
      let d2 = new Date(leave.start_date);
      const end2 = new Date(leave.end_date);
      while (d2 <= end2) {
        if (dateSet.has(d2.toISOString().slice(0, 10))) busyDates.add(d2.toISOString().slice(0, 10));
        d2 = new Date(d2.setDate(d2.getDate() + 1));
      }
    }

    return {
      id: d.id,
      driverId: d.driver_id,
      employeeCode: d.employee_code,
      name: d.name,
      email: d.email,
      licenseNumber: d.license_number,
      licenseCategory: d.license_category,
      licenseExpiry: d.license_expiry,
      licenseStatus: license.status,
      licenseLabel: license.label,
      medicalFitnessExpiry: d.medical_fitness_expiry,
      medicalStatus: medical.status,
      medicalLabel: medical.label,
      driverStatus: d.driver_status,
      legs: driverLegs.map((leg: any) => ({
        legId: leg.leg_id,
        legCode: leg.leg_code,
        legDate: leg.leg_date,
        departureTime: leg.departure_time,
        arrivalTime: leg.arrival_time,
        origin: leg.origin,
        destination: leg.destination,
        status: leg.leg_status,
        tripNumber: leg.trip_number,
        tripStatus: leg.trip_status,
        busId: leg.bus_id,
        busPlate: leg.bus_plate,
      })),
      leaves: driverLeaves.map((leave: any) => ({
        leaveId: leave.leave_id,
        leaveType: leave.leave_type,
        startDate: leave.start_date,
        endDate: leave.end_date,
        reason: leave.reason,
      })),
      busyDateCount: busyDates.size,
      totalDaysInRange: dateSet.size,
    };
  });

  return {
    startDate,
    endDate,
    drivers: result,
  };
}

/**
 * Driving/rest compliance for a driver on a given date.
 * Computes total driving hours, rest between consecutive legs, and continuous
 * driving stretches, then checks against tenant settings:
 *   - maxDrivingHoursPerDay (default 10h)
 *   - minRestHours between duties (default 8h)
 *   - breakWarningHours continuous driving (default 4.5h)
 * Returns violations and warnings with severity levels.
 */
export async function getDriverDrivingRestCompliance(
  tenantId: string,
  driverId: string,
  date: string
) {
  const settings = await getTripSettings(tenantId);
  const maxDrivingHours = settings.maxDrivingHoursPerDay;
  const minRestHours = settings.minRestHours;
  const breakWarningHours = settings.breakWarningHours;

  // Verify the driver exists and belongs to the tenant.
  const driver = await queryOne<{ id: string; name: string }>(
    `SELECT d.id, u.name FROM drivers d JOIN users u ON u.id = d.user_id
     WHERE d.id = $1 AND d.tenant_id = $2 AND d.deleted_at IS NULL`,
    [driverId, tenantId]
  );
  if (!driver) throw new NotFoundError('Driver not found');

  // Get all assigned legs for this driver on the date, sorted by departure time.
  const legs = await query<any>(
    `SELECT tl.id AS leg_id, tl.leg_code, tl.leg_date,
            tl.departure_time, tl.arrival_time, tl.origin, tl.destination, tl.status,
            t.trip_number, b.id AS bus_id, b.plate_number AS bus_plate
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
      WHERE a.driver_id = $1 AND tl.tenant_id = $2
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
        AND tl.leg_date = $3
        AND tl.status NOT IN ('completed', 'cancelled')
      ORDER BY tl.departure_time NULLS LAST, tl.arrival_time NULLS LAST`,
    [driverId, tenantId, date]
  );

  const violations: Array<{
    type: 'driving_hours_exceeded' | 'rest_below_min' | 'continuous_driving_exceeded';
    severity: 'error' | 'warning';
    message: string;
    legId?: string;
    legCode?: string;
    value?: number;
    limit?: number;
  }> = [];

  // Compute driving time per leg (hours).
  const toMinutes = (t: string | null): number => {
    if (!t) return 0;
    const [h, m] = String(t).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  let totalDrivingMinutes = 0;
  let prevArrivalMinutes: number | null = null;
  let continuousDrivingMinutes = 0;

  for (const leg of legs) {
    const dep = toMinutes(leg.departure_time);
    const arr = toMinutes(leg.arrival_time);
    const driveMinutes = Math.max(0, arr - dep);
    totalDrivingMinutes += driveMinutes;

    // Continuous driving: if no rest break between legs, accumulate.
    if (prevArrivalMinutes !== null) {
      const restMinutes = dep - prevArrivalMinutes;
      if (restMinutes > 0) {
        // There was a break; reset continuous driving counter.
        continuousDrivingMinutes = driveMinutes;
      } else {
        // No break (or negative/zero rest); accumulate.
        continuousDrivingMinutes += driveMinutes;
      }

      // Rest below minimum.
      if (restMinutes < minRestHours * 60 && restMinutes >= 0) {
        violations.push({
          type: 'rest_below_min',
          severity: 'error',
          message: `Rest between legs ${leg.legCode || leg.leg_id.slice(0, 8)} and previous leg is ${Math.round(restMinutes / 60)}h ${restMinutes % 60}m, below minimum ${minRestHours}h`,
          legId: leg.leg_id,
          legCode: leg.leg_code,
          value: restMinutes / 60,
          limit: minRestHours,
        });
      }
    } else {
      continuousDrivingMinutes = driveMinutes;
    }

    // Continuous driving exceeds break warning.
    if (continuousDrivingMinutes > breakWarningHours * 60) {
      violations.push({
        type: 'continuous_driving_exceeded',
        severity: 'warning',
        message: `Continuous driving on leg ${leg.legCode || leg.leg_id.slice(0, 8)} is ${Math.round(continuousDrivingMinutes / 60)}h, exceeding recommended ${breakWarningHours}h break`,
        legId: leg.leg_id,
        legCode: leg.leg_code,
        value: continuousDrivingMinutes / 60,
        limit: breakWarningHours,
      });
    }

    prevArrivalMinutes = arr;
  }

  // Total driving hours exceeded.
  const totalDrivingHours = totalDrivingMinutes / 60;
  if (totalDrivingHours > maxDrivingHours) {
    violations.push({
      type: 'driving_hours_exceeded',
      severity: 'error',
      message: `Total driving time ${totalDrivingHours.toFixed(1)}h exceeds daily maximum ${maxDrivingHours}h`,
      value: totalDrivingHours,
      limit: maxDrivingHours,
    });
  }

  return {
    driver: { id: driver.id, name: driver.name },
    date,
    limits: { maxDrivingHours, minRestHours, breakWarningHours },
    totalDrivingHours: Math.round(totalDrivingHours * 10) / 10,
    legCount: legs.length,
    violations,
    compliant: violations.filter((v) => v.severity === 'error').length === 0,
  };
}

/**
 * Travel time in minutes between two locations for a tenant.
 * C3: when a vehicle type is given, a row for that type wins and the generic
 * row (NULL) is the fallback. Without one only the generic row applies.
 * When no row exists, fall back to a distance-based estimate.
 * Returns null when the locations are unknown.
 */
export async function getTravelTime(
  tenantId: string,
  fromLocationId: string | null,
  toLocationId: string | null,
  vehicleType?: string | null,
): Promise<number | null> {
  if (!fromLocationId || !toLocationId) return null;
  const vehicleCondition = vehicleType
    ? 'AND (vehicle_type = $4 OR vehicle_type IS NULL)'
    : 'AND vehicle_type IS NULL';
  const params: any[] = [tenantId, fromLocationId, toLocationId];
  if (vehicleType) params.push(vehicleType);
  const row = await queryOne<{ minutes: number }>(
    `SELECT minutes FROM location_travel_times
      WHERE tenant_id = $1 AND from_location_id = $2 AND to_location_id = $3
        ${vehicleCondition}
      ORDER BY (vehicle_type IS NULL) ASC, updated_at DESC
      LIMIT 1`,
    params
  );
  return row?.minutes ?? (await estimateTravelMinutes(tenantId, fromLocationId, toLocationId, vehicleType));
}

/** Minutes since midnight for an HH:mm[:ss] time, null if missing. */
function t2m(value: string | null): number | null {
  if (!value) return null;
  const [h, m] = String(value).split(':').map((n) => parseInt(n, 10));
  if (!Number.isFinite(h)) return null;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

/** Check if [aStart, aEnd] overlaps [bStart - travelFromAtoB, bEnd] where the
 * travel buffer is the time to get from leg A's destination to leg B's origin.
 * Returns true when the two legs cannot be served by the same driver/bus. */
export function conflictsWithTravel(
  aStart: string | null,
  aEnd: string | null,
  aDestLocId: string | null,
  bStart: string | null,
  bEnd: string | null,
  bOriginLocId: string | null,
  travelMinutes: number | null
): boolean {
  const aS = t2m(aStart);
  const aE = t2m(aEnd);
  const bS = t2m(bStart);
  if (aS === null || bS === null) return true; // unknown times → conservative conflict

  // If no travel time configured, fall back to plain overlap.
  if (travelMinutes === null) {
    const aEndM = aE ?? aS + 120;
    const bEndM = (t2m(bEnd) ?? bS + 120);
    return aS < bEndM && bS < aEndM;
  }

  // A ends at aEnd; driver needs travelMinutes to reach B's origin.
  // Conflict if A's effective end (after travel) is after B's start.
  const aEffectiveEnd = (aE ?? aS + 120) + travelMinutes;
  return aS < (t2m(bEnd) ?? bS + 120) && bS < aEffectiveEnd;
}

interface DrivingRestWindow {
  id?: string;
  leg_id?: string;
  leg_code?: string | null;
  departure_time: string | null;
  arrival_time: string | null;
}

function drivingMinutes(window: DrivingRestWindow): number {
  const start = t2m(window.departure_time);
  if (start === null) return 0;
  let end = t2m(window.arrival_time) ?? start;
  if (end < start) end += 24 * 60;
  return Math.max(0, end - start);
}

/** Evaluate the candidate together with the driver's existing duties. */
export function evaluateDrivingRestCandidate(
  candidate: DrivingRestWindow,
  existing: DrivingRestWindow[],
  limits: { maxDrivingHoursPerDay: number; minRestHours: number },
): string[] {
  const candidateId = candidate.id ?? candidate.leg_id ?? 'candidate';
  const windows = [...existing, { ...candidate, id: candidateId }]
    .sort((a, b) => (t2m(a.departure_time) ?? 86400) - (t2m(b.departure_time) ?? 86400));
  const violations: string[] = [];
  const totalMinutes = windows.reduce((sum, window) => sum + drivingMinutes(window), 0);
  const totalHours = totalMinutes / 60;
  if (totalHours > limits.maxDrivingHoursPerDay) {
    violations.push(
      `total driving ${totalHours.toFixed(1)}h exceeds the ${limits.maxDrivingHoursPerDay}h daily limit`,
    );
  }

  for (let index = 0; index < windows.length - 1; index += 1) {
    const previous = windows[index];
    const next = windows[index + 1];
    const previousId = previous.id ?? previous.leg_id;
    const nextId = next.id ?? next.leg_id;
    if (previousId !== candidateId && nextId !== candidateId) continue;
    const previousEnd = t2m(previous.arrival_time);
    const nextStart = t2m(next.departure_time);
    if (previousEnd === null || nextStart === null) continue;
    const restMinutes = nextStart - previousEnd;
    if (restMinutes < limits.minRestHours * 60) {
      const code = next.leg_code ?? previous.leg_code ?? candidate.leg_code ?? candidateId;
      violations.push(
        `rest before ${code} is ${Math.max(0, Math.round(restMinutes))} min, below the ${limits.minRestHours}h minimum`,
      );
    }
  }
  return violations;
}

export function assertDrivingRestPolicy(
  settings: { drivingRestOverridePolicy?: 'block' | 'allow_with_reason' },
  violations: string[],
  overrideReason?: string,
) {
  if (violations.length === 0) return;
  const policy = settings.drivingRestOverridePolicy ?? 'allow_with_reason';
  const detail = violations.join('; ');
  if (policy === 'block') {
    throw new ConflictError(`Driving/rest limits block this assignment: ${detail}`);
  }
  if (!overrideReason?.trim()) {
    throw new ConflictError(`Driving/rest limits exceeded: ${detail} — provide a written override reason`);
  }
}

interface DriverCheckData {
  drivers: any[];
  leaves: any[];
  legConflicts: any[];
  tripConflicts: any[];
  duplicates: any[];
}

/**
 * B10: load every driver check for a leg in one parallel batch. Each check used
 * to run its own query per slot; on a remote database that made an assignment
 * take ~12 s. All reads are independent, so they share one round-trip latency.
 */
async function loadDriverCheckData(
  tenantId: string,
  leg: LegRow,
  driverIds: string[],
  excludeAssignmentId?: string,
  ignoreLegOwnRows?: boolean,
): Promise<DriverCheckData> {
  const uniqueIds = Array.from(new Set(driverIds));
  const [drivers, leaves, legConflicts, tripConflicts, duplicates] = await Promise.all([
    query<any>(
      `SELECT u.id, u.name, d.id AS driver_id, d.license_expiry, d.medical_fitness_expiry,
              d.status AS driver_status, d.deleted_at AS driver_deleted_at,
              EXISTS (
                SELECT 1 FROM user_roles ur
                JOIN roles r ON r.id = ur.role_id
                WHERE ur.user_id = u.id AND r.name = 'driver'
              ) AS has_driver_role
         FROM users u
         LEFT JOIN drivers d ON d.user_id = u.id AND d.tenant_id = u.tenant_id
        WHERE u.id = ANY($1::uuid[]) AND u.tenant_id = $2 AND u.is_active = true`,
      [uniqueIds, tenantId],
    ),
    // Approved leaves covering the leg date, keyed by user id for the check.
    query<any>(
      `SELECT d.user_id, l.driver_id, l.leave_type, l.start_date, l.end_date
         FROM driver_leaves l
         JOIN drivers d ON d.id = l.driver_id
        WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
          AND l.start_date <= $2 AND l.end_date >= $2
          AND d.user_id = ANY($3::uuid[])`,
      [tenantId, leg.leg_date, uniqueIds],
    ),
    // Same-day leg assignments: used for the busy check and the travel-time
    // conflict check. trip_deleted_at preserves the old travel-check filter.
    query<any>(
      `SELECT a.driver_id, a.second_driver_id, tl.id, tl.leg_code, tl.origin, tl.destination,
              tl.departure_time, tl.arrival_time,
              tl.origin_location_id, tl.destination_location_id, tl.leg_date,
              t.trip_number, t.trip_title, t.deleted_at AS trip_deleted_at,
              b.vehicle_type
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id
         LEFT JOIN buses b ON b.id = a.bus_id
        WHERE (a.driver_id = ANY($1::uuid[]) OR a.second_driver_id = ANY($1::uuid[]))
          AND tl.tenant_id = $2
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND tl.leg_date = $3
          AND tl.status NOT IN ('completed', 'cancelled')
          AND tl.id <> $4`,
      [uniqueIds, tenantId, leg.leg_date, leg.id],
    ),
    // Legacy trip-level driver assignments on the same date.
    query<any>(
      `SELECT t.driver_id, t.id AS trip_id, t.trip_number, t.scheduled_start_time,
              t.scheduled_end_time, r.origin, r.destination
         FROM trips t
         LEFT JOIN routes r ON r.id = t.route_id
        WHERE t.tenant_id = $1 AND t.driver_id = ANY($2::uuid[])
          AND t.scheduled_date = $3 AND t.status NOT IN ('completed', 'cancelled')
          AND ($4::uuid IS NULL OR t.id <> (SELECT trip_id FROM trip_legs WHERE id = $4))`,
      [tenantId, uniqueIds, leg.leg_date, leg.id],
    ),
    query<any>(
      `SELECT a.driver_id, a.second_driver_id, a.id, b.plate_number
         FROM trip_leg_assignments a
         LEFT JOIN buses b ON b.id = a.bus_id
        WHERE a.trip_leg_id = $1
          AND (a.driver_id = ANY($2::uuid[]) OR a.second_driver_id = ANY($2::uuid[]))
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND ($3::uuid IS NULL OR a.id <> $3)
          AND ($4::boolean IS NOT TRUE OR a.partner_vehicle_id IS NOT NULL)`,
      [leg.id, uniqueIds, excludeAssignmentId || null, Boolean(ignoreLegOwnRows)],
    ),
  ]);

  return {
    drivers: drivers || [],
    leaves: leaves || [],
    legConflicts: legConflicts || [],
    tripConflicts: tripConflicts || [],
    duplicates: duplicates || [],
  };
}

type TravelResolver = (from: string | null, to: string | null, vehicleType?: string | null) => number | null;

function travelKey(from: string | null | undefined, to: string | null | undefined, vehicleType: string | null | undefined) {
  return `${from || ''}|${to || ''}|${vehicleType || ''}`;
}

/**
 * B10: collect every travel-time pair the assignment needs and resolve them in
 * one batch query. Pairs are deduplicated, so two slots or several conflicting
 * legs do not repeat the same lookup.
 */
async function buildTravelResolver(
  tenantId: string,
  leg: LegRow,
  driverRows: any[],
  busRows: any[] = [],
): Promise<TravelResolver> {
  const requests: Array<{ fromLocationId: string | null; toLocationId: string | null; vehicleType: string | null }> = [];
  const index = new Map<string, number>();
  const add = (from: string | null, to: string | null, vehicleType: string | null | undefined) => {
    const key = travelKey(from, to, vehicleType);
    if (!index.has(key)) {
      index.set(key, requests.length);
      requests.push({ fromLocationId: from, toLocationId: to, vehicleType: vehicleType ?? null });
    }
  };

  for (const row of driverRows) {
    // Old travel-time check joined trips with deleted_at IS NULL.
    if (!row.trip_deleted_at) {
      add(
        row.destination_location_id ?? null,
        leg.origin_location_id ?? null,
        row.vehicle_type || leg.vehicle_type || null,
      );
    }
  }
  for (const row of busRows) {
    add(
      row.destination_location_id ?? null,
      leg.origin_location_id ?? null,
      row.vehicle_type || null,
    );
  }

  if (requests.length === 0) return () => null;
  const times = await getTravelTimesBatch(tenantId, requests);
  return (from, to, vehicleType) => {
    const idx = index.get(travelKey(from, to, vehicleType));
    return idx === undefined ? null : times[idx];
  };
}

/** Apply the old per-slot checks from the prefetched batch. */
function assertDriversAssignableFromData(
  leg: LegRow,
  driverIds: string[],
  data: DriverCheckData,
  settings: { maxDrivingHoursPerDay: number; minRestHours: number; drivingRestOverridePolicy?: 'block' | 'allow_with_reason' },
  travel: TravelResolver,
  overrideReason?: string,
  roleLabel: 'Driver' | 'Second driver' = 'Driver',
) {
  const isOnAssignment = (row: any, id: string) => row.driver_id === id || row.second_driver_id === id;
  // B36 consistency: expiry is judged against the leg's own date, matching the
  // dispatch board and the driver turn-order list for that day.
  const legDateRaw: any = leg.leg_date;
  const legDate = legDateRaw
    ? (legDateRaw instanceof Date ? legDateRaw.toISOString().slice(0, 10) : String(legDateRaw).slice(0, 10))
    : null;
  for (const driverId of driverIds) {
    const driver = data.drivers.find((d) => d.id === driverId);
    if (!driver) throw new NotFoundError(roleLabel === 'Driver' ? 'Driver not found' : `${roleLabel} not found`);

    if (roleLabel === 'Second driver' && !driver.has_driver_role) {
      throw new ConflictError(`Second driver ${driver.name} is not an active driver`);
    }

    if (driver.driver_status && driver.driver_status !== 'active') {
      throw new ConflictError(`${roleLabel} ${driver.name} cannot be assigned — driver is not active (${driver.driver_status})`);
    }
    if (driver.driver_deleted_at) {
      throw new ConflictError(`${roleLabel} ${driver.name} cannot be assigned — driver is not active (deleted)`);
    }

    const driverMedical = medicalFitnessStatus(
      driver.medical_fitness_expiry ? String(driver.medical_fitness_expiry).slice(0, 10) : null,
      legDate,
    );
    if (driverMedical.status === 'expired') {
      throw new ConflictError(`${roleLabel} ${driver.name} cannot be assigned — ${driverMedical.label}`);
    }

    // getDriverAvailability only lists users with the driver role; keep the
    // same gate so a non-driver user is not checked against driver data.
    if (driver.has_driver_role) {
      const leave = data.leaves.find((l) => l.user_id === driverId);
      if (leave) {
        throw new ConflictError(
          `${roleLabel} ${driver.name} is on leave: Approved ${leave.leave_type} leave (${leave.start_date} → ${leave.end_date})`,
        );
      }

      const legConflict = data.legConflicts.find(
        (c) =>
          isOnAssignment(c, driverId) &&
          intervalsOverlap(
            leg.departure_time || undefined,
            leg.arrival_time || undefined,
            c.departure_time,
            c.arrival_time,
          ),
      );
      if (legConflict) {
        const conflictingLeg =
          `${legConflict.trip_number || 'Trip'} · ${legConflict.leg_code || 'Leg'} — ` +
          `${legConflict.origin} → ${legConflict.destination}`;
        throw new ConflictError(`${roleLabel} ${driver.name} is already assigned: ${conflictingLeg}`);
      }

      const tripConflict = data.tripConflicts.find(
        (c) =>
          c.driver_id === driverId &&
          intervalsOverlap(
            leg.departure_time || undefined,
            leg.arrival_time || undefined,
            c.scheduled_start_time,
            c.scheduled_end_time,
          ),
      );
      if (tripConflict) {
        const conflictingLeg =
          `${tripConflict.trip_number || 'Trip'} — ${tripConflict.origin || 'Trip'} → ${tripConflict.destination || ''}`.trim();
        throw new ConflictError(`${roleLabel} ${driver.name} is already assigned: ${conflictingLeg}`);
      }

      const license = licenseStatus(driver.license_expiry, legDate);
      if (license.status === 'expired') {
        throw new ConflictError(`${roleLabel} ${driver.name} cannot be assigned — ${license.label}`);
      }
    }

    const duplicate = data.duplicates.find((d) => isOnAssignment(d, driverId));
    if (duplicate) {
      throw new ConflictError(
        roleLabel === 'Driver'
          ? `Driver is already assigned to bus ${duplicate.plate_number} on this leg`
          : `Second driver ${driver.name} is already assigned to bus ${duplicate.plate_number} on this leg`,
      );
    }

    const existingAssignments = data.legConflicts.filter(
      (c) => isOnAssignment(c, driverId) && !c.trip_deleted_at,
    );
    for (const other of existingAssignments) {
      const travelMinutes = travel(
        other.destination_location_id ?? null,
        leg.origin_location_id ?? null,
        other.vehicle_type || leg.vehicle_type || null,
      );
      if (
        conflictsWithTravel(
          other.departure_time,
          other.arrival_time,
          other.destination_location_id,
          leg.departure_time,
          leg.arrival_time,
          leg.origin_location_id,
          travelMinutes,
        )
      ) {
        throw new ConflictError(
          `${roleLabel} is already on leg ${other.trip_number} (${other.trip_title}) ` +
          `which ends too close to this leg's pickup (${travelMinutes ?? 0} min travel from its destination).`,
        );
      }
    }

    // Old existingAssignments did not select leg_code; omit it so the rest
    // violation message keeps the same fallback text.
    const restExisting = existingAssignments.map(({ leg_code, ...rest }) => rest);
    const restViolations = evaluateDrivingRestCandidate(leg, restExisting, settings);
    assertDrivingRestPolicy(settings, restViolations, overrideReason);
  }
}

async function assertDriverAssignable(
  tenantId: string,
  leg: LegRow,
  driverId: string,
  excludeAssignmentId?: string,
  drivingRestOverrideReason?: string,
  roleLabel: 'Driver' | 'Second driver' = 'Driver',
  ignoreLegOwnRows?: boolean,
) {
  const [data, settings] = await Promise.all([
    loadDriverCheckData(tenantId, leg, [driverId], excludeAssignmentId, ignoreLegOwnRows),
    getTripSettings(tenantId),
  ]);
  const travel = await buildTravelResolver(tenantId, leg, data.legConflicts);
  assertDriversAssignableFromData(
    leg,
    [driverId],
    data,
    settings,
    travel,
    drivingRestOverrideReason,
    roleLabel,
  );
  return data.drivers.find((d) => d.id === driverId) || null;
}

const BUS_BLOCKED_LABEL: Record<string, string> = {
  in_maintenance: 'in maintenance',
  out_of_service: 'out of service',
  document_expired: 'documents expired',
};

/** Same status precedence as getBusAvailability, without the busy check. */
function blockedBusStatus(
  busStatus: string | null | undefined,
  readinessStatus: string | null | undefined,
  hasExpiredDocs: boolean,
  inMaintenance: boolean,
): 'available' | 'in_maintenance' | 'out_of_service' | 'document_expired' | 'retired' {
  if (busStatus === 'retired') return 'retired';
  if (busStatus === 'maintenance') return 'in_maintenance';
  if (busStatus === 'out_of_service' || busStatus === 'sold') return 'out_of_service';
  if (readinessStatus === 'out_of_service') return 'out_of_service';
  if (readinessStatus === 'in_maintenance' || inMaintenance) return 'in_maintenance';
  if (hasExpiredDocs) return 'document_expired';
  return 'available';
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function syncTripRollup(tenantId: string, tripId: string) {  // trips.bus_id / driver_id are read by legacy reports and services. They are a
  // derived rollup of the first leg assignment — never the source of truth.
  // B10: one UPDATE (LATERAL picks the first assignment, NULL clears stale
  // values) instead of two sequential round-trips.
  await query(
    `UPDATE trips t
        SET bus_id = sub.bus_id,
            driver_id = sub.driver_id,
            updated_at = NOW()
       FROM (SELECT $1::uuid AS trip_id) target
       LEFT JOIN LATERAL (
         SELECT a.bus_id, a.driver_id
           FROM trip_leg_assignments a
           JOIN trip_legs l ON l.id = a.trip_leg_id
          WHERE l.trip_id = target.trip_id AND l.tenant_id = $2
            AND a.bus_id IS NOT NULL
            AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          ORDER BY l.leg_no, a.created_at
          LIMIT 1
       ) sub ON true
      WHERE t.id = target.trip_id
        AND t.tenant_id = $2
        AND (t.bus_id IS DISTINCT FROM sub.bus_id OR t.driver_id IS DISTINCT FROM sub.driver_id)`,
    [tripId, tenantId],
  );
}

/**
 * Keep the leg status in step with its assignments: a fully assigned leg is
 * `assigned`, and losing an assignment sends it back to `scheduled`.
 */
export async function syncLegAssignmentStatus(
  tenantId: string,
  legId: string,
  actor?: StatusActor
) {
  const leg = await getLegRow(tenantId, legId);
  const assignments = (leg.assignment_json || []).map(mapAssignment);
  const complete = isFullyAssigned(
    assignments,
    leg.required_vehicle_count ?? leg.trip_vehicles_required ?? 1
  );

  let next: string | null = null;
  if (leg.status === 'scheduled' && complete) next = 'assigned';
  else if (leg.status === 'assigned' && !complete) next = 'scheduled';

  if (next) {
    await query(
      `UPDATE trip_legs SET status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [next, legId, tenantId]
    );
    if (actor) {
      await createAuditLog({
        tenantId,
        actorId: actor.userId,
        action: `leg.${next}`,
        resource: 'trip_leg',
        resourceId: legId,
        oldValue: { status: leg.status },
        newValue: { status: next, reason: 'assignment_changed' },
        ipAddress: null,
        userAgent: null,
      });
    }
  }

  await recalcTripOpsStatus(tenantId, leg.trip_id);
}

export async function addLegAssignment(
  tenantId: string,
  legId: string,
  input: LegAssignmentInput,
  actor?: StatusActor
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot assign vehicles to a ${leg.trip_status} trip`);
  }

  const bus = await queryOne<any>(
    'SELECT id, plate_number, vehicle_type, status FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
    [input.busId, tenantId],
  );
  if (!bus) throw new NotFoundError('Bus not found or inactive');

  // Reject buses in maintenance, out of service, or with expired documents
  if (bus.status !== 'active') {
    throw new ConflictError(`Bus ${bus.plate_number} cannot be assigned — ${bus.status}`);
  }

  // Reject past-dated legs
  if (leg.leg_date < todayIso()) {
    throw new ConflictError(`This leg is dated ${leg.leg_date}, which is already past.`);
  }

  // Check if adding another vehicle would exceed vehicles_required
  const currentAssignments = (leg.assignment_json || []);
  const reqs = legVehicleRequirements(leg);
  if (reqs.length > 0) {
    // D15: mixed requirements — type must be required and under its count.
    assertVehicleRequirementAllowsOne(reqs, assignmentVehicleTypes(currentAssignments), bus.vehicle_type);
  } else if (currentAssignments.length >= (leg.trip_vehicles_required || 1)) {
    throw new ConflictError(`This leg already has ${currentAssignments.length} of ${leg.trip_vehicles_required} vehicle(s) assigned`);
  }

  const duplicate = await queryOne<any>(
    `SELECT id FROM trip_leg_assignments
      WHERE trip_leg_id = $1 AND bus_id = $2
        AND COALESCE(approval_status, 'approved') NOT IN ('rejected', 'withdrawn')`,
    [legId, input.busId],
  );
  if (duplicate) throw new ConflictError(`Bus ${bus.plate_number} is already assigned to this leg`);

  let primaryDriver: any = null;
  if (input.driverId) {
    primaryDriver = await assertDriverAssignable(tenantId, leg, input.driverId, undefined, input.overrideReason ?? undefined);
  }
  if (input.secondDriverId && input.secondDriverId === input.driverId) {
    throw new ValidationError([{
      field: 'secondDriverId',
      message: 'The second driver must be a different person from the primary driver',
    }]);
  }
  let secondDriver: any = null;
  if (input.secondDriverId) {
    secondDriver = await assertDriverAssignable(
      tenantId, leg, input.secondDriverId, undefined, input.overrideReason ?? undefined, 'Second driver',
    );
  }

  const tripSettings = await getTripSettings(tenantId);
  const approvalRequired = Boolean(tripSettings.assignmentApprovalRequired);
  const changeReason = input.changeReason?.trim() || null;
  const hadActiveBefore = currentAssignments.some((a: any) => {
    const st = a?.approvalStatus ?? a?.approval_status ?? 'approved';
    return st !== 'rejected' && st !== 'withdrawn';
  });
  const assignmentId = uuid();
  const approvalStatus = approvalRequired ? 'proposed' : 'approved';
  if (approvalRequired) {
    await query(
      `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, second_driver_id, notes, change_reason, approval_status, proposed_by, proposed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'proposed', $9, NOW())`,
      [assignmentId, tenantId, legId, input.busId, input.driverId || null, input.secondDriverId || null, input.notes || null, changeReason, actor?.userId ?? null],
    );
  } else {
    await query(
      `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, second_driver_id, notes, change_reason, approval_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'approved')`,
      [assignmentId, tenantId, legId, input.busId, input.driverId || null, input.secondDriverId || null, input.notes || null, changeReason],
    );
  }
  // D27: any assignment write invalidates a previous receipt on this leg.
  await query(
    `UPDATE trip_leg_assignments
        SET driver_received_at = NULL, second_driver_received_at = NULL
      WHERE trip_leg_id = $1 AND tenant_id = $2
        AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
    [legId, tenantId],
  );

  // D18: record the lifecycle event (assigned or proposed).
  await recordAssignmentHistory({
    tenantId,
    legId,
    assignmentId,
    action: approvalRequired ? 'proposed' : 'assigned',
    busId: input.busId,
    driverId: input.driverId || null,
    secondDriverId: input.secondDriverId || null,
    reason: changeReason,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: leg.leg_code,
      legDate: String(leg.leg_date || '').slice(0, 10),
      departureTime: leg.departure_time,
      origin: leg.origin,
      destination: leg.destination,
      approvalStatus,
      busPlate: bus.plate_number,
      driverId: input.driverId || null,
      driverName: primaryDriver?.name ?? null,
      secondDriverId: input.secondDriverId || null,
      secondDriverName: secondDriver?.name ?? null,
    },
  });

  // D21: record skipped higher-turn drivers for the chosen primary driver.
  if (input.driverId) {
    await autoRecordTurnSkips(tenantId, legId, [input.driverId], actor?.userId ?? null, input.turnSkipReason);
  }

  await syncTripRollup(tenantId, leg.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actor);

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_added',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: null,
      newValue: { assignmentId, busId: input.busId, driverId: input.driverId || null, secondDriverId: input.secondDriverId || null },
      ipAddress: null,
      userAgent: null,
    });
  }

  const updated = await getLegById(tenantId, legId);
  // D23: only approved rows trigger the automatic assignment message.
  if (!approvalRequired) {
    await notifyLegDocumentEvents(
      tenantId,
      [{ legId, eventType: hadActiveBefore ? 'assignment_changed' : 'assignment_approved' }],
      actor?.userId ?? null,
    );
  }
  return { leg: updated, warnings: updated.warnings };
}

/**
 * Bulk slot assignment: replaces all assignments on a leg in one transaction.
 * Every slot = one bus + one driver. Save is rejected unless every slot is
 * filled, unless an overrideReason is provided (audited).
 */
export async function assignLegSlots(
  tenantId: string,
  legId: string,
  input: BulkLegAssignmentInput,
  actor?: StatusActor,
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot assign vehicles to a ${leg.trip_status} trip`);
  }

  // B30: partner (rented) vehicle rows live on the same leg with bus_id and
  // driver_id NULL. They are preserved on save, so count them as filled
  // vehicles and include their seats in the combined capacity.
  const partnerAssignments = (leg.assignment_json || [])
    .map(mapAssignment)
    .filter((a) => a.isPartner);
  const partnerAssignmentTypes = partnerAssignments.map((a) => a.vehicleType);
  const partnerCapacity = partnerAssignments.reduce(
    (sum, a) => sum + Number(a.capacitySeated || 0),
    0,
  );
  const totalVehicles = input.slots.length + partnerAssignments.length;
  const reqs = legVehicleRequirements(leg);
  const allowPartial = input.allowPartial === true;
  // Review fix: allowPartial is only for additive partial fills. An empty
  // slots array is a deliberate clear and must go through the normal rules
  // (which require a changeReason and send assignment_changed).
  if (allowPartial && input.slots.length === 0) {
    throw new ValidationError([{
      field: 'slots',
      message: 'allowPartial cannot be used with an empty slots list',
    }]);
  }

  // D18: replacing an existing active own-fleet assignment (bus, driver or
  // second driver) requires a reason. First assignments need no reason.
  const priorOwn = (leg.assignment_json || [])
    .map(mapAssignment)
    .filter((a) => {
      const status = a.approvalStatus ?? 'approved';
      return !a.isPartner && status !== 'rejected' && status !== 'withdrawn';
    });
  const changeReason = input.changeReason?.trim() || null;
  const secondOf = (slot: any) => (slot.secondDriverId ? String(slot.secondDriverId) : null);
  const sameAsPrior = priorOwn.length === input.slots.length
    && input.slots.every((slot: any) => {
      const old = priorOwn.find((o) => o.busId === slot.busId);
      return !!old
        && (old.driverId || null) === (slot.driverId || null)
        && (old.secondDriverId || null) === secondOf(slot);
    });
  // B34: adding a new slot to a partial assignment while preserving every
  // existing bus/driver row is additive — no replacement reason is required.
  const priorPreserved = priorOwn.length > 0 && priorOwn.every((old) =>
    input.slots.some((slot: any) =>
      slot.busId === old.busId
      && (old.driverId || null) === (slot.driverId || null)
      && (old.secondDriverId || null) === secondOf(slot)));
  if (priorOwn.length > 0 && !sameAsPrior && !priorPreserved && !changeReason) {
    throw new ValidationError([{
      field: 'changeReason',
      message: 'A reason is required to replace a bus or driver',
    }]);
  }

  const required = Number(leg.required_vehicle_count ?? leg.trip_vehicles_required ?? 1);
  if (reqs.length === 0 && totalVehicles < required && !input.overrideReason && !allowPartial) {
    throw new ConflictError(
      `${totalVehicles} of ${required} slots filled — assign every required vehicle or provide an override reason`,
    );
  }

  // Collect all bus and driver IDs up front for validation.
  const busIds = input.slots.map((s: { busId: string }) => s.busId);
  const driverIds = input.slots.map((s: { driverId: string }) => s.driverId);
  const secondDriverIds = input.slots
    .map((s: { secondDriverId?: string | null }) => s.secondDriverId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  // No duplicate buses across slots.
  const uniqueBuses = new Set(busIds);
  if (uniqueBuses.size !== busIds.length) {
    throw new ConflictError('The same bus cannot be assigned to two slots on one leg');
  }

  // D20: the second driver on a slot must differ from its primary driver.
  for (const slot of input.slots) {
    if (slot.secondDriverId && slot.secondDriverId === slot.driverId) {
      throw new ValidationError([{
        field: 'secondDriverId',
        message: 'The second driver must be a different person from the primary driver',
      }]);
    }
  }

  // No duplicate drivers across slots (primary or second driver).
  const allSlotDriverIds = [...driverIds, ...secondDriverIds];
  const uniqueDrivers = new Set(allSlotDriverIds);
  if (uniqueDrivers.size !== allSlotDriverIds.length) {
    throw new ConflictError('The same driver cannot be assigned to two slots on one leg');
  }

  // B10: every pre-write read is independent, so the whole validation costs one
  // database round-trip instead of a query per slot and per check. The bus
  // query also carries the readiness/document/maintenance flags that used to be
  // five separate getBusAvailability queries.
  const [buses, tripSettings, driverData, otherLegs] = await Promise.all([
    query<any>(
      `SELECT id, plate_number, capacity_seated, vehicle_type, status,
              (SELECT r.status FROM bus_readiness r
                WHERE r.bus_id = buses.id AND r.tenant_id = buses.tenant_id
                ORDER BY r.checked_at DESC LIMIT 1) AS readiness_status,
              EXISTS (SELECT 1 FROM bus_documents d
                       WHERE d.bus_id = buses.id AND d.expiry_date < $3 AND d.status = 'approved') AS has_expired_docs,
              EXISTS (SELECT 1 FROM maintenance_tasks m
                       WHERE m.bus_id = buses.id AND m.tenant_id = buses.tenant_id
                         AND m.status IN ('scheduled', 'in_progress') AND m.deleted_at IS NULL) AS in_maintenance
         FROM buses WHERE id = ANY($1) AND tenant_id = $2 AND is_active = true`,
      [busIds, tenantId, todayIso()],
    ),
    getTripSettings(tenantId),
    loadDriverCheckData(tenantId, leg, allSlotDriverIds, undefined, true),
    query<any>(
      `SELECT a.bus_id, b.plate_number, b.vehicle_type, tl.id AS leg_id, tl.leg_code, tl.leg_date,
              tl.departure_time, tl.arrival_time,
              tl.origin_location_id, tl.destination_location_id
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN buses b ON b.id = a.bus_id
        WHERE a.bus_id = ANY($1)
          AND a.trip_leg_id <> $2
          AND tl.tenant_id = $3
          AND tl.leg_date = $4
          AND tl.status NOT IN ('completed', 'cancelled')`,
      [busIds, legId, tenantId, leg.leg_date],
    ),
  ]);

  // All buses must exist and be active.
  if (buses.length !== busIds.length) {
    throw new NotFoundError('One or more buses not found or inactive');
  }

  // Buses in maintenance, out of service or with expired documents are refused.
  for (const bus of buses) {
    const status = blockedBusStatus(
      bus.status,
      bus.readiness_status,
      Boolean(bus.has_expired_docs),
      Boolean(bus.in_maintenance),
    );
    if (status !== 'available') {
      throw new ConflictError(
        `Bus ${bus.plate_number} cannot be assigned — ${BUS_BLOCKED_LABEL[status] || status}`,
      );
    }
  }

  // D15: explicit mixed vehicle requirements must match exactly (own + partner).
  // B34: with allowPartial, an incomplete fill is validated as a valid subset
  // (every vehicle required, no type over its count); complete fills still
  // require the exact multiset.
  if (reqs.length > 0) {
    const actualReqTypes = [
      ...buses.map((b: any) => b.vehicle_type),
      ...partnerAssignmentTypes,
    ];
    const requiredForReqs = reqs.reduce((sum, r) => sum + r.count, 0);
    if (allowPartial && totalVehicles < requiredForReqs) {
      assertVehicleRequirementSubset(reqs, actualReqTypes);
    } else {
      assertVehicleRequirementMultiset(reqs, actualReqTypes);
    }
  }

  // More vehicles than the leg needs are refused unless an override reason is given.
  if (reqs.length === 0 && totalVehicles > required && !input.overrideReason) {
    throw new ConflictError(
      `This leg needs ${required} vehicle(s) but ${totalVehicles} were selected — remove the extra slot or provide an override reason`,
    );
  }
  if (leg.leg_date < todayIso() && !input.overrideReason) {
    throw new ConflictError(
      `This leg is dated ${leg.leg_date}, which is already past — provide an override reason to assign it anyway`,
    );
  }

  // Capacity rule: total seated capacity (own buses + preserved partner
  // vehicles) must cover pax_planned, unless an override reason is provided
  // (stored per slot and audited).
  const paxPlanned = Number(leg.pax_planned ?? leg.no_of_pax ?? 0);
  const totalCapacity =
    buses.reduce((s: number, b: any) => s + Number(b.capacity_seated || 0), 0) +
    partnerCapacity;
  const requiredTotal =
    reqs.length > 0 ? Math.max(required, reqs.reduce((sum, r) => sum + r.count, 0)) : required;
  const partialShortfall = allowPartial && totalVehicles < requiredTotal;
  if (paxPlanned > 0 && totalCapacity < paxPlanned && !partialShortfall) {
    const hasOverride = input.slots.some((s) => s.capacityOverrideReason) || !!input.overrideReason;
    if (!hasOverride) {
      throw new ConflictError(
        `Seats below pax by ${paxPlanned - totalCapacity} — provide a capacity override reason or assign a larger bus`,
      );
    }
  }

  // One batched travel-time lookup covers every driver and bus conflict check.
  const travel = await buildTravelResolver(tenantId, leg, driverData.legConflicts, otherLegs);

  // All drivers must be assignable (active, not on leave, not busy, license valid).
  assertDriversAssignableFromData(
    leg,
    driverIds,
    driverData,
    tripSettings,
    travel,
    input.overrideReason,
  );

  // D20: second drivers are checked exactly like the first driver.
  for (const secondId of secondDriverIds) {
    const second = driverData.drivers.find((d: any) => d.id === secondId);
    if (!second || !second.has_driver_role) {
      throw new ValidationError([{
        field: 'secondDriverId',
        message: 'Second driver must be an active driver in this company',
      }]);
    }
  }
  if (secondDriverIds.length > 0) {
    assertDriversAssignableFromData(
      leg,
      secondDriverIds,
      driverData,
      tripSettings,
      travel,
      input.overrideReason,
      'Second driver',
    );
  }

  // Check bus conflicts against other legs in the time window (travel-time aware).
  for (const other of otherLegs) {
    const slotBus = input.slots.find((s) => s.busId === other.bus_id);
    if (!slotBus) continue;
    const travelMinutes = travel(
      other.destination_location_id ?? null,
      leg.origin_location_id ?? null,
      other.vehicle_type || null,
    );
    const aS = t2m(other.departure_time);
    const aE = t2m(other.arrival_time) ?? (aS ?? 0) + 120;
    const bS = t2m(leg.departure_time);
    const bE = t2m(leg.arrival_time) ?? (bS ?? 0) + 120;
    const travelM = travelMinutes ?? 0;
    if (aS !== null && bS !== null && bS < aE + travelM && aS < bE) {
      throw new ConflictError(
        `Bus ${other.plate_number} is already on leg ${other.leg_code} ` +
        `which ends too close to this leg's pickup (${travelMinutes ?? 0} min travel from its destination).`
      );
    }
  }

  // Replace the leg's own-fleet assignments in one statement. A DELETE CTE
  // followed by INSERT in the same statement hits the (trip_leg_id, bus_id)
  // unique index: data-modifying CTEs share one snapshot, so the insert cannot
  // see rows the delete removed. Upsert the requested buses and delete the rest
  // in a single round-trip instead. B30: partner rows (partner_vehicle_id set,
  // bus_id NULL) are preserved — only non-partner rows not in the new set are
  // removed.
  const slotAssignmentIds: string[] = [];
  const approvalRequired = Boolean((tripSettings as any)?.assignmentApprovalRequired);

  await transaction(async (client) => {
    if (input.slots.length === 0) {
      // B30: no own-fleet slots submitted (e.g. every own-fleet bus was removed
      // and the leg is covered by partner rows, or the leg is cleared) — drop
      // the leg's own-fleet rows and keep partner (rented) rows untouched.
      await client.query(
        `WITH deleted AS (
           DELETE FROM trip_leg_assignments
            WHERE trip_leg_id = $1 AND tenant_id = $2 AND partner_vehicle_id IS NULL
           RETURNING id
         )
         UPDATE trip_leg_assignments
            SET driver_received_at = NULL, second_driver_received_at = NULL
          WHERE trip_leg_id = $1 AND tenant_id = $2
            AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
        [legId, tenantId],
      );
      return;
    }
    const values: any[] = [legId, tenantId, busIds];
    const rows: string[] = [];
    for (const slot of input.slots) {
      const assignmentId = uuid();
      slotAssignmentIds.push(assignmentId);
      const bus = buses.find((b: any) => b.id === slot.busId);
      const base = values.length;
      rows.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, ` +
        `$${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}` +
        `${approvalRequired ? `, 'proposed', $${base + 8}, $${base + 9}` : ''})`,
      );
      values.push(
        assignmentId, tenantId, legId, slot.busId, slot.driverId,
        secondOf(slot),
        bus?.capacity_seated ?? null,
        actor?.userId ?? null,
        new Date().toISOString(),
        null,
        slot.capacityOverrideReason ?? input.overrideReason ?? null,
        slot.notes || null,
        changeReason,
      );
    }
    const approvalColumns = approvalRequired
      ? 'approval_status, proposed_by, proposed_at'
      : '';
    const approvalStateUpdate = approvalRequired
      ? `approval_status = 'proposed',
           proposed_by = EXCLUDED.assigned_by,
           proposed_at = EXCLUDED.assigned_at,
           approved_by = NULL,
           approved_at = NULL,
           rejected_by = NULL,
           rejected_reason = NULL,
           driver_received_at = NULL,
           second_driver_received_at = NULL,`
      : `approval_status = 'approved',
           proposed_by = NULL,
           proposed_at = NULL,
           approved_by = NULL,
           approved_at = NULL,
           rejected_by = NULL,
           rejected_reason = NULL,
           driver_received_at = NULL,
           second_driver_received_at = NULL,`;
    await client.query(
      `WITH upserted AS (
         INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, second_driver_id, seats, assigned_by, assigned_at, notified_at, capacity_override_reason, notes, change_reason${approvalColumns ? `, ${approvalColumns}` : ''})
         VALUES ${rows.join(', ')}
         ON CONFLICT (trip_leg_id, bus_id) DO UPDATE SET
           driver_id = EXCLUDED.driver_id,
           second_driver_id = EXCLUDED.second_driver_id,
           seats = EXCLUDED.seats,
           assigned_by = EXCLUDED.assigned_by,
           assigned_at = EXCLUDED.assigned_at,
           notified_at = EXCLUDED.notified_at,
           capacity_override_reason = EXCLUDED.capacity_override_reason,
           notes = EXCLUDED.notes,
           change_reason = EXCLUDED.change_reason,
           ${approvalStateUpdate}
           partner_company_id = NULL,
           partner_vehicle_id = NULL,
           partner_driver_id = NULL,
           partner_cost = NULL,
           partner_currency = 'SAR',
           updated_at = NOW()
         RETURNING id
       ),
       receipt_reset AS (
         UPDATE trip_leg_assignments
            SET driver_received_at = NULL, second_driver_received_at = NULL
          WHERE trip_leg_id = $1 AND tenant_id = $2
            AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)
          RETURNING id
       )
       DELETE FROM trip_leg_assignments
        WHERE trip_leg_id = $1 AND tenant_id = $2
          AND partner_vehicle_id IS NULL
          AND (bus_id IS NULL OR NOT (bus_id = ANY($3::uuid[])))`,
      values,
    );
  });

  // D18: record one history row per changed/created own-fleet assignment.
  const driverNameOf = (id?: string | null) =>
    id ? (driverData.drivers.find((d: any) => d.id === id)?.name ?? null) : null;
  const busPlateOf = (id?: string | null) =>
    id ? (buses.find((b: any) => b.id === id)?.plate_number ?? null) : null;
  const priorSnapshot = (a: any) => ({
    busId: a.busId ?? null,
    busPlate: a.plateNumber ?? null,
    driverId: a.driverId ?? null,
    driverName: a.driverName ?? null,
    secondDriverId: a.secondDriverId ?? null,
    secondDriverName: a.secondDriverName ?? null,
  });
  const legSnapshotBase = {
    legCode: leg.leg_code,
    legDate: String(leg.leg_date || '').slice(0, 10),
    departureTime: leg.departure_time,
    origin: leg.origin,
    destination: leg.destination,
    approvalStatus: approvalRequired ? 'proposed' : 'approved',
  };
  if (input.slots.length === 0) {
    for (const old of priorOwn) {
      await recordAssignmentHistory({
        tenantId, legId, assignmentId: old.id, action: 'removed',
        busId: old.busId, driverId: old.driverId, secondDriverId: old.secondDriverId,
        reason: changeReason, actorId: actor?.userId ?? null,
        snapshot: { ...legSnapshotBase, old: priorSnapshot(old), new: null },
      });
    }
  } else {
    for (let i = 0; i < input.slots.length; i += 1) {
      const slot = input.slots[i] as any;
      const old = priorOwn.find((o) => o.busId === slot.busId) || null;
      const newSecond = secondOf(slot);
      const driverChanged = !old
        || (old.driverId || null) !== (slot.driverId || null)
        || (old.secondDriverId || null) !== newSecond;
      const replaced = priorOwn.length > 0 && driverChanged;
      const action = replaced ? 'replaced' : (approvalRequired ? 'proposed' : 'assigned');
      const oldValues = old
        ? priorSnapshot(old)
        : (priorOwn.length > 0 ? { ...priorSnapshot(priorOwn[0]), previous: priorOwn.map(priorSnapshot) } : null);
      const newValues = {
        busId: slot.busId,
        busPlate: busPlateOf(slot.busId),
        driverId: slot.driverId || null,
        driverName: driverNameOf(slot.driverId),
        secondDriverId: newSecond,
        secondDriverName: driverNameOf(newSecond),
      };
      await recordAssignmentHistory({
        tenantId,
        legId,
        assignmentId: slotAssignmentIds[i] ?? null,
        action,
        busId: slot.busId,
        driverId: slot.driverId || null,
        secondDriverId: newSecond,
        reason: changeReason,
        actorId: actor?.userId ?? null,
        snapshot: { ...legSnapshotBase, old: oldValues, new: newValues },
      });
    }
    const newBusIds = new Set(input.slots.map((s: any) => s.busId));
    for (const old of priorOwn) {
      if (old.busId && newBusIds.has(old.busId)) continue;
      await recordAssignmentHistory({
        tenantId, legId, assignmentId: old.id, action: 'removed',
        busId: old.busId, driverId: old.driverId, secondDriverId: old.secondDriverId,
        reason: changeReason, actorId: actor?.userId ?? null,
        snapshot: { ...legSnapshotBase, old: priorSnapshot(old), new: null },
      });
    }
  }

  // B10: never call pool-based status/roll-up helpers from inside the
  // lock-holding assignment transaction. They are safe now that it committed.
  // The fresh leg row and the trip rollup run together, then the remaining
  // independent writes (leg status, audits, trip status, notifications) run in
  // one parallel batch.
  const [, updatedRow] = await Promise.all([
    syncTripRollup(tenantId, leg.trip_id),
    getLegRow(tenantId, legId),
  ]);
  const complete = isFullyAssigned(
    (updatedRow.assignment_json || []).map(mapAssignment),
    updatedRow.required_vehicle_count ?? updatedRow.trip_vehicles_required ?? 1,
  );
  let next: string | null = null;
  if (updatedRow.status === 'scheduled' && complete) next = 'assigned';
  else if (updatedRow.status === 'assigned' && !complete) next = 'scheduled';
  const updated = mapLeg(next ? { ...updatedRow, status: next } : updatedRow);

  const postWrites: Array<Promise<unknown>> = [recalcTripOpsStatus(tenantId, leg.trip_id)];
  if (next) {
    postWrites.push(
      query(
        `UPDATE trip_legs SET status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
        [next, legId, tenantId],
      ),
    );
    if (actor) {
      postWrites.push(createAuditLog({
        tenantId,
        actorId: actor.userId,
        action: `leg.${next}`,
        resource: 'trip_leg',
        resourceId: legId,
        oldValue: { status: updatedRow.status },
        newValue: { status: next, reason: 'assignment_changed' },
        ipAddress: null,
        userAgent: null,
      }));
    }
  }
  if (actor) {
    postWrites.push(createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_slots',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: null,
      newValue: {
        slots: input.slots.map((s) => ({
          busId: s.busId,
          driverId: s.driverId,
          capacityOverrideReason: s.capacityOverrideReason ?? null,
        })),
        overrideReason: input.overrideReason || null,
      },
      ipAddress: null,
      userAgent: null,
    }));
  }

  // Notify each assigned driver (in-app + realtime). Never fails the assignment.
  // D17: when approval is required the row is 'proposed' and the driver is
  // notified only after a manager approves it.
  // B34: a partial (not fully assigned) leg stays silent until complete.
  if (complete) {
    for (const a of (updated.assignments || [])) {
      if (a.driverId && (a.approvalStatus ?? 'approved') === 'approved') {
        postWrites.push(createNotification({
          tenantId,
          userId: a.driverId,
          type: 'trip_assigned',
          title: `Trip assigned: ${updated.legCode || legId.slice(0, 8)}`,
          message: `Pickup ${updated.origin} → ${updated.destination} at ${updated.departureTime ? updated.departureTime.slice(0, 5) : '—'}. ${updated.passengerCount > 0 ? updated.passengerCount : 0} pax${updated.groupLeader ? ` · Group: ${updated.groupLeader}` : ''}.`,
          data: {
            legId: updated.id,
            legCode: updated.legCode,
            tripId: updated.tripId,
            pickupTime: updated.departureTime,
            origin: updated.origin,
            destination: updated.destination,
            pax: updated.passengerCount,
            groupLeader: updated.groupLeader || null,
            bus: a.plateNumber,
            driver: a.driverName,
          },
          resource: 'trip_leg',
          resourceId: updated.id,
        }));
      }
      // D20: the second driver is notified too.
      if (a.secondDriverId && (a.approvalStatus ?? 'approved') === 'approved') {
        postWrites.push(createNotification({
          tenantId,
          userId: a.secondDriverId,
          type: 'trip_assigned',
          title: `Trip assigned: ${updated.legCode || legId.slice(0, 8)}`,
          message: `Pickup ${updated.origin} → ${updated.destination} at ${updated.departureTime ? updated.departureTime.slice(0, 5) : '—'}. ${updated.passengerCount > 0 ? updated.passengerCount : 0} pax${updated.groupLeader ? ` · Group: ${updated.groupLeader}` : ''}.`,
          data: {
            legId: updated.id,
            legCode: updated.legCode,
            tripId: updated.tripId,
            pickupTime: updated.departureTime,
            origin: updated.origin,
            destination: updated.destination,
            pax: updated.passengerCount,
            groupLeader: updated.groupLeader || null,
            bus: a.plateNumber,
            driver: a.driverName,
            secondDriver: true,
          },
          resource: 'trip_leg',
          resourceId: updated.id,
        }));
      }
    }
  }
  await Promise.all(postWrites);

  // D21: record skipped higher-turn drivers for the chosen primary drivers.
  if (driverIds.length > 0) {
    await autoRecordTurnSkips(tenantId, legId, driverIds, actor?.userId ?? null, input.turnSkipReason);
  }

  // D23: approved assignment changes notify the agent + drivers. Proposed rows
  // (approval required) stay silent until approveAssignment() runs.
  // Review fix 10: clearing all own-fleet slots (empty slots array) when the
  // leg had approved own-fleet assignments also notifies assignment_changed.
  // B34: a partial fill (leg not fully assigned) sends no work order/message;
  // once the leg is complete the next save emits assignment_changed.
  const hadApprovedPrior = priorOwn.some((a) => (a.approvalStatus ?? 'approved') === 'approved');
  const priorApprovedCount = priorOwn.filter((a) => (a.approvalStatus ?? 'approved') === 'approved').length;
  // Removing approved assignments must always notify, even when the leg is
  // still incomplete (e.g. one of two slots removed).
  const removedApproved = hadApprovedPrior && input.slots.length < priorApprovedCount;
  let documentEventType: LegDocumentEventType | null = null;
  if (!approvalRequired && (complete || removedApproved)) {
    if (input.slots.length === 0) {
      if (hadApprovedPrior) documentEventType = 'assignment_changed';
    } else if (removedApproved) {
      documentEventType = 'assignment_changed';
    } else if (priorOwn.length === 0) {
      documentEventType = 'assignment_approved';
    } else if (!sameAsPrior) {
      documentEventType = 'assignment_changed';
    }
  }
  if (documentEventType) {
    await notifyLegDocumentEvents(
      tenantId,
      [{ legId, eventType: documentEventType }],
      actor?.userId ?? null,
    );
  }

  return { leg: updated, warnings: updated.warnings, slots: input.slots.length };
}

/**
 * Bulk assign the same bus + driver to multiple legs of one trip.
 *
 * Returns per-leg results: assigned / skipped (conflict) / needs decision.
 * All assignments happen in one transaction; no partial silent success.
 */
export async function assignTripLegsBulk(
  tenantId: string,
  tripId: string,
  input: BulkTripAssignInput,
  actor?: StatusActor,
) {
  // Verify all legs belong to this trip and tenant, and are schedulable.
  const legs = await query<any>(
    `SELECT tl.id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.origin_location_id, tl.destination_location_id, tl.status,
            tl.pax_planned, tl.required_vehicle_count, tl.vehicle_requirements,
            COALESCE((
              SELECT json_agg(json_build_object(
                'vehicleType', COALESCE(b.vehicle_type, pv.vehicle_type),
                'approvalStatus', COALESCE(a2.approval_status, 'approved'),
                'busId', a2.bus_id,
                'driverId', a2.driver_id,
                'secondDriverId', a2.second_driver_id
              ))
                FROM trip_leg_assignments a2
                LEFT JOIN buses b ON b.id = a2.bus_id
                LEFT JOIN partner_vehicles pv ON pv.id = a2.partner_vehicle_id AND pv.tenant_id = a2.tenant_id
               WHERE a2.trip_leg_id = tl.id AND a2.tenant_id = tl.tenant_id
                 AND COALESCE(a2.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
            ), '[]'::json) AS existing_assignments,
            t.closing_status AS trip_closing_status
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id
      WHERE tl.id = ANY($1) AND tl.trip_id = $2 AND tl.tenant_id = $3
        AND tl.status NOT IN ('completed', 'cancelled')
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST`,
    [input.legIds, tripId, tenantId],
  );
  if (legs.some((l: any) => l.trip_closing_status === 'closed')) {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }
  if (legs.length !== input.legIds.length) {
    throw new NotFoundError('One or more legs not found, already completed/cancelled, or not in this trip');
  }

  // D18: replacing an already-assigned active slot on any selected leg
  // requires a change reason. Legs without a prior active assignment are fine.
  const bulkSecondDriverId = input.secondDriverId || null;
  if (input.driverId && bulkSecondDriverId && input.driverId === bulkSecondDriverId) {
    throw new ValidationError([{
      field: 'secondDriverId',
      message: 'The second driver must be a different person from the primary driver',
    }]);
  }
  const bulkChangeReason = input.changeReason?.trim() || null;
  const changedLegs = legs.filter((l: any) => {
    const prior = parseJsonArray(l.existing_assignments).filter((a: any) => {
      const st = a?.approvalStatus ?? a?.approval_status ?? 'approved';
      return st !== 'rejected' && st !== 'withdrawn';
    }).filter((a: any) => a?.busId || a?.driverId);
    if (prior.length === 0) return false;
    return !(prior.length === 1
      && prior[0].busId === input.busId
      && prior[0].driverId === input.driverId
      && (prior[0].secondDriverId ?? null) === bulkSecondDriverId);
  });
  if (changedLegs.length > 0 && !bulkChangeReason) {
    throw new ValidationError([{
      field: 'changeReason',
      message: 'A reason is required to replace a bus or driver',
    }]);
  }

  // Validate bus exists and is active.
  const bus = await queryOne<any>(
    'SELECT id, plate_number, capacity_seated, vehicle_type FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
    [input.busId, tenantId],
  );
  if (!bus) throw new NotFoundError('Bus not found or inactive');

  // A bus in maintenance, out of service or with expired documents cannot be
  // bulk-assigned. Compute per date so one blocked day does not hide the rest.
  const busBlockedDates = new Map<string, string>();
  const bulkDates = Array.from(new Set(legs.map((l: any) => l.leg_date as string)));
  for (const date of bulkDates) {
    const availability = await getBusAvailability(tenantId, date, null, null);
    const entry = availability.find((a: any) => a.id === bus.id);
    if (entry && entry.status !== 'available' && entry.status !== 'busy') {
      busBlockedDates.set(date, BUS_BLOCKED_LABEL[entry.status] || entry.status);
    }
  }

  // Validate driver is assignable (we check per-leg conflicts below too).
  const driver = await queryOne<any>(
    `SELECT u.id, u.name FROM users u WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true`,
    [input.driverId, tenantId],
  );
  if (!driver) throw new NotFoundError('Driver not found or inactive');

  // D20: optional second driver, validated like the primary driver.
  let bulkSecondDriver: any = null;
  if (bulkSecondDriverId) {
    bulkSecondDriver = await queryOne<any>(
      `SELECT u.id, u.name,
              EXISTS (
                SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = u.id AND r.name = 'driver'
              ) AS has_driver_role
         FROM users u
        WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true`,
      [bulkSecondDriverId, tenantId],
    );
    if (!bulkSecondDriver || !bulkSecondDriver.has_driver_role) {
      throw new ValidationError([{
        field: 'secondDriverId',
        message: 'Second driver must be an active driver in this company',
      }]);
    }
  }

  // Capacity rule (same as single-leg assignment): one bus must seat every
  // passenger on each leg unless an override reason is supplied.
  const busCapacity = Number(bus.capacity_seated || 0);
  if (!input.overrideReason) {
    const shortLegs = legs
      .filter((l: any) => Number(l.pax_planned || 0) > busCapacity)
      .map((l: any) => `${l.leg_code || l.id} (${Number(l.pax_planned)} pax vs ${busCapacity} seats)`);
    if (shortLegs.length > 0) {
      throw new ConflictError(
        `Seats below pax on ${shortLegs.join(', ')} — provide an override reason or assign a larger bus`,
      );
    }
  }

  // For each leg, check driver + bus conflicts (travel-time aware) against
  // existing assignments on the same date.
  const results: Array<{ legId: string; legCode: string | null; status: 'assigned' | 'skipped' | 'needs_decision'; reason?: string }> = [];
  const toAssign: Array<{ legId: string }> = [];
  const drivingRestSettings = await getTripSettings(tenantId);
  const bulkApprovalRequired = Boolean((drivingRestSettings as any).assignmentApprovalRequired);

  for (const leg of legs) {
    if (leg.leg_date < todayIso() && !input.overrideReason) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'skipped',
        reason: `Leg is dated ${leg.leg_date} (already past)`,
      });
      continue;
    }

    const busBlockedReason = busBlockedDates.get(leg.leg_date);
    if (busBlockedReason) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'skipped',
        reason: `Bus ${bus.plate_number} is ${busBlockedReason} on ${leg.leg_date}`,
      });
      continue;
    }

    // Bulk assign fills exactly one slot per leg. Multi-vehicle legs need a
    // dispatcher decision per slot instead of a silent partial assignment.
    const required = Math.max(1, Number(leg.required_vehicle_count ?? 1) || 1);
    const reqs = legVehicleRequirements(leg);
    if (reqs.length > 0) {
      const reqTotal = reqs.reduce((sum, r) => sum + r.count, 0);
      if (reqTotal > 1) {
        results.push({
          legId: leg.id,
          legCode: leg.leg_code,
          status: 'needs_decision',
          reason: `Leg needs ${reqTotal} vehicles — assign its slots individually`,
        });
        continue;
      }
      // D15: single-vehicle requirement — this bus must satisfy the exact multiset.
      const existing = parseJsonArray(leg.existing_assignments)
        .filter((a: any) => {
          const st = a?.approvalStatus ?? a?.approval_status ?? 'approved';
          return st !== 'rejected' && st !== 'withdrawn';
        })
        .map((a: any) => a?.vehicleType ?? a?.vehicle_type ?? null);
      assertVehicleRequirementMultiset(reqs, [...existing, bus.vehicle_type]);
    } else if (required > 1) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'needs_decision',
        reason: `Leg needs ${required} vehicles — assign its slots individually`,
      });
      continue;
    }

    // Check driver conflicts on this leg's date/time (primary and, when set,
    // the second driver are checked the same way).
    const driverCandidates: Array<{ id: string; label: 'Driver' | 'Second driver' }> = [
      { id: input.driverId, label: 'Driver' },
    ];
    if (bulkSecondDriverId) driverCandidates.push({ id: bulkSecondDriverId, label: 'Second driver' });
    let driverBlockedReason: string | null = null;
    for (const candidate of driverCandidates) {
      const driverConflicts = await query<any>(
        `SELECT tl.id AS leg_id, tl.leg_code
           FROM trip_leg_assignments a
           JOIN trip_legs tl ON tl.id = a.trip_leg_id
          WHERE (a.driver_id = $1 OR a.second_driver_id = $1) AND tl.tenant_id = $2
            AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
            AND tl.leg_date = $3
            AND tl.status NOT IN ('completed', 'cancelled')
            AND tl.departure_time IS NOT NULL
            AND tl.arrival_time IS NOT NULL
            AND tl.departure_time < $4
            AND $5 < tl.arrival_time`,
        [candidate.id, tenantId, leg.leg_date, leg.arrival_time ?? '23:59:59', leg.departure_time ?? '00:00:00'],
      );
      if (driverConflicts.length > 0) {
        driverBlockedReason = `${candidate.label} already on leg ${driverConflicts[0].leg_code}`;
        break;
      }

      // Apply the company driving/rest policy to this candidate. A violation is a
      // per-leg skip in bulk mode; an override reason is still audited on insert.
      const existingForRest = await query<DrivingRestWindow>(
        `SELECT tl.id, tl.leg_code, tl.departure_time, tl.arrival_time
           FROM trip_leg_assignments a
           JOIN trip_legs tl ON tl.id = a.trip_leg_id
          WHERE (a.driver_id = $1 OR a.second_driver_id = $1) AND tl.tenant_id = $2
            AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
            AND tl.leg_date = $3 AND tl.id <> $4
            AND tl.status NOT IN ('completed', 'cancelled')`,
        [candidate.id, tenantId, leg.leg_date, leg.id],
      );
      try {
        const restViolations = evaluateDrivingRestCandidate(leg, existingForRest, drivingRestSettings);
        assertDrivingRestPolicy(drivingRestSettings, restViolations, input.overrideReason);
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        driverBlockedReason = err.message;
        break;
      }
    }
    if (driverBlockedReason) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'skipped',
        reason: driverBlockedReason,
      });
      continue;
    }

    // Check bus conflicts on this leg's date/time (travel-time aware).
    const busConflicts = await query<any>(
      `SELECT tl.id AS leg_id, tl.leg_code, tl.origin_location_id, tl.destination_location_id
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
        WHERE a.bus_id = $1 AND tl.tenant_id = $2
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND tl.leg_date = $3
          AND tl.status NOT IN ('completed', 'cancelled')
          AND tl.departure_time IS NOT NULL
          AND tl.arrival_time IS NOT NULL`,
      [input.busId, tenantId, leg.leg_date],
    );
    let conflictFound = false;
    for (const bc of busConflicts) {
      const travel = await getTravelTime(
        tenantId,
        bc.destination_location_id,
        leg.origin_location_id,
        bus.vehicle_type,
      );
      const aS = t2m(bc.departure_time);
      const aE = t2m(bc.arrival_time) ?? (aS ?? 0) + 120;
      const bS = t2m(leg.departure_time);
      const bE = t2m(leg.arrival_time) ?? (bS ?? 0) + 120;
      const travelM = travel ?? 0;
      if (aS !== null && bS !== null && bS < aE + travelM && aS < bE) {
        results.push({
          legId: leg.id,
          legCode: leg.leg_code,
          status: 'skipped',
          reason: `Bus ${bus.plate_number} already on leg ${bc.leg_code} (${travel ?? 0} min travel)`,
        });
        conflictFound = true;
        break;
      }
    }
    if (conflictFound) continue;

    results.push({ legId: leg.id, legCode: leg.leg_code, status: 'assigned' });
    toAssign.push({ legId: leg.id });
  }

  const bulkAssigned: Array<{ legId: string; assignmentId: string; leg: any }> = [];
  const result = await transaction(async (client) => {
    for (const { legId } of toAssign) {
      const assignmentId = uuid();
      const assignedLeg = legs.find((l: any) => l.id === legId);
      bulkAssigned.push({ legId, assignmentId, leg: assignedLeg });
      if (bulkApprovalRequired) {
        await client.query(
          `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, second_driver_id, seats, assigned_by, assigned_at, notified_at, capacity_override_reason, notes, change_reason, approval_status, proposed_by, proposed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'proposed', $8, NOW())`,
          [
            assignmentId, tenantId, legId, input.busId, input.driverId, bulkSecondDriverId,
            bus.capacity_seated, actor?.userId ?? null, new Date().toISOString(),
            null, input.overrideReason || null, null, bulkChangeReason,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, second_driver_id, seats, assigned_by, assigned_at, notified_at, capacity_override_reason, notes, change_reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            assignmentId, tenantId, legId, input.busId, input.driverId, bulkSecondDriverId,
            bus.capacity_seated, actor?.userId ?? null, new Date().toISOString(),
            null, input.overrideReason || null, null, bulkChangeReason,
          ],
        );
      }
      // D27: any assignment write invalidates an earlier receipt on this leg.
      await client.query(
        `UPDATE trip_leg_assignments
            SET driver_received_at = NULL, second_driver_received_at = NULL
          WHERE trip_leg_id = $1 AND tenant_id = $2
            AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
        [legId, tenantId],
      );
    }

    // Sync trip rollup.
    await client.query(
      `UPDATE trips t
          SET bus_id = sub.bus_id,
              driver_id = sub.driver_id,
              updated_at = NOW()
         FROM (
           SELECT DISTINCT ON (l.trip_id)
                 l.trip_id, a.bus_id, a.driver_id
            FROM trip_leg_assignments a
            JOIN trip_legs l ON l.id = a.trip_leg_id
           WHERE l.trip_id = $1 AND l.tenant_id = $2
             AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
           ORDER BY l.trip_id, a.created_at DESC
         ) sub
        WHERE t.id = $1`,
      [tripId, tenantId],
    );

    // Sync assignment status for each assigned leg.
    for (const { legId } of toAssign) {
      await syncLegAssignmentStatus(tenantId, legId, actor);
    }

    // Audit log.
    if (actor) {
      await createAuditLog({
        tenantId,
        actorId: actor.userId,
        action: 'leg.assignment_bulk',
        resource: 'trip',
        resourceId: tripId,
        oldValue: null,
        newValue: {
          busId: input.busId,
          driverId: input.driverId,
          assignedLegIds: toAssign.map((a) => a.legId),
          skippedLegIds: results.filter((r) => r.status === 'skipped').map((r) => r.legId),
          needsDecisionLegIds: results.filter((r) => r.status === 'needs_decision').map((r) => r.legId),
          overrideReason: input.overrideReason || null,
        },
        ipAddress: null,
        userAgent: null,
      });
    }
  });

  // D18: record the lifecycle history for each leg assigned in bulk.
  for (const item of bulkAssigned) {
    await recordAssignmentHistory({
      tenantId,
      legId: item.legId,
      assignmentId: item.assignmentId,
      action: bulkApprovalRequired ? 'proposed' : 'assigned',
      busId: input.busId,
      driverId: input.driverId,
      secondDriverId: bulkSecondDriverId,
      reason: bulkChangeReason,
      actorId: actor?.userId ?? null,
      snapshot: {
        legCode: item.leg?.leg_code ?? null,
        legDate: String(item.leg?.leg_date || '').slice(0, 10),
        origin: item.leg?.origin ?? null,
        destination: item.leg?.destination ?? null,
        approvalStatus: bulkApprovalRequired ? 'proposed' : 'approved',
        busPlate: bus.plate_number,
        driverId: input.driverId,
        driverName: driver.name ?? null,
        secondDriverId: bulkSecondDriverId,
        secondDriverName: bulkSecondDriver?.name ?? null,
      },
    });
  }
  for (const item of bulkAssigned) {
    await autoRecordTurnSkips(tenantId, item.legId, [input.driverId], actor?.userId ?? null, input.turnSkipReason);
  }

  // Notify the driver of each assigned leg (in-app + realtime). D17: when
  // approval is required the rows are proposals, so the driver waits for
  // approveAssignment() before being told.
  if (toAssign.length > 0 && !bulkApprovalRequired) {
    const assignedLegs = await query<any>(
      `${LEG_SELECT} WHERE tl.id = ANY($1) AND tl.tenant_id = $2`,
      [toAssign.map((a) => a.legId), tenantId],
    );
    for (const leg of assignedLegs) {
      await createNotification({
        tenantId,
        userId: input.driverId,
        type: 'trip_assigned',
        title: `Trip assigned: ${leg.leg_code || leg.id.slice(0, 8)}`,
        message: `Pickup ${leg.origin} → ${leg.destination} at ${leg.departure_time ? leg.departure_time.slice(0, 5) : '—'}. ${Number(leg.passenger_count || 0) > 0 ? Number(leg.passenger_count || 0) : 0} pax${leg.group_leader ? ` · Group: ${leg.group_leader}` : ''}.`,
        data: {
          legId: leg.id,
          legCode: leg.leg_code,
          tripId: leg.trip_id,
          pickupTime: leg.departure_time,
          origin: leg.origin,
          destination: leg.destination,
          pax: Number(leg.passenger_count || 0),
          groupLeader: leg.group_leader || null,
          bus: input.busId,
          driver: input.driverId,
        },
        resource: 'trip_leg',
        resourceId: leg.id,
      });
      if (bulkSecondDriverId) {
        await createNotification({
          tenantId,
          userId: bulkSecondDriverId,
          type: 'trip_assigned',
          title: `Trip assigned: ${leg.leg_code || leg.id.slice(0, 8)}`,
          message: `Pickup ${leg.origin} → ${leg.destination} at ${leg.departure_time ? leg.departure_time.slice(0, 5) : '—'}. ${Number(leg.passenger_count || 0) > 0 ? Number(leg.passenger_count || 0) : 0} pax${leg.group_leader ? ` · Group: ${leg.group_leader}` : ''}.`,
          data: {
            legId: leg.id,
            legCode: leg.leg_code,
            tripId: leg.trip_id,
            pickupTime: leg.departure_time,
            origin: leg.origin,
            destination: leg.destination,
            pax: Number(leg.passenger_count || 0),
            groupLeader: leg.group_leader || null,
            bus: input.busId,
            driver: input.driverId,
            secondDriver: true,
          },
          resource: 'trip_leg',
          resourceId: leg.id,
        });
      }
    }
  }

  // D23: approved bulk assignments notify the agent + drivers per affected leg.
  // Proposed rows (approval required) stay silent until approval; unchanged
  // legs (same bus/driver/second driver) are skipped.
  if (toAssign.length > 0 && !bulkApprovalRequired) {
    const events: Array<{ legId: string; eventType: LegDocumentEventType }> = [];
    for (const item of toAssign) {
      const sourceLeg = legs.find((l: any) => l.id === item.legId);
      const prior = parseJsonArray(sourceLeg?.existing_assignments).filter((a: any) => {
        const st = a?.approvalStatus ?? a?.approval_status ?? 'approved';
        return st !== 'rejected' && st !== 'withdrawn';
      });
      const sameAsPrior = prior.length === 1
        && prior[0].busId === input.busId
        && prior[0].driverId === input.driverId
        && (prior[0].secondDriverId ?? null) === bulkSecondDriverId;
      if (prior.length > 0 && sameAsPrior) continue;
      events.push({
        legId: item.legId,
        eventType: prior.length > 0 ? 'assignment_changed' : 'assignment_approved',
      });
    }
    await notifyLegDocumentEvents(tenantId, events, actor?.userId ?? null);
  }

  return {
    results,
    assigned: toAssign.length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    needsDecision: results.filter((r) => r.status === 'needs_decision').length,
  };
}

export async function updateLegAssignment(
  tenantId: string,
  legId: string,
  assignmentId: string,
  input: UpdateLegAssignmentInput,
  actor?: StatusActor,
) {
  const leg = await getLegRow(tenantId, legId);
  assertLegTripWritable(leg);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot edit assignments on a ${leg.trip_status} trip`);
  }

  const existing = await queryOne<AssignmentRow>(
    'SELECT * FROM trip_leg_assignments WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3',
    [assignmentId, legId, tenantId],
  );
  if (!existing) throw new NotFoundError('Leg assignment not found');

  const busId = input.busId ?? existing.bus_id;
  const driverId = input.driverId !== undefined ? input.driverId : existing.driver_id;
  const secondDriverId = input.secondDriverId !== undefined
    ? (input.secondDriverId || null)
    : (existing.second_driver_id ?? null);
  const busChanged = input.busId !== undefined && input.busId !== existing.bus_id;
  const primaryChanged = (input.driverId !== undefined) && ((input.driverId || null) !== (existing.driver_id || null));
  const secondChanged = (input.secondDriverId !== undefined)
    && ((input.secondDriverId || null) !== (existing.second_driver_id ?? null));
  const existingStatus = String(existing.approval_status || 'approved');
  const existingActive = existingStatus !== 'rejected' && existingStatus !== 'withdrawn';
  const changeReason = input.changeReason?.trim() || null;
  if (existingActive && (busChanged || primaryChanged || secondChanged) && !changeReason) {
    throw new ValidationError([{
      field: 'changeReason',
      message: 'A reason is required to replace a bus or driver',
    }]);
  }

  if (secondDriverId && input.driverId !== undefined && secondDriverId === (driverId || null)) {
    throw new ValidationError([{
      field: 'secondDriverId',
      message: 'The second driver must be a different person from the primary driver',
    }]);
  }

  let loadedBus: any = null;
  if (input.busId !== undefined) {
    const bus = await queryOne<any>(
      'SELECT id, plate_number, vehicle_type FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
      [busId, tenantId],
    );
    if (!bus) throw new NotFoundError('Bus not found');
    loadedBus = bus;
    const reqs = legVehicleRequirements(leg);
    if (reqs.length > 0) {
      const others = (leg.assignment_json || []).filter((a: any) => a.id !== assignmentId);
      assertVehicleRequirementAllowsOne(reqs, assignmentVehicleTypes(others), bus.vehicle_type);
    }
    const duplicate = await queryOne<any>(
      `SELECT id FROM trip_leg_assignments
        WHERE trip_leg_id = $1 AND bus_id = $2 AND id <> $3
          AND COALESCE(approval_status, 'approved') NOT IN ('rejected', 'withdrawn')`,
      [legId, busId, assignmentId],
    );
    if (duplicate) throw new ConflictError(`Bus ${bus.plate_number} is already assigned to this leg`);
  }

  let primaryDriverRow: any = null;
  if (input.driverId !== undefined && driverId) {
    primaryDriverRow = await assertDriverAssignable(tenantId, leg, driverId, assignmentId, input.overrideReason ?? undefined);
  }

  let secondDriverRow: any = null;
  if (secondDriverId && (input.secondDriverId !== undefined || primaryChanged)) {
    if (secondDriverId === driverId) {
      throw new ValidationError([{
        field: 'secondDriverId',
        message: 'The second driver must be a different person from the primary driver',
      }]);
    }
    secondDriverRow = await assertDriverAssignable(
      tenantId, leg, secondDriverId, assignmentId, input.overrideReason ?? undefined, 'Second driver',
    );
  }

  const updateSettings = await getTripSettings(tenantId);
  const updateApprovalRequired = Boolean((updateSettings as any).assignmentApprovalRequired);
  const nextNotes = input.notes !== undefined ? input.notes : existing.notes;
  if (updateApprovalRequired) {
    await query(
      `UPDATE trip_leg_assignments
          SET bus_id = $1, driver_id = $2, second_driver_id = $3, notes = $4, change_reason = $5, updated_at = NOW(),
              driver_received_at = NULL,
              second_driver_received_at = NULL,
              approval_status = 'proposed',
              proposed_by = $9,
              proposed_at = NOW(),
              approved_by = NULL,
              approved_at = NULL,
              rejected_by = NULL,
              rejected_reason = NULL,
              notified_at = NULL
        WHERE id = $6 AND trip_leg_id = $7 AND tenant_id = $8`,
      [busId, driverId || null, secondDriverId, nextNotes, changeReason, assignmentId, legId, tenantId, actor?.userId ?? null],
    );
  } else {
    await query(
      `UPDATE trip_leg_assignments
          SET bus_id = $1, driver_id = $2, second_driver_id = $3, notes = $4, change_reason = $5, updated_at = NOW(),
              driver_received_at = NULL,
              second_driver_received_at = NULL,
              approval_status = 'approved',
              proposed_by = NULL,
              proposed_at = NULL,
              rejected_by = NULL,
              rejected_reason = NULL
        WHERE id = $6 AND trip_leg_id = $7 AND tenant_id = $8`,
      [busId, driverId || null, secondDriverId, nextNotes, changeReason, assignmentId, legId, tenantId],
    );
  }

  // D18: record the replacement (or updated/proposed event) in the leg history.
  const existingMapped = (leg.assignment_json || []).map(mapAssignment).find((a) => a.id === assignmentId) || null;
  const changed = busChanged || primaryChanged || secondChanged;
  const primaryName = primaryDriverRow?.name ?? existingMapped?.driverName ?? null;
  const secondName = secondDriverRow?.name ?? existingMapped?.secondDriverName ?? null;
  await recordAssignmentHistory({
    tenantId,
    legId,
    assignmentId,
    action: changed ? 'replaced' : (updateApprovalRequired ? 'proposed' : 'assigned'),
    busId,
    driverId: driverId || null,
    secondDriverId,
    reason: changeReason,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: leg.leg_code,
      legDate: String(leg.leg_date || '').slice(0, 10),
      departureTime: leg.departure_time,
      origin: leg.origin,
      destination: leg.destination,
      approvalStatus: updateApprovalRequired ? 'proposed' : 'approved',
      old: {
        busId: existing.bus_id,
        busPlate: existingMapped?.plateNumber ?? null,
        driverId: existing.driver_id,
        driverName: existingMapped?.driverName ?? null,
        secondDriverId: existing.second_driver_id ?? null,
        secondDriverName: existingMapped?.secondDriverName ?? null,
        notes: existing.notes ?? null,
      },
      new: {
        busId,
        busPlate: loadedBus?.plate_number ?? existingMapped?.plateNumber ?? null,
        driverId: driverId || null,
        driverName: primaryName,
        secondDriverId,
        secondDriverName: secondName,
        notes: nextNotes ?? null,
      },
    },
  });

  await syncTripRollup(tenantId, leg.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actor);

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_updated',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: {
        assignmentId,
        busId: existing.bus_id,
        driverId: existing.driver_id,
        secondDriverId: existing.second_driver_id ?? null,
      },
      newValue: {
        assignmentId,
        busId,
        driverId: driverId || null,
        secondDriverId,
        changeReason,
      },
      ipAddress: null,
      userAgent: null,
    });
  }

  const updated = await getLegById(tenantId, legId);
  // D23: only actual bus/driver/second-driver changes on approved rows notify;
  // notes-only updates and proposals stay silent.
  if (!updateApprovalRequired && changed) {
    await notifyLegDocumentEvents(
      tenantId,
      [{
        legId,
        eventType: existingActive ? 'assignment_changed' : 'assignment_approved',
      }],
      actor?.userId ?? null,
    );
  }
  return { leg: updated, warnings: updated.warnings };
}

export async function removeLegAssignment(
  tenantId: string,
  legId: string,
  assignmentId: string,
  actor?: StatusActor,
  changeReason?: string | null,
) {
  const existing = await queryOne<any>(
    `SELECT a.id, a.bus_id, a.driver_id, a.second_driver_id, a.notes,
            a.partner_company_id, a.partner_vehicle_id, a.partner_driver_id,
            COALESCE(a.approval_status, 'approved') AS approval_status,
            l.trip_id, l.leg_no, l.leg_code, l.leg_date, l.departure_time,
            l.origin, l.destination, l.status AS leg_status,
            t.closing_status AS trip_closing_status,
            COALESCE(b.plate_number, pv.plate_number) AS plate_number,
            du.name AS driver_name, sd.name AS second_driver_name,
            pd.name AS partner_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs l ON l.id = a.trip_leg_id
       JOIN trips t ON t.id = l.trip_id
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
       LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
      WHERE a.id = $1 AND a.trip_leg_id = $2 AND a.tenant_id = $3`,
    [assignmentId, legId, tenantId],
  );
  if (!existing) throw new NotFoundError('Leg assignment not found');
  assertLegTripWritable(existing);

  const approved = String(existing.approval_status || 'approved') === 'approved';
  const reason = changeReason !== undefined && changeReason !== null && String(changeReason).trim().length > 0
    ? String(changeReason).trim()
    : null;
  if (approved && !reason) {
    throw new ValidationError([{
      field: 'changeReason',
      message: 'A reason is required to remove an assignment',
    }]);
  }

  await query(
    'DELETE FROM trip_leg_assignments WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3',
    [assignmentId, legId, tenantId],
  );

  // Review fix 10: keep the removed assignment in the leg history with reason
  // and actor, for proposed and approved rows alike.
  await recordAssignmentHistory({
    tenantId,
    legId,
    assignmentId,
    action: 'removed',
    busId: existing.bus_id ?? null,
    driverId: existing.driver_id ?? null,
    secondDriverId: existing.second_driver_id ?? null,
    partnerVehicleId: existing.partner_vehicle_id ?? null,
    partnerDriverId: existing.partner_driver_id ?? null,
    reason,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: existing.leg_code ?? null,
      legDate: existing.leg_date ? String(existing.leg_date).slice(0, 10) : null,
      origin: existing.origin ?? null,
      destination: existing.destination ?? null,
      departureTime: existing.departure_time ?? null,
      old: {
        busId: existing.bus_id ?? null,
        busPlate: existing.plate_number ?? null,
        driverId: existing.driver_id ?? null,
        driverName: existing.driver_name ?? null,
        secondDriverId: existing.second_driver_id ?? null,
        secondDriverName: existing.second_driver_name ?? null,
        partnerVehicleId: existing.partner_vehicle_id ?? null,
        partnerDriverId: existing.partner_driver_id ?? null,
        partnerDriverName: existing.partner_driver_name ?? null,
        approvalStatus: existing.approval_status ?? 'approved',
        notes: existing.notes ?? null,
      },
      new: null,
    },
  });

  await syncTripRollup(tenantId, existing.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actor);

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_removed',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: {
        assignmentId,
        busId: existing.bus_id ?? null,
        driverId: existing.driver_id ?? null,
        secondDriverId: existing.second_driver_id ?? null,
        approvalStatus: existing.approval_status ?? 'approved',
      },
      newValue: reason ? { changeReason: reason } : null,
      ipAddress: null,
      userAgent: null,
    });
  }

  // Removing an approved assignment changes the work order / messages; a
  // proposed row that was never approved stays silent.
  if (approved) {
    await notifyLegDocumentEvents(
      tenantId,
      [{ legId, eventType: 'assignment_changed' }],
      actor?.userId ?? null,
    );
  }

  return getLegById(tenantId, legId);
}

export interface TripProgress {
  totalLegs: number;
  completedLegs: number;
  assignedLegs: number;
  cancelledLegs: number;
  completionPercent: number;
  assignmentPercent: number;
  completionLabel: string;
  assignmentLabel: string;
}

export function progressFromCounts(row: {
  leg_total?: number | string | null;
  leg_completed?: number | string | null;
  leg_assigned?: number | string | null;
  leg_cancelled?: number | string | null;
}): TripProgress {
  const total = Number(row.leg_total || 0);
  const completed = Number(row.leg_completed || 0);
  const assigned = Number(row.leg_assigned || 0);
  const cancelled = Number(row.leg_cancelled || 0);
  const effectiveTotal = Math.max(total - cancelled, 0);
  const completionPercent = effectiveTotal > 0 ? Math.round((completed / effectiveTotal) * 100) : 0;
  const assignmentPercent = effectiveTotal > 0 ? Math.round((assigned / effectiveTotal) * 100) : 0;
  return {
    totalLegs: total,
    completedLegs: completed,
    assignedLegs: assigned,
    cancelledLegs: cancelled,
    completionPercent,
    assignmentPercent,
    completionLabel: `${completionPercent}% (${completed} of ${effectiveTotal} legs)`,
    assignmentLabel: `${assignmentPercent}% (${assigned} of ${effectiveTotal} legs)`,
  };
}

export async function getTripProgress(tenantId: string, tripId: string): Promise<TripProgress> {
  const row = await queryOne<any>(
    `SELECT COUNT(*)::int AS leg_total,
            COUNT(*) FILTER (WHERE tl.status = 'completed')::int AS leg_completed,
            COUNT(*) FILTER (WHERE tl.status = 'cancelled')::int AS leg_cancelled,
            COUNT(*) FILTER (
              WHERE tl.status <> 'cancelled'
                AND EXISTS (
                  SELECT 1 FROM trip_leg_assignments a
                   WHERE a.trip_leg_id = tl.id
                     AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
                     AND (a.driver_id IS NOT NULL OR a.partner_driver_id IS NOT NULL)
                )
            )::int AS leg_assigned
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id
      WHERE tl.trip_id = $1 AND tl.tenant_id = $2 AND t.deleted_at IS NULL`,
    [tripId, tenantId],
  );
  return progressFromCounts(row || {});
}

/**
 * Bus availability for a date/time window.
 *
 * Status per bus:
 *   - available: ready, documents valid, no maintenance, no conflicting leg
 *   - busy: conflicting leg assignment in the window
 *   - in_maintenance: latest readiness is in_maintenance, or active maintenance task
 *   - out_of_service: latest readiness is out_of_service
 *   - document_expired: any bus document has expired
 *
 * Reuses bus_readiness, bus_documents and maintenance_tasks.
 */
export async function getBusAvailability(
  tenantId: string,
  date: string,
  startTime: string | null,
  endTime: string | null,
  excludeLegId?: string,
) {
  // B16/B10: the five reads are independent — issue them together instead of
  // paying five sequential database round-trips.
  const today = new Date().toISOString().slice(0, 10);
  const [buses, readiness, expiredDocs, maintenance, conflicting] = await Promise.all([
    query<any>(
      `SELECT b.id, b.plate_number, b.make, b.model, b.vehicle_type, b.capacity_seated, b.status,
              b.default_driver_id, b.default_second_driver_id,
              dd.name AS default_driver_name, dsd.name AS default_second_driver_name
         FROM buses b
         LEFT JOIN users dd ON dd.id = b.default_driver_id AND dd.tenant_id = b.tenant_id
         LEFT JOIN users dsd ON dsd.id = b.default_second_driver_id AND dsd.tenant_id = b.tenant_id
        WHERE b.tenant_id = $1 AND b.is_active = true
        ORDER BY b.plate_number`,
      [tenantId],
    ),
    // Latest readiness per bus.
    query<any>(
      `SELECT DISTINCT ON (r.bus_id) r.bus_id, r.status AS readiness_status
         FROM bus_readiness r
        WHERE r.tenant_id = $1
        ORDER BY r.bus_id, r.checked_at DESC`,
      [tenantId],
    ),
    // Expired documents per bus.
    query<any>(
      `SELECT DISTINCT b.id AS bus_id
         FROM bus_documents d
         JOIN buses b ON b.id = d.bus_id
        WHERE b.tenant_id = $1 AND d.expiry_date < $2 AND d.status = 'approved'`,
      [tenantId, today],
    ),
    // Active/in-progress maintenance tasks per bus.
    query<any>(
      `SELECT DISTINCT t.bus_id
         FROM maintenance_tasks t
        WHERE t.tenant_id = $1
          AND t.status IN ('scheduled', 'in_progress')
          AND t.deleted_at IS NULL`,
      [tenantId],
    ),
    // Conflicting leg assignments in the window.
    query<any>(
      `SELECT a.bus_id, tl.leg_code
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
        WHERE a.tenant_id = $1
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND tl.leg_date = $2
          AND tl.status NOT IN ('completed', 'cancelled')
          AND ($3::uuid IS NULL OR tl.id <> $3)
          AND tl.departure_time IS NOT NULL
          AND tl.arrival_time IS NOT NULL
          AND tl.departure_time < $4
          AND $5 < tl.arrival_time`,
      [tenantId, date, excludeLegId || null, endTime || '23:59:59', startTime || '00:00:00'],
    ),
  ]);
  const readinessByBus = new Map(readiness.map((r: any) => [r.bus_id, r.readiness_status]));
  const expiredDocBuses = new Set(expiredDocs.map((r: any) => r.bus_id));
  const maintenanceBuses = new Set(maintenance.map((r: any) => r.bus_id));
  const conflictByBus = new Map<string, string>();
  for (const c of conflicting) {
    conflictByBus.set(c.bus_id, c.leg_code);
  }

  return buses.map((b: any) => {
    const baseStatus = blockedBusStatus(
      b.status,
      readinessByBus.get(b.id),
      expiredDocBuses.has(b.id),
      maintenanceBuses.has(b.id),
    );
    const status = baseStatus === 'available' && conflictByBus.has(b.id) ? 'busy' : baseStatus;

    return {
      id: b.id,
      plateNumber: b.plate_number,
      make: b.make || null,
      model: b.model || null,
      vehicleType: b.vehicle_type || null,
      capacitySeated: Number(b.capacity_seated || 0),
      status,
      conflictingLeg: conflictByBus.get(b.id) || null,
      // D20: default drivers auto-filled when this bus is chosen.
      defaultDriverId: b.default_driver_id || null,
      defaultSecondDriverId: b.default_second_driver_id || null,
      defaultDriverName: b.default_driver_name || null,
      defaultSecondDriverName: b.default_second_driver_name || null,
    };
  });
}

// ─── D27: driver receipt of assigned legs ───

/**
 * The logged-in driver's legs for today and tomorrow. Rejected/withdrawn
 * assignments are hidden and proposed assignments stay invisible until a
 * manager approves them; approved rows include driverReceivedAt.
 */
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
            b.plate_number as bus_plate,
            a.driver_id AS primary_driver_id,
            a.second_driver_id,
            du.name AS primary_driver_name,
            sd.name AS second_driver_name,
            CASE WHEN a.driver_id = $1 THEN a.driver_received_at ELSE a.second_driver_received_at END AS driver_received_at
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
       LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
       LEFT JOIN locations ol ON ol.id = tl.origin_location_id
      WHERE (a.driver_id = $1 OR a.second_driver_id = $1) AND tl.tenant_id = $2
        AND a.tenant_id = $2
        AND COALESCE(a.approval_status, 'approved') = 'approved'
        AND tl.leg_date >= $3 AND tl.leg_date <= $4
        AND tl.status NOT IN ('cancelled')
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST`,
    [driverId, tenantId, today, tomorrow],
  );

  return rows.map((r: any) => {
    const isSecond = r.second_driver_id === driverId && r.primary_driver_id !== driverId;
    return {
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
      driverReceivedAt: r.driver_received_at || null,
      // D20: tells the driver whether he is the primary or the second driver.
      role: isSecond ? 'second' : 'primary',
      otherDriverName: isSecond ? (r.primary_driver_name || null) : (r.second_driver_name || null),
    };
  });
}

/** D27: the assigned driver confirms receipt of a leg. Only the own approved row updates. */
export async function markLegReceived(
  tenantId: string,
  legId: string,
  driverId: string,
  occurredAt?: string | null,
) {
  // D29: offline receipt taps keep the real time (never in the future).
  let receivedAt: string | null = null;
  if (occurredAt) {
    const parsed = new Date(occurredAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() <= Date.now()) {
      receivedAt = parsed.toISOString();
    }
  }
  // Review fix 4: receipts are tracked per driver. The primary driver updates
  // driver_received_at; the second driver updates second_driver_received_at.
  const primaryRow = await queryOne<{ id: string; driver_received_at: string }>(
    `UPDATE trip_leg_assignments
        SET driver_received_at = COALESCE(driver_received_at, $4::timestamptz, NOW()),
            updated_at = NOW()
      WHERE trip_leg_id = $1 AND tenant_id = $2 AND driver_id = $3
        AND COALESCE(approval_status, 'approved') = 'approved'
      RETURNING id, driver_received_at`,
    [legId, tenantId, driverId, receivedAt],
  );
  if (primaryRow) {
    return { legId, driverReceivedAt: primaryRow.driver_received_at };
  }
  const secondRow = await queryOne<{ id: string; driver_received_at: string }>(
    `UPDATE trip_leg_assignments
        SET second_driver_received_at = COALESCE(second_driver_received_at, $4::timestamptz, NOW()),
            updated_at = NOW()
      WHERE trip_leg_id = $1 AND tenant_id = $2 AND second_driver_id = $3
        AND COALESCE(approval_status, 'approved') = 'approved'
      RETURNING id, second_driver_received_at AS driver_received_at`,
    [legId, tenantId, driverId, receivedAt],
  );
  if (secondRow) {
    return { legId, driverReceivedAt: secondRow.driver_received_at };
  }
  throw new NotFoundError('No assignment found for this driver on this leg');
}

// ─── D17: propose / approve assignments ───

interface ProposalLegInfo {
  id: string;
  leg_date: string | Date;
  departure_time: string | null;
  arrival_time: string | null;
  origin: string;
  destination: string;
}

/**
 * Live conflict check for a proposed (or pending approval) assignment.
 * Returns human-readable conflict messages; an empty list means it may be
 * approved. Rejected/withdrawn rows never block a resource, but proposed rows
 * do (a proposal keeps the bus and driver busy until decided).
 */
async function collectProposalConflicts(
  tenantId: string,
  leg: ProposalLegInfo,
  busId: string | null,
  driverId: string | null,
  secondDriverId?: string | null,
  excludeAssignmentId?: string | null,
): Promise<string[]> {
  const conflicts: string[] = [];
  const legDate = leg.leg_date instanceof Date
    ? leg.leg_date.toISOString().slice(0, 10)
    : String(leg.leg_date || '').slice(0, 10);

  const [
    bus, driver, leaves, busLegs, driverLegs, duplicates,
    secondDriver, secondLeaves, secondLegs, secondDuplicates,
  ] = await Promise.all([
    busId
      ? queryOne<any>(
          `SELECT id, plate_number, status,
                  (SELECT r.status FROM bus_readiness r
                    WHERE r.bus_id = buses.id AND r.tenant_id = buses.tenant_id
                    ORDER BY r.checked_at DESC LIMIT 1) AS readiness_status,
                  EXISTS (SELECT 1 FROM bus_documents d
                           WHERE d.bus_id = buses.id AND d.expiry_date < $3 AND d.status = 'approved') AS has_expired_docs,
                  EXISTS (SELECT 1 FROM maintenance_tasks m
                           WHERE m.bus_id = buses.id AND m.tenant_id = buses.tenant_id
                             AND m.status IN ('scheduled', 'in_progress') AND m.deleted_at IS NULL) AS in_maintenance
             FROM buses WHERE id = $1 AND tenant_id = $2`,
          [busId, tenantId, todayIso()],
        )
      : Promise.resolve(null),
    driverId
      ? queryOne<any>(
          `SELECT u.id, u.name, u.is_active, d.id AS driver_id, d.status AS driver_status,
                  d.license_expiry, d.medical_fitness_expiry
             FROM users u
             LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
            WHERE u.id = $1 AND u.tenant_id = $2`,
          [driverId, tenantId],
        )
      : Promise.resolve(null),
    driverId
      ? query<any>(
          `SELECT l.driver_id, l.leave_type, l.start_date, l.end_date
             FROM driver_leaves l
             JOIN drivers d ON d.id = l.driver_id
            WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
              AND l.start_date <= $2 AND l.end_date >= $2
              AND d.user_id = $3`,
          [tenantId, legDate, driverId],
        )
      : Promise.resolve([]),
    busId
      ? query<any>(
          `SELECT tl.id AS leg_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
                  tl.origin, tl.destination, t.trip_number, b.plate_number
             FROM trip_leg_assignments a
             JOIN trip_legs tl ON tl.id = a.trip_leg_id
             JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
             LEFT JOIN buses b ON b.id = a.bus_id
            WHERE a.tenant_id = $1 AND a.bus_id = $2
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND tl.tenant_id = $1 AND tl.id <> $3 AND tl.leg_date = $4
              AND tl.status NOT IN ('completed', 'cancelled')
              AND t.status NOT IN ('completed', 'cancelled')`,
          [tenantId, busId, leg.id, legDate],
        )
      : Promise.resolve([]),
    driverId
      ? query<any>(
          `SELECT tl.id AS leg_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
                  tl.origin, tl.destination, t.trip_number
             FROM trip_leg_assignments a
             JOIN trip_legs tl ON tl.id = a.trip_leg_id
             JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
            WHERE a.tenant_id = $1 AND (a.driver_id = $2 OR a.second_driver_id = $2)
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND tl.tenant_id = $1 AND tl.id <> $3 AND tl.leg_date = $4
              AND tl.status NOT IN ('completed', 'cancelled')
              AND t.status NOT IN ('completed', 'cancelled')`,
          [tenantId, driverId, leg.id, legDate],
        )
      : Promise.resolve([]),
    driverId
      ? query<any>(
          `SELECT a.id, b.plate_number
             FROM trip_leg_assignments a
             LEFT JOIN buses b ON b.id = a.bus_id
            WHERE a.trip_leg_id = $1 AND a.tenant_id = $2
              AND (a.driver_id = $3 OR a.second_driver_id = $3)
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND ($4::uuid IS NULL OR a.id <> $4)`,
          [leg.id, tenantId, driverId, excludeAssignmentId || null],
        )
      : Promise.resolve([]),
    // Review fix 12: the second driver is re-checked at approval time too.
    secondDriverId
      ? queryOne<any>(
          `SELECT u.id, u.name, u.is_active, d.id AS driver_id, d.status AS driver_status,
                  d.license_expiry, d.medical_fitness_expiry,
                  EXISTS (
                    SELECT 1 FROM user_roles ur
                    JOIN roles r ON r.id = ur.role_id
                    WHERE ur.user_id = u.id AND r.name = 'driver'
                  ) AS has_driver_role
             FROM users u
             LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
            WHERE u.id = $1 AND u.tenant_id = $2`,
          [secondDriverId, tenantId],
        )
      : Promise.resolve(null),
    secondDriverId
      ? query<any>(
          `SELECT l.driver_id, l.leave_type, l.start_date, l.end_date
             FROM driver_leaves l
             JOIN drivers d ON d.id = l.driver_id
            WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
              AND l.start_date <= $2 AND l.end_date >= $2
              AND d.user_id = $3`,
          [tenantId, legDate, secondDriverId],
        )
      : Promise.resolve([]),
    secondDriverId
      ? query<any>(
          `SELECT tl.id AS leg_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
                  tl.origin, tl.destination, t.trip_number
             FROM trip_leg_assignments a
             JOIN trip_legs tl ON tl.id = a.trip_leg_id
             JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
            WHERE a.tenant_id = $1 AND (a.driver_id = $2 OR a.second_driver_id = $2)
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND tl.tenant_id = $1 AND tl.id <> $3 AND tl.leg_date = $4
              AND tl.status NOT IN ('completed', 'cancelled')
              AND t.status NOT IN ('completed', 'cancelled')`,
          [tenantId, secondDriverId, leg.id, legDate],
        )
      : Promise.resolve([]),
    secondDriverId
      ? query<any>(
          `SELECT a.id, b.plate_number
             FROM trip_leg_assignments a
             LEFT JOIN buses b ON b.id = a.bus_id
            WHERE a.trip_leg_id = $1 AND a.tenant_id = $2
              AND (a.driver_id = $3 OR a.second_driver_id = $3)
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND ($4::uuid IS NULL OR a.id <> $4)`,
          [leg.id, tenantId, secondDriverId, excludeAssignmentId || null],
        )
      : Promise.resolve([]),
  ]);

  // Bus blocked (maintenance / out of service / expired documents).
  if (busId) {
    if (!bus) {
      conflicts.push('Bus not found or inactive');
    } else {
      const status = blockedBusStatus(
        bus.status,
        bus.readiness_status,
        Boolean(bus.has_expired_docs),
        Boolean(bus.in_maintenance),
      );
      if (status !== 'available') {
        conflicts.push(`Bus ${bus.plate_number} is ${BUS_BLOCKED_LABEL[status] || status}`);
      }
    }
  }
  for (const other of busLegs || []) {
    if (!intervalsOverlap(leg.departure_time, leg.arrival_time, other.departure_time, other.arrival_time)) continue;
    conflicts.push(
      `Bus ${bus?.plate_number || other.plate_number || busId} is already assigned to ` +
      `${other.trip_number || 'another trip'} ${other.leg_code || ''} (${other.origin} → ${other.destination})`,
    );
  }

  // Driver blocked (inactive / leave / licence / medical / already busy).
  if (driverId) {
    const driverName = driver?.name || 'Driver';
    if (!driver || driver.is_active === false) {
      conflicts.push(driver ? `Driver ${driverName} account is not active` : 'Driver not found or inactive');
    } else {
      if (driver.driver_status && driver.driver_status !== 'active') {
        conflicts.push(`Driver ${driverName} is not active (${driver.driver_status})`);
      }
      const licence = licenseStatus(driver.license_expiry ? String(driver.license_expiry).slice(0, 10) : null);
      if (licence.status === 'expired') conflicts.push(`Driver ${driverName} cannot be assigned — ${licence.label}`);
      const medical = medicalFitnessStatus(
        driver.medical_fitness_expiry ? String(driver.medical_fitness_expiry).slice(0, 10) : null,
      );
      if (medical.status === 'expired') conflicts.push(`Driver ${driverName} cannot be assigned — ${medical.label}`);
    }
    for (const leave of leaves || []) {
      conflicts.push(
        `Driver ${driverName} is on leave: Approved ${leave.leave_type} leave (${leave.start_date} → ${leave.end_date})`,
      );
    }
    for (const other of driverLegs || []) {
      if (!intervalsOverlap(leg.departure_time, leg.arrival_time, other.departure_time, other.arrival_time)) continue;
      conflicts.push(
        `Driver ${driverName} is already assigned to ${other.trip_number || 'another trip'} ` +
        `${other.leg_code || ''} (${other.origin} → ${other.destination})`,
      );
    }
    for (const dup of duplicates || []) {
      conflicts.push(`Driver ${driverName} is already assigned to bus ${dup.plate_number || 'another bus'} on this leg`);
    }
  }

  // Review fix 12: second driver gets the same approval-time checks.
  if (secondDriverId) {
    const secondName = secondDriver?.name || 'Second driver';
    if (driverId && secondDriverId === driverId) {
      conflicts.push('Second driver must be different from the primary driver');
    } else if (!secondDriver || secondDriver.is_active === false) {
      conflicts.push(secondDriver ? `Second driver ${secondName} account is not active` : 'Second driver not found or inactive');
    } else if (!secondDriver.has_driver_role) {
      conflicts.push(`Second driver ${secondName} is not an active driver`);
    } else {
      if (secondDriver.driver_status && secondDriver.driver_status !== 'active') {
        conflicts.push(`Second driver ${secondName} is not active (${secondDriver.driver_status})`);
      }
      const secondLicence = licenseStatus(
        secondDriver.license_expiry ? String(secondDriver.license_expiry).slice(0, 10) : null,
      );
      if (secondLicence.status === 'expired') {
        conflicts.push(`Second driver ${secondName} cannot be assigned — ${secondLicence.label}`);
      }
      const secondMedical = medicalFitnessStatus(
        secondDriver.medical_fitness_expiry
          ? String(secondDriver.medical_fitness_expiry).slice(0, 10)
          : null,
      );
      if (secondMedical.status === 'expired') {
        conflicts.push(`Second driver ${secondName} cannot be assigned — ${secondMedical.label}`);
      }
    }
    for (const leave of secondLeaves || []) {
      conflicts.push(
        `Second driver ${secondName} is on leave: Approved ${leave.leave_type} leave (${leave.start_date} → ${leave.end_date})`,
      );
    }
    for (const other of secondLegs || []) {
      if (!intervalsOverlap(leg.departure_time, leg.arrival_time, other.departure_time, other.arrival_time)) continue;
      conflicts.push(
        `Second driver ${secondName} is already assigned to ${other.trip_number || 'another trip'} ` +
        `${other.leg_code || ''} (${other.origin} → ${other.destination})`,
      );
    }
    for (const dup of secondDuplicates || []) {
      conflicts.push(
        `Second driver ${secondName} is already assigned to bus ${dup.plate_number || 'another bus'} on this leg`,
      );
    }
  }

  return conflicts;
}

/**
 * D17: pending (proposed) own-fleet assignments with live conflicts.
 * Visible to approvers in the Dispatch approvals list.
 */
export async function listPendingApprovals(tenantId: string) {
  const rows = await query<any>(
    `SELECT a.id AS assignment_id, a.trip_leg_id AS leg_id, a.bus_id, a.driver_id, a.second_driver_id,
            a.proposed_by, a.proposed_at, a.notes,
            b.plate_number, b.capacity_seated, b.status AS bus_status,
            du.name AS driver_name, sd.name AS second_driver_name, pu.name AS proposed_by_name,
            tl.leg_code, tl.trip_id, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.origin, tl.destination,
            COALESCE(NULLIF(pass.passenger_count, 0), t.no_of_pax, tl.pax_planned, 0)::int AS passenger_count,
            t.trip_number
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
       LEFT JOIN users pu ON pu.id = a.proposed_by
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS passenger_count FROM trip_passengers WHERE trip_id = t.id
       ) pass ON true
      WHERE a.tenant_id = $1
        AND a.approval_status = 'proposed'
        AND tl.status NOT IN ('completed', 'cancelled')
        AND t.status NOT IN ('completed', 'cancelled')
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.leg_no, a.created_at`,
    [tenantId],
  );

  const approvals: any[] = [];
  for (const row of rows || []) {
    const conflicts = await collectProposalConflicts(
      tenantId,
      {
        id: row.leg_id,
        leg_date: row.leg_date,
        departure_time: row.departure_time,
        arrival_time: row.arrival_time,
        origin: row.origin,
        destination: row.destination,
      },
      row.bus_id || null,
      row.driver_id || null,
      row.second_driver_id || null,
      row.assignment_id,
    );
    approvals.push({
      assignmentId: row.assignment_id,
      legId: row.leg_id,
      legCode: row.leg_code || null,
      tripId: row.trip_id,
      tripNumber: row.trip_number || null,
      legDate: row.leg_date instanceof Date
        ? row.leg_date.toISOString().slice(0, 10)
        : String(row.leg_date || '').slice(0, 10),
      departureTime: row.departure_time ? String(row.departure_time).slice(0, 5) : null,
      arrivalTime: row.arrival_time ? String(row.arrival_time).slice(0, 5) : null,
      origin: row.origin || '',
      destination: row.destination || '',
      passengerCount: Number(row.passenger_count || 0),
      busId: row.bus_id || null,
      plateNumber: row.plate_number || null,
      capacitySeated: Number(row.capacity_seated || 0),
      driverId: row.driver_id || null,
      driverName: row.driver_name || null,
      secondDriverId: row.second_driver_id || null,
      secondDriverName: row.second_driver_name || null,
      proposedBy: row.proposed_by || null,
      proposedByName: row.proposed_by_name || null,
      proposedAt: row.proposed_at || null,
      conflicts,
    });
  }
  return approvals;
}

/**
 * D17: approve a proposed assignment. Conflicts are re-checked at approval
 * time; the driver is notified only now.
 */
export async function approveAssignment(
  tenantId: string,
  assignmentId: string,
  actor?: StatusActor,
) {
  const row = await queryOne<any>(
    `SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id, a.approval_status,
            a.change_reason, a.proposed_at, a.notes,
            tl.trip_id, tl.leg_no, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.origin, tl.destination, tl.origin_location_id, tl.destination_location_id,
            tl.status AS leg_status, tl.required_vehicle_count, tl.trip_vehicles_required,
            tl.pax_planned, tl.no_of_pax,
            t.trip_number, t.trip_title, t.status AS trip_status,
            t.closing_status AS trip_closing_status, t.no_of_pax AS trip_no_of_pax,
            t.group_leader, t.agent_id, c.name AS agent_name,
            b.plate_number, du.name AS driver_name, sd.name AS second_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
      WHERE a.id = $1 AND a.tenant_id = $2`,
    [assignmentId, tenantId],
  );
  if (!row) throw new NotFoundError('Assignment not found');
  if ((row.approval_status || 'approved') !== 'proposed') {
    throw new ConflictError('This assignment is not pending approval');
  }
  if (['completed', 'cancelled'].includes(row.leg_status) || ['completed', 'cancelled'].includes(row.trip_status)) {
    throw new ConflictError('Cannot approve an assignment on a completed or cancelled leg/trip');
  }
  if (row.trip_closing_status === 'closed' || row.trip_closing_status === 'locked') {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }

  const conflicts = await collectProposalConflicts(
    tenantId,
    {
      id: row.trip_leg_id,
      leg_date: row.leg_date,
      departure_time: row.departure_time,
      arrival_time: row.arrival_time,
      origin: row.origin,
      destination: row.destination,
    },
    row.bus_id || null,
    row.driver_id || null,
    row.second_driver_id || null,
    assignmentId,
  );
  if (conflicts.length > 0) {
    throw new ConflictError(`Assignment cannot be approved: ${conflicts.join('; ')}`);
  }

  const updatedRows = await query<{ id: string }>(
    `UPDATE trip_leg_assignments
        SET approval_status = 'approved',
            approved_by = $3,
            approved_at = NOW(),
            rejected_by = NULL,
            rejected_reason = NULL,
            notified_at = NULL,
            updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND approval_status = 'proposed'
      RETURNING id`,
    [assignmentId, tenantId, actor?.userId ?? null],
  );
  if (!updatedRows || updatedRows.length === 0) {
    throw new ConflictError('This assignment is no longer pending approval');
  }

  await syncTripRollup(tenantId, row.trip_id);
  await syncLegAssignmentStatus(tenantId, row.trip_leg_id, actor);
  const leg = await getLegById(tenantId, row.trip_leg_id);

  await recordAssignmentHistory({
    tenantId,
    legId: row.trip_leg_id,
    assignmentId,
    action: 'approved',
    busId: row.bus_id || null,
    driverId: row.driver_id || null,
    secondDriverId: row.second_driver_id || null,
    reason: null,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: leg.legCode ?? row.leg_code ?? null,
      legDate: String(row.leg_date || '').slice(0, 10),
      approvalStatus: 'approved',
      busPlate: row.plate_number ?? null,
      driverId: row.driver_id || null,
      driverName: row.driver_name || null,
      secondDriverId: row.second_driver_id || null,
      secondDriverName: row.second_driver_name || null,
    },
  });

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'assignment.approved',
      resource: 'trip_leg',
      resourceId: row.trip_leg_id,
      oldValue: { assignmentId, approvalStatus: 'proposed', busId: row.bus_id, driverId: row.driver_id },
      newValue: { assignmentId, approvalStatus: 'approved', busId: row.bus_id, driverId: row.driver_id },
      ipAddress: null,
      userAgent: null,
    });
  }

  if (row.driver_id) {
    await createNotification({
      tenantId,
      userId: row.driver_id,
      type: 'trip_assigned',
      title: `Trip assigned: ${leg.legCode || row.leg_code || row.trip_leg_id.slice(0, 8)}`,
      message: `Pickup ${leg.origin} → ${leg.destination} at ${leg.departureTime ? String(leg.departureTime).slice(0, 5) : '—'}. ${leg.passengerCount > 0 ? leg.passengerCount : 0} pax${leg.groupLeader ? ` · Group: ${leg.groupLeader}` : ''}.`,
      data: {
        legId: leg.id,
        legCode: leg.legCode,
        tripId: leg.tripId,
        pickupTime: leg.departureTime,
        origin: leg.origin,
        destination: leg.destination,
        pax: leg.passengerCount,
        groupLeader: leg.groupLeader || null,
        bus: row.plate_number || null,
        driver: row.driver_name || null,
      },
      resource: 'trip_leg',
      resourceId: leg.id,
    });
  }

  // D20: the second driver is notified too once the assignment is approved.
  if (row.second_driver_id) {
    await createNotification({
      tenantId,
      userId: row.second_driver_id,
      type: 'trip_assigned',
      title: `Trip assigned: ${leg.legCode || row.leg_code || row.trip_leg_id.slice(0, 8)}`,
      message: `Pickup ${leg.origin} → ${leg.destination} at ${leg.departureTime ? String(leg.departureTime).slice(0, 5) : '—'}. ${leg.passengerCount > 0 ? leg.passengerCount : 0} pax${leg.groupLeader ? ` · Group: ${leg.groupLeader}` : ''}.`,
      data: {
        legId: leg.id,
        legCode: leg.legCode,
        tripId: leg.tripId,
        pickupTime: leg.departureTime,
        origin: leg.origin,
        destination: leg.destination,
        pax: leg.passengerCount,
        groupLeader: leg.groupLeader || null,
        bus: row.plate_number || null,
        driver: row.driver_name || null,
        secondDriver: true,
      },
      resource: 'trip_leg',
      resourceId: leg.id,
    });
  }

  // D23: approval is committed and drivers are notified → tell agent + drivers.
  // A proposal that replaced a prior assignment is an 'assignment_changed'.
  let replacedPrior = String(row.change_reason || '').trim().length > 0;
  if (!replacedPrior) {
    try {
      const replacedRow = await queryOne<{ found: number }>(
        `SELECT 1 AS found
           FROM trip_leg_assignment_history
          WHERE tenant_id = $1 AND trip_leg_id = $2
            AND action = 'replaced'
            AND (assignment_id = $3 OR ($4::timestamptz IS NOT NULL AND created_at >= $4::timestamptz))
          LIMIT 1`,
        [tenantId, row.trip_leg_id, assignmentId, row.proposed_at ?? null],
      );
      replacedPrior = Boolean(replacedRow);
    } catch (err) {
      logger.warn(
        { err, tenantId, legId: row.trip_leg_id, assignmentId },
        'Failed to check assignment replacement history',
      );
    }
  }
  await notifyLegDocumentEvents(
    tenantId,
    [{ legId: row.trip_leg_id, eventType: replacedPrior ? 'assignment_changed' : 'assignment_approved' }],
    actor?.userId ?? null,
  );

  return leg;
}

/** D17: reject a proposed assignment with a mandatory reason. */
export async function rejectAssignment(
  tenantId: string,
  assignmentId: string,
  actor?: StatusActor,
  reason?: string,
) {
  const trimmed = String(reason || '').trim();
  if (!trimmed) {
    throw new ValidationError([{ field: 'reason', message: 'Rejection reason is required' }]);
  }
  const row = await queryOne<any>(
    `SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id, a.approval_status, tl.trip_id,
            tl.leg_code, tl.leg_date, b.plate_number, du.name AS driver_name, sd.name AS second_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
      WHERE a.id = $1 AND a.tenant_id = $2`,
    [assignmentId, tenantId],
  );
  if (!row) throw new NotFoundError('Assignment not found');
  if ((row.approval_status || 'approved') !== 'proposed') {
    throw new ConflictError('This assignment is not pending approval');
  }

  const updatedRows = await query<{ id: string }>(
    `UPDATE trip_leg_assignments
        SET approval_status = 'rejected',
            rejected_by = $3,
            rejected_reason = $4,
            updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND approval_status = 'proposed'
      RETURNING id`,
    [assignmentId, tenantId, actor?.userId ?? null, trimmed],
  );
  if (!updatedRows || updatedRows.length === 0) {
    throw new ConflictError('This assignment is no longer pending approval');
  }

  await syncTripRollup(tenantId, row.trip_id);
  await syncLegAssignmentStatus(tenantId, row.trip_leg_id, actor);

  await recordAssignmentHistory({
    tenantId,
    legId: row.trip_leg_id,
    assignmentId,
    action: 'rejected',
    busId: row.bus_id || null,
    driverId: row.driver_id || null,
    secondDriverId: row.second_driver_id || null,
    reason: trimmed,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: row.leg_code ?? null,
      legDate: String(row.leg_date || '').slice(0, 10),
      approvalStatus: 'rejected',
      busPlate: row.plate_number ?? null,
      driverId: row.driver_id || null,
      driverName: row.driver_name ?? null,
      secondDriverId: row.second_driver_id || null,
      secondDriverName: row.second_driver_name ?? null,
    },
  });

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'assignment.rejected',
      resource: 'trip_leg',
      resourceId: row.trip_leg_id,
      oldValue: { assignmentId, approvalStatus: 'proposed', busId: row.bus_id, driverId: row.driver_id },
      newValue: { assignmentId, approvalStatus: 'rejected', reason: trimmed },
      ipAddress: null,
      userAgent: null,
    });
  }

  return getLegById(tenantId, row.trip_leg_id);
}

/** D17: a proposer withdraws a pending assignment instead of rejecting it. */
export async function withdrawAssignment(
  tenantId: string,
  assignmentId: string,
  actor?: StatusActor,
) {
  const row = await queryOne<any>(
    `SELECT a.id, a.trip_leg_id, a.bus_id, a.driver_id, a.second_driver_id, a.approval_status, tl.trip_id,
            tl.leg_code, tl.leg_date, b.plate_number, du.name AS driver_name, sd.name AS second_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       LEFT JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN users sd ON sd.id = a.second_driver_id
      WHERE a.id = $1 AND a.tenant_id = $2`,
    [assignmentId, tenantId],
  );
  if (!row) throw new NotFoundError('Assignment not found');
  if ((row.approval_status || 'approved') !== 'proposed') {
    throw new ConflictError('This assignment is not pending approval');
  }

  const updatedRows = await query<{ id: string }>(
    `UPDATE trip_leg_assignments
        SET approval_status = 'withdrawn',
            updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND approval_status = 'proposed'
      RETURNING id`,
    [assignmentId, tenantId],
  );
  if (!updatedRows || updatedRows.length === 0) {
    throw new ConflictError('This assignment is no longer pending approval');
  }

  await syncTripRollup(tenantId, row.trip_id);
  await syncLegAssignmentStatus(tenantId, row.trip_leg_id, actor);

  await recordAssignmentHistory({
    tenantId,
    legId: row.trip_leg_id,
    assignmentId,
    action: 'withdrawn',
    busId: row.bus_id || null,
    driverId: row.driver_id || null,
    secondDriverId: row.second_driver_id || null,
    reason: null,
    actorId: actor?.userId ?? null,
    snapshot: {
      legCode: row.leg_code ?? null,
      legDate: String(row.leg_date || '').slice(0, 10),
      approvalStatus: 'withdrawn',
      busPlate: row.plate_number ?? null,
      driverId: row.driver_id || null,
      driverName: row.driver_name ?? null,
      secondDriverId: row.second_driver_id || null,
      secondDriverName: row.second_driver_name ?? null,
    },
  });

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'assignment.withdrawn',
      resource: 'trip_leg',
      resourceId: row.trip_leg_id,
      oldValue: { assignmentId, approvalStatus: 'proposed', busId: row.bus_id, driverId: row.driver_id },
      newValue: { assignmentId, approvalStatus: 'withdrawn' },
      ipAddress: null,
      userAgent: null,
    });
  }

  return getLegById(tenantId, row.trip_leg_id);
}

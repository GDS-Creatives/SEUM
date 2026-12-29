import { query, queryOne } from '../db';
import { CodedError } from '../utils/errors';
import { intervalsOverlap, isBeforeWindow } from '../utils/time';
import { getTripSettings } from './companySettingsService';

export interface LegStatusInput {
  status: string;
  paxActual?: number;
  delayReason?: string;
  estimatedAt?: string;
  cancelReason?: string;
  /** D29: real event time for a queued offline transition. */
  occurredAt?: string;
}

export interface StatusActor {
  userId: string;
  roles: string[];
}

export interface StatusLeg {
  id: string;
  tenant_id: string;
  trip_id: string;
  leg_no: number;
  leg_code: string | null;
  status: string;
  pre_delay_status: string | null;
  leg_type: string | null;
  route_type: string | null;
  origin: string;
  destination: string;
  leg_date: string;
  departure_time: string | null;
  arrival_time: string | null;
  pickup_at: string | null;
  pax_planned: number | null;
  passenger_count: number;
  required_vehicle_count: number | null;
  trip_vehicles_required: number | null;
  origin_location_id: string | null;
  destination_location_id: string | null;
  overnight_flag?: boolean | null;
  assignment_json: Array<{
    id: string;
    busId: string | null;
    plateNumber: string | null;
    capacitySeated: number;
    driverId: string | null;
    driverName: string | null;
    driverLicenseExpiry?: string | null;
    isPartner?: boolean;
    partnerDriverId?: string | null;
    partnerVehicleId?: string | null;
    /** Approved reason recorded when this assignment accepted a vehicle/seat shortage. */
    capacityOverrideReason?: string | null;
  }> | null;
}

const DISPATCH_ROLES = [
  'super_admin',
  'company_admin',
  'operations_manager',
  'fleet_manager',
  'monitoring_control',
  'customer_service',
];

export function requiredVehicles(leg: StatusLeg): number {
  const value = leg.required_vehicle_count ?? leg.trip_vehicles_required ?? 1;
  return Math.max(1, Number(value) || 1);
}

export function assignmentsOf(leg: StatusLeg) {
  return leg.assignment_json || [];
}

/** Status the leg resumes to after a delay. */
export function effectiveStatus(leg: StatusLeg): string {
  if (leg.status !== 'delayed') return leg.status;
  return leg.pre_delay_status || 'assigned';
}

function pickupDate(leg: StatusLeg): Date | null {
  if (leg.pickup_at) {
    const d = new Date(leg.pickup_at);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (leg.departure_time) {
    const d = new Date(`${leg.leg_date}T${leg.departure_time}+03:00`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function transitionError(from: string, to: string) {
  const fromLabel = from.replace(/_/g, ' ');
  const toLabel = to.replace(/_/g, ' ');
  // "en route" and "assigned" start with a vowel sound; "scheduled", "picked up" do not.
  const article = /^[aeiou]/i.test(fromLabel) ? 'an' : 'a';
  return new CodedError('INVALID_LEG_TRANSITION', 422,
    `Cannot move ${article} ${fromLabel} leg to ${toLabel}.`
  );
}

async function assertDispatcherOrAssignedDriver(leg: StatusLeg, actor: StatusActor) {
  const isDispatcher = actor.roles.some((role) => DISPATCH_ROLES.includes(role));
  if (isDispatcher) return;
  const assigned = assignmentsOf(leg).some((a) => a.driverId === actor.userId);
  if (!assigned) {
    throw new CodedError('NOT_YOUR_LEG', 403, 'This leg is not assigned to you.');
  }
}

/** Seats, drivers, conflicts and licenses must all be ready before a leg starts. */
async function assertReadyForDeparture(tenantId: string, leg: StatusLeg) {
  const assignments = assignmentsOf(leg);
  const required = requiredVehicles(leg);
  // A shortage approved with an override reason at assignment time is allowed
  // to depart; every other readiness gate below still applies.
  const hasApprovedOverride = assignments.some(
    (a) => typeof a.capacityOverrideReason === 'string' && a.capacityOverrideReason.trim().length > 0
  );

  if (assignments.length === 0) {
    throw new CodedError('ASSIGN_DRIVER_FIRST', 422, 'Assign a driver first.');
  }
  if (assignments.length < required && !hasApprovedOverride) {
    throw new CodedError('ASSIGN_MORE_VEHICLES', 422,
      `${assignments.length} of ${required} required vehicles assigned.`
    );
  }
  if (assignments.some((a) => !a.driverId && !a.partnerDriverId)) {
    throw new CodedError('ASSIGN_DRIVER_FIRST', 422, 'Assign a driver to every vehicle first.');
  }

  const drivers = assignments
    .map((a) => a.driverId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  const partnerDriverIds = assignments
    .map((a) => a.partnerDriverId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (new Set(drivers).size !== drivers.length || new Set(partnerDriverIds).size !== partnerDriverIds.length) {
    throw new CodedError('DUPLICATE_DRIVER', 422, 'The same driver is assigned to more than one vehicle.');
  }

  const today = new Date().toISOString().slice(0, 10);
  for (const assignment of assignments) {
    if (!assignment.isPartner || !assignment.driverLicenseExpiry) continue;
    if (String(assignment.driverLicenseExpiry).slice(0, 10) < today) {
      throw new CodedError('DRIVER_LICENSE_EXPIRED', 422,
        `Partner driver ${assignment.driverName || ''} has an expired license (${assignment.driverLicenseExpiry}).`
      );
    }
  }

  const seats = assignments.reduce((sum, a) => sum + Number(a.capacitySeated || 0), 0);
  const pax = Number(leg.pax_planned ?? leg.passenger_count ?? 0);
  if (pax > 0 && seats < pax && !hasApprovedOverride) {
    throw new CodedError('SEATS_BELOW_PAX', 422,
      `Seats below pax by ${pax - seats}. Add capacity or record a capacity override with a reason.`
    );
  }

  if (drivers.length > 0) await assertDriversAvailable(tenantId, leg, drivers);
  await assertBusesAvailable(tenantId, leg);
}

async function assertDriversAvailable(tenantId: string, leg: StatusLeg, driverUserIds: string[]) {
  const drivers = await query<any>(
    `SELECT u.id, u.name, u.is_active, d.id AS driver_id, d.status AS driver_status, d.license_expiry,
            d.medical_fitness_expiry
       FROM users u
       LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
      WHERE u.id = ANY($1::uuid[]) AND u.tenant_id = $2`,
    [driverUserIds, tenantId]
  );
  const byUser = new Map(drivers.map((d: any) => [d.id, d]));

  for (const userId of driverUserIds) {
    const driver = byUser.get(userId);
    if (!driver || !driver.is_active) {
      throw new CodedError('DRIVER_UNAVAILABLE', 422, 'An assigned driver account is no longer active.');
    }
    if (driver.driver_status && driver.driver_status !== 'active') {
      throw new CodedError('DRIVER_UNAVAILABLE', 422,
        `Driver ${driver.name} is not active (${driver.driver_status}).`
      );
    }
    if (driver.license_expiry && String(driver.license_expiry).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
      throw new CodedError('DRIVER_LICENSE_EXPIRED', 422,
        `Driver ${driver.name} has an expired license (${driver.license_expiry}).`
      );
    }
    if (driver.medical_fitness_expiry && String(driver.medical_fitness_expiry).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
      throw new CodedError('DRIVER_MEDICAL_EXPIRED', 422,
        `Driver ${driver.name} has an expired medical fitness certificate (${driver.medical_fitness_expiry}).`
      );
    }
  }

  const driverIds = drivers.map((d: any) => d.driver_id).filter(Boolean);
  if (driverIds.length > 0) {
    const leaves = await query<any>(
      `SELECT driver_id, leave_type, start_date, end_date
         FROM driver_leaves
        WHERE tenant_id = $1 AND status = 'approved' AND deleted_at IS NULL
          AND driver_id = ANY($2::uuid[])
          AND start_date <= $3 AND end_date >= $3`,
      [tenantId, driverIds, leg.leg_date]
    );
    if (leaves.length > 0) {
      const leave = leaves[0];
      throw new CodedError('DRIVER_ON_LEAVE', 422,
        `An assigned driver is on approved ${leave.leave_type} leave (${leave.start_date} to ${leave.end_date}).`
      );
    }
  }

  const conflicts = await query<any>(
    `SELECT a.driver_id, tl.leg_code, tl.origin, tl.destination,
            tl.departure_time, tl.arrival_time, t.trip_number
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE a.tenant_id = $1
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
        AND a.driver_id = ANY($2::uuid[])
        AND tl.leg_date = $3
        AND tl.id <> $4
        AND tl.status NOT IN ('completed', 'cancelled')`,
    [tenantId, driverUserIds, leg.leg_date, leg.id]
  );
  const conflict = conflicts.find((c: any) =>
    intervalsOverlap(leg.departure_time, leg.arrival_time, c.departure_time, c.arrival_time)
  );
  if (conflict) {
    throw new CodedError('DRIVER_BUSY', 422,
      `A driver is already on ${conflict.trip_number || 'another trip'} ${conflict.leg_code || ''} ` +
        `(${conflict.origin} to ${conflict.destination}).`.trim()
    );
  }
}

async function assertBusesAvailable(tenantId: string, leg: StatusLeg) {
  const busIds = assignmentsOf(leg)
    .map((a) => a.busId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (busIds.length === 0) return;

  const conflicts = await query<any>(
    `SELECT a.bus_id, b.plate_number, tl.leg_code, tl.origin, tl.destination,
            tl.departure_time, tl.arrival_time, t.trip_number
       FROM trip_leg_assignments a
       JOIN buses b ON b.id = a.bus_id
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE a.tenant_id = $1
        AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
        AND a.bus_id = ANY($2::uuid[])
        AND tl.leg_date = $3
        AND tl.id <> $4
        AND tl.status NOT IN ('completed', 'cancelled')`,
    [tenantId, busIds, leg.leg_date, leg.id]
  );
  const conflict = conflicts.find((c: any) =>
    intervalsOverlap(leg.departure_time, leg.arrival_time, c.departure_time, c.arrival_time)
  );
  if (conflict) {
    throw new CodedError('BUS_BUSY', 422,
      `Bus ${conflict.plate_number} is already on ${conflict.trip_number || 'another trip'} ` +
        `${conflict.leg_code || ''} (${conflict.origin} to ${conflict.destination}).`.trim()
    );
  }
}

/** Validate a status change. Throws a 422/403 CodedError with a stable code. */
export async function assertLegTransition(
  tenantId: string,
  leg: StatusLeg,
  input: LegStatusInput,
  actor: StatusActor
): Promise<void> {
  const target = input.status;
  const effective = effectiveStatus(leg);

  if (target === 'delayed') {
    if (leg.status === 'completed' || leg.status === 'cancelled') {
      throw transitionError(leg.status, target);
    }
    if (!input.delayReason) {
      throw new CodedError('DELAY_REASON_REQUIRED', 422, 'Enter a reason for the delay.');
    }
    if (!input.estimatedAt) {
      throw new CodedError('DELAY_ETA_REQUIRED', 422, 'Enter a new estimated pickup time.');
    }
    return;
  }

  if (target === 'cancelled') {
    if (leg.status === 'completed' || leg.status === 'cancelled') {
      throw transitionError(leg.status, target);
    }
    if (!input.cancelReason) {
      throw new CodedError('CANCEL_REASON_REQUIRED', 422, 'Enter a reason for cancelling the leg.');
    }
    return;
  }

  switch (target) {
    case 'assigned': {
      if (effective !== 'scheduled') throw transitionError(effective, target);
      await assertReadyForDeparture(tenantId, leg);
      return;
    }
    case 'en_route': {
      if (effective !== 'scheduled' && effective !== 'assigned') {
        throw transitionError(effective, target);
      }
      await assertReadyForDeparture(tenantId, leg);
      await assertDispatcherOrAssignedDriver(leg, actor);

      const settings = await getTripSettings(tenantId);
      const pickup = pickupDate(leg);
      if (pickup && isBeforeWindow(pickup, settings.legStartWindowMin)) {
        throw new CodedError('LEG_START_TOO_EARLY', 422,
          `This leg can only be started ${settings.legStartWindowMin} minutes before pickup.`
        );
      }
      return;
    }
    case 'at_pickup': {
      if (effective !== 'en_route') throw transitionError(effective, target);
      return;
    }
    case 'picked_up': {
      if (effective !== 'at_pickup') throw transitionError(effective, target);
      if (input.paxActual === undefined || input.paxActual === null) {
        throw new CodedError('PAX_ACTUAL_REQUIRED', 422, 'Enter the actual passenger count before marking picked up.');
      }
      return;
    }
    case 'completed': {
      if (effective !== 'picked_up') throw transitionError(effective, target);
      return;
    }
    default:
      throw new CodedError('INVALID_LEG_STATUS', 422, `Unknown leg status ${target}.`);
  }
}

/** Recompute trips.ops_status from the legs. Never set by hand. */
export async function recalcTripOpsStatus(tenantId: string, tripId: string): Promise<string> {
  // B10/B16: counts and update run in one statement, so callers do not pay two
  // sequential database round-trips on every leg change.
  const row = await queryOne<{ ops_status: string }>(
    `UPDATE trips t
        SET ops_status = CASE
              WHEN t.status = 'cancelled' THEN 'cancelled'
              WHEN c.total = 0 THEN 'confirmed'
              WHEN c.cancelled = c.total THEN 'cancelled'
              WHEN c.completed + c.cancelled = c.total AND c.completed > 0 THEN 'completed_waiting_closing'
              WHEN c.completed > 0 OR c.active > 0 THEN 'in_progress'
              ELSE 'confirmed'
            END,
            status = CASE
              WHEN t.status = 'cancelled' THEN t.status
              WHEN c.total = 0 THEN 'scheduled'
              WHEN c.cancelled = c.total THEN 'cancelled'
              WHEN c.completed + c.cancelled = c.total AND c.completed > 0 THEN 'completed'
              WHEN c.completed > 0 OR c.active > 0 THEN 'en_route'
              ELSE 'scheduled'
            END,
            updated_at = NOW()
       FROM (
         SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
                COUNT(*) FILTER (WHERE status IN ('en_route', 'at_pickup', 'picked_up', 'delayed'))::int AS active
           FROM trip_legs
          WHERE trip_id = $1 AND tenant_id = $2
       ) c
      WHERE t.id = $1 AND t.tenant_id = $2
      RETURNING t.ops_status`,
    [tripId, tenantId]
  );
  return row?.ops_status || 'confirmed';
}

function allowanceLegType(leg: StatusLeg): string {
  if (leg.leg_type) return leg.leg_type;
  switch (leg.route_type) {
    case 'arrival':
    case 'departure':
    case 'intracity':
    case 'ziyarah':
      return leg.route_type;
    case 'transfer':
    case 'intercity':
      return 'intercity';
    default:
      return 'intercity';
  }
}

/**
 * Completing a leg creates one pending allowance per assigned driver, using
 * the best matching rule (city pair first, then leg type, then broadest).
 * Safe to re-run: the (leg_id, driver_id) unique key prevents duplicates.
 *
 * D20: when a slot has a second driver, the company's
 * dualDriverAllowancePolicy decides the amounts:
 *   - 'split'      → the computed allowance is split 50/50 (remainder on primary)
 *   - 'full_both'  → both drivers get the full allowance
 *   - 'first_only' → only the primary driver gets it (legacy behaviour)
 */
export async function createAllowancesForLeg(tenantId: string, leg: StatusLeg): Promise<number> {
  const assignments = await query<{ driver_id: string; second_driver_id?: string | null }>(
    `SELECT d.id AS driver_id, sd.id AS second_driver_id
       FROM trip_leg_assignments a
       JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
       LEFT JOIN drivers sd ON sd.user_id = a.second_driver_id AND sd.deleted_at IS NULL
      WHERE a.trip_leg_id = $1 AND a.driver_id IS NOT NULL
        AND COALESCE(a.approval_status, 'approved') = 'approved'`,
    [leg.id]
  );
  if (assignments.length === 0) return 0;

  const hasSecondDriver = assignments.some((row) => Boolean(row.second_driver_id));
  let policy: 'split' | 'full_both' | 'first_only' = 'first_only';
  if (hasSecondDriver) {
    const settings = await getTripSettings(tenantId);
    const configured = (settings as any)?.dualDriverAllowancePolicy;
    policy = configured === 'full_both' || configured === 'first_only' || configured === 'split'
      ? configured
      : 'split';
  }

  const cities = await queryOne<{ from_city: string | null; to_city: string | null }>(
    `SELECT COALESCE(ol.city, tl.origin) AS from_city,
            COALESCE(dl.city, tl.destination) AS to_city
       FROM trip_legs tl
       LEFT JOIN locations ol ON ol.id = tl.origin_location_id
       LEFT JOIN locations dl ON dl.id = tl.destination_location_id
      WHERE tl.id = $1`,
    [leg.id]
  );

  const rule = await queryOne<{ id: string; amount: string }>(
    `SELECT id, amount
       FROM allowance_rules
      WHERE tenant_id = $1 AND is_active = TRUE AND leg_type = $2
        AND (from_city IS NULL OR from_city = $3)
        AND (to_city IS NULL OR to_city = $4)
        AND (overnight IS NULL OR overnight = $5)
      ORDER BY (from_city IS NOT NULL AND to_city IS NOT NULL) DESC,
               (from_city IS NOT NULL) DESC,
               (overnight IS NOT NULL) DESC,
               amount DESC
      LIMIT 1`,
    [
      tenantId,
      allowanceLegType(leg),
      cities?.from_city ?? null,
      cities?.to_city ?? null,
      leg.overnight_flag ?? false,
    ]
  );
  if (!rule) return 0;

  const fullAmount = Number(rule.amount);
  // Split 50/50; the rounding remainder (if any) stays with the primary driver.
  const secondHalfCents = Number.isFinite(fullAmount) ? Math.floor((fullAmount * 100) / 2) : 0;
  const secondAmount = (secondHalfCents / 100).toFixed(2);
  const primarySplitAmount = (Math.round((fullAmount * 100 - secondHalfCents)) / 100).toFixed(2);

  let inserted = 0;
  const insertAllowance = async (driverId: string, amount: string) => {
    const result = await query<{ id: string }>(
      `INSERT INTO driver_allowances (tenant_id, driver_id, leg_id, amount, rule_id, status)
       VALUES ($1, $2, $3, $4, $5, 'pending')
       ON CONFLICT (leg_id, driver_id) DO NOTHING
       RETURNING id`,
      [tenantId, driverId, leg.id, amount, rule.id]
    );
    inserted += result.length;
  };

  for (const row of assignments) {
    if (!row.driver_id) continue;
    if (policy === 'first_only' || !row.second_driver_id) {
      await insertAllowance(row.driver_id, rule.amount);
      continue;
    }
    if (policy === 'full_both') {
      await insertAllowance(row.driver_id, rule.amount);
      await insertAllowance(row.second_driver_id, rule.amount);
      continue;
    }
    // split
    await insertAllowance(row.driver_id, primarySplitAmount);
    await insertAllowance(row.second_driver_id, secondAmount);
  }
  return inserted;
}

import { v4 as uuid } from 'uuid';
import { query, queryOne, transaction } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';
import { intervalsOverlap } from '../utils/time';
import { createAuditLog } from '../middleware/audit';
import { createNotification } from './notificationService';
import {
  assertLegTransition,
  createAllowancesForLeg,
  recalcTripOpsStatus,
  type LegStatusInput,
  type StatusActor,
  type StatusLeg,
} from './tripLegWorkflowService';
import type {
  BulkLegAssignmentInput,
  BulkTripAssignInput,
  DriverAvailabilityQuery,
  LegAssignmentInput,
  TripLegQuery,
  UpdateLegAssignmentInput,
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
}

interface AssignmentRow {
  id: string;
  tenant_id: string;
  trip_leg_id: string;
  bus_id: string;
  driver_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function mapAssignment(a: any) {
  return {
    id: a.id,
    tripLegId: a.tripLegId ?? a.trip_leg_id,
    busId: a.busId ?? a.bus_id,
    plateNumber: a.plateNumber ?? a.plate_number ?? null,
    make: a.make ?? null,
    model: a.model ?? null,
    vehicleType: a.vehicleType ?? a.vehicle_type ?? null,
    capacitySeated: Number(a.capacitySeated ?? a.capacity_seated ?? 0),
    driverId: a.driverId ?? a.driver_id ?? null,
    driverName: a.driverName ?? a.driver_name ?? null,
    driverLicenseExpiry: a.licenseExpiry ?? a.license_expiry ?? null,
    notes: a.notes ?? null,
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

export function licenseStatus(expiry: string | null | undefined): {
  status: 'valid' | 'expiring_soon' | 'expired' | 'missing';
  label: string;
} {
  if (!expiry) return { status: 'missing', label: 'No license expiry on file' };
  const today = new Date().toISOString().slice(0, 10);
  if (expiry < today) return { status: 'expired', label: `License expired on ${expiry}` };
  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  if (expiry <= soon) return { status: 'expiring_soon', label: `License expires on ${expiry}` };
  return { status: 'valid', label: `License valid until ${expiry}` };
}

/**
 * A leg is fully assigned when every required vehicle is assigned AND each one
 * has a driver. This is the single definition used by the leg view, the
 * assignment sync and the workflow gates.
 */
export function isFullyAssigned(
  assignments: Array<{ driverId: string | null }>,
  requiredVehicles: number | null | undefined
): boolean {
  const needed = Math.max(1, Number(requiredVehicles ?? 1) || 1);
  return assignments.length >= needed && assignments.every((a) => !!a.driverId);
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
    estimatedAt: row.estimated_at,
    atPickupAt: row.at_pickup_at,
    pickedUpAt: row.picked_up_at,
    cancelReason: row.cancel_reason,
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
  SELECT tl.*, t.trip_number, t.trip_title, t.status AS trip_status, t.no_of_pax,
         t.group_leader, t.group_leader_no,
         t.agent_id AS agent_id, c.name AS agent_name,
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
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS passenger_count FROM trip_passengers WHERE trip_id = t.id
    ) pass ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS assigned_bus_count,
             COALESCE(SUM(b.capacity_seated), 0)::int AS assigned_capacity,
             json_agg(json_build_object(
               'id', a.id, 'tripLegId', a.trip_leg_id, 'busId', b.id,
               'plateNumber', b.plate_number, 'make', b.make, 'model', b.model,
               'vehicleType', b.vehicle_type, 'capacitySeated', b.capacity_seated,
               'driverId', a.driver_id, 'driverName', du.name,
               'licenseExpiry', d.license_expiry, 'notes', a.notes
             ) ORDER BY b.plate_number) AS assignment_json
        FROM trip_leg_assignments a
        JOIN buses b ON b.id = a.bus_id
        LEFT JOIN users du ON du.id = a.driver_id
        LEFT JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
       WHERE a.trip_leg_id = tl.id
    ) agg ON true
`;

export async function listDispatchLegs(tenantId: string, params: TripLegQuery) {
  const conditions: string[] = ['tl.tenant_id = $1', 't.deleted_at IS NULL'];
  const values: any[] = [tenantId];
  let idx = 2;

  if (params.status) {
    conditions.push(`tl.status = $${idx++}`);
    values.push(params.status);
  } else {
    conditions.push(`tl.status <> 'cancelled'`);
  }
  if (params.tripId) { conditions.push(`tl.trip_id = $${idx++}`); values.push(params.tripId); }
  // Default range: today → today + 2 days when no date range is given.
  if (!params.date && !params.startDate && !params.endDate) {
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    conditions.push(`tl.leg_date >= $${idx++}`); values.push(today);
    conditions.push(`tl.leg_date <= $${idx++}`); values.push(end);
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
  const countRow = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM trip_legs tl
     JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
     LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
     WHERE ${where}`,
    values,
  );
  const total = countRow?.count ?? 0;

  const offset = (params.page - 1) * params.pageSize;
  const rows = await query<LegRow>(
    `${LEG_SELECT} WHERE ${where}
     ORDER BY tl.leg_date, tl.departure_time NULLS LAST, t.trip_number, tl.leg_no
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset],
  );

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

async function getLegRow(tenantId: string, legId: string) {
  const row = await queryOne<LegRow>(
    `${LEG_SELECT} WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!row) throw new NotFoundError('Trip leg not found');
  return row;
}

export async function updateLeg(tenantId: string, legId: string, input: UpdateTripLegInput) {
  const leg = await getLegRow(tenantId, legId);
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot edit a leg on a ${leg.trip_status} trip`);
  }

  const fieldMap: Record<string, string> = {
    origin: 'origin',
    destination: 'destination',
    legDate: 'leg_date',
    departureTime: 'departure_time',
    arrivalTime: 'arrival_time',
    overnightFlag: 'overnight_flag',
    routeType: 'route_type',
    notes: 'notes',
    requiredVehicleCount: 'required_vehicle_count',
    vehicleType: 'vehicle_type',
  };
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  for (const [key, col] of Object.entries(fieldMap)) {
    if ((input as any)[key] !== undefined) {
      fields.push(`${col} = $${idx++}`);
      values.push((input as any)[key]);
    }
  }
  if (fields.length > 0) {
    fields.push('updated_at = NOW()');
    values.push(legId, tenantId);
    await query(
      `UPDATE trip_legs SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values,
    );
  }
  return getLegById(tenantId, legId);
}

export async function updateLegStatus(
  tenantId: string,
  legId: string,
  input: LegStatusInput,
  actor: StatusActor
) {
  const leg = await getLegRow(tenantId, legId);
  const status = input.status;

  if (leg.status === 'cancelled' && status !== 'cancelled') {
    throw new ConflictError('Cancelled legs cannot be reopened');
  }

  await assertLegTransition(tenantId, leg as unknown as StatusLeg, input, actor);

  const fields = ['status = $1', 'updated_at = NOW()'];
  const values: any[] = [status];
  let idx = 2;

  if (status === 'en_route') {
    fields.push('started_at = COALESCE(started_at, NOW())', 'pre_delay_status = NULL');
  }
  if (status === 'at_pickup') {
    fields.push('at_pickup_at = NOW()', 'pre_delay_status = NULL');
  }
  if (status === 'picked_up') {
    fields.push('pax_actual = $' + idx++);
    values.push(input.paxActual);
    fields.push('picked_up_at = NOW()', 'pre_delay_status = NULL');
  }
  if (status === 'completed') {
    fields.push('started_at = COALESCE(started_at, NOW())');
    fields.push('picked_up_at = COALESCE(picked_up_at, NOW())');
    fields.push('completed_at = NOW()', 'pre_delay_status = NULL');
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
  if (status === 'cancelled') {
    fields.push('cancel_reason = $' + idx++);
    values.push(input.cancelReason);
    fields.push('pre_delay_status = NULL');
  }

  values.push(legId, tenantId);
  await query(
    `UPDATE trip_legs
        SET ${fields.join(', ')}
      WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
    values
  );

  if (status === 'cancelled') {
    // A cancelled leg must not hold a bus or driver.
    await query('DELETE FROM trip_leg_assignments WHERE trip_leg_id = $1 AND tenant_id = $2', [
      legId,
      tenantId,
    ]);
    await syncTripRollup(tenantId, leg.trip_id);
  }

  if (status === 'completed') {
    await createAllowancesForLeg(tenantId, leg as unknown as StatusLeg);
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
    },
    ipAddress: null,
    userAgent: null,
  });

  return getLegById(tenantId, legId);
}

export async function listLegAssignments(tenantId: string, legId: string) {
  const leg = await getLegRow(tenantId, legId);
  return { leg: mapLeg(leg), assignments: (leg.assignment_json || []).map(mapAssignment) };
}

export async function getTripLegAssignments(tenantId: string, tripId: string) {
  const rows = await query<any>(
    `SELECT a.*, tl.leg_no, tl.leg_code, tl.origin, tl.destination, tl.leg_date,
            b.plate_number, b.make, b.model, b.vehicle_type, b.capacity_seated,
            du.name AS driver_name, d.license_expiry
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN buses b ON b.id = a.bus_id
       LEFT JOIN users du ON du.id = a.driver_id
       LEFT JOIN drivers d ON d.user_id = a.driver_id AND d.deleted_at IS NULL
      WHERE a.tenant_id = $1 AND tl.trip_id = $2
      ORDER BY tl.leg_no, b.plate_number`,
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

  const drivers = await query<DriverRow>(
    `SELECT DISTINCT u.id, u.name, u.email,
            d.id AS driver_id, d.license_number, d.license_expiry, d.license_category,
            d.status AS driver_status
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
      WHERE ${conditions.join(' AND ')}
      ORDER BY u.name`,
    values,
  );

  // Approved leaves covering the requested date.
  const leaves = await query<any>(
    `SELECT l.driver_id, l.leave_type, l.start_date, l.end_date
       FROM driver_leaves l
      WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
        AND l.start_date <= $2 AND l.end_date >= $2`,
    [tenantId, params.date],
  );
  const leaveByDriver = new Map<string, any>();
  for (const l of leaves) leaveByDriver.set(l.driver_id, l);

  // Leg-level assignments on the same date (excluding the leg being edited).
  const legConflicts = await query<any>(
    `SELECT a.driver_id, tl.id AS leg_id, tl.leg_code, tl.origin, tl.destination,
            tl.departure_time, tl.arrival_time, t.trip_number
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id
      WHERE a.tenant_id = $1 AND a.driver_id IS NOT NULL
        AND tl.leg_date = $2 AND tl.status NOT IN ('completed', 'cancelled')
        AND ($3::uuid IS NULL OR tl.id <> $3)`,
    [tenantId, params.date, params.legId || null],
  );

  // Legacy trip-level driver assignments on the same date.
  const tripConflicts = await query<any>(
    `SELECT t.driver_id, t.id AS trip_id, t.trip_number, t.scheduled_start_time,
            t.scheduled_end_time, r.origin, r.destination
       FROM trips t
       LEFT JOIN routes r ON r.id = t.route_id
      WHERE t.tenant_id = $1 AND t.driver_id IS NOT NULL
        AND t.scheduled_date = $2 AND t.status NOT IN ('completed', 'cancelled')
        AND ($3::uuid IS NULL OR t.id <> (SELECT trip_id FROM trip_legs WHERE id = $3))`,
    [tenantId, params.date, params.legId || null],
  );

  const result = drivers.map((d) => {
    const license = licenseStatus(d.license_expiry);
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
 * Travel time in minutes between two locations for a tenant.
 * Returns null when no travel time is configured.
 */
export async function getTravelTime(
  tenantId: string,
  fromLocationId: string | null,
  toLocationId: string | null
): Promise<number | null> {
  if (!fromLocationId || !toLocationId) return null;
  const row = await queryOne<{ minutes: number }>(
    `SELECT minutes FROM location_travel_times
      WHERE tenant_id = $1 AND from_location_id = $2 AND to_location_id = $3`,
    [tenantId, fromLocationId, toLocationId]
  );
  return row?.minutes ?? null;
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

async function assertDriverAssignable(
  tenantId: string,
  leg: LegRow,
  driverId: string,
  excludeAssignmentId?: string,
) {
  const driver = await queryOne<any>(
    `SELECT u.id, u.name, d.id AS driver_id, d.license_expiry
       FROM users u
       LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
      WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true`,
    [driverId, tenantId],
  );
  if (!driver) throw new NotFoundError('Driver not found');

  const availability = await getDriverAvailability(tenantId, {
    date: leg.leg_date,
    startTime: leg.departure_time || undefined,
    endTime: leg.arrival_time || undefined,
    legId: leg.id,
  });
  const entry = availability.drivers.find((d) => d.id === driverId);
  if (entry?.availability === 'on_leave') {
    throw new ConflictError(`Driver ${entry.name} is on leave: ${entry.conflictingLeg}`);
  }
  if (entry?.availability === 'busy') {
    throw new ConflictError(`Driver ${entry.name} is already assigned: ${entry.conflictingLeg}`);
  }
  if (entry?.licenseStatus === 'expired') {
    throw new ConflictError(`Driver ${entry.name} cannot be assigned — ${entry.licenseLabel}`);
  }

  const duplicate = await queryOne<any>(
    `SELECT a.id, b.plate_number
       FROM trip_leg_assignments a JOIN buses b ON b.id = a.bus_id
      WHERE a.trip_leg_id = $1 AND a.driver_id = $2 AND ($3::uuid IS NULL OR a.id <> $3)`,
    [leg.id, driverId, excludeAssignmentId || null],
  );
  if (duplicate) {
    throw new ConflictError(`Driver is already assigned to bus ${duplicate.plate_number} on this leg`);
  }

  // Travel-time-aware conflict check against the driver's other legs on the same date.
  const existingAssignments = await query<any>(
    `SELECT tl.id, tl.departure_time, tl.arrival_time,
            tl.origin_location_id, tl.destination_location_id,
            tl.leg_date, t.trip_number, t.trip_title
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE a.driver_id = $1 AND tl.tenant_id = $2
        AND tl.leg_date = $3
        AND tl.status NOT IN ('completed', 'cancelled')
        AND tl.id <> $4`,
    [driverId, tenantId, leg.leg_date, leg.id]
  );
  for (const other of existingAssignments) {
    const travel = await getTravelTime(
      tenantId,
      other.destination_location_id,
      leg.origin_location_id
    );
    if (
      conflictsWithTravel(
        other.departure_time, other.arrival_time, other.destination_location_id,
        leg.departure_time, leg.arrival_time, leg.origin_location_id,
        travel
      )
    ) {
      throw new ConflictError(
        `Driver is already on leg ${other.trip_number} (${other.trip_title}) ` +
        `which ends too close to this leg's pickup (${travel ?? 0} min travel from its destination).`
      );
    }
  }

  return driver;
}

export async function syncTripRollup(tenantId: string, tripId: string) {
  // trips.bus_id / driver_id are read by legacy reports and services. They are a
  // derived rollup of the first leg assignment — never the source of truth.
  await query(
    `UPDATE trips t
        SET bus_id = sub.bus_id,
            driver_id = sub.driver_id,
            updated_at = NOW()
       FROM (
         SELECT DISTINCT ON (l.trip_id)
                l.trip_id,
                a.bus_id,
                a.driver_id
           FROM trip_leg_assignments a
           JOIN trip_legs l ON l.id = a.trip_leg_id
          WHERE l.trip_id = $1 AND l.tenant_id = $2
          ORDER BY l.trip_id, l.leg_no, a.created_at
       ) sub
      WHERE sub.trip_id = t.id
        AND t.tenant_id = $2
        AND (t.bus_id IS DISTINCT FROM sub.bus_id OR t.driver_id IS DISTINCT FROM sub.driver_id)`,
    [tripId, tenantId],
  );

  // No assignment left on any leg -> clear the rollup so stale buses do not linger.
  await query(
    `UPDATE trips t
        SET bus_id = NULL,
            driver_id = NULL,
            updated_at = NOW()
      WHERE t.id = $1 AND t.tenant_id = $2
        AND (t.bus_id IS NOT NULL OR t.driver_id IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM trip_leg_assignments a
            JOIN trip_legs l ON l.id = a.trip_leg_id
           WHERE l.trip_id = t.id
        )`,
    [tripId, tenantId],
  );
}

/**
 * Keep the leg status in step with its assignments: a fully assigned leg is
 * `assigned`, and losing an assignment sends it back to `scheduled`.
 */
async function syncLegAssignmentStatus(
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
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot assign vehicles to a ${leg.trip_status} trip`);
  }

  const bus = await queryOne<any>(
    'SELECT id, plate_number FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
    [input.busId, tenantId],
  );
  if (!bus) throw new NotFoundError('Bus not found');

  const duplicate = await queryOne<any>(
    'SELECT id FROM trip_leg_assignments WHERE trip_leg_id = $1 AND bus_id = $2',
    [legId, input.busId],
  );
  if (duplicate) throw new ConflictError(`Bus ${bus.plate_number} is already assigned to this leg`);

  if (input.driverId) {
    await assertDriverAssignable(tenantId, leg, input.driverId);
  }

  const assignmentId = uuid();
  await query(
    `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, notes)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [assignmentId, tenantId, legId, input.busId, input.driverId || null, input.notes || null],
  );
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
      newValue: { assignmentId, busId: input.busId, driverId: input.driverId || null },
      ipAddress: null,
      userAgent: null,
    });
  }

  const updated = await getLegById(tenantId, legId);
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
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot assign vehicles to a ${leg.trip_status} trip`);
  }

  const required = Number(leg.required_vehicle_count ?? leg.trip_vehicles_required ?? 1);
  if (input.slots.length < required && !input.overrideReason) {
    throw new ConflictError(
      `${input.slots.length} of ${required} slots filled — assign every required vehicle or provide an override reason`,
    );
  }

  // Collect all bus and driver IDs up front for validation.
  const busIds = input.slots.map((s: { busId: string }) => s.busId);
  const driverIds = input.slots.map((s: { driverId: string }) => s.driverId);

  // No duplicate buses across slots.
  const uniqueBuses = new Set(busIds);
  if (uniqueBuses.size !== busIds.length) {
    throw new ConflictError('The same bus cannot be assigned to two slots on one leg');
  }

  // No duplicate drivers across slots.
  const uniqueDrivers = new Set(driverIds);
  if (uniqueDrivers.size !== driverIds.length) {
    throw new ConflictError('The same driver cannot be assigned to two slots on one leg');
  }

  // All buses must exist and be active.
  const buses = await query<any>(
    `SELECT id, plate_number, capacity_seated FROM buses WHERE id = ANY($1) AND tenant_id = $2 AND is_active = true`,
    [busIds, tenantId],
  );
  if (buses.length !== busIds.length) {
    throw new NotFoundError('One or more buses not found or inactive');
  }

  // Capacity rule: total seated capacity must cover pax_planned, unless an
  // override reason is provided (stored per slot and audited).
  const paxPlanned = Number(leg.pax_planned ?? leg.no_of_pax ?? 0);
  const totalCapacity = buses.reduce((s: number, b: any) => s + Number(b.capacity_seated || 0), 0);
  if (paxPlanned > 0 && totalCapacity < paxPlanned) {
    const hasOverride = input.slots.some((s) => s.capacityOverrideReason) || !!input.overrideReason;
    if (!hasOverride) {
      throw new ConflictError(
        `Seats below pax by ${paxPlanned - totalCapacity} — provide a capacity override reason or assign a larger bus`,
      );
    }
  }

  // All drivers must be assignable (active, not on leave, not busy, license valid).
  for (const slot of input.slots) {
    await assertDriverAssignable(tenantId, leg, slot.driverId);
  }

  // Check bus conflicts against other legs in the time window (travel-time aware).
  const legWindow = await queryOne<any>(
    `SELECT leg_date, departure_time, arrival_time, origin_location_id, destination_location_id
       FROM trip_legs WHERE id = $1`,
    [legId],
  );
  if (legWindow) {
    // Get all other legs assigned to any of these buses on the same date.
    const otherLegs = await query<any>(
      `SELECT a.bus_id, b.plate_number, tl.id AS leg_id, tl.leg_code, tl.leg_date,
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
      [busIds, legId, tenantId, legWindow.leg_date]
    );
    for (const other of otherLegs) {
      const slotBus = input.slots.find((s) => s.busId === other.bus_id);
      if (!slotBus) continue;
      const travel = await getTravelTime(
        tenantId,
        other.destination_location_id,
        leg.origin_location_id
      );
      const aS = t2m(other.departure_time);
      const aE = t2m(other.arrival_time) ?? (aS ?? 0) + 120;
      const bS = t2m(legWindow.departure_time);
      const bE = t2m(legWindow.arrival_time) ?? (bS ?? 0) + 120;
      const travelM = travel ?? 0;
      if (aS !== null && bS !== null && bS < aE + travelM && aS < bE) {
        throw new ConflictError(
          `Bus ${other.plate_number} is already on leg ${other.leg_code} ` +
          `which ends too close to this leg's pickup (${travel ?? 0} min travel from its destination).`
        );
      }
    }
  }

  const result = await transaction(async (client) => {
    // Remove existing assignments for this leg.
    await client.query(
      'DELETE FROM trip_leg_assignments WHERE trip_leg_id = $1 AND tenant_id = $2',
      [legId, tenantId],
    );

    // Insert all new assignments.
    for (const slot of input.slots) {
      const assignmentId = uuid();
      const bus = buses.find((b: any) => b.id === slot.busId);
      await client.query(
        `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, seats, assigned_by, assigned_at, notified_at, capacity_override_reason, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          assignmentId, tenantId, legId, slot.busId, slot.driverId,
          bus?.capacity_seated ?? null,
          actor?.userId ?? null,
          new Date().toISOString(),
          null,
          slot.capacityOverrideReason ?? input.overrideReason ?? null,
          slot.notes || null,
        ],
      );
    }

    // Sync trip rollup and leg assignment status.
    await client.query(
      `UPDATE trips t
          SET bus_id = sub.bus_id,
              driver_id = sub.driver_id,
              updated_at = NOW()
         FROM (
           SELECT DISTINCT ON (l.trip_id)
                 l.trip_id,
                 a.bus_id,
                 a.driver_id
            FROM trip_leg_assignments a
            JOIN trip_legs l ON l.id = a.trip_leg_id
           WHERE l.trip_id = $1 AND l.tenant_id = $2
           ORDER BY l.trip_id, a.created_at DESC
         ) sub
        WHERE t.id = $1`,
      [leg.trip_id, tenantId],
    );
    await syncLegAssignmentStatus(tenantId, legId, actor);

    // Audit log.
    if (actor) {
      await createAuditLog({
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
      });
    }
  });

  const updated = await getLegById(tenantId, legId);

  // Notify each assigned driver (in-app + realtime). Never fails the assignment.
  for (const a of (updated.assignments || [])) {
    if (a.driverId) {
      await createNotification({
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
      });
    }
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
            tl.pax_planned, tl.required_vehicle_count
       FROM trip_legs tl
      WHERE tl.id = ANY($1) AND tl.trip_id = $2 AND tl.tenant_id = $3
        AND tl.status NOT IN ('completed', 'cancelled')
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST`,
    [input.legIds, tripId, tenantId],
  );
  if (legs.length !== input.legIds.length) {
    throw new NotFoundError('One or more legs not found, already completed/cancelled, or not in this trip');
  }

  // Validate bus exists and is active.
  const bus = await queryOne<any>(
    'SELECT id, plate_number, capacity_seated FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
    [input.busId, tenantId],
  );
  if (!bus) throw new NotFoundError('Bus not found or inactive');

  // Validate driver is assignable (we check per-leg conflicts below too).
  const driver = await queryOne<any>(
    `SELECT u.id, u.name FROM users u WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true`,
    [input.driverId, tenantId],
  );
  if (!driver) throw new NotFoundError('Driver not found or inactive');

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

  for (const leg of legs) {
    // Bulk assign fills exactly one slot per leg. Multi-vehicle legs need a
    // dispatcher decision per slot instead of a silent partial assignment.
    const required = Math.max(1, Number(leg.required_vehicle_count ?? 1) || 1);
    if (required > 1) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'needs_decision',
        reason: `Leg needs ${required} vehicles — assign its slots individually`,
      });
      continue;
    }

    // Check driver conflicts on this leg's date/time.
    const driverConflicts = await query<any>(
      `SELECT tl.id AS leg_id, tl.leg_code
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
        WHERE a.driver_id = $1 AND tl.tenant_id = $2
          AND tl.leg_date = $3
          AND tl.status NOT IN ('completed', 'cancelled')
          AND tl.departure_time IS NOT NULL
          AND tl.arrival_time IS NOT NULL
          AND tl.departure_time < $4
          AND $5 < tl.arrival_time`,
      [input.driverId, tenantId, leg.leg_date, leg.arrival_time ?? '23:59:59', leg.departure_time ?? '00:00:00'],
    );
    if (driverConflicts.length > 0) {
      results.push({
        legId: leg.id,
        legCode: leg.leg_code,
        status: 'skipped',
        reason: `Driver already on leg ${driverConflicts[0].leg_code}`,
      });
      continue;
    }

    // Check bus conflicts on this leg's date/time (travel-time aware).
    const busConflicts = await query<any>(
      `SELECT tl.id AS leg_id, tl.leg_code, tl.origin_location_id, tl.destination_location_id
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
        WHERE a.bus_id = $1 AND tl.tenant_id = $2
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

  const result = await transaction(async (client) => {
    for (const { legId } of toAssign) {
      const assignmentId = uuid();
      await client.query(
        `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, seats, assigned_by, assigned_at, notified_at, capacity_override_reason, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          assignmentId, tenantId, legId, input.busId, input.driverId,
          bus.capacity_seated, actor?.userId ?? null, new Date().toISOString(),
          null, input.overrideReason || null, null,
        ],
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

  // Notify the driver of each assigned leg (in-app + realtime).
  if (toAssign.length > 0) {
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
    }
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

  if (input.busId !== undefined) {
    const bus = await queryOne<any>(
      'SELECT id, plate_number FROM buses WHERE id = $1 AND tenant_id = $2 AND is_active = true',
      [busId, tenantId],
    );
    if (!bus) throw new NotFoundError('Bus not found');
    const duplicate = await queryOne<any>(
      'SELECT id FROM trip_leg_assignments WHERE trip_leg_id = $1 AND bus_id = $2 AND id <> $3',
      [legId, busId, assignmentId],
    );
    if (duplicate) throw new ConflictError(`Bus ${bus.plate_number} is already assigned to this leg`);
  }

  if (input.driverId !== undefined && driverId) {
    await assertDriverAssignable(tenantId, leg, driverId, assignmentId);
  }

  await query(
    `UPDATE trip_leg_assignments
        SET bus_id = $1, driver_id = $2, notes = $3, updated_at = NOW()
      WHERE id = $4 AND trip_leg_id = $5 AND tenant_id = $6`,
    [busId, driverId || null, input.notes !== undefined ? input.notes : existing.notes, assignmentId, legId, tenantId],
  );
  await syncTripRollup(tenantId, leg.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actor);

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_updated',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: { assignmentId, busId: existing.bus_id, driverId: existing.driver_id },
      newValue: { assignmentId, busId, driverId: driverId || null },
      ipAddress: null,
      userAgent: null,
    });
  }

  const updated = await getLegById(tenantId, legId);
  return { leg: updated, warnings: updated.warnings };
}

export async function removeLegAssignment(
  tenantId: string,
  legId: string,
  assignmentId: string,
  actor?: StatusActor,
) {
  const existing = await queryOne<AssignmentRow & { trip_id: string }>(
    `SELECT a.id, l.trip_id
       FROM trip_leg_assignments a
       JOIN trip_legs l ON l.id = a.trip_leg_id
      WHERE a.id = $1 AND a.trip_leg_id = $2 AND a.tenant_id = $3`,
    [assignmentId, legId, tenantId],
  );
  if (!existing) throw new NotFoundError('Leg assignment not found');

  await query(
    'DELETE FROM trip_leg_assignments WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3',
    [assignmentId, legId, tenantId],
  );
  await syncTripRollup(tenantId, existing.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actor);

  if (actor) {
    await createAuditLog({
      tenantId,
      actorId: actor.userId,
      action: 'leg.assignment_removed',
      resource: 'trip_leg',
      resourceId: legId,
      oldValue: { assignmentId },
      newValue: null,
      ipAddress: null,
      userAgent: null,
    });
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
                   WHERE a.trip_leg_id = tl.id AND a.driver_id IS NOT NULL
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
  const buses = await query<any>(
    `SELECT id, plate_number, make, model, vehicle_type, capacity_seated
       FROM buses
      WHERE tenant_id = $1 AND is_active = true
      ORDER BY plate_number`,
    [tenantId],
  );

  // Latest readiness per bus.
  const readiness = await query<any>(
    `SELECT DISTINCT ON (r.bus_id) r.bus_id, r.status AS readiness_status
       FROM bus_readiness r
      WHERE r.tenant_id = $1
      ORDER BY r.bus_id, r.checked_at DESC`,
    [tenantId],
  );
  const readinessByBus = new Map(readiness.map((r: any) => [r.bus_id, r.readiness_status]));

  // Expired documents per bus.
  const today = new Date().toISOString().slice(0, 10);
  const expiredDocs = await query<any>(
    `SELECT DISTINCT b.id AS bus_id
       FROM bus_documents d
       JOIN buses b ON b.id = d.bus_id
      WHERE b.tenant_id = $1 AND d.expiry_date < $2 AND d.status = 'approved'`,
    [tenantId, today],
  );
  const expiredDocBuses = new Set(expiredDocs.map((r: any) => r.bus_id));

  // Active/in-progress maintenance tasks per bus.
  const maintenance = await query<any>(
    `SELECT DISTINCT t.bus_id
       FROM maintenance_tasks t
      WHERE t.tenant_id = $1
        AND t.status IN ('scheduled', 'in_progress')
        AND t.deleted_at IS NULL`,
    [tenantId],
  );
  const maintenanceBuses = new Set(maintenance.map((r: any) => r.bus_id));

  // Conflicting leg assignments in the window.
  const conflicting = await query<any>(
    `SELECT a.bus_id, tl.leg_code
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id
      WHERE a.tenant_id = $1
        AND tl.leg_date = $2
        AND tl.status NOT IN ('completed', 'cancelled')
        AND ($3::uuid IS NULL OR tl.id <> $3)
        AND tl.departure_time IS NOT NULL
        AND tl.arrival_time IS NOT NULL
        AND tl.departure_time < $4
        AND $5 < tl.arrival_time`,
    [tenantId, date, excludeLegId || null, endTime || '23:59:59', startTime || '00:00:00'],
  );
  const conflictByBus = new Map<string, string>();
  for (const c of conflicting) {
    conflictByBus.set(c.bus_id, c.leg_code);
  }

  return buses.map((b: any) => {
    let status: 'available' | 'busy' | 'in_maintenance' | 'out_of_service' | 'document_expired' = 'available';
    const readinessStatus = readinessByBus.get(b.id);

    if (readinessStatus === 'out_of_service') {
      status = 'out_of_service';
    } else if (readinessStatus === 'in_maintenance' || maintenanceBuses.has(b.id)) {
      status = 'in_maintenance';
    } else if (expiredDocBuses.has(b.id)) {
      status = 'document_expired';
    } else if (conflictByBus.has(b.id)) {
      status = 'busy';
    }

    return {
      id: b.id,
      plateNumber: b.plate_number,
      make: b.make || null,
      model: b.model || null,
      vehicleType: b.vehicle_type || null,
      capacitySeated: Number(b.capacity_seated || 0),
      status,
      conflictingLeg: conflictByBus.get(b.id) || null,
    };
  });
}

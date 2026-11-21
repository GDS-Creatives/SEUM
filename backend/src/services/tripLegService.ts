import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';
import type {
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
  trip_number: string | null;
  trip_title: string | null;
  trip_status: string;
  no_of_pax: number | null;
  trip_vehicle_type: string | null;
  trip_vehicle_count: number | null;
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

function timeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const [h, m] = String(value).split(':').map((n) => parseInt(n, 10));
  if (!Number.isFinite(h)) return null;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

function interval(start: string | null | undefined, end: string | null | undefined): { start: number | null; end: number | null } {
  const s = timeToMinutes(start);
  let e = timeToMinutes(end);
  if (s !== null && e !== null && e <= s) e += 24 * 60;
  return { start: s, end: e ?? (s !== null ? s + 120 : null) };
}

/** Conservative overlap: a leg without a departure time blocks the whole day. */
function intervalsOverlap(
  aStart: string | null | undefined, aEnd: string | null | undefined,
  bStart: string | null | undefined, bEnd: string | null | undefined,
): boolean {
  const a = interval(aStart, aEnd);
  const b = interval(bStart, bEnd);
  if (a.start === null || b.start === null) return true;
  const aEndM = a.end ?? a.start + 120;
  const bEndM = b.end ?? b.start + 120;
  return a.start < bEndM && b.start < aEndM;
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
    notes: row.notes,
    status: row.status,
    requiredVehicleCount: row.required_vehicle_count ?? row.trip_vehicle_count ?? null,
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
    fullyAssigned: assignments.length > 0 && assignments.some((a) => a.driverId),
    warnings: legWarnings(row, assignments),
  };
}

const LEG_SELECT = `
  SELECT tl.*, t.trip_number, t.trip_title, t.status AS trip_status, t.no_of_pax,
         t.vehicle_type AS trip_vehicle_type, t.vehicle_count AS trip_vehicle_count,
         r.name AS route_name,
         COALESCE(NULLIF(pass.passenger_count, 0), t.no_of_pax, 0)::int AS passenger_count,
         COALESCE(agg.assigned_bus_count, 0)::int AS assigned_bus_count,
         COALESCE(agg.assigned_capacity, 0)::int AS assigned_capacity,
         agg.assignment_json
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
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
  if (params.date) {
    conditions.push(`tl.leg_date = $${idx++}`);
    values.push(params.date);
  } else {
    if (params.startDate) { conditions.push(`tl.leg_date >= $${idx++}`); values.push(params.startDate); }
    if (params.endDate) { conditions.push(`tl.leg_date <= $${idx++}`); values.push(params.endDate); }
  }
  if (params.search) {
    const like = `%${params.search}%`;
    conditions.push(`(t.trip_number ILIKE $${idx} OR tl.leg_code ILIKE $${idx} OR tl.origin ILIKE $${idx}
      OR tl.destination ILIKE $${idx} OR t.trip_title ILIKE $${idx} OR t.group_leader ILIKE $${idx})`);
    values.push(like);
    idx++;
  }

  const where = conditions.join(' AND ');
  const countRow = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM trip_legs tl JOIN trips t ON t.id = tl.trip_id WHERE ${where}`,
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

export async function updateLegStatus(tenantId: string, legId: string, status: string) {
  const leg = await getLegRow(tenantId, legId);
  if (leg.status === 'cancelled' && status !== 'cancelled') {
    throw new ConflictError('Cancelled legs cannot be reopened');
  }

  const fields = ['status = $1', 'updated_at = NOW()'];
  const values: any[] = [status];
  let idx = 2;
  if (status === 'en_route') {
    fields.push('started_at = COALESCE(started_at, NOW())');
  }
  if (status === 'completed') {
    fields.push('started_at = COALESCE(started_at, NOW())');
    fields.push('completed_at = NOW()');
  }
  if (status === 'scheduled') {
    fields.push('started_at = NULL', 'completed_at = NULL');
  }
  values.push(legId, tenantId);
  await query(
    `UPDATE trip_legs SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
    values,
  );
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
  return driver;
}

export async function addLegAssignment(tenantId: string, legId: string, input: LegAssignmentInput) {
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

  await query(
    `INSERT INTO trip_leg_assignments (id, tenant_id, trip_leg_id, bus_id, driver_id, notes)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [uuid(), tenantId, legId, input.busId, input.driverId || null, input.notes || null],
  );

  const updated = await getLegById(tenantId, legId);
  return { leg: updated, warnings: updated.warnings };
}

export async function updateLegAssignment(
  tenantId: string,
  legId: string,
  assignmentId: string,
  input: UpdateLegAssignmentInput,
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

  const updated = await getLegById(tenantId, legId);
  return { leg: updated, warnings: updated.warnings };
}

export async function removeLegAssignment(tenantId: string, legId: string, assignmentId: string) {
  const existing = await queryOne<AssignmentRow>(
    'SELECT id FROM trip_leg_assignments WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3',
    [assignmentId, legId, tenantId],
  );
  if (!existing) throw new NotFoundError('Leg assignment not found');

  await query(
    'DELETE FROM trip_leg_assignments WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3',
    [assignmentId, legId, tenantId],
  );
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

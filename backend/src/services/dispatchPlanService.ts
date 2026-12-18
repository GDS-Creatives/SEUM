import { v4 as uuid } from 'uuid';
import { query, transaction } from '../db';
import { AppError, ValidationError } from '../utils/errors';
import { createAuditLog } from '../middleware/audit';
import { createNotification } from './notificationService';
import { getTripSettings } from './companySettingsService';
import {
  getLegById,
  getTravelTime,
  syncLegAssignmentStatus,
  syncTripRollup,
} from './tripLegService';
import {
  buildOptimisedPlan,
  normalizePlace,
  validateSubmittedPlan,
  type EngineBaseInput,
  type EngineBus,
  type EngineDriver,
  type EngineExistingAssignment,
  type EngineInput,
  type EngineLeg,
  type SubmittedLeg,
} from './dispatchPlanEngine';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface PlanActor {
  userId: string;
  roles: string[];
}

interface PlanContext {
  date: string;
  targetLegs: EngineLeg[];
  contextLegs: EngineLeg[];
  buses: EngineBus[];
  drivers: EngineDriver[];
  limits: { maxDrivingHoursPerDay: number; minRestHours: number };
  deadheadKm: (fromPlace: string, toPlace: string) => number;
  tripPairHistory: Record<string, Array<{ busId: string; driverId: string }>>;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function assertPlanningDate(date: string) {
  if (!DATE_RE.test(String(date || ''))) {
    throw new ValidationError([{ field: 'date', message: 'Date must be YYYY-MM-DD' }]);
  }
  if (date < todayIso()) {
    throw new ValidationError([
      { field: 'date', message: 'Cannot propose or approve a dispatch plan for a past date' },
    ]);
  }
}

function mapAssignmentRow(a: any): EngineExistingAssignment {
  const partnerVehicleId = a?.partnerVehicleId ?? a?.partner_vehicle_id ?? null;
  const partnerDriverId = a?.partnerDriverId ?? a?.partner_driver_id ?? null;
  return {
    id: a?.id ?? null,
    busId: a?.busId ?? a?.bus_id ?? null,
    driverId: a?.driverId ?? a?.driver_id ?? null,
    isPartner: Boolean(a?.isPartner ?? a?.is_partner ?? partnerVehicleId),
    plateNumber: a?.plateNumber ?? a?.plate_number ?? null,
    driverName:
      a?.driverName
      ?? a?.driver_name
      ?? a?.partnerDriverName
      ?? a?.partner_driver_name
      ?? null,
    vehicleType: a?.vehicleType ?? a?.vehicle_type ?? null,
    capacitySeated: Number(a?.capacitySeated ?? a?.capacity_seated ?? 0),
    partnerVehicleId,
    partnerDriverId,
  };
}

function mapLegRow(row: any): EngineLeg {
  const rawAssignments = Array.isArray(row.assignment_json)
    ? row.assignment_json
    : typeof row.assignment_json === 'string'
      ? (() => { try { const parsed = JSON.parse(row.assignment_json); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
      : [];
  const required = Number(
    row.required_vehicle_count
    ?? row.trip_vehicles_required
    ?? row.trip_vehicle_count
    ?? 1,
  );
  return {
    id: row.id,
    tripId: row.trip_id,
    tripNumber: row.trip_number ?? null,
    tripTitle: row.trip_title ?? null,
    legNo: row.leg_no ?? null,
    legCode: row.leg_code ?? null,
    legDate: String(row.leg_date || '').slice(0, 10),
    departureTime: row.departure_time ? String(row.departure_time).slice(0, 5) : null,
    arrivalTime: row.arrival_time ? String(row.arrival_time).slice(0, 5) : null,
    origin: row.origin || '',
    destination: row.destination || '',
    originLocationId: row.origin_location_id ?? null,
    destinationLocationId: row.destination_location_id ?? null,
    passengerCount: Number(row.passenger_count || 0),
    requiredVehicles: Math.max(1, Number.isFinite(required) ? required : 1),
    vehicleType: row.leg_vehicle_type || row.trip_vehicle_type || null,
    status: row.status || 'scheduled',
    tripStatus: row.trip_status || 'scheduled',
    tripClosingStatus: row.trip_closing_status ?? null,
    existingAssignments: rawAssignments.map(mapAssignmentRow),
  };
}

function busBlockReason(
  status: string | null | undefined,
  readiness: string | null | undefined,
  inMaintenance: boolean,
  documentsExpired: boolean,
): string | null {
  const value = String(status || 'active');
  if (value === 'retired') return 'retired';
  if (value === 'maintenance') return 'in maintenance';
  if (value === 'out_of_service' || value === 'sold') return 'out of service';
  if (value !== 'active') return value.replace(/_/g, ' ');
  if (readiness === 'out_of_service') return 'out of service';
  if (readiness === 'in_maintenance' || inMaintenance) return 'in maintenance';
  if (documentsExpired) return 'documents expired';
  return null;
}

async function loadPlanContext(tenantId: string, date: string): Promise<PlanContext> {
  const legRows = await query<any>(
    `SELECT tl.id, tl.trip_id, t.trip_number, t.trip_title, tl.leg_no, tl.leg_code,
            tl.leg_date, tl.departure_time, tl.arrival_time, tl.origin, tl.destination,
            tl.origin_location_id, tl.destination_location_id, tl.status,
            tl.required_vehicle_count,
            tl.vehicle_type AS leg_vehicle_type,
            t.status AS trip_status, t.closing_status AS trip_closing_status,
            t.vehicle_type AS trip_vehicle_type, t.vehicle_count AS trip_vehicle_count,
            t.vehicles_required AS trip_vehicles_required,
            COALESCE(NULLIF(pass.passenger_count, 0), t.no_of_pax, 0)::int AS passenger_count,
            agg.assignment_json
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS passenger_count FROM trip_passengers WHERE trip_id = t.id
       ) pass ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'id', a.id, 'tripLegId', a.trip_leg_id, 'busId', a.bus_id,
                  'plateNumber', COALESCE(b.plate_number, pv.plate_number),
                  'vehicleType', COALESCE(b.vehicle_type, pv.vehicle_type),
                  'capacitySeated', COALESCE(b.capacity_seated, pv.capacity_seated, 0),
                  'driverId', a.driver_id, 'driverName', COALESCE(du.name, pd.name),
                  'isPartner', a.partner_vehicle_id IS NOT NULL,
                  'partnerVehicleId', a.partner_vehicle_id,
                  'partnerDriverId', a.partner_driver_id,
                  'partnerDriverName', pd.name
                ) ORDER BY COALESCE(b.plate_number, pv.plate_number)) AS assignment_json
           FROM trip_leg_assignments a
           LEFT JOIN buses b ON b.id = a.bus_id
           LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
           LEFT JOIN users du ON du.id = a.driver_id
           LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
          WHERE a.trip_leg_id = tl.id
       ) agg ON true
      WHERE tl.tenant_id = $1
        AND tl.leg_date BETWEEN $2::date - 1 AND $2::date + 1
        AND tl.status <> 'cancelled'
        AND t.status <> 'cancelled'
      ORDER BY tl.leg_date, tl.departure_time NULLS LAST, t.trip_number, tl.leg_no`,
    [tenantId, date],
  );

  const allLegs = (legRows || []).map(mapLegRow);
  const targetLegs = allLegs.filter((leg) => leg.legDate === date);
  const contextLegs = allLegs.filter((leg) => leg.legDate !== date);

  // Fleet: active buses, with the same blocked statuses used by bus availability.
  const busRows = await query<any>(
    `SELECT id, plate_number, vehicle_type, capacity_seated, status
       FROM buses
      WHERE tenant_id = $1 AND is_active = true
      ORDER BY plate_number`,
    [tenantId],
  );
  const readinessRows = await query<any>(
    `SELECT DISTINCT ON (r.bus_id) r.bus_id, r.status AS readiness_status
       FROM bus_readiness r
      WHERE r.tenant_id = $1
      ORDER BY r.bus_id, r.checked_at DESC`,
    [tenantId],
  );
  const readinessByBus = new Map<string, string>(
    (readinessRows || []).map((row: any) => [row.bus_id, row.readiness_status]),
  );
  const expiredDocRows = await query<any>(
    `SELECT DISTINCT b.id AS bus_id
       FROM bus_documents d
       JOIN buses b ON b.id = d.bus_id
      WHERE b.tenant_id = $1 AND d.expiry_date < $2 AND d.status = 'approved'`,
    [tenantId, todayIso()],
  );
  const expiredDocBuses = new Set<string>((expiredDocRows || []).map((row: any) => row.bus_id));
  const maintenanceRows = await query<any>(
    `SELECT DISTINCT t.bus_id
       FROM maintenance_tasks t
      WHERE t.tenant_id = $1
        AND t.status IN ('scheduled', 'in_progress')
        AND t.deleted_at IS NULL`,
    [tenantId],
  );
  const maintenanceBuses = new Set<string>((maintenanceRows || []).map((row: any) => row.bus_id));

  const buses: EngineBus[] = (busRows || []).map((row: any) => {
    const reason = busBlockReason(
      row.status,
      readinessByBus.get(row.id),
      maintenanceBuses.has(row.id),
      expiredDocBuses.has(row.id),
    );
    return {
      id: row.id,
      plateNumber: row.plate_number,
      vehicleType: row.vehicle_type || null,
      capacitySeated: Number(row.capacity_seated || 0),
      blocked: reason !== null,
      blockedReason: reason,
      status: row.status || null,
    };
  });

  // Drivers: active users with the driver role, approved leaves and expired licences block.
  const driverRows = await query<any>(
    `SELECT DISTINCT u.id, u.name,
            d.id AS driver_row_id, d.license_expiry, d.medical_fitness_expiry
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
      WHERE u.tenant_id = $1 AND u.is_active = true AND r.name = 'driver'
      ORDER BY u.name`,
    [tenantId],
  );
  const leaveRows = await query<any>(
    `SELECT l.driver_id, l.leave_type, l.start_date, l.end_date
       FROM driver_leaves l
      WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
        AND l.start_date <= $2 AND l.end_date >= $2`,
    [tenantId, date],
  );
  const leaveByDriver = new Map<string, any>(
    (leaveRows || []).map((row: any) => [row.driver_id, row]),
  );
  const today = todayIso();
  const drivers: EngineDriver[] = (driverRows || []).map((row: any) => {
    const licenseExpiry = row.license_expiry ? String(row.license_expiry).slice(0, 10) : null;
    const medicalExpiry = row.medical_fitness_expiry ? String(row.medical_fitness_expiry).slice(0, 10) : null;
    const leave = row.driver_row_id ? leaveByDriver.get(row.driver_row_id) : null;
    let blockedReason: string | null = null;
    if (leave) blockedReason = `on approved ${leave.leave_type || 'leave'} leave`;
    else if (licenseExpiry && licenseExpiry < today) blockedReason = `license expired on ${licenseExpiry}`;
    else if (medicalExpiry && medicalExpiry < today) blockedReason = `medical fitness expired on ${medicalExpiry}`;
    return {
      id: row.id,
      name: row.name,
      blocked: blockedReason !== null,
      blockedReason,
      licenseStatus: licenseExpiry ? (licenseExpiry < today ? 'expired' : 'valid') : 'missing',
    };
  });

  // Route distances are the estimate for deadhead (empty) kilometres.
  const routeRows = await query<any>(
    `SELECT origin, destination, distance_km
       FROM routes
      WHERE tenant_id = $1 AND deleted_at IS NULL AND distance_km IS NOT NULL`,
    [tenantId],
  );
  const distanceByPair = new Map<string, number>();
  for (const row of routeRows || []) {
    const km = Number(row.distance_km);
    if (!Number.isFinite(km) || km <= 0) continue;
    const key = `${normalizePlace(row.origin)}|${normalizePlace(row.destination)}`;
    if (!distanceByPair.has(key)) distanceByPair.set(key, km);
  }
  const deadheadKm = (fromPlace: string, toPlace: string) => {
    const from = normalizePlace(fromPlace);
    const to = normalizePlace(toPlace);
    if (!from || !to || from === to) return 0;
    return distanceByPair.get(`${from}|${to}`) ?? distanceByPair.get(`${to}|${from}`) ?? 0;
  };

  // Same bus+driver pairs already used by these trips on other dates.
  const tripIds = Array.from(new Set(targetLegs.map((leg) => leg.tripId).filter(Boolean)));
  const tripPairHistory: Record<string, Array<{ busId: string; driverId: string }>> = {};
  if (tripIds.length > 0) {
    const historyRows = await query<any>(
      `SELECT tl.trip_id, tl.leg_date, a.bus_id, a.driver_id
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND tl.trip_id = ANY($2::uuid[])
          AND a.bus_id IS NOT NULL AND a.driver_id IS NOT NULL
          AND tl.status NOT IN ('completed', 'cancelled')`,
      [tenantId, tripIds],
    );
    for (const row of historyRows || []) {
      if (!row.bus_id || !row.driver_id) continue;
      if (String(row.leg_date || '').slice(0, 10) === date) continue;
      (tripPairHistory[row.trip_id] ||= []).push({
        busId: row.bus_id,
        driverId: row.driver_id,
      });
    }
  }

  const settings = await getTripSettings(tenantId);

  return {
    date,
    targetLegs,
    contextLegs,
    buses,
    drivers,
    limits: {
      maxDrivingHoursPerDay: Number(settings.maxDrivingHoursPerDay ?? 10),
      minRestHours: Number(settings.minRestHours ?? 8),
    },
    deadheadKm,
    tripPairHistory,
  };
}

function engineInputOf(tenantId: string, context: PlanContext): EngineInput {
  return {
    date: context.date,
    legs: context.targetLegs,
    contextLegs: context.contextLegs,
    buses: context.buses,
    drivers: context.drivers,
    limits: context.limits,
    travelMinutes: (fromLocationId, toLocationId, vehicleType) =>
      getTravelTime(tenantId, fromLocationId, toLocationId, vehicleType),
    deadheadKm: context.deadheadKm,
    tripPairHistory: context.tripPairHistory,
  };
}

export async function getDayPlan(tenantId: string, date: string) {
  assertPlanningDate(date);
  const context = await loadPlanContext(tenantId, date);
  const plan = await buildOptimisedPlan(engineInputOf(tenantId, context));
  return {
    date,
    generatedAt: new Date().toISOString(),
    plan,
    options: {
      buses: context.buses.map((bus) => ({
        id: bus.id,
        plateNumber: bus.plateNumber,
        vehicleType: bus.vehicleType,
        capacitySeated: bus.capacitySeated,
        blocked: bus.blocked,
        blockedReason: bus.blockedReason ?? null,
      })),
      drivers: context.drivers.map((driver) => ({
        id: driver.id,
        name: driver.name,
        blocked: driver.blocked,
        blockedReason: driver.blockedReason ?? null,
      })),
    },
  };
}

export async function approveDayPlan(
  tenantId: string,
  date: string,
  submitted: SubmittedLeg[],
  actor?: PlanActor,
) {
  assertPlanningDate(date);
  if (!Array.isArray(submitted) || submitted.length === 0) {
    throw new ValidationError([{ field: 'legs', message: 'At least one leg is required' }]);
  }

  const context = await loadPlanContext(tenantId, date);
  const baseInput: EngineBaseInput = {
    date: context.date,
    legs: context.targetLegs,
    contextLegs: context.contextLegs,
    buses: context.buses,
    drivers: context.drivers,
    limits: context.limits,
    travelMinutes: (fromLocationId, toLocationId, vehicleType) =>
      getTravelTime(tenantId, fromLocationId, toLocationId, vehicleType),
  };
  const validation = await validateSubmittedPlan(baseInput, submitted);
  if (!validation.ok) {
    throw new AppError(
      409,
      'The plan no longer satisfies the dispatch rules',
      validation.errors.map((message) => ({ message })),
    );
  }

  const legById = new Map(context.targetLegs.map((leg) => [leg.id, leg]));
  const busById = new Map(context.buses.map((bus) => [bus.id, bus]));
  const planned = submitted.map((submission) => ({
    leg: legById.get(submission.legId) as EngineLeg,
    slots: submission.slots,
  }));

  const now = new Date().toISOString();
  const approved: Array<{ legId: string; assignmentId: string; busId: string; driverId: string }> = [];
  await transaction(async (client) => {
    for (const entry of planned) {
      for (const slot of entry.slots) {
        const assignmentId = uuid();
        const bus = busById.get(slot.busId);
        await client.query(
          `INSERT INTO trip_leg_assignments
             (id, tenant_id, trip_leg_id, bus_id, driver_id, seats, assigned_by, assigned_at, notified_at, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            assignmentId,
            tenantId,
            entry.leg.id,
            slot.busId,
            slot.driverId,
            bus?.capacitySeated ?? null,
            actor?.userId ?? null,
            now,
            null,
            null,
          ],
        );
        approved.push({
          legId: entry.leg.id,
          assignmentId,
          busId: slot.busId,
          driverId: slot.driverId,
        });
      }
    }
  });

  const updatedLegs: any[] = [];
  for (const entry of planned) {
    await syncTripRollup(tenantId, entry.leg.tripId);
    await syncLegAssignmentStatus(tenantId, entry.leg.id, actor);
    if (actor) {
      await createAuditLog({
        tenantId,
        actorId: actor.userId,
        action: 'dispatch.plan_approved',
        resource: 'trip_leg',
        resourceId: entry.leg.id,
        oldValue: null,
        newValue: {
          date,
          slots: entry.slots.map((slot) => ({
            busId: slot.busId,
            driverId: slot.driverId,
          })),
        },
        ipAddress: null,
        userAgent: null,
      });
    }
    const leg = await getLegById(tenantId, entry.leg.id);
    updatedLegs.push(leg);

    for (const slot of entry.slots) {
      const assignment = (leg.assignments || []).find(
        (item: any) => item.busId === slot.busId && item.driverId === slot.driverId,
      );
      await createNotification({
        tenantId,
        userId: slot.driverId,
        type: 'trip_assigned',
        title: `Trip assigned: ${leg.legCode || entry.leg.id.slice(0, 8)}`,
        message: `Pickup ${leg.origin} → ${leg.destination} at ${leg.departureTime ? leg.departureTime.slice(0, 5) : '—'}. ${leg.passengerCount > 0 ? leg.passengerCount : 0} pax${leg.groupLeader ? ` · Group: ${leg.groupLeader}` : ''}.`,
        data: {
          legId: leg.id,
          legCode: leg.legCode,
          tripId: leg.tripId,
          pickupTime: leg.departureTime,
          origin: leg.origin,
          destination: leg.destination,
          pax: leg.passengerCount,
          groupLeader: leg.groupLeader || null,
          bus: assignment?.plateNumber ?? busById.get(slot.busId)?.plateNumber ?? null,
          driver: assignment?.driverName ?? null,
        },
        resource: 'trip_leg',
        resourceId: leg.id,
      });
    }
  }

  return {
    date,
    approvedLegs: planned.length,
    assignedSlots: approved.length,
    assignments: approved,
    legs: updatedLegs,
  };
}

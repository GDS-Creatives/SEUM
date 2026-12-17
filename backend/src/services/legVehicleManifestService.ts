import { query, transaction } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import type { VehiclePassengerAllocationsInput } from '../validators/operations';

interface Db {
  query: (text: string, params?: any[]) => Promise<any>;
}

interface PassengerRow {
  id: string;
  trip_id: string;
  passenger_name: string;
  passenger_id_number: string | null;
  contact_number: string | null;
  seat_number: string | null;
  booking_reference: string | null;
  created_at?: string;
}

function mapPassenger(row: PassengerRow) {
  return {
    id: row.id,
    tripId: row.trip_id,
    passengerName: row.passenger_name,
    passengerIdNumber: row.passenger_id_number,
    contactNumber: row.contact_number,
    seatNumber: row.seat_number,
    bookingReference: row.booking_reference,
  };
}

async function rows<T = any>(db: Db, text: string, params: any[] = []): Promise<T[]> {
  const result = await db.query(text, params);
  // Global query() returns rows directly; a transaction pg client returns Result.
  return (Array.isArray(result) ? result : result?.rows || []) as T[];
}

function invalid(message: string) {
  return new ValidationError([{ message }]);
}

function jsonArray(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

const defaultDb: Db = { query };

async function readVehicleManifest(db: Db, tenantId: string, legId: string) {
  const legRows = await rows<any>(db, `
    SELECT tl.id, tl.trip_id, tl.leg_no, tl.leg_code, tl.origin, tl.destination,
           tl.leg_date, tl.departure_time, tl.arrival_time, tl.pax_planned,
           t.trip_number, t.trip_title, t.status AS trip_status,
           t.closing_status AS trip_closing_status, t.group_leader, t.group_leader_no,
           c.name AS agent_name,
           COALESCE(
             tl.pax_planned,
             NULLIF((SELECT COUNT(*)::int FROM trip_passengers p WHERE p.trip_id = t.id), 0),
             t.no_of_pax,
             0
           )::int AS manifest_passenger_count
      FROM trip_legs tl
      JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
      LEFT JOIN customers c ON c.id = t.agent_id AND c.tenant_id = t.tenant_id AND c.deleted_at IS NULL
     WHERE tl.id = $1 AND tl.tenant_id = $2
  `, [legId, tenantId]);
  const leg = legRows[0];
  if (!leg) throw new NotFoundError('Trip leg not found');

  const [passengerRows, vehicleRows] = await Promise.all([
    rows<PassengerRow>(db, `
      SELECT p.*
        FROM trip_passengers p
        JOIN trips t ON t.id = p.trip_id AND t.tenant_id = $2 AND t.deleted_at IS NULL
       WHERE p.trip_id = $1
       ORDER BY p.seat_number NULLS LAST, p.passenger_name, p.id
    `, [leg.trip_id, tenantId]),
    rows<any>(db, `
      SELECT a.id AS assignment_id, a.bus_id, a.driver_id,
             COALESCE(b.plate_number, pv.plate_number) AS plate_number,
             COALESCE(b.make, pv.make) AS make, COALESCE(b.model, pv.model) AS model,
             COALESCE(b.vehicle_type, pv.vehicle_type) AS vehicle_type,
             COALESCE(b.capacity_seated, pv.capacity_seated, 0) AS capacity_seated,
             COALESCE(u.name, pd.name) AS driver_name,
             a.partner_vehicle_id IS NOT NULL AS is_partner,
             pc.name AS partner_company_name,
             v.passenger_count AS allocated_passenger_count,
             v.passengers_json
        FROM trip_leg_assignments a
        LEFT JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
        LEFT JOIN users u ON u.id = a.driver_id AND u.tenant_id = a.tenant_id
        LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id AND pv.tenant_id = a.tenant_id
        LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
        LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id AND pc.tenant_id = a.tenant_id
        LEFT JOIN trip_leg_vehicle_allocations v
          ON v.assignment_id = a.id AND v.trip_leg_id = a.trip_leg_id AND v.tenant_id = a.tenant_id
       WHERE a.trip_leg_id = $1 AND a.tenant_id = $2
       ORDER BY COALESCE(b.plate_number, pv.plate_number), a.id
    `, [legId, tenantId]),
  ]);

  const passengers = passengerRows.map(mapPassenger);
  const vehicles = vehicleRows.map((row) => ({
    assignmentId: row.assignment_id,
    busId: row.bus_id,
    plateNumber: row.plate_number,
    make: row.make,
    model: row.model,
    vehicleType: row.vehicle_type,
    capacitySeated: Number(row.capacity_seated || 0),
    driverId: row.driver_id,
    driverName: row.driver_name,
    isPartner: Boolean(row.is_partner),
    partnerCompanyName: row.partner_company_name || null,
    passengerCount: Number(row.allocated_passenger_count || 0),
    passengers: jsonArray(row.passengers_json),
  }));
  const totalPassengers = Number(leg.manifest_passenger_count || 0);
  const totalAllocated = vehicles.reduce((sum, vehicle) => sum + vehicle.passengerCount, 0);

  return {
    leg: {
      id: leg.id,
      tripId: leg.trip_id,
      legNo: leg.leg_no,
      legCode: leg.leg_code,
      tripNumber: leg.trip_number,
      tripTitle: leg.trip_title,
      tripStatus: leg.trip_status,
      tripClosingStatus: leg.trip_closing_status,
      origin: leg.origin,
      destination: leg.destination,
      legDate: leg.leg_date,
      departureTime: leg.departure_time,
      arrivalTime: leg.arrival_time,
      paxPlanned: leg.pax_planned === null ? null : Number(leg.pax_planned),
      passengerCount: totalPassengers,
      groupLeader: leg.group_leader,
      groupLeaderNo: leg.group_leader_no,
      agentName: leg.agent_name,
    },
    passengers,
    vehicles,
    totalAllocated,
    totalPassengers,
    fullyAllocated: vehicles.length > 0 && totalAllocated === totalPassengers,
  };
}

export async function getVehicleManifest(tenantId: string, legId: string) {
  return readVehicleManifest(defaultDb, tenantId, legId);
}

/**
 * Replace all vehicle allocations for a leg atomically. Every assigned vehicle
 * must be present exactly once and the counts must add up to the leg manifest.
 */
export async function saveVehiclePassengerAllocations(
  tenantId: string,
  legId: string,
  actorId: string,
  input: VehiclePassengerAllocationsInput,
) {
  const before = await transaction(async (client: Db) => {
    // Serialize allocation saves for this trip and enforce the D2 closed-trip lock.
    await rows(client, `
      SELECT t.id
        FROM trips t
        JOIN trip_legs tl ON tl.trip_id = t.id AND tl.tenant_id = t.tenant_id
       WHERE tl.id = $1 AND tl.tenant_id = $2
         FOR UPDATE OF t
    `, [legId, tenantId]);

    const current = await readVehicleManifest(client, tenantId, legId);
    if (current.leg.tripClosingStatus === 'closed') {
      throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
    }
    if (['completed', 'cancelled'].includes(current.leg.tripStatus)) {
      throw new ConflictError(`Cannot edit passenger allocations on a ${current.leg.tripStatus} trip`);
    }
    if (current.vehicles.length === 0) {
      throw invalid('Assign at least one vehicle before splitting passengers');
    }
    if (current.totalPassengers <= 0) {
      throw invalid('Set the leg passenger count before splitting passengers');
    }

    const vehicleByAssignment = new Map(current.vehicles.map((vehicle: any) => [vehicle.assignmentId, vehicle]));
    const suppliedIds = new Set<string>();
    for (const allocation of input.allocations) {
      if (!vehicleByAssignment.has(allocation.assignmentId)) {
        throw invalid('Every allocation must reference a vehicle assigned to this leg');
      }
      if (suppliedIds.has(allocation.assignmentId)) {
        throw invalid('Each vehicle may appear only once in the allocation');
      }
      suppliedIds.add(allocation.assignmentId);
    }
    if (suppliedIds.size !== vehicleByAssignment.size) {
      throw invalid('Provide a passenger allocation for every vehicle assigned to this leg');
    }

    const passengerById = new Map(current.passengers.map((passenger: any) => [passenger.id, passenger]));
    const namedPassengerIds = new Set<string>();
    const prepared = input.allocations.map((allocation) => {
      const hasNames = allocation.passengerIds !== undefined;
      const hasCount = allocation.passengerCount !== undefined;
      if (hasNames === hasCount) {
        throw invalid('Provide either passengerIds or passengerCount for each vehicle');
      }

      let passengerCount = Number(allocation.passengerCount || 0);
      let passengers: any[] = [];
      if (hasNames) {
        passengers = allocation.passengerIds!.map((passengerId) => {
          const passenger = passengerById.get(passengerId);
          if (!passenger) throw invalid('A selected passenger does not belong to this trip');
          if (namedPassengerIds.has(passengerId)) {
            throw invalid(`${passenger.passengerName} is assigned to more than one vehicle`);
          }
          namedPassengerIds.add(passengerId);
          return passenger;
        });
        passengerCount = passengers.length;
      }
      if (!Number.isInteger(passengerCount) || passengerCount < 0) {
        throw invalid('Vehicle passenger counts must be non-negative whole numbers');
      }

      const vehicle: any = vehicleByAssignment.get(allocation.assignmentId);
      if (vehicle.capacitySeated > 0 && passengerCount > vehicle.capacitySeated) {
        throw invalid(
          `${vehicle.plateNumber || 'Vehicle'} has ${vehicle.capacitySeated} seats but ${passengerCount} passengers were allocated`,
        );
      }
      return {
        assignmentId: allocation.assignmentId,
        passengerCount,
        passengers,
      };
    });

    const totalAllocated = prepared.reduce((sum, allocation) => sum + allocation.passengerCount, 0);
    if (totalAllocated !== current.totalPassengers) {
      throw invalid(
        `Vehicle passenger allocations add up to ${totalAllocated}; the leg requires ${current.totalPassengers}`,
      );
    }

    for (const allocation of prepared) {
      await rows(client, `
        INSERT INTO trip_leg_vehicle_allocations
          (tenant_id, trip_leg_id, assignment_id, passenger_count, passengers_json)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (assignment_id) DO UPDATE SET
          passenger_count = EXCLUDED.passenger_count,
          passengers_json = EXCLUDED.passengers_json,
          updated_at = NOW()
      `, [
        tenantId,
        legId,
        allocation.assignmentId,
        allocation.passengerCount,
        JSON.stringify(allocation.passengers),
      ]);
    }
    return current;
  });

  await createAuditLog({
    tenantId,
    actorId,
    action: 'leg.vehicle_passengers_allocated',
    resource: 'trip_leg',
    resourceId: legId,
    oldValue: {
      vehicles: before.vehicles.map((vehicle: any) => ({
        assignmentId: vehicle.assignmentId,
        passengerCount: vehicle.passengerCount,
        passengerIds: vehicle.passengers.map((passenger: any) => passenger.id),
      })),
    },
    newValue: { allocations: input.allocations },
    ipAddress: null,
    userAgent: null,
  });

  return getVehicleManifest(tenantId, legId);
}

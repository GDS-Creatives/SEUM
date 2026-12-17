/**
 * D6 — split a leg's passengers across vehicles and produce one manifest per vehicle.
 */

const mockQuery = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  transaction: (fn: any) => fn({ query: mockQuery }),
}));

import {
  getVehicleManifest,
  saveVehiclePassengerAllocations,
} from '../services/legVehicleManifestService';
import { vehiclePassengerAllocationsSchema } from '../validators/operations';

const TID = 'tenant-1';
const LEG_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_ID = '22222222-2222-4222-8222-222222222222';
const ASSIGNMENT_1 = '33333333-3333-4333-8333-333333333333';
const ASSIGNMENT_2 = '44444444-4444-4444-8444-444444444444';
const PASSENGER_1 = '55555555-5555-4555-8555-555555555555';
const PASSENGER_2 = '66666666-6666-4666-8666-666666666666';
const ACTOR = '77777777-7777-4777-8777-777777777777';

function passenger(id: string, name: string) {
  return {
    id,
    trip_id: TRIP_ID,
    passenger_name: name,
    passenger_id_number: `ID-${name}`,
    contact_number: '+966500000000',
    seat_number: null,
    booking_reference: 'BK-1',
  };
}

let leg: any;
let passengers: any[];
let assignmentRows: any[];
let storedAllocations: Map<string, any>;

function installDb() {
  mockQuery.mockImplementation(async (text: string, params: any[] = []) => {
    if (text.includes('FOR UPDATE OF t')) return [{ id: TRIP_ID }];
    if (text.includes('FROM trip_legs tl')) return [leg];
    if (text.includes('FROM trip_passengers p')) return passengers;
    if (text.includes('FROM trip_leg_assignments a')) {
      return assignmentRows.map((assignment) => {
        const saved = storedAllocations.get(assignment.assignment_id);
        return {
          ...assignment,
          allocated_passenger_count: saved?.passenger_count ?? null,
          passengers_json: saved?.passengers_json ?? null,
        };
      });
    }
    if (text.includes('INSERT INTO trip_leg_vehicle_allocations')) {
      storedAllocations.set(params[2], {
        passenger_count: params[3],
        passengers_json: JSON.parse(params[4]),
      });
      return [];
    }
    if (text.includes('INSERT INTO audit_logs')) return [];
    throw new Error(`Unexpected SQL: ${text}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  storedAllocations = new Map();
  leg = {
    id: LEG_ID,
    trip_id: TRIP_ID,
    leg_no: 1,
    leg_code: 'TR-60-S1',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: '2026-12-20',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    pax_planned: 60,
    trip_number: 'TR-60',
    trip_title: '60 pax group',
    trip_status: 'scheduled',
    trip_closing_status: 'open',
    group_leader: 'Group Leader',
    group_leader_no: '+966511111111',
    agent_name: 'Agent',
    manifest_passenger_count: 60,
  };
  passengers = [];
  assignmentRows = [
    {
      assignment_id: ASSIGNMENT_1,
      bus_id: 'bus-1',
      driver_id: 'driver-1',
      plate_number: 'BUS-1',
      make: 'Mercedes',
      model: 'Tourismo',
      vehicle_type: 'Bus',
      capacity_seated: 40,
      driver_name: 'Driver One',
    },
    {
      assignment_id: ASSIGNMENT_2,
      bus_id: 'bus-2',
      driver_id: 'driver-2',
      plate_number: 'BUS-2',
      make: 'Mercedes',
      model: 'Tourismo',
      vehicle_type: 'Bus',
      capacity_seated: 40,
      driver_name: 'Driver Two',
    },
  ];
  installDb();
});

describe('D6 per-vehicle passenger manifests', () => {
  it('returns one empty manifest per assigned vehicle', async () => {
    const manifest = await getVehicleManifest(TID, LEG_ID);

    expect(manifest.vehicles).toHaveLength(2);
    expect(manifest.totalPassengers).toBe(60);
    expect(manifest.totalAllocated).toBe(0);
    expect(manifest.fullyAllocated).toBe(false);
    expect(manifest.vehicles.map((vehicle: any) => vehicle.plateNumber)).toEqual(['BUS-1', 'BUS-2']);
  });

  it('splits a 60-pax leg 35/25 and returns two manifests that add up to 60', async () => {
    const manifest = await saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerCount: 35 },
        { assignmentId: ASSIGNMENT_2, passengerCount: 25 },
      ],
    });

    expect(manifest.vehicles).toHaveLength(2);
    expect(manifest.vehicles.map((vehicle: any) => vehicle.passengerCount)).toEqual([35, 25]);
    expect(manifest.totalAllocated).toBe(60);
    expect(manifest.totalPassengers).toBe(60);
    expect(manifest.fullyAllocated).toBe(true);
    expect(mockQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO trip_leg_vehicle_allocations'))).toHaveLength(2);
    expect(mockQuery.mock.calls.some(([sql, params]) =>
      String(sql).includes('INSERT INTO audit_logs') && params[2] === 'leg.vehicle_passengers_allocated'
    )).toBe(true);
  });

  it('rejects allocations that do not add up to the leg passenger count', async () => {
    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerCount: 35 },
        { assignmentId: ASSIGNMENT_2, passengerCount: 24 },
      ],
    })).rejects.toMatchObject({
      errors: [{ message: 'Vehicle passenger allocations add up to 59; the leg requires 60' }],
    });
    expect(storedAllocations.size).toBe(0);
  });

  it('requires every assigned vehicle exactly once', async () => {
    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [{ assignmentId: ASSIGNMENT_1, passengerCount: 60 }],
    })).rejects.toMatchObject({
      errors: [{ message: 'Provide a passenger allocation for every vehicle assigned to this leg' }],
    });
  });

  it('splits passengers by name and stores printable passenger snapshots', async () => {
    leg.pax_planned = 2;
    leg.manifest_passenger_count = 2;
    passengers = [passenger(PASSENGER_1, 'Ahmed'), passenger(PASSENGER_2, 'Fatima')];

    const manifest = await saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerIds: [PASSENGER_1] },
        { assignmentId: ASSIGNMENT_2, passengerIds: [PASSENGER_2] },
      ],
    });

    expect(manifest.vehicles[0].passengers[0]).toMatchObject({ id: PASSENGER_1, passengerName: 'Ahmed' });
    expect(manifest.vehicles[1].passengers[0]).toMatchObject({ id: PASSENGER_2, passengerName: 'Fatima' });
    expect(manifest.totalAllocated).toBe(2);
  });

  it('prevents the same named passenger being placed on two vehicles', async () => {
    leg.pax_planned = 2;
    leg.manifest_passenger_count = 2;
    passengers = [passenger(PASSENGER_1, 'Ahmed')];

    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerIds: [PASSENGER_1] },
        { assignmentId: ASSIGNMENT_2, passengerIds: [PASSENGER_1] },
      ],
    })).rejects.toMatchObject({
      errors: [{ message: 'Ahmed is assigned to more than one vehicle' }],
    });
  });

  it('rejects a passenger from another trip', async () => {
    leg.pax_planned = 1;
    leg.manifest_passenger_count = 1;
    passengers = [];

    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerIds: [PASSENGER_1] },
        { assignmentId: ASSIGNMENT_2, passengerCount: 0 },
      ],
    })).rejects.toMatchObject({
      errors: [{ message: 'A selected passenger does not belong to this trip' }],
    });
  });

  it('does not overfill a vehicle with a known seated capacity', async () => {
    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerCount: 41 },
        { assignmentId: ASSIGNMENT_2, passengerCount: 19 },
      ],
    })).rejects.toMatchObject({
      errors: [{ message: 'BUS-1 has 40 seats but 41 passengers were allocated' }],
    });
  });

  it('requires assigned vehicles', async () => {
    assignmentRows = [];
    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [{ assignmentId: ASSIGNMENT_1, passengerCount: 60 }],
    })).rejects.toMatchObject({
      errors: [{ message: 'Assign at least one vehicle before splitting passengers' }],
    });
  });

  it('locks allocations on a closed trip', async () => {
    leg.trip_closing_status = 'closed';
    await expect(saveVehiclePassengerAllocations(TID, LEG_ID, ACTOR, {
      allocations: [
        { assignmentId: ASSIGNMENT_1, passengerCount: 30 },
        { assignmentId: ASSIGNMENT_2, passengerCount: 30 },
      ],
    })).rejects.toThrow('Trip is closed and read-only');
    expect(storedAllocations.size).toBe(0);
  });

  it('validates that count and name modes cannot be mixed on one vehicle', () => {
    const result = vehiclePassengerAllocationsSchema.safeParse({
      allocations: [{ assignmentId: ASSIGNMENT_1, passengerCount: 1, passengerIds: [] }],
    });
    expect(result.success).toBe(false);
  });
});

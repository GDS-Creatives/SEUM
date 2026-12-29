jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn(), transaction: jest.fn() }));

import { query } from '../db';
import { ValidationError } from '../utils/errors';
import {
  DISPATCH_BOARD_TIMEZONE,
  computeLegTiming,
  getDispatchBoard,
} from '../services/dispatchBoardService';

const mockQ = query as jest.Mock;
const TID = 'tenant-1';
const DATE = '2026-12-29';
// 09:00 UTC = 12:00 Riyadh on Tuesday 29 Dec 2026.
const NOW = new Date('2026-12-29T09:00:00Z');

interface DbState {
  legs: any[];
  assignments: any[];
  buses: any[];
  maintenance: any[];
  drivers: any[];
  leaves: any[];
  nearest: { previous_date: string | null; next_date: string | null } | null;
}

function legRow(over: Record<string, any> = {}) {
  return {
    id: 'leg-1',
    trip_id: 'trip-1',
    leg_no: 1,
    leg_code: 'TR-1-S1',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: DATE,
    departure_time: '09:00:00',
    arrival_time: '11:00:00',
    pickup_at: null,
    route_type: 'ziyarah',
    leg_type: 'ziyarah',
    status: 'scheduled',
    pax_planned: 30,
    required_vehicle_count: 1,
    vehicle_type: 'Bus',
    trip_number: 'TR-2026-0001',
    trip_title: 'Umrah Group',
    group_no: 'GRP-7',
    trip_status: 'active',
    agent_name: 'Agent Co',
    ...over,
  };
}

function asgRow(over: Record<string, any> = {}) {
  return {
    id: 'as-1',
    trip_leg_id: 'leg-1',
    bus_id: 'bus-1',
    driver_id: 'user-driver-1',
    second_driver_id: null,
    partner_vehicle_id: null,
    partner_driver_id: null,
    partner_company_id: null,
    approval_status: 'approved',
    bus_plate_number: 'BUS-101',
    bus_vehicle_type: 'Bus',
    partner_plate_number: null,
    partner_vehicle_type: null,
    driver_name: 'Ahmed Ali',
    second_driver_name: null,
    partner_driver_name: null,
    partner_company_name: null,
    ...over,
  };
}

function busRow(over: Record<string, any> = {}) {
  return {
    id: 'bus-1',
    plate_number: 'BUS-101',
    make: 'Toyota',
    model: 'Coaster',
    vehicle_type: 'Bus',
    capacity_seated: 50,
    status: 'active',
    default_driver_id: 'user-driver-1',
    readiness_status: 'ready',
    has_expired_docs: false,
    ...over,
  };
}

function driverRow(over: Record<string, any> = {}) {
  return {
    id: 'user-driver-1',
    name: 'Ahmed Ali',
    driver_id: 'drv-1',
    base_city: 'Jeddah',
    driver_status: 'active',
    license_expiry: null,
    medical_fitness_expiry: null,
    ...over,
  };
}

function leaveRow(over: Record<string, any> = {}) {
  return {
    id: 'leave-1',
    driver_id: 'drv-1',
    leave_type: 'annual',
    start_date: DATE,
    end_date: DATE,
    ...over,
  };
}

function installDb(state: Partial<DbState> = {}) {
  const db: DbState = {
    legs: state.legs || [],
    assignments: state.assignments || [],
    buses: state.buses || [],
    maintenance: state.maintenance || [],
    drivers: state.drivers || [],
    leaves: state.leaves || [],
    nearest: state.nearest === undefined ? { previous_date: null, next_date: null } : state.nearest,
  };
  mockQ.mockImplementation((sql: any, params?: any[]) => {
    const s = String(sql);
    if (s.includes('AS previous_date')) return Promise.resolve(db.nearest ? [db.nearest] : []);
    if (s.includes('LEFT JOIN customers c')) return Promise.resolve(db.legs);
    if (s.includes('FROM trip_leg_assignments a')) {
      const ids: string[] = Array.isArray(params?.[1]) ? params![1] : [];
      return Promise.resolve(
        db.assignments.filter((a) =>
          ids.includes(a.trip_leg_id)
          && !['rejected', 'withdrawn'].includes(String(a.approval_status || 'approved')),
        ),
      );
    }
    if (s.includes('FROM buses b')) return Promise.resolve(db.buses);
    if (s.includes('FROM maintenance_tasks m')) return Promise.resolve(db.maintenance);
    if (s.includes('FROM users u')) return Promise.resolve(db.drivers);
    if (s.includes('FROM driver_leaves l')) return Promise.resolve(db.leaves);
    return Promise.resolve([]);
  });
  return db;
}

beforeEach(() => {
  jest.resetAllMocks();
});

// ─── pure timing helper ───

describe('D19 dispatch board leg timing', () => {
  it('converts Riyadh wall-clock times to UTC instants', () => {
    const timing = computeLegTiming({ legDate: DATE, departureTime: '09:00:00', arrivalTime: '11:00:00' });
    expect(timing.startAt).toBe('2026-12-29T06:00:00.000Z');
    expect(timing.endAt).toBe('2026-12-29T08:00:00.000Z');
  });

  it('adds a day for overnight legs where arrival is before departure', () => {
    const timing = computeLegTiming({ legDate: DATE, departureTime: '22:00', arrivalTime: '02:00' });
    expect(timing.startAt).toBe('2026-12-29T19:00:00.000Z');
    expect(timing.endAt).toBe('2026-12-29T23:00:00.000Z');
  });

  it('adds a day when arrival equals departure', () => {
    const timing = computeLegTiming({ legDate: DATE, departureTime: '10:00', arrivalTime: '10:00' });
    expect(timing.startAt).toBe('2026-12-29T07:00:00.000Z');
    expect(timing.endAt).toBe('2026-12-30T07:00:00.000Z');
  });

  it('uses start + 1 hour when arrival time is missing', () => {
    const timing = computeLegTiming({ legDate: DATE, departureTime: '09:00', arrivalTime: null });
    expect(timing.startAt).toBe('2026-12-29T06:00:00.000Z');
    expect(timing.endAt).toBe('2026-12-29T07:00:00.000Z');
  });

  it('prefers pickup_at over the scheduled departure time', () => {
    const timing = computeLegTiming({
      legDate: DATE,
      departureTime: '09:00',
      arrivalTime: '11:00',
      pickupAt: '2026-12-29T07:30:00.000Z',
    });
    expect(timing.startAt).toBe('2026-12-29T07:30:00.000Z');
    expect(timing.endAt).toBe('2026-12-29T08:00:00.000Z');
  });

  it('falls back to midnight when departure time and pickup_at are missing', () => {
    const timing = computeLegTiming({ legDate: DATE, departureTime: null, arrivalTime: null });
    expect(timing.startAt).toBe('2026-12-28T21:00:00.000Z');
    expect(timing.endAt).toBe('2026-12-28T22:00:00.000Z');
  });

  it('rejects an invalid leg date', () => {
    expect(() => computeLegTiming({ legDate: '2026-02-30', departureTime: '09:00' })).toThrow(ValidationError);
  });
});

// ─── structure ───

describe('D19 dispatch board structure', () => {
  it('returns the full board payload with mapped legs, buses and drivers', async () => {
    installDb({
      legs: [legRow()],
      assignments: [asgRow()],
      buses: [busRow()],
      drivers: [driverRow()],
      nearest: { previous_date: '2026-12-20', next_date: '2027-01-02' },
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.date).toBe(DATE);
    expect(board.now).toBe(NOW.toISOString());
    expect(board.timezone).toBe(DISPATCH_BOARD_TIMEZONE);
    expect(board.timezone).toBe('Asia/Riyadh');
    expect(board.nearestDays).toEqual({ previous: '2026-12-20', next: '2027-01-02' });

    expect(board.legs).toHaveLength(1);
    const leg = board.legs[0];
    expect(leg).toMatchObject({
      legId: 'leg-1',
      legCode: 'TR-1-S1',
      legNo: 1,
      tripId: 'trip-1',
      tripNumber: 'TR-2026-0001',
      tripTitle: 'Umrah Group',
      groupNo: 'GRP-7',
      agentName: 'Agent Co',
      legType: 'ziyarah',
      origin: 'Jeddah',
      destination: 'Makkah',
      legDate: DATE,
      departureTime: '09:00',
      arrivalTime: '11:00',
      startAt: '2026-12-29T06:00:00.000Z',
      endAt: '2026-12-29T08:00:00.000Z',
      status: 'scheduled',
      paxPlanned: 30,
      requiredVehicles: 1,
      vehicleType: 'Bus',
    });
    expect(leg.assignments).toEqual([
      {
        id: 'as-1',
        busId: 'bus-1',
        plateNumber: 'BUS-101',
        vehicleType: 'Bus',
        driverId: 'user-driver-1',
        driverName: 'Ahmed Ali',
        secondDriverId: null,
        secondDriverName: null,
        partnerVehicleId: null,
        partnerPlate: null,
        partnerDriverId: null,
        partnerDriverName: null,
        partnerCompanyName: null,
        approvalStatus: 'approved',
      },
    ]);

    expect(board.buses).toHaveLength(1);
    const bus = board.buses[0];
    expect(bus).toMatchObject({
      id: 'bus-1',
      plateNumber: 'BUS-101',
      make: 'Toyota',
      model: 'Coaster',
      vehicleType: 'Bus',
      status: 'active',
      readinessStatus: 'ready',
      available: false,
    });
    expect(bus.blocks).toHaveLength(1);
    expect(bus.blocks[0]).toMatchObject({
      kind: 'leg',
      legId: 'leg-1',
      busId: 'bus-1',
      label: 'TR-1-S1',
      origin: 'Jeddah',
      destination: 'Makkah',
      startAt: '2026-12-29T06:00:00.000Z',
      endAt: '2026-12-29T08:00:00.000Z',
      status: 'scheduled',
      approvalStatus: 'approved',
    });

    expect(board.drivers).toHaveLength(1);
    const driver = board.drivers[0];
    expect(driver).toMatchObject({
      id: 'user-driver-1',
      name: 'Ahmed Ali',
      baseCity: 'Jeddah',
      onLeave: false,
      leave: null,
      available: false,
      unavailableReason: 'Assigned to another leg',
    });
    expect(driver.blocks).toHaveLength(1);
    expect(driver.blocks[0]).toMatchObject({
      kind: 'leg',
      legId: 'leg-1',
      role: 'driver',
      label: 'TR-1-S1',
      startAt: '2026-12-29T06:00:00.000Z',
      endAt: '2026-12-29T08:00:00.000Z',
    });

    expect(board.unassignedLegs).toEqual([]);
    expect(board.counters).toEqual({
      all: 1,
      unassigned: 0,
      partly: 0,
      waitingApproval: 0,
      conflicts: 0,
      inProgress: 0,
      completed: 0,
    });
    expect(board.stats).toEqual({
      totalVehicles: 1,
      freeVehicles: 0,
      totalDrivers: 1,
      freeDrivers: 0,
      remainingVehicleSlots: 0,
      remainingDriverSlots: 0,
      shortVehicles: 0,
      shortDrivers: 0,
    });
  });

  it('maps an overnight leg endAt to the next Riyadh morning', async () => {
    installDb({
      legs: [legRow({ departure_time: '22:00:00', arrival_time: '02:00:00' })],
    });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.legs[0].startAt).toBe('2026-12-29T19:00:00.000Z');
    expect(board.legs[0].endAt).toBe('2026-12-29T23:00:00.000Z');
  });

  it('falls back to 1-hour duration and defaults requiredVehicles to 1', async () => {
    installDb({
      legs: [legRow({ departure_time: '09:00:00', arrival_time: null, required_vehicle_count: null, leg_type: null, route_type: 'arrival' })],
    });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.legs[0].startAt).toBe('2026-12-29T06:00:00.000Z');
    expect(board.legs[0].endAt).toBe('2026-12-29T07:00:00.000Z');
    expect(board.legs[0].requiredVehicles).toBe(1);
    expect(board.legs[0].legType).toBe('arrival');
  });
});

// ─── unassigned + stats ───

describe('D19 dispatch board unassigned legs and fleet stats', () => {
  it('lists zero-assignment scheduled/assigned legs and computes free/short stats', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-a', leg_code: 'TR-2-S1', departure_time: '09:00:00', arrival_time: '10:30:00', required_vehicle_count: 2, pax_planned: 80 }),
        legRow({ id: 'leg-b', leg_code: 'TR-3-S1', trip_id: 'trip-3', trip_number: 'TR-2026-0003', departure_time: '11:00:00', arrival_time: '12:00:00', status: 'assigned' }),
      ],
      assignments: [
        asgRow({ id: 'as-b', trip_leg_id: 'leg-b', bus_id: 'bus-2', driver_id: 'user-driver-2', bus_plate_number: 'BUS-202', driver_name: 'Saeed' }),
      ],
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303', status: 'maintenance' }),
      ],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
        driverRow({ id: 'user-driver-3', name: 'On Leave', driver_id: 'drv-3' }),
      ],
      leaves: [leaveRow({ id: 'leave-3', driver_id: 'drv-3' })],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.unassignedLegs.map((l) => l.legId)).toEqual(['leg-a']);
    expect(board.unassignedLegs[0]).toMatchObject({
      legCode: 'TR-2-S1',
      requiredVehicles: 2,
      startAt: '2026-12-29T06:00:00.000Z',
      endAt: '2026-12-29T07:30:00.000Z',
      paxPlanned: 80,
      legType: 'ziyarah',
      agentName: 'Agent Co',
      origin: 'Jeddah',
      destination: 'Makkah',
      assignments: [],
    });

    expect(board.counters).toMatchObject({ all: 2, unassigned: 1, partly: 0, waitingApproval: 0, conflicts: 0 });
    expect(board.stats).toEqual({
      totalVehicles: 2,
      freeVehicles: 1,
      totalDrivers: 3,
      freeDrivers: 1,
      remainingVehicleSlots: 2,
      remainingDriverSlots: 2,
      shortVehicles: 1,
      shortDrivers: 1,
    });
  });

  it('counts partly assigned, partner rows and waiting-approval proposals', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-p', leg_code: 'TR-1-S1', departure_time: '09:00:00', arrival_time: '10:00:00', required_vehicle_count: 2 }),
        legRow({ id: 'leg-partner', leg_code: 'TR-1-S2', departure_time: '11:00:00', arrival_time: '12:00:00', required_vehicle_count: 2 }),
        legRow({ id: 'leg-prop', leg_code: 'TR-1-S3', departure_time: '13:00:00', arrival_time: '14:00:00', required_vehicle_count: 1 }),
      ],
      assignments: [
        asgRow({ id: 'as-p', trip_leg_id: 'leg-p', bus_id: 'bus-1', driver_id: 'user-driver-1' }),
        asgRow({
          id: 'as-partner',
          trip_leg_id: 'leg-partner',
          bus_id: null,
          driver_id: null,
          bus_plate_number: null,
          bus_vehicle_type: null,
          driver_name: null,
          partner_vehicle_id: 'pv-1',
          partner_plate_number: 'PARTNER-1',
          partner_vehicle_type: 'Bus',
          partner_driver_id: 'pd-1',
          partner_driver_name: 'Partner Driver',
          partner_company_name: 'Rent Co',
        }),
        asgRow({
          id: 'as-prop',
          trip_leg_id: 'leg-prop',
          bus_id: 'bus-2',
          driver_id: 'user-driver-2',
          bus_plate_number: 'BUS-202',
          driver_name: 'Saeed',
          approval_status: 'proposed',
        }),
      ],
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303' }),
      ],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
        driverRow({ id: 'user-driver-3', name: 'Khalid', driver_id: 'drv-3' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.counters).toEqual({
      all: 3,
      unassigned: 0,
      partly: 2,
      waitingApproval: 1,
      conflicts: 0,
      inProgress: 0,
      completed: 0,
    });

    const partnerAssignment = board.legs.find((l) => l.legId === 'leg-partner')!.assignments[0];
    expect(partnerAssignment).toMatchObject({
      busId: null,
      driverId: null,
      partnerVehicleId: 'pv-1',
      partnerPlate: 'PARTNER-1',
      partnerDriverId: 'pd-1',
      partnerDriverName: 'Partner Driver',
      partnerCompanyName: 'Rent Co',
      approvalStatus: 'approved',
    });

    const proposedLeg = board.legs.find((l) => l.legId === 'leg-prop')!;
    expect(proposedLeg.assignments[0].approvalStatus).toBe('proposed');
    const proposedBus = board.buses.find((b) => b.id === 'bus-2')!;
    expect(proposedBus.available).toBe(false);
    expect(proposedBus.blocks[0]).toMatchObject({ kind: 'leg', legId: 'leg-prop', approvalStatus: 'proposed' });

    // Partner rows have no bus_id / driver_id, so they do not create bus or driver blocks.
    const driver1 = board.drivers.find((d) => d.id === 'user-driver-1')!;
    expect(driver1.blocks).toHaveLength(1);

    // Vehicle slots: leg-p 1 + leg-partner 1 + leg-prop 0 = 2.
    // Driver slots: leg-p 1 + leg-partner 2 (partner rows have no own driver_id) + leg-prop 0 = 3.
    expect(board.stats.remainingVehicleSlots).toBe(2);
    expect(board.stats.remainingDriverSlots).toBe(3);
    expect(board.stats.freeVehicles).toBe(1);
    expect(board.stats.freeDrivers).toBe(1);
    expect(board.stats.shortVehicles).toBe(1);
    expect(board.stats.shortDrivers).toBe(2);
  });

  it('ignores rejected/withdrawn assignments when counting and blocking', async () => {
    installDb({
      legs: [legRow({ id: 'leg-1' })],
      assignments: [
        asgRow({ id: 'as-rejected', approval_status: 'rejected' }),
        asgRow({ id: 'as-withdrawn', approval_status: 'withdrawn' }),
      ],
      buses: [busRow()],
      drivers: [driverRow()],
    });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.legs[0].assignments).toEqual([]);
    expect(board.unassignedLegs.map((l) => l.legId)).toEqual(['leg-1']);
    expect(board.buses[0].available).toBe(true);
    expect(board.drivers[0].available).toBe(true);
  });
});

// ─── counters: in progress / completed ───

describe('D19 dispatch board status counters', () => {
  it('counts in-progress and completed legs separately from unassigned', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-run', leg_code: 'TR-1-S1', status: 'en_route', departure_time: '09:00:00', arrival_time: '10:00:00' }),
        legRow({ id: 'leg-done', leg_code: 'TR-1-S2', status: 'completed', departure_time: '11:00:00', arrival_time: '12:00:00' }),
        legRow({ id: 'leg-open', leg_code: 'TR-1-S3', status: 'scheduled', departure_time: '13:00:00', arrival_time: '14:00:00' }),
      ],
      assignments: [
        asgRow({ id: 'as-run', trip_leg_id: 'leg-run', bus_id: 'bus-1', driver_id: 'user-driver-1' }),
      ],
      buses: [busRow({ id: 'bus-1' }), busRow({ id: 'bus-2', plate_number: 'BUS-202' })],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.counters).toEqual({
      all: 3,
      unassigned: 1,
      partly: 0,
      waitingApproval: 0,
      conflicts: 0,
      inProgress: 1,
      completed: 1,
    });
    // A completed leg with no assignments is not "unassigned".
    expect(board.unassignedLegs.map((l) => l.legId)).toEqual(['leg-open']);
    // En-route leg occupies bus-1 and driver-1; bus-2 and driver-2 are free.
    expect(board.stats.freeVehicles).toBe(1);
    expect(board.stats.freeDrivers).toBe(1);
    expect(board.stats.remainingVehicleSlots).toBe(1);
    expect(board.stats.remainingDriverSlots).toBe(1);
  });
});

// ─── maintenance / readiness ───

describe('D19 dispatch board maintenance blocks and bus availability', () => {
  it('adds all-day maintenance blocks and marks buses unavailable', async () => {
    installDb({
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202', readiness_status: 'out_of_service' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303', status: 'maintenance' }),
        busRow({ id: 'bus-4', plate_number: 'BUS-404', status: 'active', readiness_status: 'ready' }),
      ],
      maintenance: [
        { id: 'mt-1', bus_id: 'bus-1', task_type: 'oil_change', description: 'Oil change', status: 'scheduled', scheduled_date: DATE },
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    const bus1 = board.buses.find((b) => b.id === 'bus-1')!;
    expect(bus1.available).toBe(false);
    expect(bus1.blocks).toHaveLength(1);
    expect(bus1.blocks[0]).toMatchObject({
      kind: 'maintenance',
      busId: 'bus-1',
      label: 'Maintenance: oil_change',
      startAt: '2026-12-28T21:00:00.000Z',
      endAt: '2026-12-29T21:00:00.000Z',
    });

    expect(board.buses.find((b) => b.id === 'bus-2')!.available).toBe(false);
    expect(board.buses.find((b) => b.id === 'bus-3')!.available).toBe(false);
    expect(board.buses.find((b) => b.id === 'bus-4')!.available).toBe(true);

    // totalVehicles counts only status='active' buses (bus-1, bus-2, bus-4).
    expect(board.stats.totalVehicles).toBe(3);
    expect(board.stats.freeVehicles).toBe(1);
    expect(board.stats.shortVehicles).toBe(0);
  });

  it('falls back to description in the maintenance label', async () => {
    installDb({
      buses: [busRow({ id: 'bus-1' })],
      maintenance: [
        { id: 'mt-1', bus_id: 'bus-1', task_type: null, description: 'Brake check', status: 'in_progress', scheduled_date: DATE },
      ],
    });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.buses[0].blocks[0].label).toBe('Maintenance: Brake check');
  });
});

// ─── driver leave ───

describe('D19 dispatch board driver leave', () => {
  it('adds an all-day leave block and marks the driver unavailable', async () => {
    installDb({
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
      ],
      leaves: [
        leaveRow({ id: 'leave-1', driver_id: 'drv-1', leave_type: 'annual', start_date: '2026-12-28', end_date: '2026-12-30' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    const onLeave = board.drivers.find((d) => d.id === 'user-driver-1')!;
    expect(onLeave.onLeave).toBe(true);
    expect(onLeave.available).toBe(false);
    expect(onLeave.unavailableReason).toBe('On leave');
    expect(onLeave.leave).toEqual({
      id: 'leave-1',
      startDate: '2026-12-28',
      endDate: '2026-12-30',
      type: 'annual',
    });
    expect(onLeave.blocks).toHaveLength(1);
    expect(onLeave.blocks[0]).toMatchObject({
      kind: 'leave',
      label: 'Leave',
      startAt: '2026-12-28T21:00:00.000Z',
      endAt: '2026-12-29T21:00:00.000Z',
    });

    const free = board.drivers.find((d) => d.id === 'user-driver-2')!;
    expect(free.onLeave).toBe(false);
    expect(free.leave).toBeNull();
    expect(free.available).toBe(true);
    expect(free.unavailableReason).toBeNull();
    expect(free.blocks).toEqual([]);

    expect(board.stats.totalDrivers).toBe(2);
    expect(board.stats.freeDrivers).toBe(1);
  });
});

// ─── conflicts ───

describe('D19 dispatch board conflict detection', () => {
  it('marks overlapping bus leg blocks on open legs as conflicts, ignoring adjacent and completed legs', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-a', leg_code: 'TR-1-S1', departure_time: '09:00:00', arrival_time: '11:00:00' }),
        legRow({ id: 'leg-b', leg_code: 'TR-2-S1', trip_id: 'trip-2', trip_number: 'TR-2026-0002', departure_time: '10:00:00', arrival_time: '12:00:00' }),
        legRow({ id: 'leg-c', leg_code: 'TR-3-S1', trip_id: 'trip-3', trip_number: 'TR-2026-0003', departure_time: '11:00:00', arrival_time: '12:00:00' }),
        legRow({ id: 'leg-e', leg_code: 'TR-5-S1', departure_time: '09:00:00', arrival_time: '10:00:00' }),
        legRow({ id: 'leg-f', leg_code: 'TR-6-S1', departure_time: '10:00:00', arrival_time: '11:00:00' }),
        legRow({ id: 'leg-done', leg_code: 'TR-4-S1', status: 'completed', departure_time: '09:30:00', arrival_time: '10:00:00' }),
      ],
      assignments: [
        asgRow({ id: 'as-a', trip_leg_id: 'leg-a', bus_id: 'bus-1', driver_id: 'user-driver-1', bus_plate_number: 'BUS-101', driver_name: 'Driver 1' }),
        asgRow({ id: 'as-b', trip_leg_id: 'leg-b', bus_id: 'bus-1', driver_id: 'user-driver-2', bus_plate_number: 'BUS-101', driver_name: 'Driver 2' }),
        asgRow({ id: 'as-c', trip_leg_id: 'leg-c', bus_id: 'bus-2', driver_id: 'user-driver-3', bus_plate_number: 'BUS-202', driver_name: 'Driver 3' }),
        asgRow({ id: 'as-e', trip_leg_id: 'leg-e', bus_id: 'bus-3', driver_id: 'user-driver-4', bus_plate_number: 'BUS-303', driver_name: 'Driver 4' }),
        asgRow({ id: 'as-f', trip_leg_id: 'leg-f', bus_id: 'bus-3', driver_id: 'user-driver-4', bus_plate_number: 'BUS-303', driver_name: 'Driver 4' }),
        asgRow({ id: 'as-done', trip_leg_id: 'leg-done', bus_id: 'bus-1', driver_id: 'user-driver-5', bus_plate_number: 'BUS-101', driver_name: 'Driver 5' }),
      ],
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303' }),
      ],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Driver 1', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Driver 2', driver_id: 'drv-2' }),
        driverRow({ id: 'user-driver-3', name: 'Driver 3', driver_id: 'drv-3' }),
        driverRow({ id: 'user-driver-4', name: 'Driver 4', driver_id: 'drv-4' }),
        driverRow({ id: 'user-driver-5', name: 'Driver 5', driver_id: 'drv-5' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.counters.conflicts).toBe(2);

    const bus1 = board.buses.find((b) => b.id === 'bus-1')!;
    const blockA = bus1.blocks.find((b) => b.legId === 'leg-a')!;
    const blockB = bus1.blocks.find((b) => b.legId === 'leg-b')!;
    const blockDone = bus1.blocks.find((b) => b.legId === 'leg-done')!;
    expect(blockA).toMatchObject({ kind: 'conflict', conflictWithLegId: 'leg-b', conflictWithLegCode: 'TR-2-S1', status: 'scheduled' });
    expect(blockB).toMatchObject({ kind: 'conflict', conflictWithLegId: 'leg-a', conflictWithLegCode: 'TR-1-S1' });
    expect(blockDone).toMatchObject({ kind: 'leg', status: 'completed' });
    expect(blockDone.conflictWithLegId).toBeUndefined();

    // leg-c overlaps leg-b in time but uses a different bus and driver -> no conflict.
    const bus2 = board.buses.find((b) => b.id === 'bus-2')!;
    expect(bus2.blocks[0]).toMatchObject({ kind: 'leg', legId: 'leg-c' });

    // Adjacent legs sharing the same bus + driver do not overlap -> no conflict.
    const bus3 = board.buses.find((b) => b.id === 'bus-3')!;
    expect(bus3.blocks.map((b) => b.kind)).toEqual(['leg', 'leg']);

    // Driver rows only mark conflicts for the same driver's own overlapping blocks.
    const driver1 = board.drivers.find((d) => d.id === 'user-driver-1')!;
    expect(driver1.blocks[0]).toMatchObject({ kind: 'leg', legId: 'leg-a' });
    const driver4 = board.drivers.find((d) => d.id === 'user-driver-4')!;
    expect(driver4.blocks.map((b) => b.legId)).toEqual(['leg-e', 'leg-f']);
    expect(driver4.blocks.every((b) => b.kind === 'leg')).toBe(true);
  });

  it('marks overlapping driver blocks as conflicts and labels second-driver blocks', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-a', leg_code: 'TR-1-S1', departure_time: '09:00:00', arrival_time: '11:00:00' }),
        legRow({ id: 'leg-b', leg_code: 'TR-1-S2', departure_time: '10:00:00', arrival_time: '12:00:00' }),
      ],
      assignments: [
        asgRow({ id: 'as-a', trip_leg_id: 'leg-a', bus_id: 'bus-1', driver_id: 'user-driver-1', bus_plate_number: 'BUS-101', driver_name: 'Ahmed' }),
        asgRow({
          id: 'as-b', trip_leg_id: 'leg-b', bus_id: 'bus-2', driver_id: 'user-driver-2',
          second_driver_id: 'user-driver-1', second_driver_name: 'Ahmed',
          bus_plate_number: 'BUS-202', driver_name: 'Saeed',
        }),
      ],
      buses: [busRow({ id: 'bus-1' }), busRow({ id: 'bus-2', plate_number: 'BUS-202' })],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.counters.conflicts).toBe(2);

    // Buses are not shared, so their blocks stay normal leg blocks.
    expect(board.buses.find((b) => b.id === 'bus-1')!.blocks[0].kind).toBe('leg');
    expect(board.buses.find((b) => b.id === 'bus-2')!.blocks[0].kind).toBe('leg');

    const driver1 = board.drivers.find((d) => d.id === 'user-driver-1')!;
    expect(driver1.blocks).toHaveLength(2);
    const mainBlock = driver1.blocks.find((b) => b.legId === 'leg-a')!;
    const secondBlock = driver1.blocks.find((b) => b.legId === 'leg-b')!;
    expect(mainBlock).toMatchObject({ kind: 'conflict', role: 'driver', label: 'TR-1-S1', conflictWithLegId: 'leg-b' });
    expect(secondBlock).toMatchObject({ kind: 'conflict', role: 'second_driver', label: 'TR-1-S2 · Driver 2', conflictWithLegId: 'leg-a' });
    expect(board.legs.find((l) => l.legId === 'leg-b')!.assignments[0].secondDriverName).toBe('Ahmed');

    const driver2 = board.drivers.find((d) => d.id === 'user-driver-2')!;
    expect(driver2.blocks).toHaveLength(1);
    expect(driver2.blocks[0].kind).toBe('leg');
  });
});

// ─── nearest days, validation, tenant scoping ───

describe('D19 dispatch board nearest days, validation and tenant scoping', () => {
  it('returns null nearest days when no earlier/later legs exist', async () => {
    installDb({ nearest: { previous_date: null, next_date: null } });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.nearestDays).toEqual({ previous: null, next: null });
  });

  it.each([
    ['2026-02-30', 'rollover day'],
    ['2026-13-01', 'month 13'],
    ['29-12-2026', 'wrong format'],
    ['2026-12-29T00:00:00Z', 'timestamp'],
    ['', 'empty'],
  ])('rejects invalid date %p (%s) with ValidationError', async (date) => {
    installDb();
    await expect(getDispatchBoard(TID, { date, now: NOW })).rejects.toBeInstanceOf(ValidationError);
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('rejects a missing date with a field-level ValidationError', async () => {
    installDb();
    try {
      await getDispatchBoard(TID, { date: undefined as any, now: NOW });
      throw new Error('expected ValidationError');
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).statusCode).toBe(422);
      expect((err as ValidationError).errors?.[0]).toMatchObject({ field: 'date' });
    }
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('runs at most 8 tenant-scoped queries and skips assignment lookup on an empty day', async () => {
    installDb({
      legs: [legRow()],
      assignments: [asgRow()],
      buses: [busRow()],
      drivers: [driverRow()],
    });
    await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(mockQ.mock.calls.length).toBeLessThanOrEqual(8);
    expect(mockQ.mock.calls).toHaveLength(7);
    for (const [sql, params] of mockQ.mock.calls) {
      expect(String(sql)).toContain('tenant_id = $1');
      expect(params?.[0]).toBe(TID);
    }
    const assignmentCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM trip_leg_assignments a'));
    expect(assignmentCall?.[1]).toEqual([TID, ['leg-1']]);

    jest.resetAllMocks();
    installDb({ legs: [] });
    await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(mockQ.mock.calls).toHaveLength(6);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('FROM trip_leg_assignments a'))).toBe(false);
  });

  it('scopes every query to the requested date where relevant', async () => {
    installDb({ legs: [legRow()], assignments: [asgRow()] });
    await getDispatchBoard(TID, { date: DATE, now: NOW });

    const calls = mockQ.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params || [] }));
    const legsCall = calls.find((c) => c.sql.includes('LEFT JOIN customers c'))!;
    expect(legsCall.params).toEqual([TID, DATE]);
    expect(legsCall.sql).toContain("tl.status <> 'cancelled'");
    expect(legsCall.sql).toContain("t.status <> 'cancelled'");
    expect(legsCall.sql).toContain('t.deleted_at IS NULL');
    expect(legsCall.sql).toContain('t.status AS trip_status');

    const maintCall = calls.find((c) => c.sql.includes('FROM maintenance_tasks m'))!;
    expect(maintCall.params).toEqual([TID, DATE]);
    expect(maintCall.sql).toContain("m.status IN ('scheduled', 'in_progress')");
    expect(maintCall.sql).toContain('m.deleted_at IS NULL');

    const leaveCall = calls.find((c) => c.sql.includes('FROM driver_leaves l'))!;
    expect(leaveCall.params).toEqual([TID, DATE]);
    expect(leaveCall.sql).toContain("l.status = 'approved'");

    const nearestCall = calls.find((c) => c.sql.includes('AS previous_date'))!;
    expect(nearestCall.params).toEqual([TID, DATE]);
    expect(nearestCall.sql).toContain("tl.status <> 'cancelled'");
    // Both nearest-day subqueries must ignore legs whose trip was cancelled.
    expect((nearestCall.sql.match(/t\.status <> 'cancelled'/g) || []).length).toBe(2);
    expect(nearestCall.sql).toContain('t.deleted_at IS NULL');

    const driversCall = calls.find((c) => c.sql.includes('FROM users u'))!;
    expect(driversCall.params).toEqual([TID]);
    expect(driversCall.sql).toContain("r.name = 'driver'");
    expect(driversCall.sql).toContain('u.is_active = true');
    expect(driversCall.sql).toContain('d.license_expiry');
    expect(driversCall.sql).toContain('d.medical_fitness_expiry');
    expect(driversCall.sql).toContain('d.status AS driver_status');

    const busesCall = calls.find((c) => c.sql.includes('FROM buses b'))!;
    expect(busesCall.params).toEqual([TID, DATE]);
    expect(busesCall.sql).toContain('b.is_active = true');
    expect(busesCall.sql).toContain('FROM bus_documents d');
    expect(busesCall.sql).toContain('d.expiry_date < $2');
    expect(busesCall.sql).toContain("d.status = 'approved'");
    expect(busesCall.sql).toContain('AS has_expired_docs');
  });
});

describe('B36 dispatch board availability (expired documents, driver licences and partial legs)', () => {
  it('marks buses with expired approved documents unavailable and excludes them from free vehicles', async () => {
    installDb({
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101', has_expired_docs: false }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202', has_expired_docs: true }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    const validBus = board.buses.find((b) => b.id === 'bus-1')!;
    expect(validBus.hasExpiredDocs).toBe(false);
    expect(validBus.available).toBe(true);

    const expiredBus = board.buses.find((b) => b.id === 'bus-2')!;
    expect(expiredBus.hasExpiredDocs).toBe(true);
    expect(expiredBus.available).toBe(false);

    expect(board.stats.totalVehicles).toBe(2);
    expect(board.stats.freeVehicles).toBe(1);

    const busesCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM buses b'));
    expect(busesCall?.[1]).toEqual([TID, DATE]);
  });

  it('marks drivers with expired licence/medical or inactive status unavailable and excludes them from free drivers', async () => {
    installDb({
      drivers: [
        driverRow({
          id: 'user-driver-licence', name: 'Ahmed Farouk', driver_id: 'drv-af',
          license_expiry: '2026-09-19', medical_fitness_expiry: '2026-03-14',
        }),
        driverRow({
          id: 'user-driver-medical', name: 'Medical Expired', driver_id: 'drv-me',
          license_expiry: '2027-06-01', medical_fitness_expiry: '2026-12-28',
        }),
        driverRow({
          id: 'user-driver-inactive', name: 'Inactive Driver', driver_id: 'drv-in',
          driver_status: 'suspended',
        }),
        driverRow({
          id: 'user-driver-valid', name: 'Mohammed Ali', driver_id: 'drv-ma',
          license_expiry: '2027-05-01', medical_fitness_expiry: DATE,
        }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    const expiredLicence = board.drivers.find((d) => d.id === 'user-driver-licence')!;
    expect(expiredLicence.available).toBe(false);
    expect(expiredLicence.unavailableReason).toBe('Licence expired on 2026-09-19');

    const expiredMedical = board.drivers.find((d) => d.id === 'user-driver-medical')!;
    expect(expiredMedical.available).toBe(false);
    expect(expiredMedical.unavailableReason).toBe('Medical fitness expired on 2026-12-28');

    const inactive = board.drivers.find((d) => d.id === 'user-driver-inactive')!;
    expect(inactive.available).toBe(false);
    expect(inactive.unavailableReason).toBe('Driver is not active (suspended)');

    // Expiry equal to the selected day is still valid.
    const valid = board.drivers.find((d) => d.id === 'user-driver-valid')!;
    expect(valid.available).toBe(true);
    expect(valid.unavailableReason).toBeNull();

    expect(board.stats.totalDrivers).toBe(4);
    expect(board.stats.freeDrivers).toBe(1);
  });

  it('includes partly assigned multi-vehicle legs in unassignedLegs while keeping D22 counters', async () => {
    installDb({
      legs: [
        legRow({ id: 'leg-zero', leg_code: 'TR-2-S1', required_vehicle_count: 2, departure_time: '09:00:00', arrival_time: '10:00:00' }),
        legRow({ id: 'leg-part', leg_code: 'TR-2-S2', required_vehicle_count: 2, departure_time: '11:00:00', arrival_time: '12:00:00' }),
        legRow({ id: 'leg-full', leg_code: 'TR-2-S3', required_vehicle_count: 1, departure_time: '13:00:00', arrival_time: '14:00:00' }),
      ],
      assignments: [
        asgRow({ id: 'as-part', trip_leg_id: 'leg-part', bus_id: 'bus-1', driver_id: 'user-driver-1' }),
        asgRow({
          id: 'as-full', trip_leg_id: 'leg-full', bus_id: 'bus-2', driver_id: 'user-driver-2',
          bus_plate_number: 'BUS-202', driver_name: 'Saeed',
        }),
      ],
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303' }),
      ],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
        driverRow({ id: 'user-driver-3', name: 'Free Driver', driver_id: 'drv-3' }),
      ],
    });

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    expect(board.unassignedLegs.map((l) => l.legId)).toEqual(['leg-zero', 'leg-part']);
    const partly = board.unassignedLegs.find((l) => l.legId === 'leg-part')!;
    expect(partly.assignments).toHaveLength(1);
    expect(partly.requiredVehicles).toBe(2);
    expect(board.counters).toMatchObject({ all: 3, unassigned: 1, partly: 1 });
  });
});

// ─── cancelled trips (FIX 14) ───

describe('D19 dispatch board cancelled trips (FIX 14)', () => {
  it('excludes legs of a cancelled trip from legs, counters, blocks and availability while keeping completed trips', async () => {
    const db = installDb({
      legs: [
        legRow({ id: 'leg-live', leg_code: 'TR-1-S1', trip_id: 'trip-1', trip_status: 'confirmed', departure_time: '09:00:00', arrival_time: '10:00:00', status: 'scheduled' }),
        legRow({ id: 'leg-cx', leg_code: 'TR-CANCELLED-S1', trip_id: 'trip-cx', trip_number: 'TR-2026-0099', trip_status: 'cancelled', departure_time: '09:30:00', arrival_time: '10:30:00', status: 'scheduled' }),
        legRow({ id: 'leg-done', leg_code: 'TR-3-S1', trip_id: 'trip-3', trip_number: 'TR-2026-0003', trip_status: 'completed', departure_time: '11:00:00', arrival_time: '12:00:00', status: 'completed' }),
      ],
      assignments: [
        asgRow({ id: 'as-live', trip_leg_id: 'leg-live', bus_id: 'bus-1', driver_id: 'user-driver-1', bus_plate_number: 'BUS-101', driver_name: 'Ahmed Ali' }),
        asgRow({ id: 'as-cx', trip_leg_id: 'leg-cx', bus_id: 'bus-1', driver_id: 'user-driver-1', bus_plate_number: 'BUS-101', driver_name: 'Ahmed Ali' }),
        asgRow({ id: 'as-cx-2', trip_leg_id: 'leg-cx', bus_id: 'bus-2', driver_id: 'user-driver-2', bus_plate_number: 'BUS-202', driver_name: 'Saeed' }),
        asgRow({ id: 'as-done', trip_leg_id: 'leg-done', bus_id: 'bus-3', driver_id: 'user-driver-3', bus_plate_number: 'BUS-303', driver_name: 'Khalid' }),
      ],
      buses: [
        busRow({ id: 'bus-1', plate_number: 'BUS-101' }),
        busRow({ id: 'bus-2', plate_number: 'BUS-202' }),
        busRow({ id: 'bus-3', plate_number: 'BUS-303' }),
        busRow({ id: 'bus-4', plate_number: 'BUS-404' }),
      ],
      drivers: [
        driverRow({ id: 'user-driver-1', name: 'Ahmed Ali', driver_id: 'drv-1' }),
        driverRow({ id: 'user-driver-2', name: 'Saeed', driver_id: 'drv-2' }),
        driverRow({ id: 'user-driver-3', name: 'Khalid', driver_id: 'drv-3' }),
      ],
    });
    expect(db.legs).toHaveLength(3);

    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });

    // Cancelled-trip leg is absent from the board legs and unassigned list.
    expect(board.legs.map((l) => l.legId)).toEqual(['leg-live', 'leg-done']);
    expect(board.legs.some((l) => l.legCode === 'TR-CANCELLED-S1')).toBe(false);
    expect(board.unassignedLegs).toEqual([]);

    // Counters ignore the cancelled leg; the completed trip's completed leg stays.
    expect(board.counters).toEqual({
      all: 2,
      unassigned: 0,
      partly: 0,
      waitingApproval: 0,
      conflicts: 0,
      inProgress: 0,
      completed: 1,
    });

    // Bus/driver blocks come only from the two live legs: no assignment or
    // conflict from the cancelled-trip leg (which would have overlapped leg-live
    // on bus-1/driver-1 if it had been included).
    const bus1 = board.buses.find((b) => b.id === 'bus-1')!;
    expect(bus1.blocks.map((b) => b.legId)).toEqual(['leg-live']);
    expect(bus1.blocks[0].kind).toBe('leg');
    const bus2 = board.buses.find((b) => b.id === 'bus-2')!;
    expect(bus2.blocks).toEqual([]);
    expect(bus2.available).toBe(true);
    const bus4 = board.buses.find((b) => b.id === 'bus-4')!;
    expect(bus4.available).toBe(true);

    const driver1 = board.drivers.find((d) => d.id === 'user-driver-1')!;
    expect(driver1.blocks.map((b) => b.legId)).toEqual(['leg-live']);
    expect(driver1.blocks[0].kind).toBe('leg');
    const driver2 = board.drivers.find((d) => d.id === 'user-driver-2')!;
    expect(driver2.blocks).toEqual([]);
    expect(driver2.available).toBe(true);

    // Stats: no remaining slots / shortfall from the cancelled-trip leg.
    expect(board.stats).toMatchObject({
      remainingVehicleSlots: 0,
      remainingDriverSlots: 0,
      shortVehicles: 0,
      shortDrivers: 0,
    });

    // The assignments lookup never asks for the cancelled leg id.
    const assignmentCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM trip_leg_assignments a'));
    expect(assignmentCall?.[1]).toEqual([TID, ['leg-live', 'leg-done']]);
  });

  it('filters cancelled trips in SQL for day legs and both nearest-day subqueries', async () => {
    installDb({ legs: [legRow({ trip_status: 'cancelled' })] });
    const board = await getDispatchBoard(TID, { date: DATE, now: NOW });
    expect(board.legs).toEqual([]);

    const dayLegsSql = String(mockQ.mock.calls.find(([sql]) => String(sql).includes('LEFT JOIN customers c'))?.[0] || '');
    expect(dayLegsSql).toContain("t.status <> 'cancelled'");
    expect(dayLegsSql).toContain('t.status AS trip_status');

    const nearestSql = String(mockQ.mock.calls.find(([sql]) => String(sql).includes('AS previous_date'))?.[0] || '');
    expect((nearestSql.match(/t\.status <> 'cancelled'/g) || []).length).toBe(2);
  });
});

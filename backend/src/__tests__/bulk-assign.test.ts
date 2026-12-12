import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const DRIVER_A = 'user-driver-a';
const BUS_A = 'bus-1';

const { assignTripLegsBulk } = require('../services/tripLegService');

const legRow = (id: string, over: Record<string, any> = {}) => ({
  id,
  tenant_id: TID,
  trip_id: TRIP_ID,
  leg_no: 1,
  leg_code: `${id}-L1`,
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_date: '2027-01-15',
  departure_time: '10:00',
  arrival_time: '12:00',
  overnight_flag: false,
  route_type: 'arrival',
  leg_type: 'arrival',
  notes: null,
  status: 'scheduled',
  required_vehicle_count: 1,
  vehicle_type: 'Bus',
  source: 'auto',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pickup_at: null,
  pax_planned: 30,
  pax_actual: null,
  delay_reason: null,
  pre_delay_status: null,
  estimated_at: null,
  at_pickup_at: null,
  picked_up_at: null,
  cancel_reason: null,
  origin_location_id: 'loc-jeddah',
  destination_location_id: 'loc-makkah',
  trip_number: 'TR-2026-0033',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  agent_id: null,
  agent_name: null,
  no_of_pax: 30,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  route_name: 'Jeddah - Makkah',
  passenger_count: 30,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  assignment_json: [],
  ...over,
});

const busRow = (over: Record<string, any> = {}) => ({
  id: BUS_A,
  plate_number: 'ABC 123',
  capacity_seated: 45,
  ...over,
});

const driverRow = (over: Record<string, any> = {}) => ({
  id: DRIVER_A,
  name: 'Driver A',
  is_active: true,
  ...over,
});

interface SetupOptions {
  legs: any[];
  bus?: any | null;
  driver?: any | null;
  /** Leg dates that already have a driver conflict. */
  driverConflictDates?: string[];
  /** Leg dates that already have a bus conflict. */
  busConflictDates?: string[];
  travelMinutes?: number | null;
}

function setupMocks(opts: SetupOptions) {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);

  mockQ.mockImplementation((sql: string, params: any[]) => {
    const s = String(sql);
    if (s.includes('WHERE tl.id = ANY($1)')) return Promise.resolve(opts.legs);
    if (s.includes('a.driver_id = $1')) {
      const date = params?.[2];
      return Promise.resolve(
        (opts.driverConflictDates || []).includes(date)
          ? [{ leg_id: 'leg-other', leg_code: 'TR-0-L1', departure_time: '09:00', arrival_time: '11:00' }]
          : [],
      );
    }
    if (s.includes('a.bus_id = $1')) {
      const date = params?.[2];
      return Promise.resolve(
        (opts.busConflictDates || []).includes(date)
          ? [{
              leg_id: 'leg-other',
              leg_code: 'TR-0-L1',
              departure_time: '08:00',
              arrival_time: '09:30',
              origin_location_id: 'loc-riyadh',
              destination_location_id: 'loc-makkah',
            }]
          : [],
      );
    }
    return Promise.resolve([]);
  });

  mockQ1.mockImplementation((sql: string, params: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = $1')) return Promise.resolve(opts.bus === undefined ? busRow() : opts.bus);
    if (s.includes('FROM users u WHERE u.id = $1')) return Promise.resolve(opts.driver === undefined ? driverRow() : opts.driver);
    if (s.includes('location_travel_times')) {
      return Promise.resolve(opts.travelMinutes == null ? null : { minutes: opts.travelMinutes });
    }
    if (s.includes('tl.id = $1 AND tl.tenant_id = $2')) {
      return Promise.resolve(opts.legs.find((l) => l.id === params?.[0]) ?? null);
    }
    if (s.includes('COUNT(*)::int AS total')) {
      return Promise.resolve({ total: 1, completed: 0, cancelled: 0, active: 0 });
    }
    return Promise.resolve(null);
  });

  mockTx.mockImplementation(async (fn: any) =>
    fn({ query: jest.fn().mockResolvedValue(undefined), queryOne: jest.fn().mockResolvedValue(undefined) }),
  );
}

const actor = { userId: 'dispatcher-1', roles: ['operations_manager'] };

describe('WP 2.1.6 — Bulk assign across multiple legs', () => {
  it('assigns all legs of a trip to the same bus + driver', async () => {
    setupMocks({
      legs: [
        legRow('leg-1', { leg_code: 'TR-1-L1', leg_date: '2027-01-15' }),
        legRow('leg-2', { leg_code: 'TR-1-L2', leg_date: '2027-01-16' }),
      ],
    });

    const result = await assignTripLegsBulk(TID, TRIP_ID, {
      busId: BUS_A,
      driverId: DRIVER_A,
      legIds: ['leg-1', 'leg-2'],
    }, actor);

    expect(result.assigned).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.needsDecision).toBe(0);
    expect(result.results).toHaveLength(2);
    expect(result.results.every((r: any) => r.status === 'assigned')).toBe(true);
    expect(mockTx).toHaveBeenCalledTimes(1);
  });

  it('skips legs where the driver already has a conflicting leg', async () => {
    setupMocks({
      legs: [
        legRow('leg-1', { leg_code: 'TR-1-L1', leg_date: '2027-01-15' }),
        legRow('leg-2', { leg_code: 'TR-1-L2', leg_date: '2027-01-16' }),
      ],
      driverConflictDates: ['2027-01-15'],
    });

    const result = await assignTripLegsBulk(TID, TRIP_ID, {
      busId: BUS_A,
      driverId: DRIVER_A,
      legIds: ['leg-1', 'leg-2'],
    }, actor);

    expect(result.assigned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.results[0].status).toBe('skipped');
    expect(result.results[0].reason).toContain('Driver already on leg');
    expect(result.results[1].status).toBe('assigned');
  });

  it('skips legs where the bus conflicts once travel time is applied', async () => {
    setupMocks({
      legs: [
        // 10:00–12:00 vs an existing 08:00–09:30 leg: no plain overlap,
        // but 90 minutes of travel makes the bus late.
        legRow('leg-1', { leg_code: 'TR-1-L1', leg_date: '2027-01-15', departure_time: '10:00', arrival_time: '12:00' }),
        legRow('leg-2', { leg_code: 'TR-1-L2', leg_date: '2027-01-16' }),
      ],
      busConflictDates: ['2027-01-15'],
      travelMinutes: 90,
    });

    const result = await assignTripLegsBulk(TID, TRIP_ID, {
      busId: BUS_A,
      driverId: DRIVER_A,
      legIds: ['leg-1', 'leg-2'],
    }, actor);

    expect(result.assigned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.results[0].status).toBe('skipped');
    expect(result.results[0].reason).toContain('90 min travel');
    expect(result.results[1].status).toBe('assigned');
  });

  it('marks multi-vehicle legs as needs_decision instead of partial assignment', async () => {
    setupMocks({
      legs: [
        legRow('leg-1', { leg_code: 'TR-1-L1', leg_date: '2027-01-15', required_vehicle_count: 2 }),
        legRow('leg-2', { leg_code: 'TR-1-L2', leg_date: '2027-01-16' }),
      ],
    });

    const result = await assignTripLegsBulk(TID, TRIP_ID, {
      busId: BUS_A,
      driverId: DRIVER_A,
      legIds: ['leg-1', 'leg-2'],
    }, actor);

    expect(result.assigned).toBe(1);
    expect(result.needsDecision).toBe(1);
    expect(result.results[0].status).toBe('needs_decision');
    expect(result.results[0].reason).toContain('needs 2 vehicles');
    expect(result.results[1].status).toBe('assigned');
  });

  it('rejects capacity shortfall without an override reason', async () => {
    setupMocks({
      legs: [legRow('leg-1', { leg_code: 'TR-1-L1', pax_planned: 50 })],
      bus: busRow({ capacity_seated: 45 }),
    });

    await expect(
      assignTripLegsBulk(TID, TRIP_ID, {
        busId: BUS_A,
        driverId: DRIVER_A,
        legIds: ['leg-1'],
      }, actor),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('accepts capacity shortfall with an override reason', async () => {
    setupMocks({
      legs: [legRow('leg-1', { leg_code: 'TR-1-L1', pax_planned: 50 })],
      bus: busRow({ capacity_seated: 45 }),
    });

    const result = await assignTripLegsBulk(TID, TRIP_ID, {
      busId: BUS_A,
      driverId: DRIVER_A,
      legIds: ['leg-1'],
      overrideReason: 'Only 45-seat bus available',
    }, actor);

    expect(result.assigned).toBe(1);
  });

  it('rejects when not all legs belong to the trip', async () => {
    setupMocks({ legs: [legRow('leg-1')] });

    await expect(
      assignTripLegsBulk(TID, TRIP_ID, {
        busId: BUS_A,
        driverId: DRIVER_A,
        legIds: ['leg-1', 'leg-999'],
      }, actor),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects when the bus is missing or inactive', async () => {
    setupMocks({ legs: [legRow('leg-1')], bus: null });

    await expect(
      assignTripLegsBulk(TID, TRIP_ID, {
        busId: 'bus-missing',
        driverId: DRIVER_A,
        legIds: ['leg-1'],
      }, actor),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects when the driver is missing or inactive', async () => {
    setupMocks({ legs: [legRow('leg-1')], driver: null });

    await expect(
      assignTripLegsBulk(TID, TRIP_ID, {
        busId: BUS_A,
        driverId: 'driver-missing',
        legIds: ['leg-1'],
      }, actor),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

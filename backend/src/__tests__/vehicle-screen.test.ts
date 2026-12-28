const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
}));

jest.mock('bcrypt', () => ({
  hash: jest.fn(),
  compare: jest.fn(),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
}));

import bcrypt from 'bcrypt';
import { getTripSettings } from '../services/companySettingsService';
import {
  MAX_POSITION_ACCURACY_METERS,
  createAccount,
  getCurrent,
  listPositions,
  savePosition,
} from '../controllers/vehicleController';
import { CodedError, ConflictError, NotFoundError, ValidationError } from '../utils/errors';

const TENANT = 'tenant-1';
const BUS = 'bus-1';
const USER = 'user-1';
const VALID_BUS_UUID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-29T06:00:00.000Z');

const mockHash = bcrypt.hash as jest.Mock;
const mockGetTripSettings = getTripSettings as jest.Mock;

function fakeRes() {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function fakeReq(overrides: Record<string, any> = {}) {
  return {
    body: {},
    query: {},
    params: {},
    user: { userId: USER, tenantId: TENANT, email: 'u@example.com', roles: ['vehicle'] },
    ...overrides,
  } as any;
}

const responseBody = (res: any) => res.json.mock.calls[0][0];

function legRow(overrides: Record<string, any> = {}) {
  return {
    leg_id: 'leg-1',
    leg_code: 'LEG-1',
    leg_no: 1,
    trip_id: 'trip-1',
    status: 'en_route',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: '2026-12-29',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    pickup_at: '2026-12-29T05:00:00.000Z',
    landing_time: null,
    started_at: '2026-12-29T05:05:00.000Z',
    at_pickup_at: null,
    picked_up_at: null,
    flight_number: 'SV1234',
    flight_airline: 'Saudia',
    trip_number: 'TR-2026-0001',
    trip_title: 'Umrah Group',
    group_no: 'G-101',
    group_leader: 'Ali Hassan',
    group_leader_no: '+966511111111',
    trip_status: 'in_progress',
    bus_id: BUS,
    plate_number: 'STU 9012',
    make: 'Toyota',
    model: 'Coaster',
    vehicle_type: 'Coaster',
    primary_driver_name: 'Ahmed Khan',
    second_driver_name: 'Omar Ali',
    effective_start: '2026-12-29T05:00:00.000Z',
    scheduled_arrival: '2026-12-29T07:00:00.000Z',
    // Sensitive columns that must never reach the passenger screen payload.
    notes: 'INTERNAL SECRET NOTE',
    selling_price: 98765,
    group_leader_phone: '+966500000001',
    ...overrides,
  };
}

function userBusRow(overrides: Record<string, any> = {}) {
  return {
    bus_id: BUS,
    plate_number: 'STU 9012',
    make: 'Toyota',
    model: 'Coaster',
    vehicle_type: 'Coaster',
    tenant_name: 'SEUM Travel',
    ...overrides,
  };
}

function installCurrentDb(opts: {
  userBus?: any;
  running?: any;
  next?: any;
  position?: any;
}) {
  mockQueryOne.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM users u')) {
      return Promise.resolve(opts.userBus === undefined ? userBusRow() : opts.userBus);
    }
    if (s.includes('AND tl.status IN (')) return Promise.resolve(opts.running ?? null);
    if (s.includes('ORDER BY effective_start')) return Promise.resolve(opts.next ?? null);
    if (s.includes('FROM gps_positions')) return Promise.resolve(opts.position ?? null);
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockGetTripSettings.mockResolvedValue({ sellerLogoUrl: 'https://cdn.example/logo.png' });
});

afterEach(() => {
  jest.useRealTimers();
});

// ─── POST /vehicle/accounts ───

describe('createAccount', () => {
  it('creates a vehicle account tied to the bus with the vehicle role', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: BUS, plate_number: 'STU 9012' }) // bus lookup
      .mockResolvedValueOnce(null); // duplicate email lookup
    mockHash.mockResolvedValue('hashed-password');
    mockQuery.mockResolvedValue([]);

    const res = fakeRes();
    const next = jest.fn();
    await createAccount(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        body: { busId: VALID_BUS_UUID, email: 'screen@bus.com', password: 'secret123' },
      }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    const body = responseBody(res);
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      email: 'screen@bus.com',
      name: 'Vehicle STU 9012',
      busId: BUS,
      busPlate: 'STU 9012',
    });
    expect(typeof body.data.id).toBe('string');
    expect(JSON.stringify(body)).not.toContain('secret123');
    expect(JSON.stringify(body)).not.toContain('hashed-password');

    expect(mockHash).toHaveBeenCalledWith('secret123', 12);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    const insertUser = mockQuery.mock.calls[0];
    expect(String(insertUser[0])).toContain('INSERT INTO users');
    expect(String(insertUser[0])).toContain('bus_id');
    expect(insertUser[1]).toEqual(
      expect.arrayContaining([expect.any(String), TENANT, 'screen@bus.com', 'Vehicle STU 9012', 'hashed-password', BUS]),
    );
    expect(String(mockQuery.mock.calls[1][0])).toContain('INSERT INTO roles');
    expect(mockQuery.mock.calls[1][1]).toEqual(expect.arrayContaining(['vehicle']));
    const insertRole = mockQuery.mock.calls[2];
    expect(String(insertRole[0])).toContain('INSERT INTO user_roles');
    expect(insertRole[1]).toEqual([body.data.id, 'vehicle']);
  });

  it('uses the provided display name when given', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: BUS, plate_number: 'STU 9012' })
      .mockResolvedValueOnce(null);
    mockHash.mockResolvedValue('hashed');
    mockQuery.mockResolvedValue([]);

    const res = fakeRes();
    await createAccount(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        body: { busId: VALID_BUS_UUID, email: 'screen2@bus.com', password: 'secret123', name: 'Gate 4 Tablet' },
      }),
      res,
      jest.fn(),
    );
    expect(responseBody(res).data.name).toBe('Gate 4 Tablet');
  });

  it('rejects a duplicate email', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: BUS, plate_number: 'STU 9012' })
      .mockResolvedValueOnce({ id: 'existing-user' });

    const res = fakeRes();
    const next = jest.fn();
    await createAccount(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        body: { busId: VALID_BUS_UUID, email: 'dup@bus.com', password: 'secret123' },
      }),
      res,
      next,
    );

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.message).toMatch(/already exists/i);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockHash).not.toHaveBeenCalled();
  });

  it('rejects a bus that is missing, inactive or from another tenant', async () => {
    mockQueryOne.mockResolvedValueOnce(null);

    const next = jest.fn();
    await createAccount(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        body: { busId: VALID_BUS_UUID, email: 'screen@bus.com', password: 'secret123' },
      }),
      fakeRes(),
      next,
    );

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.errors).toEqual([{ field: 'busId', message: 'Bus not found or inactive' }]);
    const busSql = String(mockQueryOne.mock.calls[0][0]);
    expect(busSql).toContain('tenant_id = $2');
    expect(busSql).toContain('is_active = true');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('validates the request body (short password / bad bus id)', async () => {
    const next = jest.fn();
    await createAccount(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        body: { busId: 'not-a-uuid', email: 'screen@bus.com', password: 'short' },
      }),
      fakeRes(),
      next,
    );
    expect(next.mock.calls[0][0].name).toBe('ZodError');
    expect(mockQueryOne).not.toHaveBeenCalled();
  });
});

// ─── GET /vehicle/current ───

describe('getCurrent', () => {
  it('picks the running leg for the vehicle account bus', async () => {
    installCurrentDb({
      running: legRow(),
      position: {
        latitude: 21.4858,
        longitude: 39.1925,
        accuracy: 12,
        recorded_at: '2026-12-29T05:59:30.000Z',
        source: 'vehicle_screen',
      },
    });

    const res = fakeRes();
    const next = jest.fn();
    await getCurrent(fakeReq(), res, next);

    expect(next).not.toHaveBeenCalled();
    const body = responseBody(res);
    expect(body.data.mode).toBe('trip');
    expect(body.data.now).toBe(NOW.toISOString());
    expect(body.data.trip).toMatchObject({
      legId: 'leg-1',
      legCode: 'LEG-1',
      tripId: 'trip-1',
      tripNumber: 'TR-2026-0001',
      status: 'en_route',
      groupNo: 'G-101',
      flightNumber: 'SV1234',
      flightAirline: 'Saudia',
      origin: 'Jeddah',
      destination: 'Makkah',
      departureTime: '08:00:00',
      arrivalTime: '10:00:00',
      pickupAt: '2026-12-29T05:00:00.000Z',
      arrivalAt: '2026-12-29T07:00:00.000Z',
      startedAt: '2026-12-29T05:05:00.000Z',
      timeLeftSeconds: 3600,
      progressPercent: 48,
      drivers: ['Ahmed Khan', 'Omar Ali'],
      bus: {
        id: BUS,
        plateNumber: 'STU 9012',
        make: 'Toyota',
        model: 'Coaster',
        vehicleType: 'Coaster',
      },
      company: { name: 'SEUM Travel', logoUrl: 'https://cdn.example/logo.png' },
      position: {
        latitude: 21.4858,
        longitude: 39.1925,
        accuracy: 12,
        recordedAt: '2026-12-29T05:59:30.000Z',
        ageSeconds: 30,
        source: 'vehicle_screen',
      },
    });

    // The next-leg query must not run when a running leg exists.
    const queries = mockQueryOne.mock.calls.map((c) => String(c[0]));
    expect(queries.some((q) => q.includes('ORDER BY effective_start'))).toBe(false);
    // The running query filters by bus, open leg and non-rejected assignment.
    const runningSql = queries.find((q) => q.includes('AND tl.status IN ('))!;
    expect(runningSql).toContain('a.bus_id = $2');
    expect(runningSql).toContain("a.approval_status");
    expect(runningSql).toContain("t.status NOT IN ('cancelled', 'completed')");
  });

  it('shows the next leg only when it starts within one hour', async () => {
    const nextLeg = legRow({
      leg_id: 'leg-2',
      status: 'scheduled',
      started_at: null,
      pickup_at: '2026-12-29T06:45:00.000Z',
      effective_start: '2026-12-29T06:45:00.000Z',
      scheduled_arrival: '2026-12-29T08:45:00.000Z',
      origin: 'Makkah',
      destination: 'Madinah',
      primary_driver_name: 'Ahmed Khan',
      second_driver_name: null,
    });
    installCurrentDb({ running: null, next: nextLeg, position: null });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());

    const body = responseBody(res);
    expect(body.data.mode).toBe('trip');
    expect(body.data.trip.legId).toBe('leg-2');
    expect(body.data.trip.upcoming).toBe(true);
    expect(body.data.trip.progressPercent).toBe(0);
    expect(body.data.trip.timeLeftSeconds).toBe(2 * 3600 + 45 * 60);
    expect(body.data.trip.drivers).toEqual(['Ahmed Khan']);
    expect(body.data.trip.position).toBeNull();
  });

  it('shows the next leg at exactly the one-hour boundary', async () => {
    const nextLeg = legRow({
      leg_id: 'leg-2',
      status: 'scheduled',
      started_at: null,
      pickup_at: '2026-12-29T07:00:00.000Z',
      effective_start: '2026-12-29T07:00:00.000Z',
    });
    installCurrentDb({ running: null, next: nextLeg });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());
    expect(responseBody(res).data.mode).toBe('trip');
    expect(responseBody(res).data.trip.legId).toBe('leg-2');
  });

  it('returns welcome mode when the next leg is more than one hour away', async () => {
    const nextLeg = legRow({
      leg_id: 'leg-3',
      status: 'scheduled',
      started_at: null,
      pickup_at: '2026-12-29T07:01:00.000Z',
      effective_start: '2026-12-29T07:01:00.000Z',
    });
    installCurrentDb({ running: null, next: nextLeg });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());

    const body = responseBody(res);
    expect(body.data.mode).toBe('welcome');
    expect(body.data.trip).toBeNull();
    expect(body.data.bus).toMatchObject({ id: BUS, plateNumber: 'STU 9012' });
    expect(body.data.company).toEqual({ name: 'SEUM Travel', logoUrl: 'https://cdn.example/logo.png' });
    // No position lookup is needed for the welcome screen.
    const queries = mockQueryOne.mock.calls.map((c) => String(c[0]));
    expect(queries.some((q) => q.includes('FROM gps_positions'))).toBe(false);
  });

  it('returns welcome mode when there is no open leg at all', async () => {
    installCurrentDb({ running: null, next: null });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());

    const body = responseBody(res);
    expect(body.data.mode).toBe('welcome');
    expect(body.data.trip).toBeNull();
  });

  it('never exposes phones, prices or internal notes in the passenger payload', async () => {
    installCurrentDb({ running: legRow() });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());

    const body = responseBody(res);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('+966511111111');
    expect(serialized).not.toContain('+966500000001');
    expect(serialized).not.toContain('INTERNAL SECRET NOTE');
    expect(serialized).not.toContain('98765');
    expect(body.data.trip.groupLeader).toBe('Ali Hassan');
    const forbiddenKeys = ['notes', 'sellingPrice', 'selling_price', 'price', 'groupLeaderNo', 'groupLeaderPhone', 'group_leader_no', 'phone'];
    for (const key of forbiddenKeys) {
      expect(Object.prototype.hasOwnProperty.call(body.data.trip, key)).toBe(false);
    }
    const collected: string[] = [];
    const walk = (value: any) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          collected.push(k);
          walk(v);
        }
      }
    };
    walk(body.data);
    for (const key of forbiddenKeys) {
      expect(collected.map((k) => k.toLowerCase())).not.toContain(key.toLowerCase());
    }
  });

  it('returns the latest position with its age even when old', async () => {
    installCurrentDb({
      running: legRow(),
      position: {
        latitude: 21.4,
        longitude: 39.8,
        accuracy: 8,
        recorded_at: '2026-12-29T05:50:00.000Z',
        source: 'driver_phone',
      },
    });

    const res = fakeRes();
    await getCurrent(fakeReq(), res, jest.fn());
    expect(responseBody(res).data.trip.position.ageSeconds).toBe(600);
    expect(responseBody(res).data.trip.position.source).toBe('driver_phone');
  });

  it('rejects a vehicle account that is not linked to a bus', async () => {
    installCurrentDb({ userBus: userBusRow({ bus_id: null, plate_number: null }) });

    const next = jest.fn();
    await getCurrent(fakeReq(), fakeRes(), next);
    expect(next.mock.calls[0][0]).toBeInstanceOf(NotFoundError);
  });
});

// ─── POST /vehicle/position ───

describe('savePosition', () => {
  function insertRow(overrides: Record<string, any> = {}) {
    return {
      id: 'pos-1',
      tenant_id: TENANT,
      bus_id: BUS,
      trip_id: 'trip-1',
      device_id: `vehicle:${BUS}`,
      latitude: 21.5,
      longitude: 39.2,
      speed_kmh: 42.1,
      heading: 90,
      accuracy: 15,
      recorded_at: NOW.toISOString(),
      source: 'vehicle_screen',
      ...overrides,
    };
  }

  it('saves a vehicle screen position against the account bus', async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT bus_id FROM users')) return Promise.resolve({ bus_id: BUS });
      if (s.includes('tl.status IN (')) return Promise.resolve({ trip_id: 'trip-1' });
      return Promise.resolve(null);
    });
    mockQuery.mockResolvedValue([insertRow()]);

    const res = fakeRes();
    const next = jest.fn();
    await savePosition(
      fakeReq({
        body: { latitude: 21.5, longitude: 39.2, accuracy: 15, speedKmh: 42.123, heading: 90 },
      }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    const body = responseBody(res);
    expect(body.data.saved).toBe(true);
    expect(body.data.position).toMatchObject({
      id: 'pos-1',
      busId: BUS,
      tripId: 'trip-1',
      deviceId: `vehicle:${BUS}`,
      latitude: 21.5,
      longitude: 39.2,
      accuracy: 15,
      source: 'vehicle_screen',
    });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain('INSERT INTO gps_positions');
    expect(String(sql)).toContain('accuracy');
    expect(String(sql)).toContain('source');
    expect(params).toEqual(expect.arrayContaining([
      TENANT, BUS, 'trip-1', `vehicle:${BUS}`, 21.5, 39.2, 42.1, 90, 15, 'vehicle_screen',
    ]));
  });

  it('rejects a vehicle account without a bus (404)', async () => {
    mockQueryOne.mockResolvedValueOnce({ bus_id: null });

    const next = jest.fn();
    await savePosition(
      fakeReq({ body: { latitude: 21.5, longitude: 39.2, accuracy: 10 } }),
      fakeRes(),
      next,
    );
    expect(next.mock.calls[0][0]).toBeInstanceOf(NotFoundError);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('ignores inaccurate points without writing to the database', async () => {
    expect(MAX_POSITION_ACCURACY_METERS).toBe(100);

    const res = fakeRes();
    const next = jest.fn();
    await savePosition(
      fakeReq({ body: { latitude: 21.5, longitude: 39.2, accuracy: 101 } }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(responseBody(res).data).toEqual({ ignored: true, reason: 'inaccurate', accuracy: 101 });
    expect(mockQueryOne).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('accepts a point with accuracy at the 100 m limit', async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT bus_id FROM users')) return Promise.resolve({ bus_id: BUS });
      if (s.includes('tl.status IN (')) return Promise.resolve(null);
      return Promise.resolve(null);
    });
    mockQuery.mockResolvedValue([insertRow({ accuracy: 100, trip_id: null })]);

    const res = fakeRes();
    await savePosition(
      fakeReq({ body: { latitude: 21.5, longitude: 39.2, accuracy: 100 } }),
      res,
      jest.fn(),
    );
    expect(responseBody(res).data.saved).toBe(true);
    expect(responseBody(res).data.position.tripId).toBeNull();
  });

  it('resolves the bus and trip from the running leg for a driver phone', async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('a.driver_id = $2 OR a.second_driver_id = $2')) {
        return Promise.resolve({ bus_id: 'bus-9', trip_id: 'trip-9' });
      }
      return Promise.resolve(null);
    });
    mockQuery.mockResolvedValue([
      insertRow({
        bus_id: 'bus-9',
        trip_id: 'trip-9',
        device_id: `driver:${USER}`,
        source: 'driver_phone',
      }),
    ]);

    const res = fakeRes();
    const next = jest.fn();
    await savePosition(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['driver'] },
        body: { latitude: 21.5, longitude: 39.2, accuracy: 20 },
      }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    const body = responseBody(res);
    expect(body.data.saved).toBe(true);
    expect(body.data.position).toMatchObject({
      busId: 'bus-9',
      tripId: 'trip-9',
      deviceId: `driver:${USER}`,
      source: 'driver_phone',
    });
    const driverSql = String(mockQueryOne.mock.calls[0][0]);
    expect(driverSql).toContain('a.driver_id = $2 OR a.second_driver_id = $2');
    expect(driverSql).toContain("tl.status IN ('en_route','at_pickup','picked_up','delayed')");
    expect(driverSql).toContain("t.status NOT IN ('cancelled', 'completed')");
    const params = mockQuery.mock.calls[0][1];
    expect(params).toEqual(expect.arrayContaining([TENANT, 'bus-9', 'trip-9', `driver:${USER}`, 'driver_phone']));
  });

  it('rejects with 422 when the driver has no running leg', async () => {
    mockQueryOne.mockResolvedValue(null);

    const next = jest.fn();
    await savePosition(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['driver'] },
        body: { latitude: 21.5, longitude: 39.2, accuracy: 20 },
      }),
      fakeRes(),
      next,
    );

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(CodedError);
    expect(err.statusCode).toBe(422);
    expect(err.message).toBe('No running leg assigned');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('rejects out-of-range coordinates before touching the database', async () => {
    const next = jest.fn();
    await savePosition(
      fakeReq({ body: { latitude: 120, longitude: 39.2, accuracy: 10 } }),
      fakeRes(),
      next,
    );
    expect(next.mock.calls[0][0].name).toBe('ZodError');
    expect(mockQueryOne).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

// ─── GET /vehicle/positions ───

describe('listPositions', () => {
  it('returns the latest position per bus with ageSeconds for tracking staff', async () => {
    mockQuery.mockResolvedValue([
      {
        bus_id: BUS,
        plate_number: 'STU 9012',
        trip_id: 'trip-1',
        device_id: `vehicle:${BUS}`,
        latitude: 21.5,
        longitude: 39.2,
        accuracy: 12,
        speed_kmh: 55,
        heading: 180,
        altitude: null,
        recorded_at: '2026-12-29T05:59:30.000Z',
        source: 'vehicle_screen',
      },
      {
        bus_id: 'bus-2',
        plate_number: 'STU 9013',
        trip_id: null,
        device_id: 'device-2',
        latitude: 24.7,
        longitude: 46.7,
        accuracy: null,
        speed_kmh: null,
        heading: null,
        altitude: null,
        recorded_at: '2026-12-29T05:58:00.000Z',
        source: null,
      },
    ]);

    const res = fakeRes();
    const next = jest.fn();
    await listPositions(
      fakeReq({ user: { userId: USER, tenantId: TENANT, roles: ['operations_manager'] } }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    const body = responseBody(res);
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toMatchObject({
      busId: BUS,
      plateNumber: 'STU 9012',
      tripId: 'trip-1',
      latitude: 21.5,
      longitude: 39.2,
      accuracy: 12,
      speedKmh: 55,
      ageSeconds: 30,
      source: 'vehicle_screen',
    });
    expect(body.data[1].ageSeconds).toBe(120);
    expect(body.data[1].plateNumber).toBe('STU 9013');

    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain('DISTINCT ON (p.bus_id)');
    expect(String(sql)).toContain('ORDER BY p.bus_id, p.recorded_at DESC');
    expect(params).toEqual([TENANT]);
  });

  it('limits a vehicle account to its own bus', async () => {
    mockQueryOne.mockResolvedValueOnce({ bus_id: BUS });
    mockQuery.mockResolvedValue([
      {
        bus_id: BUS,
        plate_number: 'STU 9012',
        trip_id: 'trip-1',
        device_id: `vehicle:${BUS}`,
        latitude: 21.5,
        longitude: 39.2,
        recorded_at: '2026-12-29T05:59:00.000Z',
        source: 'vehicle_screen',
      },
    ]);

    const res = fakeRes();
    await listPositions(fakeReq(), res, jest.fn());

    expect(responseBody(res).data).toHaveLength(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain('p.bus_id = $2');
    expect(params).toEqual([TENANT, BUS]);
  });

  it('supports an optional busId filter for tracking staff', async () => {
    mockQuery.mockResolvedValue([]);
    const res = fakeRes();
    await listPositions(
      fakeReq({
        user: { userId: USER, tenantId: TENANT, roles: ['company_admin'] },
        query: { busId: 'bus-2' },
      }),
      res,
      jest.fn(),
    );
    expect(responseBody(res).data).toEqual([]);
    expect(mockQuery.mock.calls[0][1]).toEqual([TENANT, 'bus-2']);
  });
});

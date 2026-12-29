import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
  resolveExitBuffer: jest.fn(() => 60),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { getTripSettings } = require('../services/companySettingsService');
const {
  getDriverTurnOrder,
  planTurnSkips,
  recordTurnSkip,
  listTurnSkips,
} = require('../services/driverTurnService');
const { assignLegSlots } = require('../services/tripLegService');

const TID = 'tenant-1';
const LEG_ID = 'leg-1';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

const turnLeg = (over: Record<string, any> = {}) => ({
  id: LEG_ID, trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15',
  departure_time: '08:00', arrival_time: '10:00', origin: 'Jeddah Airport',
  destination: 'Makkah', pickup_point: null, pickup_at: null, status: 'scheduled',
  trip_number: 'TR-2026-0001', trip_closing_status: 'open', ...over,
});

const turnDriver = (id: string, name: string, baseCity: string | null, over: Record<string, any> = {}) => ({
  id, name, email: `${id}@example.com`, phone: '+966500000000', driver_id: `drv-${id}`,
  license_expiry: '2030-01-01', medical_fitness_expiry: '2030-01-01', driver_status: 'active',
  base_city: baseCity, ...over,
});

interface TurnSetup {
  leg?: any;
  policy?: 'return_turn' | 'keep';
  drivers?: any[];
  leaves?: any[];
  conflicts?: any[];
  stats?: any[];
  keepStats?: any[];
  tripConflicts?: any[];
}

function setupTurn(opts: TurnSetup = {}) {
  jest.resetAllMocks();
  const policy = opts.policy || 'return_turn';
  (getTripSettings as jest.Mock).mockResolvedValue({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: policy,
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
  });
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl') && s.includes('tl.pickup_point')) {
      return Promise.resolve(opts.leg || turnLeg());
    }
    return Promise.resolve(null);
  });
  mockQ.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('x.user_id, x.leg_id, x.leg_at')) {
      const keepsCancelled = s.includes('trip_leg_assignment_history');
      if (keepsCancelled && opts.keepStats) return Promise.resolve(opts.keepStats);
      return Promise.resolve(opts.stats || []);
    }
    if (s.includes('a.second_driver_id, tl.id AS leg_id')) return Promise.resolve(opts.conflicts || []);
    if (s.includes('FROM users u') && s.includes('JOIN user_roles ur')) return Promise.resolve(opts.drivers || []);
    if (s.includes('FROM driver_leaves l')) return Promise.resolve(opts.leaves || []);
    if (s.includes('t.scheduled_start_time')) return Promise.resolve(opts.tripConflicts || []);
    return Promise.resolve([]);
  });
}

function driverById(order: any, id: string) {
  return order.drivers.find((d: any) => d.driverId === id);
}

describe('D21 driver turn order — ordering', () => {
  it('orders free drivers by base city, longest since last leg (never first), fewest legs, then name', async () => {
    const drivers = [
      turnDriver('dC', 'Camel', 'Jeddah'),
      turnDriver('dA', 'Ahmed', 'Jeddah'),
      turnDriver('dB', 'Bilal', 'Jeddah'),
      turnDriver('dG', 'Gamal', 'Riyadh'),
      turnDriver('dD', 'Daud', 'Riyadh'),
      turnDriver('dF', 'Faris', 'Riyadh'),
      turnDriver('dE', 'Ehsan', null),
    ];
    const stats = [
      // dB: last leg 5 days ago, 2 legs
      { user_id: 'dB', leg_id: 'leg-b1', leg_at: daysAgo(5) },
      { user_id: 'dB', leg_id: 'leg-b2', leg_at: daysAgo(30) },
      // dC: last leg 2 days ago, 1 leg
      { user_id: 'dC', leg_id: 'leg-c1', leg_at: daysAgo(2) },
      // dF: last leg 10 days ago, 3 legs
      { user_id: 'dF', leg_id: 'leg-f1', leg_at: daysAgo(10) },
      { user_id: 'dF', leg_id: 'leg-f2', leg_at: daysAgo(20) },
      { user_id: 'dF', leg_id: 'leg-f3', leg_at: daysAgo(40) },
      // dG: last leg 1 day ago, 1 leg
      { user_id: 'dG', leg_id: 'leg-g1', leg_at: daysAgo(1) },
    ];
    setupTurn({ drivers, stats });

    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(order).toMatchObject({
      legId: LEG_ID, legDate: '2027-01-15', origin: 'Jeddah Airport',
      pickupCity: 'Jeddah Airport', policy: 'return_turn',
    });
    // In Jeddah: dA (never), dB (5 days), dC (2 days).
    // Not in Jeddah: dD/E (never, 0 legs — name order), dF (10 days), dG (1 day).
    expect(order.drivers.map((d: any) => d.driverId)).toEqual([
      'dA', 'dB', 'dC', 'dD', 'dE', 'dF', 'dG',
    ]);
    expect(order.drivers.map((d: any) => d.turnPosition)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(order.drivers.every((d: any) => d.available)).toBe(true);

    const a = driverById(order, 'dA');
    expect(a).toMatchObject({
      name: 'Ahmed', baseCity: 'Jeddah', inPickupCity: true, lastLegAt: null,
      daysSinceLastLeg: null, legsCount: 0, available: true, turnPosition: 1,
    });
    expect(a.reason).toContain('Based in Jeddah');
    expect(a.reason).toContain('never assigned');

    const b = driverById(order, 'dB');
    expect(b).toMatchObject({
      inPickupCity: true, daysSinceLastLeg: 5, legsCount: 2, turnPosition: 2,
    });
    expect(b.lastLegAt).toBeTruthy();
    expect(b.reason).toContain('Based in Jeddah');
    expect(b.reason).toContain('5 days since last leg');

    const d = driverById(order, 'dD');
    expect(d).toMatchObject({ inPickupCity: false, turnPosition: 4 });
    expect(d.reason).toContain('Not based in pickup city');

    const f = driverById(order, 'dF');
    expect(f).toMatchObject({ daysSinceLastLeg: 10, legsCount: 3, turnPosition: 6 });
  });

  it('breaks ties on fewest legs and then name when city and last leg are equal', async () => {
    const drivers = [
      turnDriver('z', 'Zaid', 'Jeddah'),
      turnDriver('o', 'Omar', 'Jeddah'),
      turnDriver('y', 'Yaser', 'Jeddah'),
    ];
    const last = daysAgo(3);
    const stats = [
      { user_id: 'z', leg_id: 'lz1', leg_at: last },
      { user_id: 'z', leg_id: 'lz2', leg_at: daysAgo(40) },
      { user_id: 'z', leg_id: 'lz3', leg_at: daysAgo(50) },
      { user_id: 'z', leg_id: 'lz4', leg_at: daysAgo(60) },
      { user_id: 'o', leg_id: 'lo1', leg_at: last },
      { user_id: 'o', leg_id: 'lo2', leg_at: daysAgo(40) },
      { user_id: 'y', leg_id: 'ly1', leg_at: last },
      { user_id: 'y', leg_id: 'ly2', leg_at: daysAgo(40) },
    ];
    setupTurn({ drivers, stats });
    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(order.drivers.map((d: any) => d.name)).toEqual(['Omar', 'Yaser', 'Zaid']);
    expect(order.drivers.map((d: any) => d.turnPosition)).toEqual([1, 2, 3]);
  });

  it('returns the user phone and never falls back to the email address in the phone field', async () => {
    const drivers = [
      turnDriver('d1', 'Phone Driver', 'Jeddah', { phone: '+966511111111', email: 'phone-driver@example.com' }),
      turnDriver('d2', 'Email Only Driver', 'Jeddah', { phone: null, email: 'email-only@example.com' }),
    ];
    setupTurn({ drivers });

    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(driverById(order, 'd1').phone).toBe('+966511111111');
    expect(driverById(order, 'd2').phone).toBeNull();
    expect(order.drivers.every((d: any) => d.phone !== d.email)).toBe(true);
    expect(order.drivers.every((d: any) => !String(d.phone || '').includes('@'))).toBe(true);

    const driversSql = String(
      mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM users u') && String(sql).includes('JOIN user_roles ur'))?.[0],
    );
    expect(driversSql).toContain('u.phone');
    expect(driversSql).toContain('d.base_city');
  });

  it('matches the pickup city against base_city substrings and pickup_point', async () => {
    const drivers = [
      turnDriver('d1', 'Jeddah City Driver', 'Jeddah'),
      turnDriver('d2', 'Makkah Driver', 'Makkah'),
    ];
    setupTurn({
      leg: turnLeg({ origin: 'King Abdulaziz Airport, Jeddah', pickup_point: 'Jeddah Terminal 1' }),
      drivers,
    });
    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(driverById(order, 'd1').inPickupCity).toBe(true);
    expect(driverById(order, 'd2').inPickupCity).toBe(false);
  });
});

describe('D21 driver turn order — availability', () => {
  it('appends unavailable drivers at the end with a reason and no turn position', async () => {
    const drivers = [
      turnDriver('free1', 'Ali Free', 'Jeddah'),
      turnDriver('leave1', 'Bilal Leave', 'Jeddah'),
      turnDriver('lic1', 'Camel Licence', 'Jeddah', { license_expiry: '2020-01-01' }),
      turnDriver('med1', 'Daud Medical', 'Jeddah', { medical_fitness_expiry: '2020-01-01' }),
      turnDriver('busy1', 'Ehsan Busy', 'Jeddah'),
      turnDriver('busy2', 'Faris Second Busy', 'Jeddah'),
      turnDriver('zfree', 'Zaid Free', 'Riyadh'),
    ];
    const leaves = [{
      user_id: 'leave1', driver_id: 'drv-leave1', leave_type: 'annual',
      start_date: '2027-01-14', end_date: '2027-01-16',
    }];
    const conflicts = [
      {
        driver_id: 'busy1', second_driver_id: null, leg_id: 'leg-other', leg_code: 'TR-9-L1',
        origin: 'Makkah', destination: 'Jeddah', departure_time: '09:00', arrival_time: '11:00',
        trip_number: 'TR-9',
      },
      {
        driver_id: null, second_driver_id: 'busy2', leg_id: 'leg-other-2', leg_code: 'TR-9-L2',
        origin: 'Makkah', destination: 'Jeddah', departure_time: '08:30', arrival_time: '10:30',
        trip_number: 'TR-9',
      },
    ];
    setupTurn({ drivers, leaves, conflicts });

    const order = await getDriverTurnOrder(TID, LEG_ID);
    // Free drivers first, in turn order.
    expect(order.drivers.slice(0, 2).map((d: any) => d.driverId)).toEqual(['free1', 'zfree']);
    expect(order.drivers[0]).toMatchObject({ available: true, turnPosition: 1 });
    expect(order.drivers[1]).toMatchObject({ available: true, turnPosition: 2 });

    const unavailable = order.drivers.slice(2);
    expect(unavailable.every((d: any) => d.available === false && d.turnPosition === null)).toBe(true);
    // Unavailable drivers are sorted by name.
    expect(unavailable.map((d: any) => d.name)).toEqual([
      'Bilal Leave', 'Camel Licence', 'Daud Medical', 'Ehsan Busy', 'Faris Second Busy',
    ]);
    expect(driverById(order, 'leave1').unavailableReason).toContain('annual leave');
    expect(driverById(order, 'leave1').reason).toContain('annual leave');
    expect(driverById(order, 'lic1').unavailableReason).toContain('Licence expired');
    expect(driverById(order, 'med1').unavailableReason).toContain('Medical fitness expired');
    expect(driverById(order, 'busy1').unavailableReason).toContain('Already assigned to TR-9 TR-9-L1');
    expect(driverById(order, 'busy2').unavailableReason).toContain('Already assigned to TR-9 TR-9-L2');
  });

  it('returns 404 for an unknown leg', async () => {
    setupTurn();
    mockQ1.mockResolvedValue(null);
    await expect(getDriverTurnOrder(TID, 'missing')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('D21 driver turn order — cancelled leg policy', () => {
  const drivers = [
    turnDriver('dA', 'Ahmed', 'Jeddah'),
    turnDriver('dB', 'Bilal', 'Jeddah'),
  ];
  const normalStats = [
    // dB has a normal leg 5 days ago.
    { user_id: 'dB', leg_id: 'leg-b1', leg_at: daysAgo(5) },
  ];
  const keepStats = [
    ...normalStats,
    // dA's only leg was cancelled 1 day ago; with "keep" it counts as used.
    { user_id: 'dA', leg_id: 'leg-cancelled', leg_at: daysAgo(1) },
  ];

  it('return_turn excludes cancelled legs so the driver gets his turn back', async () => {
    setupTurn({ drivers, policy: 'return_turn', stats: normalStats, keepStats });
    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(order.policy).toBe('return_turn');
    expect(order.drivers.map((d: any) => d.driverId)).toEqual(['dA', 'dB']);
    expect(driverById(order, 'dA')).toMatchObject({ lastLegAt: null, legsCount: 0, turnPosition: 1 });
    expect(driverById(order, 'dB')).toMatchObject({ daysSinceLastLeg: 5, legsCount: 1, turnPosition: 2 });
    const statsSql = String(mockQ.mock.calls.find(([sql]) => String(sql).includes('x.user_id'))?.[0]);
    expect(statsSql).not.toContain('trip_leg_assignment_history');
  });

  it('keep counts cancelled legs as turns used, moving that driver back in the order', async () => {
    setupTurn({ drivers, policy: 'keep', stats: normalStats, keepStats });
    const order = await getDriverTurnOrder(TID, LEG_ID);
    expect(order.policy).toBe('keep');
    // dB (5 days since last leg) now ranks ahead of dA (1 day since cancelled leg).
    expect(order.drivers.map((d: any) => d.driverId)).toEqual(['dB', 'dA']);
    expect(driverById(order, 'dB').turnPosition).toBe(1);
    expect(driverById(order, 'dA')).toMatchObject({
      daysSinceLastLeg: 1, legsCount: 1, turnPosition: 2,
    });
    const statsSql = String(mockQ.mock.calls.find(([sql]) => String(sql).includes('x.user_id'))?.[0]);
    expect(statsSql).toContain('trip_leg_assignment_history');
    expect(statsSql).toContain("h.action = 'cancelled'");
  });
});

describe('D21 driver turn skip recording', () => {
  it('recordTurnSkip inserts a skip row with actor and optional reason', async () => {
    const calls: any[] = [];
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM trip_legs WHERE id = $1')) return Promise.resolve({ id: LEG_ID });
      if (s.includes('INSERT INTO driver_turn_skips')) {
        return Promise.resolve({
          id: params?.[0], tenant_id: params?.[1], trip_leg_id: params?.[2],
          driver_id: params?.[3], skipped_by: params?.[4], reason: params?.[5],
          created_at: '2026-12-28T10:00:00Z',
        });
      }
      if (s.includes('SELECT id, name FROM users')) return Promise.resolve({ id: params?.[0], name: 'Driver One' });
      if (s.includes('SELECT name FROM users')) return Promise.resolve({ name: 'Ops Manager' });
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    const result = await recordTurnSkip(TID, {
      tripLegId: LEG_ID, driverId: 'driver-1', reason: 'Same city preference',
    }, ACTOR);
    expect(result).toMatchObject({
      legId: LEG_ID, driverId: 'driver-1', driverName: 'Driver One',
      skippedBy: ACTOR.userId, skippedByName: 'Ops Manager', reason: 'Same city preference',
    });
    const insert = mockQ1.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO driver_turn_skips'));
    expect(insert[1][1]).toBe(TID);
    expect(insert[1][2]).toBe(LEG_ID);
    expect(insert[1][3]).toBe('driver-1');
    expect(insert[1][4]).toBe(ACTOR.userId);
    expect(insert[1][5]).toBe('Same city preference');
    expect(calls).toEqual([]);
  });

  it('recordTurnSkip rejects an unknown leg or driver', async () => {
    mockQ1.mockResolvedValue(null);
    await expect(recordTurnSkip(TID, {
      tripLegId: 'missing', driverId: 'driver-1',
    }, ACTOR)).rejects.toMatchObject({ statusCode: 404 });

    mockQ1.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM trip_legs WHERE id = $1')) return Promise.resolve({ id: LEG_ID });
      return Promise.resolve(null);
    });
    await expect(recordTurnSkip(TID, {
      tripLegId: LEG_ID, driverId: 'missing',
    }, ACTOR)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('listTurnSkips maps driver and skipper names', async () => {
    mockQ.mockResolvedValue([{
      id: 'skip-1', tenant_id: TID, trip_leg_id: LEG_ID, driver_id: 'd1',
      skipped_by: ACTOR.userId, reason: 'Office decision', created_at: '2026-12-28T10:00:00Z',
      driver_name: 'Ahmed', skipped_by_name: 'Ops Manager',
    }]);
    const rows = await listTurnSkips(TID, LEG_ID);
    expect(rows).toEqual([{
      id: 'skip-1', legId: LEG_ID, driverId: 'd1', driverName: 'Ahmed',
      skippedBy: ACTOR.userId, skippedByName: 'Ops Manager',
      reason: 'Office decision', createdAt: '2026-12-28T10:00:00Z',
    }]);
  });

  it('planTurnSkips returns drivers ranked above the chosen free driver', async () => {
    setupTurn({
      drivers: [
        turnDriver('dA', 'Ahmed', 'Jeddah'),
        turnDriver('dB', 'Bilal', 'Jeddah'),
      ],
      stats: [{ user_id: 'dB', leg_id: 'leg-old', leg_at: daysAgo(5) }],
    });
    expect(await planTurnSkips(TID, LEG_ID, ['dB'], 'Operations choice')).toEqual([
      { driverId: 'dA', reason: 'Operations choice' },
    ]);
    expect(await planTurnSkips(TID, LEG_ID, ['dA'], 'Operations choice')).toEqual([]);
  });

  it('assignLegSlots auto-records skipped higher-turn drivers when a non-first free driver is chosen', async () => {
    const DRIVER_B = 'dB';
    const DRIVER_A = 'dA';
    const DRIVER_C = 'dC';
    jest.resetAllMocks();
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: false,
      cancelledLegTurnPolicy: 'return_turn',
      dualDriverAllowancePolicy: 'split',
      timezone: 'Asia/Riyadh',
    });
    const leg = {
      id: LEG_ID, tenant_id: TID, trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1',
      origin: 'Jeddah', destination: 'Makkah', leg_date: '2027-01-15',
      departure_time: '08:00', arrival_time: '10:00', status: 'scheduled',
      required_vehicle_count: 1, vehicle_type: 'Bus', pax_planned: 30,
      trip_closing_status: 'open', trip_status: 'confirmed', trip_vehicles_required: 1,
      assignment_json: [],
    };
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT tl.*')) return Promise.resolve(leg);
      if (s.includes('FROM trip_legs tl') && s.includes('tl.pickup_point')) {
        return Promise.resolve(turnLeg({ origin: 'Jeddah' }));
      }
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('x.user_id, x.leg_id, x.leg_at')) {
        return Promise.resolve([{ user_id: DRIVER_B, leg_id: 'leg-old', leg_at: daysAgo(5) }]);
      }
      if (s.includes('a.second_driver_id, tl.id AS leg_id')) {
        // DRIVER_C is busy on another overlapping leg.
        return Promise.resolve([{
          driver_id: DRIVER_C, second_driver_id: null, leg_id: 'leg-other', leg_code: 'TR-9-L1',
          origin: 'Makkah', destination: 'Jeddah', departure_time: '09:00', arrival_time: '11:00',
          trip_number: 'TR-9',
        }]);
      }
      if (s.includes('FROM users u') && s.includes('JOIN user_roles ur')) {
        return Promise.resolve([
          turnDriver(DRIVER_A, 'Ahmed', 'Jeddah'),
          turnDriver(DRIVER_B, 'Bilal', 'Jeddah'),
          turnDriver(DRIVER_C, 'Camel', 'Jeddah'),
        ]);
      }
      if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
        return Promise.resolve((params?.[0] || []).map((id: string) => activeAssignDriver(id)));
      }
      if (s.includes('FROM buses WHERE id = ANY')) {
        return Promise.resolve([{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' }]);
      }
      return Promise.resolve([]);
    });
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async () => ({ rows: [] })),
      queryOne: jest.fn(),
    }));

    await assignLegSlots(TID, LEG_ID, {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_B }],
      turnSkipReason: 'Operations choice',
    }, ACTOR);

    const skipInserts = mockQ.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO driver_turn_skips'));
    expect(skipInserts).toHaveLength(1);
    expect(String(skipInserts[0][0])).toContain('NOT EXISTS');
    expect(skipInserts[0][1]).toEqual(expect.arrayContaining([TID, LEG_ID, DRIVER_A, ACTOR.userId, 'Operations choice']));
    expect(skipInserts[0][1]).not.toContain(DRIVER_B);
  });

  it('choosing the first free driver records no skip rows', async () => {
    const DRIVER_A = 'dA';
    const DRIVER_B = 'dB';
    jest.resetAllMocks();
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: false,
      cancelledLegTurnPolicy: 'return_turn',
      dualDriverAllowancePolicy: 'split',
      timezone: 'Asia/Riyadh',
    });
    const leg = {
      id: LEG_ID, tenant_id: TID, trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1',
      origin: 'Jeddah', destination: 'Makkah', leg_date: '2027-01-15',
      departure_time: '08:00', arrival_time: '10:00', status: 'scheduled',
      required_vehicle_count: 1, vehicle_type: 'Bus', pax_planned: 30,
      trip_closing_status: 'open', trip_status: 'confirmed', trip_vehicles_required: 1,
      assignment_json: [],
    };
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT tl.*')) return Promise.resolve(leg);
      if (s.includes('FROM trip_legs tl') && s.includes('tl.pickup_point')) return Promise.resolve(turnLeg({ origin: 'Jeddah' }));
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('x.user_id, x.leg_id, x.leg_at')) {
        return Promise.resolve([{ user_id: DRIVER_B, leg_id: 'leg-old', leg_at: daysAgo(5) }]);
      }
      if (s.includes('FROM users u') && s.includes('JOIN user_roles ur')) {
        return Promise.resolve([
          turnDriver(DRIVER_A, 'Ahmed', 'Jeddah'),
          turnDriver(DRIVER_B, 'Bilal', 'Jeddah'),
        ]);
      }
      if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
        return Promise.resolve((params?.[0] || []).map((id: string) => activeAssignDriver(id)));
      }
      if (s.includes('FROM buses WHERE id = ANY')) {
        return Promise.resolve([{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' }]);
      }
      return Promise.resolve([]);
    });
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async () => ({ rows: [] })),
      queryOne: jest.fn(),
    }));

    await assignLegSlots(TID, LEG_ID, {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, ACTOR);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO driver_turn_skips'))).toBe(false);
  });
});

function activeAssignDriver(id: string) {
  return {
    id, name: `Driver ${id}`, is_active: true, driver_id: `drv-${id}`, driver_status: 'active',
    license_expiry: '2030-01-01', medical_fitness_expiry: '2030-01-01', has_driver_role: true,
  };
}

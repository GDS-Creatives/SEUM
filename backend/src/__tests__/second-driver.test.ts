import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
  createDocumentExpiryNotifications: jest.fn(async () => 0),
}));

jest.mock('../services/driverTurnService', () => ({
  autoRecordTurnSkips: jest.fn(async () => undefined),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(async () => ({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
  })),
  resolveExitBuffer: jest.fn(() => 60),
}));

jest.mock('../middleware/audit', () => ({
  createAuditLog: jest.fn(async () => true),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { getTripSettings } = require('../services/companySettingsService');
const {
  assignLegSlots,
  updateLegAssignment,
  listDispatchLegs,
  getDriverLegs,
  markLegReceived,
  getBusAvailability,
} = require('../services/tripLegService');
const { createAllowancesForLeg } = require('../services/tripLegWorkflowService');
const { createBus, updateBus, listBuses } = require('../services/fleetService');
const { createBusSchema, updateBusSchema } = require('../validators/fleet');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1', tenant_id: TID, trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1',
  origin: 'Jeddah', destination: 'Makkah', leg_date: '2027-01-15',
  departure_time: '22:00', arrival_time: '04:00', overnight_flag: true,
  route_type: 'intercity', leg_type: 'intercity', notes: null, status: 'scheduled',
  required_vehicle_count: 1, vehicle_type: 'Bus', source: 'auto', src_id: null,
  auto_key: null, auto_sig: null, started_at: null, completed_at: null, pickup_at: null,
  pax_planned: 30, pax_actual: null, delay_reason: null, pre_delay_status: null,
  estimated_at: null, at_pickup_at: null, picked_up_at: null, cancel_reason: null,
  origin_location_id: null, destination_location_id: null,
  trip_number: 'TR-2026-0001', trip_title: 'Umrah Group', trip_status: 'confirmed',
  trip_closing_status: 'open', agent_id: null, agent_name: null, no_of_pax: 30,
  group_leader: null, group_leader_no: null, trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1, trip_vehicles_required: 1, route_name: 'Jeddah - Makkah',
  passenger_count: 30, assigned_bus_count: 0, assigned_capacity: 0,
  assignment_json: [], ...over,
});

const activeDriver = (id: string, over: Record<string, any> = {}) => ({
  id, name: `Driver ${id}`, is_active: true, driver_id: `drv-${id}`, driver_status: 'active',
  license_expiry: '2030-01-01', medical_fitness_expiry: '2030-01-01', has_driver_role: true,
  ...over,
});

const busRow = (over: Record<string, any> = {}) => ({
  id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, vehicle_type: 'Bus',
  status: 'active', readiness_status: 'available', has_expired_docs: false,
  in_maintenance: false, ...over,
});

function historyCalls() {
  return mockQ.mock.calls
    .filter(([sql]) => String(sql).includes('INSERT INTO trip_leg_assignment_history'))
    .map(([, params]) => ({
      action: params[4], busId: params[5], driverId: params[6], secondDriverId: params[7],
      reason: params[10], actorId: params[11], snapshot: params[12] ? JSON.parse(params[12]) : null,
    }));
}

interface SetupOpts {
  leg?: any;
  drivers?: any[];
  leaves?: any[];
  legConflicts?: any[];
  buses?: any[];
  existing?: any;
}

function setup(opts: SetupOpts = {}) {
  jest.resetAllMocks();
  (getTripSettings as jest.Mock).mockResolvedValue({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
  });
  const drivers = opts.drivers || [activeDriver(DRIVER_A), activeDriver(DRIVER_B)];
  const buses = opts.buses || [busRow()];
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_leg_assignments WHERE id = $1')) {
      return Promise.resolve(opts.existing || {
        id: 'as-1', tenant_id: TID, trip_leg_id: 'leg-1', bus_id: 'bus-1',
        driver_id: DRIVER_A, second_driver_id: null, notes: null, approval_status: 'approved',
      });
    }
    if (s.includes('SELECT tl.*')) return Promise.resolve(opts.leg || legRow());
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve(null);
  });
  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) {
      const requested = params?.[0] || [];
      return Promise.resolve(buses.filter((b: any) => requested.includes(b.id)));
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      const requested = params?.[0] || [];
      return Promise.resolve(drivers.filter((d: any) => requested.includes(d.id)));
    }
    if (s.includes('FROM driver_leaves')) return Promise.resolve(opts.leaves || []);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) {
      return Promise.resolve(opts.legConflicts || []);
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('LEFT JOIN buses b')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return Promise.resolve([]);
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve([]);
  });
  mockTx.mockImplementation(async (fn: any) => fn({
    query: jest.fn(async () => ({ rows: [] })),
    queryOne: jest.fn(async () => null),
  }));
}

describe('D20 second driver — assignment validation and persistence', () => {
  it('assignLegSlots persists second_driver_id and records it in history', async () => {
    setup();
    const txCalls: Array<{ sql: string; params: any[] }> = [];
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async (sql: string, params?: any[]) => {
        txCalls.push({ sql: String(sql), params: params || [] });
        return { rows: [] };
      }),
      queryOne: jest.fn(),
    }));

    await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR);

    expect(txCalls).toHaveLength(1);
    expect(txCalls[0].sql).toContain('second_driver_id');
    expect(txCalls[0].sql).toContain('second_driver_id = EXCLUDED.second_driver_id');
    expect(txCalls[0].params).toContain(DRIVER_B);

    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'assigned', driverId: DRIVER_A, secondDriverId: DRIVER_B });
    expect(rows[0].snapshot.new.secondDriverName).toBe(`Driver ${DRIVER_B}`);
  });

  it('rejects the same person as primary and second driver', async () => {
    setup();
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_A }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'secondDriverId', message: expect.stringContaining('different person') }],
    });
  });

  it('rejects a second driver already assigned to another overlapping leg', async () => {
    setup({
      legConflicts: [{
        driver_id: null, second_driver_id: DRIVER_B, id: 'leg-other', leg_code: 'TR-9-L1',
        origin: 'Makkah', destination: 'Jeddah', departure_time: '23:00', arrival_time: '05:00',
        origin_location_id: null, destination_location_id: null, leg_date: '2027-01-15',
        trip_number: 'TR-9', trip_title: 'Other trip', trip_deleted_at: null, vehicle_type: 'Bus',
      }],
    });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining(`Second driver Driver ${DRIVER_B} is already assigned`),
    });
  });

  it('rejects a second driver on approved leave for the leg date', async () => {
    setup({
      leaves: [{
        user_id: DRIVER_B, driver_id: 'drv-b', leave_type: 'annual',
        start_date: '2027-01-14', end_date: '2027-01-16',
      }],
    });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver'),
    });
  });

  it('rejects a second driver with an expired licence', async () => {
    setup({
      drivers: [
        activeDriver(DRIVER_A),
        activeDriver(DRIVER_B, { license_expiry: '2020-01-01' }),
      ],
    });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('License expired'),
    });
  });

  it('rejects a second driver who is not an active driver in the company', async () => {
    setup({
      drivers: [activeDriver(DRIVER_A), activeDriver(DRIVER_B, { has_driver_role: false })],
    });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'secondDriverId', message: expect.stringContaining('active driver') }],
    });

    setup({ drivers: [activeDriver(DRIVER_A)] });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, secondDriverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('updateLegAssignment replaces the second driver only with a changeReason and history', async () => {
    const existing = {
      id: 'as-1', tenant_id: TID, trip_leg_id: 'leg-1', bus_id: 'bus-1',
      driver_id: DRIVER_A, second_driver_id: DRIVER_B, notes: null, approval_status: 'approved',
    };
    const mapped = {
      id: 'as-1', busId: 'bus-1', plateNumber: 'ABC 123', driverId: DRIVER_A,
      driverName: `Driver ${DRIVER_A}`, secondDriverId: DRIVER_B,
      secondDriverName: `Driver ${DRIVER_B}`, approvalStatus: 'approved', isPartner: false,
    };
    setup({ existing, leg: legRow({ assignment_json: [mapped] }) });
    const third = 'user-driver-c';
    const drivers = [activeDriver(DRIVER_A), activeDriver(DRIVER_B), activeDriver(third)];
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
        return Promise.resolve((params?.[0] || []).map((id: string) => drivers.find((d) => d.id === id) || activeDriver(id)));
      }
      return Promise.resolve([]);
    });

    await expect(updateLegAssignment(TID, 'leg-1', 'as-1', { secondDriverId: third }, ACTOR))
      .rejects.toMatchObject({
        statusCode: 422,
        errors: [{ field: 'changeReason', message: expect.stringContaining('reason is required') }],
      });

    setup({ existing, leg: legRow({ assignment_json: [mapped] }) });
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
        return Promise.resolve((params?.[0] || []).map((id: string) => drivers.find((d) => d.id === id) || activeDriver(id)));
      }
      return Promise.resolve([]);
    });
    await updateLegAssignment(TID, 'leg-1', 'as-1', {
      secondDriverId: third, changeReason: 'Office decision',
    }, ACTOR);

    const update = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_leg_assignments'));
    expect(update).toBeTruthy();
    expect(update[1]).toContain(third);
    expect(update[1]).toContain('Office decision');
    expect(update[1]).not.toContain(DRIVER_B);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'replaced', driverId: DRIVER_A, secondDriverId: third,
      reason: 'Office decision', actorId: ACTOR.userId,
    });
    expect(rows[0].snapshot.old.secondDriverId).toBe(DRIVER_B);
    expect(rows[0].snapshot.new.secondDriverId).toBe(third);
  });

  it('dispatch legs carry second driver data and SQL joins the second driver', async () => {
    setup();
    mockQ.mockResolvedValue([legRow({
      _total: 1,
      assignment_json: [{
        id: 'as-1', busId: 'bus-1', plateNumber: 'ABC 123', driverId: DRIVER_A,
        driverName: 'Driver A', secondDriverId: DRIVER_B, secondDriverName: 'Driver B',
        secondDriverPhone: '+966500000001', driverReceivedAt: '2026-12-29T08:00:00.000Z',
        secondDriverReceivedAt: '2026-12-29T09:00:00.000Z',
        approvalStatus: 'approved', capacitySeated: 45,
      }],
    })]);
    const result = await listDispatchLegs(TID, {});
    expect(result.data[0].assignments[0]).toMatchObject({
      secondDriverId: DRIVER_B, secondDriverName: 'Driver B', secondDriverPhone: '+966500000001',
      driverReceivedAt: '2026-12-29T08:00:00.000Z',
      secondDriverReceivedAt: '2026-12-29T09:00:00.000Z',
    });
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain("'secondDriverName', sd.name");
    expect(sql).toContain("'secondDriverReceivedAt', a.second_driver_received_at");
    expect(sql).toContain('LEFT JOIN users sd ON sd.id = a.second_driver_id');
  });
});

describe('D20 second driver — driver legs and receipt', () => {
  it('getDriverLegs returns the leg for both the primary and the second driver', async () => {
    setup();
    mockQ.mockResolvedValue([{
      id: 'leg-1', trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15',
      status: 'assigned', primary_driver_id: DRIVER_A, second_driver_id: DRIVER_B,
      primary_driver_name: 'Driver A', second_driver_name: 'Driver B',
      driver_received_at: null, bus_plate: 'ABC 123',
    }]);

    const forSecond = await getDriverLegs(TID, DRIVER_B);
    expect(forSecond).toHaveLength(1);
    expect(forSecond[0]).toMatchObject({
      legId: 'leg-1', role: 'second', otherDriverName: 'Driver A', busPlate: 'ABC 123',
    });
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('(a.driver_id = $1 OR a.second_driver_id = $1)');
    expect(sql).toContain('CASE WHEN a.driver_id = $1 THEN a.driver_received_at ELSE a.second_driver_received_at END AS driver_received_at');

    mockQ.mockResolvedValue([{
      id: 'leg-1', trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15',
      status: 'assigned', primary_driver_id: DRIVER_A, second_driver_id: DRIVER_B,
      primary_driver_name: 'Driver A', second_driver_name: 'Driver B',
      driver_received_at: '2027-01-14T09:00:00.000Z', bus_plate: 'ABC 123',
    }]);
    const forPrimary = await getDriverLegs(TID, DRIVER_A);
    expect(forPrimary[0]).toMatchObject({
      role: 'primary', otherDriverName: 'Driver B', driverReceivedAt: '2027-01-14T09:00:00.000Z',
    });
  });

  it('markLegReceived lets the second driver confirm receipt on second_driver_received_at only', async () => {
    setup();
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('AND driver_id = $3')) return Promise.resolve(null);
      if (s.includes('AND second_driver_id = $3')) {
        return Promise.resolve({ id: 'as-1', driver_received_at: '2027-01-14T09:00:00.000Z' });
      }
      return Promise.resolve(null);
    });
    const result = await markLegReceived(TID, 'leg-1', DRIVER_B);
    expect(result).toEqual({ legId: 'leg-1', driverReceivedAt: '2027-01-14T09:00:00.000Z' });
    const primaryCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('WHERE trip_leg_id = $1 AND tenant_id = $2 AND driver_id = $3'));
    expect(primaryCall).toBeTruthy();
    expect(String(primaryCall[0])).not.toContain('second_driver_received_at = COALESCE');
    const secondCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('second_driver_id = $3'));
    expect(secondCall).toBeTruthy();
    expect(String(secondCall[0])).toContain('SET second_driver_received_at = COALESCE(second_driver_received_at');
    expect(String(secondCall[0])).toContain('RETURNING id, second_driver_received_at AS driver_received_at');
    expect(secondCall[1]).toEqual(['leg-1', TID, DRIVER_B, null]);
  });
});

describe('D20 dual-driver allowances', () => {
  function setupAllowance(opts: { rows: any[]; amount: string; policy?: string }) {
    jest.resetAllMocks();
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: false,
      dualDriverAllowancePolicy: opts.policy ?? 'split',
      cancelledLegTurnPolicy: 'return_turn',
    });
    const inserts: any[][] = [];
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('JOIN drivers d ON d.user_id = a.driver_id')) return Promise.resolve(opts.rows);
      if (s.includes('INSERT INTO driver_allowances')) {
        inserts.push(params || []);
        return Promise.resolve([{ id: `allowance-${inserts.length}` }]);
      }
      return Promise.resolve([]);
    });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_legs tl') && s.includes('ol.city')) {
        return Promise.resolve({ from_city: 'Jeddah', to_city: 'Makkah' });
      }
      if (s.includes('FROM allowance_rules')) return Promise.resolve({ id: 'rule-1', amount: opts.amount });
      return Promise.resolve(null);
    });
    return inserts;
  }

  it('split: splits the allowance 50/50 with any remainder on the primary driver', async () => {
    const inserts = setupAllowance({
      rows: [{ driver_id: 'drv-a', second_driver_id: 'drv-b' }],
      amount: '50.01',
      policy: 'split',
    });
    await expect(createAllowancesForLeg(TID, legRow() as any)).resolves.toBe(2);
    expect(inserts).toEqual([
      [TID, 'drv-a', 'leg-1', '25.01', 'rule-1'],
      [TID, 'drv-b', 'leg-1', '25.00', 'rule-1'],
    ]);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('ON CONFLICT (leg_id, driver_id) DO NOTHING'))).toBe(true);
  });

  it('split: even amounts give both drivers the same share', async () => {
    const inserts = setupAllowance({
      rows: [{ driver_id: 'drv-a', second_driver_id: 'drv-b' }],
      amount: '75.00',
      policy: 'split',
    });
    await expect(createAllowancesForLeg(TID, legRow() as any)).resolves.toBe(2);
    expect(inserts.map((p) => p[3])).toEqual(['37.50', '37.50']);
    expect(inserts.map((p) => p[1])).toEqual(['drv-a', 'drv-b']);
  });

  it('full_both: both drivers get the full allowance', async () => {
    const inserts = setupAllowance({
      rows: [{ driver_id: 'drv-a', second_driver_id: 'drv-b' }],
      amount: '75.00',
      policy: 'full_both',
    });
    await expect(createAllowancesForLeg(TID, legRow() as any)).resolves.toBe(2);
    expect(inserts).toEqual([
      [TID, 'drv-a', 'leg-1', '75.00', 'rule-1'],
      [TID, 'drv-b', 'leg-1', '75.00', 'rule-1'],
    ]);
  });

  it('first_only: only the primary driver gets the allowance', async () => {
    const inserts = setupAllowance({
      rows: [{ driver_id: 'drv-a', second_driver_id: 'drv-b' }],
      amount: '75.00',
      policy: 'first_only',
    });
    await expect(createAllowancesForLeg(TID, legRow() as any)).resolves.toBe(1);
    expect(inserts).toEqual([[TID, 'drv-a', 'leg-1', '75.00', 'rule-1']]);
  });

  it('single-driver assignments are unchanged and do not need the policy', async () => {
    (getTripSettings as jest.Mock).mockClear();
    const inserts = setupAllowance({
      rows: [{ driver_id: 'drv-a', second_driver_id: null }],
      amount: '75.00',
      policy: 'full_both',
    });
    await expect(createAllowancesForLeg(TID, legRow() as any)).resolves.toBe(1);
    expect(inserts).toEqual([[TID, 'drv-a', 'leg-1', '75.00', 'rule-1']]);
    expect(getTripSettings).not.toHaveBeenCalled();
  });
});

describe('D20 fleet bus default drivers', () => {
  it('validators accept defaultDriverId and defaultSecondDriverId', () => {
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    expect(createBusSchema.parse({
      plateNumber: 'ABC 1', make: 'Toyota', model: 'Coaster', year: 2024,
      capacitySeated: 22, vehicleType: 'Coaster', defaultDriverId: id1, defaultSecondDriverId: id2,
    })).toMatchObject({ defaultDriverId: id1, defaultSecondDriverId: id2 });
    expect(updateBusSchema.parse({ defaultDriverId: null })).toEqual({ defaultDriverId: null });
    expect(() => updateBusSchema.parse({ defaultDriverId: 'not-a-uuid' })).toThrow();
  });

  const busCreateInput = {
    plateNumber: 'NEW 123', make: 'Toyota', model: 'Coaster', year: 2024,
    capacitySeated: 22, capacityStanding: 0, vehicleType: 'Coaster', fuelType: 'diesel' as const,
    status: 'active' as const,
    defaultDriverId: DRIVER_A, defaultSecondDriverId: DRIVER_B,
  };

  function setupFleet() {
    jest.resetAllMocks();
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('SELECT id FROM buses WHERE tenant_id = $1 AND plate_number = $2')) return Promise.resolve(null);
      if (s.includes('SELECT u.id, u.name, u.is_active')) {
        return Promise.resolve({
          id: params?.[0] || params?.[0], name: `Driver ${params?.[0]}`, is_active: true, has_driver_role: true,
        });
      }
      if (s.includes('INSERT INTO buses')) {
        return Promise.resolve({
          id: 'bus-new', tenant_id: TID, plate_number: params?.[2], make: params?.[4], model: params?.[5],
          year: params?.[6], capacity_seated: params?.[7], capacity_standing: params?.[8],
          vehicle_type: params?.[9], fuel_type: params?.[13], status: params?.[14],
          default_driver_id: params?.[18], default_second_driver_id: params?.[19],
          is_active: true, created_at: '2026-12-28', updated_at: '2026-12-28',
        });
      }
      if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) {
        return Promise.resolve({
          id: 'bus-1', tenant_id: TID, plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster',
          year: 2024, capacity_seated: 22, capacity_standing: 0, vehicle_type: 'Coaster',
          fuel_type: 'diesel', status: 'active', default_driver_id: null,
          default_second_driver_id: null, is_active: true, created_at: '2026-01-01',
          updated_at: '2026-01-01',
        });
      }
      if (s.includes('SELECT * FROM buses WHERE id = $1 AND tenant_id = $2')) {
        return Promise.resolve({
          id: 'bus-1', tenant_id: TID, plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster',
          year: 2024, capacity_seated: 22, capacity_standing: 0, vehicle_type: 'Coaster',
          fuel_type: 'diesel', status: 'active', default_driver_id: null,
          default_second_driver_id: null, is_active: true, created_at: '2026-01-01',
          updated_at: '2026-01-01',
        });
      }
      if (s.includes('UPDATE buses SET')) {
        return Promise.resolve({
          id: 'bus-1', tenant_id: TID, plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster',
          year: 2024, capacity_seated: 22, capacity_standing: 0, vehicle_type: 'Coaster',
          fuel_type: 'diesel', status: 'active',
          default_driver_id: params?.[0], default_second_driver_id: params?.[1],
          is_active: true, created_at: '2026-01-01', updated_at: '2026-12-28',
        });
      }
      return Promise.resolve(null);
    });
    mockQ.mockImplementation(() => Promise.resolve([]));
  }

  it('createBus persists and returns both default drivers', async () => {
    setupFleet();
    const bus = await createBus(TID, busCreateInput as any);
    expect(bus.defaultDriverId).toBe(DRIVER_A);
    expect(bus.defaultSecondDriverId).toBe(DRIVER_B);
    const insert = mockQ1.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO buses'));
    expect(String(insert[0])).toContain('default_driver_id');
    expect(String(insert[0])).toContain('default_second_driver_id');
    expect(insert[1][18]).toBe(DRIVER_A);
    expect(insert[1][19]).toBe(DRIVER_B);
  });

  it('createBus rejects the same user as both defaults', async () => {
    setupFleet();
    await expect(createBus(TID, {
      ...busCreateInput, defaultSecondDriverId: DRIVER_A,
    } as any)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'defaultSecondDriverId', message: expect.stringContaining('different') }],
    });
    expect(mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO buses'))).toBe(false);
  });

  it('createBus rejects a default driver who is not an active driver', async () => {
    setupFleet();
    const base = mockQ1.getMockImplementation();
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      if (String(sql).includes('SELECT u.id, u.name, u.is_active')) {
        return Promise.resolve({ id: params?.[0], is_active: true, has_driver_role: false });
      }
      return base?.(sql, params);
    });
    await expect(createBus(TID, busCreateInput as any)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'defaultDriverId', message: expect.stringContaining('active driver') }],
    });
  });

  it('updateBus persists default drivers and rejects duplicates against the existing default', async () => {
    setupFleet();
    const updated = await updateBus(TID, 'bus-1', {
      defaultDriverId: DRIVER_A, defaultSecondDriverId: DRIVER_B,
    } as any, false);
    expect(updated.defaultDriverId).toBe(DRIVER_A);
    expect(updated.defaultSecondDriverId).toBe(DRIVER_B);
    const upd = mockQ1.mock.calls.find(([sql]) => String(sql).includes('UPDATE buses SET'));
    expect(String(upd[0])).toContain('default_driver_id');
    expect(String(upd[0])).toContain('default_second_driver_id');
    expect(upd[1]).toEqual(expect.arrayContaining([DRIVER_A, DRIVER_B]));

    setupFleet();
    await expect(updateBus(TID, 'bus-1', {
      defaultDriverId: DRIVER_A, defaultSecondDriverId: DRIVER_A,
    } as any, false)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('listBuses maps default driver ids and names', async () => {
    setupFleet();
    mockQ.mockResolvedValue([{
      id: 'bus-1', tenant_id: TID, plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster',
      year: 2024, capacity_seated: 22, capacity_standing: 0, vehicle_type: 'Coaster',
      fuel_type: 'diesel', status: 'active', is_active: true, created_at: '2026-01-01',
      updated_at: '2026-01-01', default_driver_id: DRIVER_A, default_second_driver_id: DRIVER_B,
      default_driver_name: 'Driver A', default_second_driver_name: 'Driver B', total_count: 1,
    }]);
    const result = await listBuses(TID, { page: 1, pageSize: 20 }, false);
    expect(result.data[0]).toMatchObject({
      defaultDriverId: DRIVER_A, defaultSecondDriverId: DRIVER_B,
      defaultDriverName: 'Driver A', defaultSecondDriverName: 'Driver B',
    });
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('dd.name AS default_driver_name');
    expect(sql).toContain('dsd.name AS default_second_driver_name');
  });

  it('getBusAvailability returns the bus default drivers', async () => {
    setupFleet();
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM buses b') && s.includes('default_driver_id')) {
        return Promise.resolve([{
          id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster',
          vehicle_type: 'Bus', capacity_seated: 45, status: 'active',
          default_driver_id: DRIVER_A, default_second_driver_id: DRIVER_B,
          default_driver_name: 'Driver A', default_second_driver_name: 'Driver B',
        }]);
      }
      return Promise.resolve([]);
    });
    const buses = await getBusAvailability(TID, '2027-01-15', null, null);
    expect(buses[0]).toMatchObject({
      id: 'bus-1', status: 'available',
      defaultDriverId: DRIVER_A, defaultSecondDriverId: DRIVER_B,
      defaultDriverName: 'Driver A', defaultSecondDriverName: 'Driver B',
    });
  });
});

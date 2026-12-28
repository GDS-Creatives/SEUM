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
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';

const { assignLegSlots } = require('../services/tripLegService');

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  tenant_id: TID,
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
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
  required_vehicle_count: 2,
  vehicle_type: 'Bus',
  source: 'auto',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pickup_at: null,
  pax_planned: 45,
  pax_actual: null,
  delay_reason: null,
  pre_delay_status: null,
  estimated_at: null,
  at_pickup_at: null,
  picked_up_at: null,
  cancel_reason: null,
  origin_location_id: null,
  destination_location_id: null,
  trip_number: 'TR-2026-0033',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  agent_id: null,
  agent_name: null,
  no_of_pax: 45,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 2,
  trip_vehicles_required: 2,
  route_name: 'Jeddah - Makkah',
  passenger_count: 45,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  assignment_json: [],
  ...over,
});

const activeDriver = (id = DRIVER_A, over: Record<string, any> = {}) => ({
  id,
  name: `Driver ${id}`,
  is_active: true,
  driver_id: `drv-${id}`,
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: null,
  has_driver_role: true,
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  // Robust mocking: answer based on SQL content
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow();
    if (s.includes('SELECT tl.*')) return legRow(); // LEG_SELECT / getLegRow
    if (s.includes('company_settings')) return null;
    if (s.includes('UPDATE trips t')) return { ops_status: 'confirmed' };
    return null;
  });
  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) {
      const requested = params?.[0] || [];
      const allBuses = [
        { id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' },
        { id: 'bus-2', plate_number: 'XYZ 789', capacity_seated: 45, status: 'active' },
      ];
      return allBuses.filter((b: any) => requested.includes(b.id));
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return (params?.[0] || []).map((id: string) => activeDriver(id));
    }
    if (s.includes('FROM driver_leaves')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return [];
    if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return [];
    if (s.includes('location_travel_times')) return [];
    if (s.includes('FROM locations')) return [];
    return [];
  });
  mockTx.mockImplementation(async (fn: any) => {
    const client = {
      query: jest.fn().mockResolvedValue(undefined),
      queryOne: jest.fn().mockResolvedValue(undefined),
    };
    return fn(client);
  });
});

describe('assignLegSlots', () => {
  it('assigns all slots in one transaction', async () => {
    const actor = { userId: 'dispatcher-1', roles: ['operations_manager'] };
    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [
        { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
        { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
      ],
    }, actor);

    expect(result.slots).toBe(2);
    expect(mockTx).toHaveBeenCalled();
  });

  it('keeps pool-based roll-up queries outside the assignment transaction (B10)', async () => {
    // Regression: the old code updated trips on the transaction client and then
    // called recalcTripOpsStatus through the pool. The second connection waited
    // on the first one's row lock, so a valid assignment never returned.
    let transactionOpen = false;
    const queriesWhileOpen: string[] = [];
    mockTx.mockImplementation(async (fn: any) => {
      transactionOpen = true;
      const client = { query: jest.fn().mockResolvedValue(undefined), queryOne: jest.fn() };
      try { return await fn(client); } finally { transactionOpen = false; }
    });
    const baseQ = mockQ.getMockImplementation();
    const baseQ1 = mockQ1.getMockImplementation();
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      if (transactionOpen) queriesWhileOpen.push(String(sql));
      return baseQ?.(sql, params);
    });
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      if (transactionOpen) queriesWhileOpen.push(String(sql));
      return baseQ1?.(sql, params);
    });

    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [
        { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
        { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
      ],
    }, { userId: 'dispatcher-1', roles: ['operations_manager'] });

    expect(result.slots).toBe(2);
    expect(queriesWhileOpen).toEqual([]);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips'))).toBe(true);
  });

  it('rejects a driver whose medical fitness has expired (B14)', async () => {
    const baseQ = mockQ.getMockImplementation();
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      if (String(sql).includes('FROM users u') && String(sql).includes('ANY($1::uuid[])')) {
        return (params?.[0] || []).map((id: string) =>
          activeDriver(id, { medical_fitness_expiry: '2025-12-31' }),
        );
      }
      return baseQ?.(sql, params);
    });

    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
        ],
      }, { userId: 'dispatcher-1', roles: ['operations_manager'] }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Medical fitness expired'),
    });
  });

  it('classifies expired and expiring medical fitness like a licence', () => {
    const { medicalFitnessStatus } = require('../services/tripLegService');
    const past = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10);
    expect(medicalFitnessStatus(past).status).toBe('expired');
    expect(medicalFitnessStatus(soon).status).toBe('expiring_soon');
    expect(medicalFitnessStatus(later).status).toBe('valid');
    expect(medicalFitnessStatus(null).status).toBe('missing');
  });

  it('rejects partial slots without override reason', async () => {
    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('accepts partial slots with override reason', async () => {
    const actor = { userId: 'dispatcher-1', roles: ['operations_manager'] };
    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      overrideReason: 'Only one bus available today',
    }, actor);

    expect(result.slots).toBe(1);
  });

  it('rejects duplicate bus across slots', async () => {
    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-1', driverId: DRIVER_B },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects duplicate driver across slots', async () => {
    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_A },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects inactive bus', async () => {
    // Override: only return one bus
    mockQ.mockImplementationOnce((sql: string) => {
      if (String(sql).includes('FROM buses WHERE id = ANY')) {
        return [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45 }];
      }
      return [];
    });

    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects assigning to completed leg', async () => {
    mockQ1.mockImplementationOnce((sql: string) => {
      if (String(sql).includes('WHERE tl.id = $1')) {
        return legRow({ trip_status: 'completed', status: 'completed' });
      }
      return null;
    });

    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('assignLegSlots partner rows (B30)', () => {
  const partnerAssignment = {
    id: 'pa-1',
    tripLegId: 'leg-1',
    busId: null,
    plateNumber: 'TEST 7777',
    capacitySeated: 30,
    driverId: null,
    driverName: 'Partner Driver',
    isPartner: true,
    partnerCompanyId: 'pc-1',
    partnerCompanyName: 'Al Safar Rentals',
    partnerVehicleId: 'pv-1',
    partnerDriverId: 'pd-1',
    partnerDriverName: 'Partner Driver',
  };

  function withLegPartner(over: Record<string, any> = {}) {
    const row = legRow({
      required_vehicle_count: 2,
      trip_vehicles_required: 2,
      pax_planned: 60,
      no_of_pax: 60,
      assignment_json: [partnerAssignment],
      ...over,
    });
    const baseQ1 = mockQ1.getMockImplementation();
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      if (String(sql).includes('SELECT tl.*')) return row;
      return baseQ1?.(sql, params);
    });
    return row;
  }

  function captureTransaction() {
    const txCalls: Array<{ sql: string; params: any[] }> = [];
    mockTx.mockImplementation(async (fn: any) => {
      const client = {
        query: jest.fn(async (sql: string, params?: any[]) => {
          txCalls.push({ sql: String(sql), params: params || [] });
          return { rows: [] };
        }),
        queryOne: jest.fn(),
      };
      return fn(client);
    });
    return txCalls;
  }

  it('counts a partner row as a filled slot and includes its seats in capacity', async () => {
    withLegPartner();
    const txCalls = captureTransaction();

    // 1 regular slot + 1 partner row = 2 of 2 required; 45 + 30 = 75 seats for 60 pax.
    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, { userId: 'dispatcher-1', roles: ['operations_manager'] });

    expect(result.slots).toBe(1);
    expect(txCalls).toHaveLength(1);
  });

  it('preserves partner rows in the assignment delete statement', async () => {
    withLegPartner();
    const txCalls = captureTransaction();

    await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    });

    expect(txCalls).toHaveLength(1);
    const { sql, params } = txCalls[0];
    expect(sql).toContain('WITH upserted AS');
    expect(sql).toContain('DELETE FROM trip_leg_assignments');
    expect(sql).toMatch(/DELETE FROM trip_leg_assignments[\s\S]*partner_vehicle_id IS NULL/);
    expect(sql).toContain('AND (bus_id IS NULL OR NOT (bus_id = ANY($3::uuid[])))');
    expect(params[2]).toEqual(['bus-1']);
  });

  it('counts partner rows toward the too-many-vehicles check', async () => {
    withLegPartner();

    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('still rejects a capacity shortfall when partner seats do not cover pax', async () => {
    withLegPartner({
      pax_planned: 90,
      no_of_pax: 90,
      assignment_json: [{ ...partnerAssignment, capacitySeated: 10 }],
    });

    // 45 + 10 = 55 seats for 90 pax.
    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Seats below pax'),
    });
  });

  it('clears own-fleet rows when no regular slots are submitted and partner rows cover the leg', async () => {
    withLegPartner({
      required_vehicle_count: 1,
      trip_vehicles_required: 1,
      pax_planned: 30,
      no_of_pax: 30,
    });
    const txCalls = captureTransaction();

    const result = await assignLegSlots(TID, 'leg-1', { slots: [] });

    expect(result.slots).toBe(0);
    expect(txCalls).toHaveLength(1);
    const { sql, params } = txCalls[0];
    expect(sql).toContain('DELETE FROM trip_leg_assignments');
    expect(sql).toContain('partner_vehicle_id IS NULL');
    expect(sql).not.toContain('INSERT INTO trip_leg_assignments');
    expect(params).toEqual(['leg-1', TID]);
  });
});

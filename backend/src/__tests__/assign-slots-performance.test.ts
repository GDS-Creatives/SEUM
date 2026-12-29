import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));
jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { createNotification } = require('../services/notificationService');
const { assignLegSlots } = require('../services/tripLegService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';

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
  origin_location_id: 'loc-jeddah',
  destination_location_id: 'loc-makkah',
  trip_number: 'TR-2026-0033',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  agent_id: null,
  agent_name: null,
  no_of_pax: 45,
  trip_leader: null,
  group_leader: 'Ali Hassan',
  group_leader_no: null,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 2,
  trip_vehicles_required: 2,
  route_name: 'Jeddah - Makkah',
  passenger_count: 45,
  assigned_bus_count: 2,
  assigned_capacity: 90,
  assignment_json: [
    {
      id: 'a1', tripLegId: 'leg-1', busId: 'bus-1', plateNumber: 'ABC 123',
      capacitySeated: 45, driverId: DRIVER_A, driverName: 'Driver A', isPartner: false,
    },
    {
      id: 'a2', tripLegId: 'leg-1', busId: 'bus-2', plateNumber: 'XYZ 789',
      capacitySeated: 45, driverId: DRIVER_B, driverName: 'Driver B', isPartner: false,
    },
  ],
  ...over,
});

const activeDriver = (id: string) => ({
  id,
  name: id === DRIVER_A ? 'Driver A' : 'Driver B',
  is_active: true,
  driver_id: `drv-${id}`,
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: null,
  has_driver_role: true,
});

describe('B10 assignLegSlots query batching', () => {
  it('validates two slots, conflicts and rollups within the round-trip budget', async () => {
    jest.resetAllMocks();
    const poolCalls: Array<{ sql: string; params: any[] }> = [];
    const txCalls: Array<{ sql: string; params: any[] }> = [];
    (createNotification as jest.Mock).mockResolvedValue(true);

    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      poolCalls.push({ sql: String(sql), params: params || [] });
      const s = String(sql);
      if (s.includes('SELECT tl.*')) return legRow();
      if (s.includes('company_settings')) return null;
      if (s.includes('UPDATE trips t')) return { ops_status: 'confirmed' };
      return null;
    });
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      poolCalls.push({ sql: String(sql), params: params || [] });
      const s = String(sql);
      if (s.includes('FROM buses WHERE id = ANY')) {
        return [
          { id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, vehicle_type: 'Bus', status: 'active' },
          { id: 'bus-2', plate_number: 'XYZ 789', capacity_seated: 45, vehicle_type: 'Bus', status: 'active' },
        ];
      }
      if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
        return (params?.[0] || []).map((id: string) => activeDriver(id));
      }
      if (s.includes('FROM driver_leaves')) return [];
      if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) return [];
      if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) {
        // Same-day earlier leg for each driver; ends early enough to pass
        // travel and rest checks while forcing the travel-time batch.
        return (params?.[0] || []).map((driverId: string) => ({
          driver_id: driverId,
          id: `other-${driverId}`,
          leg_code: 'TR-0-L1',
          origin: 'Jeddah',
          destination: 'Makkah',
          departure_time: '00:00',
          arrival_time: '00:30',
          origin_location_id: 'loc-jeddah',
          destination_location_id: 'loc-makkah',
          leg_date: '2027-01-15',
          trip_number: 'TR-0',
          trip_title: 'Earlier leg',
          trip_deleted_at: null,
          vehicle_type: 'Bus',
        }));
      }
      if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) {
        return (params?.[0] || []).map((busId: string) => ({
          bus_id: busId,
          plate_number: busId === 'bus-1' ? 'ABC 123' : 'XYZ 789',
          vehicle_type: 'Bus',
          leg_id: `other-bus-${busId}`,
          leg_code: 'TR-9-L1',
          leg_date: '2027-01-15',
          departure_time: '00:00',
          arrival_time: '00:30',
          origin_location_id: 'loc-jeddah',
          destination_location_id: 'loc-makkah',
        }));
      }
      if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return [];
      if (s.includes('location_travel_times')) {
        return [{
          from_location_id: 'loc-makkah',
          to_location_id: 'loc-jeddah',
          vehicle_type: 'Bus',
          minutes: 90,
          updated_at: '2026-01-01',
        }];
      }
      return [];
    });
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

    const result = await assignLegSlots(
      TID,
      'leg-1',
      {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
        ],
      },
      { userId: 'dispatcher-1', roles: ['operations_manager'] },
    );

    expect(result.slots).toBe(2);
    expect(result.leg.status).toBe('assigned');
    expect(createNotification).toHaveBeenCalledTimes(2);

    // Driver data is loaded once for both slots, not once per slot.
    const driverQueries = poolCalls.filter((c) => c.sql.includes('FROM users u') && c.sql.includes('ANY($1::uuid[])'));
    expect(driverQueries).toHaveLength(1);
    expect([...driverQueries[0].params[0]].sort()).toEqual([DRIVER_A, DRIVER_B]);

    // One deduplicated travel-time batch covers both drivers and both buses.
    const travelQueries = poolCalls.filter((c) => c.sql.includes('FROM location_travel_times'));
    expect(travelQueries).toHaveLength(1);
    expect(travelQueries[0].params[1]).toEqual(['loc-makkah']);
    expect(travelQueries[0].params[2]).toEqual(['loc-jeddah']);

    // Assignments are replaced by one statement inside the transaction.
    expect(txCalls).toHaveLength(1);
    expect(txCalls[0].sql).toContain('WITH upserted AS');
    expect(txCalls[0].sql).toContain('ON CONFLICT (trip_leg_id, bus_id) DO UPDATE');
    expect(txCalls[0].sql).toContain('DELETE FROM trip_leg_assignments');
    expect(txCalls[0].params).toHaveLength(3 + 2 * 13);
    expect(txCalls[0].params[2]).toEqual(['bus-1', 'bus-2']);

    // One trip rollup query and one combined ops-status update (no separate count).
    expect(poolCalls.filter((c) => c.sql.includes('UPDATE trips')).length).toBe(2);
    expect(poolCalls.filter((c) => c.sql.includes('sub.bus_id'))).toHaveLength(1);
    expect(poolCalls.filter((c) => c.sql.includes('RETURNING t.ops_status'))).toHaveLength(1);
    const opsStatusQueries = poolCalls.filter((c) => c.sql.includes('RETURNING t.ops_status'));
    expect(opsStatusQueries).toHaveLength(1);
    expect(opsStatusQueries[0].sql).toContain('UPDATE trips t');
    const totalCountQueries = poolCalls.filter((c) => c.sql.includes('COUNT(*)::int AS total'));
    expect(totalCountQueries).toHaveLength(1);
    expect(totalCountQueries[0].sql).toContain('UPDATE trips t');
    expect(poolCalls.filter((c) => c.sql.includes('UPDATE trip_legs SET status'))).toHaveLength(1);

    // Round-trip budget: old code issued ~30 pool queries for two slots.
    // D18/D21 add two history inserts, one turn-order read batch and skip checks.
    expect(poolCalls.length).toBeLessThanOrEqual(24);
  });
});

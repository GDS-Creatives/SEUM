import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { createNotification } = require('../services/notificationService');
const { assignLegSlots } = require('../services/tripLegService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';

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
  required_vehicle_count: 1,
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
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  route_name: 'Jeddah - Makkah',
  passenger_count: 45,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  group_leader: 'Ali Hassan',
  group_leader_no: null,
  assignment_json: [],
  ...over,
});

const activeDriver = (id = DRIVER_A) => ({
  id,
  name: 'Driver A',
  is_active: true,
  driver_id: 'drv-a',
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: null,
  has_driver_role: true,
});

beforeEach(() => {
  jest.resetAllMocks();
  (createNotification as jest.Mock).mockResolvedValue(true);
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow();
    if (s.includes('FROM users u')) return activeDriver();
    if (s.includes('notification_preferences')) return null;
    if (s.includes('company_settings')) return null;
    if (s.includes('UPDATE trips t')) return { ops_status: 'confirmed' };
    if (s.includes('COUNT(*)::int AS total')) return { total: 1, completed: 0, cancelled: 0, active: 0 };
    if (s.includes('SELECT tl.*')) {
      // getLegRow/getLegById: leg with one assigned driver
      return { ...legRow(), assignment_json: [{ id: 'as-1', busId: 'bus-1', driverId: DRIVER_A, plateNumber: 'ABC 123', driverName: 'Driver A' }] };
    }
    return null;
  });
  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) {
      return [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' }];
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return (params?.[0] || []).map((id: string) => activeDriver(id));
    }
    if (s.includes('FROM driver_leaves')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return [];
    if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return [];
    if (s.includes('conflicting') || s.includes('bus_id = ANY') || s.includes('driver_id = $1')) return [];
    return [];
  });
  mockTx.mockImplementation(async (fn: any) =>
    fn({ query: jest.fn().mockResolvedValue(undefined), queryOne: jest.fn().mockResolvedValue(undefined) }),
  );
});

describe('assignment notification', () => {
  it('creates a trip_assigned notification for the assigned driver', async () => {
    const actor = { userId: 'dispatcher-1', roles: ['operations_manager'] };
    await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, actor);

    expect(createNotification).toHaveBeenCalledTimes(1);
    const call = (createNotification as jest.Mock).mock.calls[0][0];
    expect(call.type).toBe('trip_assigned');
    expect(call.userId).toBe(DRIVER_A);
    expect(call.tenantId).toBe(TID);
    expect(call.title).toContain('Trip assigned');
    expect(call.data.legId).toBe('leg-1');
    expect(call.data.driver).toBe('Driver A');
  });
});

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

const { assignLegSlots, getTravelTime, conflictsWithTravel } = require('../services/tripLegService');

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1', tenant_id: TID, trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1',
  origin: 'Jeddah', destination: 'Makkah', leg_date: '2027-01-15', departure_time: '10:00',
  arrival_time: '12:00', overnight_flag: false, route_type: 'arrival', leg_type: 'arrival',
  notes: null, status: 'scheduled', required_vehicle_count: 1, vehicle_type: 'Bus',
  source: 'auto', src_id: null, auto_key: null, auto_sig: null, started_at: null,
  completed_at: null, pickup_at: null, pax_planned: 30, pax_actual: null, delay_reason: null,
  pre_delay_status: null, estimated_at: null, at_pickup_at: null, picked_up_at: null,
  cancel_reason: null, origin_location_id: 'loc-jeddah', destination_location_id: 'loc-makkah',
  trip_number: 'TR-2026-0033', trip_title: 'Umrah Group', trip_status: 'confirmed',
  agent_id: null, agent_name: null, no_of_pax: 30, trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1, trip_vehicles_required: 1, route_name: 'Jeddah - Makkah',
  passenger_count: 30, assigned_bus_count: 0, assigned_capacity: 0, assignment_json: [],
  ...over,
});

const activeDriver = (id = DRIVER_A) => ({
  id, name: `Driver ${id}`, is_active: true, driver_id: `drv-${id}`,
  driver_status: 'active', license_expiry: '2030-01-01',
  medical_fitness_expiry: null, has_driver_role: true,
});

function setupStandardMocks() {
  jest.resetAllMocks();
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow();
    if (s.includes('FROM users u')) return activeDriver();
    if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
    if (s.includes('SELECT tl.*')) return legRow();
    if (s.includes('company_settings')) return null;
    if (s.includes('UPDATE trips t')) return { ops_status: 'confirmed' };
    if (s.includes('location_travel_times')) return { minutes: 90 };
    return null;
  });
  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) return [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' }];
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return (params?.[0] || []).map((id: string) => activeDriver(id));
    }
    if (s.includes('FROM driver_leaves')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) return [];
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) {
      return []; // no conflicts by default
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return [];
    if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return [];
    if (s.includes('location_travel_times')) {
      // Batch lookup used by assignLegSlots.
      const rows: any[] = [];
      for (const from of params?.[1] || []) {
        for (const to of params?.[2] || []) {
          rows.push({
            from_location_id: from, to_location_id: to,
            vehicle_type: 'Bus', minutes: 90, updated_at: '2026-01-01',
          });
        }
      }
      return rows;
    }
    if (s.includes('FROM locations')) return [];
    return [];
  });
  mockTx.mockImplementation(async (fn: any) => {
    const client = { query: jest.fn().mockResolvedValue(undefined), queryOne: jest.fn().mockResolvedValue(undefined) };
    return fn(client);
  });
}

describe('WP 2.1.4 — travel-time-aware conflict detection', () => {
  describe('getTravelTime', () => {
    it('returns configured minutes', async () => {
      setupStandardMocks();
      const m = await getTravelTime(TID, 'loc-jeddah', 'loc-makkah');
      expect(m).toBe(90);
    });
    it('returns null when no row exists', async () => {
      setupStandardMocks();
      mockQ1.mockImplementationOnce(() => null);
      const m = await getTravelTime(TID, 'loc-unknown', 'loc-unknown');
      expect(m).toBeNull();
    });
    it('looks up the vehicle-type row first (C3)', async () => {
      setupStandardMocks();
      const m = await getTravelTime(TID, 'loc-jeddah', 'loc-makkah', 'Bus');
      expect(m).toBe(90);
      const call = mockQ1.mock.calls.find((c) => String(c[0]).includes('location_travel_times'));
      expect(call![0]).toContain('vehicle_type = $4');
      expect(call![1]).toEqual([TID, 'loc-jeddah', 'loc-makkah', 'Bus']);
    });

    it('estimates from city distance when no row is configured (C3)', async () => {
      jest.resetAllMocks();
      mockQ1.mockResolvedValue(null); // no configured travel time
      mockQ.mockImplementation((sql: string) => {
        if (String(sql).includes('FROM locations')) {
          return Promise.resolve([
            { id: 'loc-madinah', city: 'Madinah', lat: null, lng: null },
            { id: 'loc-jeddah', city: 'Jeddah', lat: null, lng: null },
          ]);
        }
        return Promise.resolve([]);
      });

      const m = await getTravelTime(TID, 'loc-madinah', 'loc-jeddah', 'Bus');

      expect(m).toBeGreaterThanOrEqual(280);
      expect(m).toBeLessThanOrEqual(360);
    });
  });

  describe('conflictsWithTravel', () => {
    it('detects conflict when gap is smaller than travel time', () => {
      expect(conflictsWithTravel('09:00', '09:30', 'loc-makkah', '10:00', '12:00', 'loc-jeddah', 90)).toBe(true);
    });
    it('no conflict when gap exceeds travel time', () => {
      expect(conflictsWithTravel('08:00', '08:30', 'loc-makkah', '11:00', '13:00', 'loc-jeddah', 90)).toBe(false);
    });
    it('falls back to plain overlap when no travel time configured', () => {
      expect(conflictsWithTravel('09:00', '10:00', null, '09:30', '11:00', null, null)).toBe(true);
      expect(conflictsWithTravel('09:00', '10:00', null, '11:00', '12:00', null, null)).toBe(false);
    });
    it('returns true when times are unknown (conservative)', () => {
      expect(conflictsWithTravel(null, null, null, '10:00', '12:00', null, 90)).toBe(true);
    });
  });

  describe('assignLegSlots integration', () => {
    it('assigns a single slot successfully', async () => {
      setupStandardMocks();
      const result = await assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      });
      expect(result.slots).toBe(1);
      expect(mockTx).toHaveBeenCalled();
    });

    it('uses the assigned bus vehicle type for driver travel conflicts (C3)', async () => {
      setupStandardMocks();
      const baseQuery = mockQ.getMockImplementation()!;
      mockQ.mockImplementation((sql: string, params: any[]) => {
        const s = String(sql);
        if (s.includes('a.driver_id = ANY') && s.includes('tl.leg_date')) {
          return Promise.resolve([{
            driver_id: DRIVER_A,
            id: 'other-leg', leg_code: 'TR-0-L1', origin: 'Jeddah', destination: 'Makkah',
            departure_time: '08:00', arrival_time: '09:00',
            destination_location_id: 'loc-makkah', origin_location_id: 'loc-jeddah',
            leg_date: '2027-01-15', trip_number: 'TR-0', trip_title: 'Earlier leg',
            trip_deleted_at: null, vehicle_type: 'Bus',
          }]);
        }
        if (s.includes('location_travel_times')) {
          // Generic row 30 min would not conflict; the Bus row (90 min) must win.
          return [
            { from_location_id: 'loc-makkah', to_location_id: 'loc-jeddah', vehicle_type: null, minutes: 30, updated_at: '2026-01-01' },
            { from_location_id: 'loc-makkah', to_location_id: 'loc-jeddah', vehicle_type: 'Bus', minutes: 90, updated_at: '2026-01-01' },
          ];
        }
        return baseQuery(sql, params);
      });

      await expect(
        assignLegSlots(TID, 'leg-1', { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] }),
      ).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('ends too close to this leg\'s pickup (90 min travel'),
      });

      const travelLookup = mockQ.mock.calls.find((c) => String(c[0]).includes('location_travel_times'));
      expect(travelLookup).toBeTruthy();
      expect(travelLookup![1]).toEqual([TID, ['loc-makkah'], ['loc-jeddah']]);
      expect(String(travelLookup![0])).toContain('ANY($2::uuid[])');
    });

    it('rejects partial slots without override reason', async () => {
      setupStandardMocks();
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow({ required_vehicle_count: 2 });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow({ required_vehicle_count: 2 });
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      await expect(
        assignLegSlots(TID, 'leg-1', { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('accepts partial slots with override reason', async () => {
      setupStandardMocks();
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow({ required_vehicle_count: 2 });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow({ required_vehicle_count: 2 });
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      const result = await assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
        overrideReason: 'Only one bus available',
      });
      expect(result.slots).toBe(1);
    });

    it('rejects duplicate bus across slots', async () => {
      setupStandardMocks();
      await expect(
        assignLegSlots(TID, 'leg-1', {
          slots: [
            { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
            { slotIndex: 1, busId: 'bus-1', driverId: 'user-driver-b' },
          ],
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('rejects duplicate driver across slots', async () => {
      setupStandardMocks();
      await expect(
        assignLegSlots(TID, 'leg-1', {
          slots: [
            { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
            { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_A },
          ],
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('rejects assigning to completed leg', async () => {
      jest.resetAllMocks();
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('tl.id = $1')) return legRow({ trip_status: 'completed', status: 'completed' });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow();
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      mockQ.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM buses WHERE id = ANY')) return [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45 }];
        if (s.includes('FROM users u JOIN user_roles')) return [{ id: DRIVER_A, name: 'Driver A', email: 'a@test.com' }];
        if (s.includes('FROM driver_leaves')) return [];
        if (s.includes('FROM trip_leg_assignments a JOIN trip_legs tl ON tl.id = a.trip_leg_id')) return [];
        if (s.includes('FROM trips t LEFT JOIN routes r')) return [];
        return [];
      });
      mockTx.mockImplementation(async (fn: any) => {
        const client = { query: jest.fn().mockResolvedValue(undefined), queryOne: jest.fn().mockResolvedValue(undefined) };
        return fn(client);
      });
      await expect(
        assignLegSlots(TID, 'leg-1', { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('rejects inactive bus', async () => {
      setupStandardMocks();
      mockQ.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM buses WHERE id = ANY')) return [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45 }];
        return [];
      });
      await expect(
        assignLegSlots(TID, 'leg-1', {
          slots: [
            { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
            { slotIndex: 1, busId: 'bus-2', driverId: 'user-driver-b' },
          ],
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('rejects capacity below pax without override reason', async () => {
      setupStandardMocks();
      // pax_planned = 50, bus capacity = 45 → shortfall by 5
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow({ pax_planned: 50 });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow({ pax_planned: 50 });
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      await expect(
        assignLegSlots(TID, 'leg-1', {
          slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('accepts capacity below pax with slot-level override reason', async () => {
      setupStandardMocks();
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow({ pax_planned: 50 });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow({ pax_planned: 50 });
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      const result = await assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A, capacityOverrideReason: 'Only 45-seat bus available' }],
      });
      expect(result.slots).toBe(1);
    });

    it('accepts capacity below pax with overall override reason', async () => {
      setupStandardMocks();
      mockQ1.mockImplementation((sql: string) => {
        const s = String(sql);
        if (s.includes('FROM trip_legs tl WHERE id = $1')) return legRow({ pax_planned: 50 });
        if (s.includes('FROM users u')) return activeDriver();
        if (s.includes('trip_leg_assignments a JOIN buses b')) return null;
        if (s.includes('SELECT tl.*')) return legRow({ pax_planned: 50 });
        if (s.includes('location_travel_times')) return { minutes: 90 };
        return null;
      });
      const result = await assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
        overrideReason: 'Only 45-seat bus available',
      });
      expect(result.slots).toBe(1);
    });
  });
});

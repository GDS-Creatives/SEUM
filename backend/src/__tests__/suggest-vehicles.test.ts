import { query } from '../db';
import { suggestVehicles } from '../services/tripService';
import { suggestVehiclesQuerySchema } from '../validators/operations';

jest.mock('../db', () => ({ query: jest.fn() }));
const mockQ = query as jest.Mock;
const TID = 'tenant-1';

const bus = (over: Record<string, any> = {}) => ({
  id: 'bus-1',
  plate_number: 'ABC 1234',
  make: 'Toyota',
  model: 'Coaster',
  vehicle_type: 'Coaster',
  capacity_seated: 29,
  status: 'active',
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
});

describe('suggestVehiclesQuerySchema', () => {
  it('accepts query-string values', () => {
    const result = suggestVehiclesQuerySchema.parse({
      pax: '30', legDate: '2026-12-15', vehicleType: 'Coaster',
    });
    expect(result.pax).toBe(30);
    expect(result.vehicleType).toBe('Coaster');
  });
});

describe('suggestVehicles (B12)', () => {
  it('runs a valid single-tenant query and excludes maintenance/out-of-service buses', async () => {
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 50, vehicleType: 'Bus', legDate: '2026-12-20',
      departureTime: '11:30:00', arrivalTime: '14:00:00',
    });

    const [sql, params] = mockQ.mock.calls[0];
    // The old query passed an unused $1 (candidateTypes) which made Postgres
    // fail with 42P18 "could not determine data type of parameter $1".
    expect(sql).toContain('b.tenant_id = $1');
    expect(sql).toContain('LOWER(b.vehicle_type) = ANY($2::text[])');
    expect(sql).toContain("b.status = 'active'");
    expect(sql).toContain('maintenance_tasks');
    expect(sql).toContain("mt.status IN ('scheduled', 'in_progress')");
    expect(sql).not.toContain('$3');
    expect(params).toEqual([TID, ['bus']]);
    expect(result.suggestedVehicles).toEqual([]);
    expect(result.suggestedSet).toEqual([]);
    expect(result.best).toBeNull();
    expect(result.enoughCapacity).toBe(false);
    expect(result.message).toContain('No free Bus');
  });

  it('combines capacity across free buses for 50 pax with two 45-seat buses', async () => {
    mockQ
      .mockResolvedValueOnce([
        bus({ id: 'bus-1', plate_number: 'STU 9012', vehicle_type: 'Bus', capacity_seated: 45 }),
        bus({ id: 'bus-2', plate_number: 'XYZ 5678', vehicle_type: 'Bus', capacity_seated: 45 }),
      ])
      .mockResolvedValueOnce([]); // no conflicting assignments

    const result = await suggestVehicles(TID, {
      pax: 50, vehicleType: 'Bus', legDate: '2026-12-20', departureTime: '11:30:00', arrivalTime: '14:00:00',
    });

    // One conflict query covers all candidate buses instead of one per bus.
    expect(mockQ).toHaveBeenCalledTimes(2);
    const [conflictSql, conflictParams] = mockQ.mock.calls[1];
    expect(conflictSql).toContain('a.bus_id = ANY($1::uuid[])');
    expect(conflictParams).toEqual([['bus-1', 'bus-2'], TID, '2026-12-20', null]);

    expect(result.enoughCapacity).toBe(true);
    expect(result.totalSeats).toBe(90);
    expect(result.best).toBeNull(); // no single 45-seat bus carries 50 alone
    expect(result.suggestedSet.map((b: any) => b.id)).toEqual(['bus-1', 'bus-2']);
    expect(result.suggestedSet.map((b: any) => b.seats)).toEqual([45, 45]);
    expect(result.suggestedVehicles).toHaveLength(2);
    expect(result.message).toBeNull();
  });

  it('picks the closest single bus when one fits the whole group', async () => {
    mockQ
      .mockResolvedValueOnce([
        bus({ id: 'bus-45', plate_number: 'B-45', vehicle_type: 'Bus', capacity_seated: 45 }),
        bus({ id: 'bus-50', plate_number: 'B-50', vehicle_type: 'Bus', capacity_seated: 53 }),
      ])
      .mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 30, vehicleType: 'Bus', legDate: '2026-12-20',
    });

    expect(result.enoughCapacity).toBe(true);
    expect(result.best).toMatchObject({ id: 'bus-45', vehicleType: 'Bus', seats: 45, surplus: 15 });
    expect(result.suggestedSet.map((b: any) => b.id)).toEqual(['bus-45']);
  });

  it('returns a clear message when combined seats are still not enough', async () => {
    mockQ
      .mockResolvedValueOnce([bus({ id: 'bus-1', vehicle_type: 'Bus', capacity_seated: 45 })])
      .mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 50, vehicleType: 'Bus', legDate: '2026-12-20',
    });

    expect(result.enoughCapacity).toBe(false);
    expect(result.totalSeats).toBe(45);
    expect(result.best).toBeNull();
    expect(result.suggestedSet).toEqual([]);
    expect(result.suggestedVehicles).toHaveLength(1);
    expect(result.message).toContain('Insufficient combined capacity');
    expect(result.message).toContain('45 seats');
    expect(result.message).toContain('50 passengers');
  });

  it('does not crash when the preferred vehicle type has no fleet rows', async () => {
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 30, vehicleType: 'Coaster', legDate: '2026-12-20', departureTime: '10:00', arrivalTime: '12:00',
    });

    expect(result.best).toBeNull();
    expect(result.suggestedVehicles).toEqual([]);
    expect(result.message).toContain('No free Coaster');
  });

  it('excludes buses with an overlapping leg assignment', async () => {
    mockQ
      .mockResolvedValueOnce([
        bus({ id: 'bus-1', plate_number: 'ABC 1234', vehicle_type: 'Coaster', capacity_seated: 29 }),
        bus({ id: 'bus-2', plate_number: 'XYZ 5678', vehicle_type: 'Coaster', capacity_seated: 29 }),
      ])
      .mockResolvedValueOnce([
        { bus_id: 'bus-1', id: 'leg-1', leg_code: 'TR-1-S1', departure_time: '09:00', arrival_time: '11:00' },
      ]);

    const result = await suggestVehicles(TID, {
      pax: 25, vehicleType: 'Coaster', legDate: '2026-12-15', departureTime: '10:00', arrivalTime: '12:00',
    });

    expect(result.best?.id).toBe('bus-2');
    expect(result.suggestedSet.map((b: any) => b.id)).toEqual(['bus-2']);
    expect(result.suggestedVehicles.map((b: any) => b.id)).toEqual(['bus-2']);
  });

  it('keeps a bus whose conflicting leg ends before the new departure', async () => {
    mockQ
      .mockResolvedValueOnce([bus({ id: 'bus-1', vehicle_type: 'Coaster', capacity_seated: 29 })])
      .mockResolvedValueOnce([
        { bus_id: 'bus-1', id: 'leg-1', leg_code: 'TR-1-S1', departure_time: '07:00', arrival_time: '09:00' },
      ]);

    const result = await suggestVehicles(TID, {
      pax: 25, vehicleType: 'Coaster', legDate: '2026-12-15', departureTime: '10:00', arrivalTime: '12:00',
    });

    expect(result.best?.id).toBe('bus-1');
    expect(result.enoughCapacity).toBe(true);
  });
});

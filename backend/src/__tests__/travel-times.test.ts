import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';
import {
  createTravelTime,
  listLocations,
  listTravelTimes,
  lookupTravelTime,
  updateTravelTime,
} from '../services/locationTravelTimeService';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;

const TID = 'tenant-1';
const FROM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const TO = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

const travelRow = {
  id: 'tt-1',
  tenant_id: TID,
  from_location_id: FROM,
  to_location_id: TO,
  minutes: 90,
  from_code: 'JED',
  from_name: 'King Abdulaziz International Airport',
  from_city: 'Jeddah',
  from_type: 'airport',
  to_code: null,
  to_name: 'Makkah',
  to_city: 'Makkah',
  to_type: 'other',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue(undefined);
});

describe('createTravelTime', () => {
  it('creates a tenant-scoped travel time with joined location details', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: FROM }) // origin accepted (global or tenant)
      .mockResolvedValueOnce({ id: TO }) // destination accepted
      .mockResolvedValueOnce(null) // no duplicate
      .mockResolvedValueOnce(travelRow); // getTravelTimeById

    const result = await createTravelTime(TID, {
      fromLocationId: FROM,
      toLocationId: TO,
      minutes: 90,
    });

    expect(result.minutes).toBe(90);
    expect(result.fromLocation.code).toBe('JED');
    expect(result.toLocation.name).toBe('Makkah');
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO location_travel_times'),
      [expect.any(String), TID, FROM, TO, 90]
    );
  });

  it('accepts global locations (tenant_id NULL)', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: FROM })
      .mockResolvedValueOnce({ id: TO })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(travelRow);

    await createTravelTime(TID, { fromLocationId: FROM, toLocationId: TO, minutes: 45 });

    expect(mockQ1).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('(tenant_id = $2 OR tenant_id IS NULL)'),
      [FROM, TID]
    );
  });

  it('creates a vehicle-specific travel time (C3)', async () => {
    const busRow = { ...travelRow, vehicle_type: 'Bus', minutes: 110 };
    mockQ1
      .mockResolvedValueOnce({ id: FROM })
      .mockResolvedValueOnce({ id: TO })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(busRow);

    const result = await createTravelTime(TID, {
      fromLocationId: FROM,
      toLocationId: TO,
      minutes: 110,
      vehicleType: 'Bus',
    });

    expect(result.vehicleType).toBe('Bus');
    expect(result.minutes).toBe(110);
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('vehicle_type'),
      [expect.any(String), TID, FROM, TO, 110, 'Bus']
    );
  });

  it('rejects duplicate location pairs for the same vehicle type only', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: FROM })
      .mockResolvedValueOnce({ id: TO })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...travelRow, vehicle_type: 'Bus' });

    await createTravelTime(TID, {
      fromLocationId: FROM, toLocationId: TO, minutes: 90, vehicleType: 'Bus',
    });

    const duplicateCall = mockQ1.mock.calls.find((c) => String(c[0]).includes('COALESCE(vehicle_type'));
    expect(duplicateCall![0]).toContain('COALESCE(vehicle_type');
    expect(duplicateCall![1]).toEqual([TID, FROM, TO, 'Bus', null]);
  });

  it('rejects duplicate location pairs', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: FROM })
      .mockResolvedValueOnce({ id: TO })
      .mockResolvedValueOnce({ id: 'duplicate' });

    await expect(createTravelTime(TID, {
      fromLocationId: FROM, toLocationId: TO, minutes: 90,
    })).rejects.toThrow(ConflictError);
  });

  it('rejects the same origin and destination before querying', async () => {
    await expect(createTravelTime(TID, {
      fromLocationId: FROM, toLocationId: FROM, minutes: 30,
    })).rejects.toThrow(ConflictError);
    expect(mockQ1).not.toHaveBeenCalled();
  });

  it('rejects a location outside the tenant and global scope', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(createTravelTime(TID, {
      fromLocationId: FROM, toLocationId: TO, minutes: 30,
    })).rejects.toThrow(NotFoundError);
  });
});

describe('listTravelTimes', () => {
  it('returns joined locations and pagination metadata', async () => {
    mockQ1.mockResolvedValueOnce({ count: 1 });
    mockQ.mockResolvedValueOnce([travelRow]);

    const result = await listTravelTimes(TID, { page: 1, pageSize: 50 });
    expect(result.meta.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].fromLocation.code).toBe('JED');
    expect(result.data[0].toLocation.city).toBe('Makkah');
  });
});

describe('lookupTravelTime', () => {
  it('returns configured minutes by location code or city', async () => {
    mockQ1.mockResolvedValueOnce({ minutes: 90 });
    const result = await lookupTravelTime(TID, 'Jeddah', 'JED');
    expect(result.minutes).toBe(90);
    expect(mockQ1).toHaveBeenCalledWith(
      expect.stringContaining('tt.tenant_id = $1'),
      [TID, 'Jeddah', 'JED']
    );
  });

  it('does not reference non-existent location columns', async () => {
    mockQ1.mockResolvedValueOnce(null);
    await lookupTravelTime(TID, 'Jeddah', 'JED');
    const sql = mockQ1.mock.calls[0][0] as string;
    expect(sql).not.toContain('deleted_at');
    expect(sql).not.toContain('distance_km');
  });

  it('prefers a vehicle-specific row and keeps the generic row as fallback (C3)', async () => {
    mockQ1.mockResolvedValueOnce({ minutes: 110 });
    const result = await lookupTravelTime(TID, 'Jeddah', 'JED', 'Bus');
    expect(result.minutes).toBe(110);
    expect(result.vehicleType).toBe('Bus');
    expect(mockQ1).toHaveBeenCalledWith(
      expect.stringContaining('tt.vehicle_type = $4 OR tt.vehicle_type IS NULL'),
      [TID, 'Jeddah', 'JED', 'Bus']
    );
  });

  it('returns null when no travel time is configured', async () => {
    mockQ1.mockResolvedValueOnce(null);
    const result = await lookupTravelTime(TID, 'JED', 'Unknown');
    expect(result.minutes).toBeNull();
    expect(result.estimated).toBe(false);
  });

  it('falls back to a distance-based estimate and flags it (C3)', async () => {
    mockQ1
      .mockResolvedValueOnce(null) // no configured row
      .mockResolvedValueOnce({ id: FROM, city: 'Madinah', lat: null, lng: null }) // from location by text
      .mockResolvedValueOnce({ id: TO, city: 'Jeddah', lat: null, lng: null }); // to location by text

    const result = await lookupTravelTime(TID, 'Madinah', 'Jeddah');

    // ~340 km straight-line × road factor 1.25 at 90 km/h ≈ 285 min.
    expect(result.minutes).toBeGreaterThanOrEqual(260);
    expect(result.minutes).toBeLessThanOrEqual(300);
    expect(result.estimated).toBe(true);
  });

  it('estimates a slower drive for a bus than for a sedan (C3)', async () => {
    mockQ1
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: FROM, city: 'Madinah', lat: null, lng: null })
      .mockResolvedValueOnce({ id: TO, city: 'Jeddah', lat: null, lng: null });
    const bus = await lookupTravelTime(TID, 'Madinah', 'Jeddah', 'Bus');

    mockQ1
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: FROM, city: 'Madinah', lat: null, lng: null })
      .mockResolvedValueOnce({ id: TO, city: 'Jeddah', lat: null, lng: null });
    const sedan = await lookupTravelTime(TID, 'Madinah', 'Jeddah', 'Sedan');

    expect(bus.minutes!).toBeGreaterThan(sedan.minutes!);
  });
});

describe('listLocations', () => {
  it('returns global and tenant locations for the picker', async () => {
    mockQ.mockResolvedValueOnce([
      {
        id: FROM, tenant_id: null, code: 'JED', name_en: 'King Abdulaziz International Airport',
        name_ar: 'مطار الملك عبدالعزيز الدولي', city: 'Jeddah', type: 'airport',
      },
    ]);

    const result = await listLocations(TID, {});
    expect(result).toHaveLength(1);
    expect(result[0].code).toBe('JED');
    expect(mockQ.mock.calls[0][0]).toContain('(tenant_id = $1 OR tenant_id IS NULL)');
    expect(mockQ.mock.calls[0][1]).toEqual([TID]);
  });
});

describe('updateTravelTime', () => {
  it('returns 404 for a missing travel time', async () => {
    mockQ1.mockResolvedValueOnce(null);
    await expect(updateTravelTime(TID, 'missing', { minutes: 60 })).rejects.toThrow(NotFoundError);
  });
});

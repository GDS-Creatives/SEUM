import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return { ...actual, getTripSettings: jest.fn() };
});

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const { getTripSettings, DEFAULT_TRIP_SETTINGS } = require('../services/companySettingsService');
const {
  createHolds,
  extendHold,
  releaseHold,
  listHolds,
  convertHoldsForBooking,
  resolveHoldMinutes,
} = require('../services/vehicleHoldService');

const TID = 't1';
const ACTOR = 'u1';
const BASE_DATE = '2099-12-20';

function holdRow(over: Record<string, any> = {}) {
  const now = Date.now();
  return {
    id: 'h1', tenant_id: TID, booking_id: 'bk1', trip_id: null,
    leg_label: 'Day 1', leg_date: BASE_DATE,
    departure_time: '08:00:00', arrival_time: '10:00:00',
    vehicle_type: 'Bus', vehicle_count: 2, bus_ids: null,
    expires_at: new Date(now + 60 * 60000).toISOString(),
    status: 'active', created_by: ACTOR,
    created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
    ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (getTripSettings as jest.Mock).mockResolvedValue({ ...DEFAULT_TRIP_SETTINGS });
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('resolveHoldMinutes', () => {
  it('uses the default, enforces the 15 minute floor and the holdMaxHours cap', () => {
    const settings = { holdDefaultMinutes: 120, holdMaxHours: 24 };
    expect(resolveHoldMinutes(settings, undefined)).toBe(120);
    expect(resolveHoldMinutes(settings, 5)).toBe(15);
    expect(resolveHoldMinutes(settings, 60)).toBe(60);
    expect(resolveHoldMinutes(settings, 5000)).toBe(24 * 60);
    expect(resolveHoldMinutes({ holdDefaultMinutes: 90, holdMaxHours: 2 }, 600)).toBe(120);
  });
});

describe('createHolds', () => {
  it('creates active holds expiring after the default hold minutes', async () => {
    const before = Date.now();
    let insertCount = 0;
    mockQ1.mockImplementation((sql: string, params: any[]) => {
      if (sql.includes('SELECT id FROM bookings')) return Promise.resolve({ id: 'bk1' });
      if (sql.includes('INSERT INTO vehicle_holds')) {
        insertCount += 1;
        return Promise.resolve(holdRow({
          id: `h${insertCount}`,
          tenant_id: params[0], booking_id: params[1], leg_label: params[2], leg_date: params[3],
          departure_time: params[4], arrival_time: params[5], vehicle_type: params[6],
          vehicle_count: params[7], expires_at: params[8], created_by: params[9],
          status: 'active',
        }));
      }
      return Promise.resolve(null);
    });

    const holds = await createHolds(TID, ACTOR, {
      booking_id: 'bk1',
      legs: [
        { leg_label: 'Day 1', leg_date: BASE_DATE, departure_time: '08:00', arrival_time: '10:00', vehicle_type: 'Bus', vehicle_count: 2 },
        { leg_label: 'Day 2', leg_date: '2099-12-21', vehicle_type: 'Bus', vehicle_count: 1 },
      ],
    });

    expect(holds).toHaveLength(2);
    expect(insertCount).toBe(2);
    const first = holds[0];
    expect(first.status).toBe('active');
    expect(first.bookingId).toBe('bk1');
    expect(first.legDate).toBe(BASE_DATE);
    expect(first.departureTime).toBe('08:00');
    expect(first.arrivalTime).toBe('10:00');
    expect(first.vehicleCount).toBe(2);
    const expiresMs = new Date(first.expiresAt).getTime();
    expect(expiresMs).toBeGreaterThanOrEqual(before + 119 * 60000);
    expect(expiresMs).toBeLessThanOrEqual(Date.now() + 121 * 60000);
    expect(first.remainingSeconds).toBeGreaterThan(119 * 60 - 5);
    expect(first.remainingSeconds).toBeLessThanOrEqual(120 * 60);
    // second leg inserted with null times
    const secondInsert = mockQ1.mock.calls.filter((c: any[]) => String(c[0]).includes('INSERT INTO vehicle_holds'))[1];
    expect(secondInsert[1][4]).toBeNull();
    expect(secondInsert[1][5]).toBeNull();
  });

  it('caps the expiry at holdMaxHours from settings even when more minutes are requested', async () => {
    (getTripSettings as jest.Mock).mockResolvedValue({ ...DEFAULT_TRIP_SETTINGS, holdDefaultMinutes: 120, holdMaxHours: 2 });
    mockQ1.mockImplementation((sql: string, params: any[]) => Promise.resolve(holdRow({
      booking_id: null, expires_at: params[8],
    })));

    const before = Date.now();
    const [hold] = await createHolds(TID, ACTOR, {
      minutes: 600,
      legs: [{ leg_date: BASE_DATE, vehicle_count: 1 }],
    });
    const diffMin = (new Date(hold.expiresAt).getTime() - before) / 60000;
    expect(diffMin).toBeGreaterThan(119);
    expect(diffMin).toBeLessThanOrEqual(120.1);
  });

  it('enforces the minimum of 15 minutes', async () => {
    mockQ1.mockImplementation((sql: string, params: any[]) => Promise.resolve(holdRow({ expires_at: params[8] })));
    const before = Date.now();
    const [hold] = await createHolds(TID, ACTOR, {
      minutes: 2,
      legs: [{ leg_date: BASE_DATE, vehicle_count: 1 }],
    });
    const diffMin = (new Date(hold.expiresAt).getTime() - before) / 60000;
    expect(diffMin).toBeGreaterThan(14.5);
    expect(diffMin).toBeLessThanOrEqual(15.1);
  });

  it('rejects empty legs, invalid dates and unknown bookings', async () => {
    await expect(createHolds(TID, ACTOR, { legs: [] }))
      .rejects.toMatchObject({ statusCode: 422, errors: [{ message: expect.stringContaining('At least one leg') }] });

    await expect(createHolds(TID, ACTOR, { legs: [{ leg_date: '20-12-2026', vehicle_count: 1 }] }))
      .rejects.toMatchObject({ statusCode: 422, errors: [{ message: expect.stringContaining('leg_date must be YYYY-MM-DD') }] });

    mockQ1.mockResolvedValueOnce(null); // booking lookup
    await expect(createHolds(TID, ACTOR, { booking_id: 'missing', legs: [{ leg_date: BASE_DATE, vehicle_count: 1 }] }))
      .rejects.toThrow('Booking not found');
  });
});

describe('extendHold', () => {
  it('extends the expiry and caps it at created_at + holdMaxHours', async () => {
    const now = Date.now();
    const createdAt = new Date(now - 10 * 60000).toISOString(); // 10 min ago
    const currentExpiry = new Date(now + 60 * 60000).toISOString(); // 60 min left
    // holdMaxHours = 2 -> cap = created_at + 120 min = now + 110 min.
    (getTripSettings as jest.Mock).mockResolvedValue({ ...DEFAULT_TRIP_SETTINGS, holdDefaultMinutes: 120, holdMaxHours: 2 });
    mockQ1
      .mockResolvedValueOnce(holdRow({ created_at: createdAt, expires_at: currentExpiry }))
      .mockImplementationOnce((sql: string, params: any[]) => Promise.resolve(holdRow({
        created_at: createdAt, expires_at: params[0],
      })));

    const updated = await extendHold(TID, 'h1', 120);

    const updatedCall = mockQ1.mock.calls[1];
    expect(String(updatedCall[0])).toContain('UPDATE vehicle_holds SET expires_at');
    const newExpiryMs = new Date(updatedCall[1][0]).getTime();
    const capMs = new Date(createdAt).getTime() + 120 * 60000;
    expect(Math.abs(newExpiryMs - capMs)).toBeLessThan(1000);
    const diffMin = (new Date(updated.expiresAt).getTime() - now) / 60000;
    expect(diffMin).toBeGreaterThan(108);
    expect(diffMin).toBeLessThanOrEqual(110.5);
  });

  it('extends by the default minutes when no minutes are given', async () => {
    const now = Date.now();
    const createdAt = new Date(now - 60000).toISOString();
    const currentExpiry = new Date(now + 30 * 60000).toISOString();
    mockQ1
      .mockResolvedValueOnce(holdRow({ created_at: createdAt, expires_at: currentExpiry }))
      .mockImplementationOnce((sql: string, params: any[]) => Promise.resolve(holdRow({
        created_at: createdAt, expires_at: params[0],
      })));

    await extendHold(TID, 'h1');
    const newExpiryMs = new Date(mockQ1.mock.calls[1][1][0]).getTime();
    const expected = new Date(currentExpiry).getTime() + 120 * 60000;
    expect(Math.abs(newExpiryMs - expected)).toBeLessThan(1000);
  });

  it('rejects missing, non-active and already expired holds', async () => {
    mockQ1.mockResolvedValueOnce(null);
    await expect(extendHold(TID, 'h-missing')).rejects.toThrow('Hold not found');

    mockQ1.mockResolvedValueOnce(holdRow({ status: 'released' }));
    await expect(extendHold(TID, 'h1')).rejects.toThrow('Only active holds can be extended');

    mockQ1.mockResolvedValueOnce(holdRow({ expires_at: new Date(Date.now() - 60000).toISOString() }));
    mockQ.mockResolvedValueOnce([]);
    await expect(extendHold(TID, 'h1')).rejects.toThrow('Hold has expired');
    expect(String(mockQ.mock.calls[0][0])).toContain("status = 'expired'");
  });
});

describe('releaseHold', () => {
  it('marks an active hold as released', async () => {
    mockQ1
      .mockResolvedValueOnce(holdRow())
      .mockResolvedValueOnce(holdRow({ status: 'released' }));

    const released = await releaseHold(TID, 'h1');
    expect(released.status).toBe('released');
    expect(released.remainingSeconds).toBe(0);
    expect(String(mockQ1.mock.calls[1][0])).toContain("status = 'released'");
    expect(mockQ1.mock.calls[1][1]).toEqual(['h1', TID]);
  });

  it('is idempotent for non-active holds and rejects missing holds', async () => {
    mockQ1.mockResolvedValueOnce(holdRow({ status: 'confirmed' }));
    const result = await releaseHold(TID, 'h1');
    expect(result.status).toBe('confirmed');
    expect(mockQ1).toHaveBeenCalledTimes(1);

    mockQ1.mockResolvedValueOnce(null);
    await expect(releaseHold(TID, 'nope')).rejects.toThrow('Hold not found');
  });

  it('returns null-ish safe mapping for expired rows', async () => {
    mockQ1.mockResolvedValueOnce(holdRow({ status: 'expired', expires_at: new Date(Date.now() - 1000).toISOString() }));
    const result = await releaseHold(TID, 'h1');
    expect(result.status).toBe('expired');
    expect(result.remainingSeconds).toBe(0);
  });
});

describe('listHolds', () => {
  it('lazily expires overdue holds then returns holds with remainingSeconds', async () => {
    const activeExpiry = new Date(Date.now() + 90 * 1000).toISOString();
    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('UPDATE vehicle_holds')) return Promise.resolve([]);
      return Promise.resolve([
        holdRow({ id: 'h-active', expires_at: activeExpiry, status: 'active' }),
        holdRow({ id: 'h-expired', expires_at: new Date(Date.now() - 5000).toISOString(), status: 'expired' }),
      ]);
    });

    const holds = await listHolds(TID);

    expect(String(mockQ.mock.calls[0][0])).toContain("SET status = 'expired'");
    expect(String(mockQ.mock.calls[0][0])).toContain('expires_at <= NOW()');
    expect(holds).toHaveLength(2);
    const active = holds.find((h: any) => h.id === 'h-active');
    const expired = holds.find((h: any) => h.id === 'h-expired');
    expect(active.remainingSeconds).toBeGreaterThan(80);
    expect(active.remainingSeconds).toBeLessThanOrEqual(90);
    expect(expired.remainingSeconds).toBe(0);
  });

  it('filters by booking id when given', async () => {
    mockQ.mockResolvedValue([]);
    await listHolds(TID, 'bk1');
    expect(String(mockQ.mock.calls[0][0])).toContain('booking_id = $2');
    expect(String(mockQ.mock.calls[1][0])).toContain('booking_id = $2');
    expect(mockQ.mock.calls[1][1]).toEqual([TID, 'bk1']);
  });
});

describe('convertHoldsForBooking', () => {
  it('converts active holds for the booking to confirmed and attaches the trip id', async () => {
    mockQ.mockResolvedValueOnce([holdRow({ status: 'confirmed', trip_id: 'trip-1' })]);
    const converted = await convertHoldsForBooking(TID, 'bk1', 'trip-1');
    expect(converted).toHaveLength(1);
    expect(converted[0].status).toBe('confirmed');
    expect(converted[0].tripId).toBe('trip-1');
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain("status = 'confirmed'");
    expect(sql).toContain('trip_id = COALESCE($3::uuid, trip_id)');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, 'bk1', 'trip-1']);
  });
});

import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const DRIVER_ID = 'driver-1';
const USER_ID = 'user-driver-1';

const { getDriverSheet } = require('../services/driverService');

const driverRow = { id: DRIVER_ID, user_id: USER_ID, name: 'Driver One' };

const legRow = (over: Record<string, any> = {}) => ({
  leg_id: 'leg-1',
  leg_code: 'TR-1-L1',
  leg_date: '2026-12-01',
  departure_time: '10:00',
  arrival_time: '12:00',
  origin: 'Jeddah',
  destination: 'Makkah',
  status: 'scheduled',
  pax: 45,
  group_leader: 'Ali Hassan',
  group_leader_no: '+966500000001',
  agent_phone: '+966500000002',
  bus_id: 'bus-1',
  bus_plate: 'ABC 123',
  driver_name: 'Driver One',
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('getDriverSheet', () => {
  it('returns driver legs ordered by date and pickup time', async () => {
    mockQ1.mockResolvedValueOnce(driverRow);
    mockQ.mockResolvedValueOnce([
      legRow({ leg_code: 'TR-1-L0', departure_time: '08:00' }),
      legRow({ leg_code: 'TR-1-L1', departure_time: '10:00' }),
    ]);

    const sheet = await getDriverSheet(TID, DRIVER_ID, '2026-12-01');

    expect(sheet.driver).toEqual({ id: DRIVER_ID, name: 'Driver One' });
    expect(sheet.date).toBe('2026-12-01');
    expect(sheet.legs).toHaveLength(2);
    expect(sheet.legs[0].legCode).toBe('TR-1-L0');
    expect(sheet.legs[1].legCode).toBe('TR-1-L1');
    expect(mockQ).toHaveBeenCalledTimes(1);
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('trip_leg_assignments a');
    expect(sql).toContain('ORDER BY tl.leg_date, tl.departure_time');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, DRIVER_ID, '2026-12-01']);
  });

  it('defaults to today when no date is given', async () => {
    mockQ1.mockResolvedValueOnce(driverRow);
    mockQ.mockResolvedValueOnce([]);

    await getDriverSheet(TID, DRIVER_ID);

    const sql = String(mockQ.mock.calls[0][0]);
    const params = mockQ.mock.calls[0][1];
    expect(params).toContain(TID);
    expect(params).toContain(DRIVER_ID);
    // date filter present
    expect(sql).toContain('tl.leg_date = ');
  });

  it('supports a date range', async () => {
    mockQ1.mockResolvedValueOnce(driverRow);
    mockQ.mockResolvedValueOnce([]);

    await getDriverSheet(TID, DRIVER_ID, undefined, '2026-12-01', '2026-12-03');

    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('tl.leg_date >=');
    expect(sql).toContain('tl.leg_date <=');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, DRIVER_ID, '2026-12-01', '2026-12-03']);
  });

  it('returns 404 when driver does not exist', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(getDriverSheet(TID, 'driver-missing')).rejects.toMatchObject({ statusCode: 404 });
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('maps agent phone and group leader onto each leg', async () => {
    mockQ1.mockResolvedValueOnce(driverRow);
    mockQ.mockResolvedValueOnce([legRow()]);

    const sheet = await getDriverSheet(TID, DRIVER_ID, '2026-12-01');
    expect(sheet.legs[0].groupLeader).toBe('Ali Hassan');
    expect(sheet.legs[0].agentPhone).toBe('+966500000002');
    expect(sheet.legs[0].busPlate).toBe('ABC 123');
    expect(sheet.legs[0].pax).toBe(45);
  });
});

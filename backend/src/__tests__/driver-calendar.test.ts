import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const TID = 'tenant-1';

const { getDriverCalendar } = require('../services/tripLegService');

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
});

describe('getDriverCalendar', () => {
  it('returns drivers with legs and leaves across a date range', async () => {
    // drivers query
    mockQ.mockResolvedValueOnce([
      { id: 'u-1', driver_id: 'd-1', name: 'Driver One', email: 'one@seum.com',
        employee_code: 'E101', license_number: 'L1', license_expiry: '2030-01-01',
        license_category: 'HGV', driver_status: 'active' },
    ]);
    // legs query
    mockQ.mockResolvedValueOnce([
      { driver_id: 'u-1', leg_id: 'leg-1', leg_code: 'TR-1-L1', leg_date: '2026-12-01',
        departure_time: '10:00', arrival_time: '12:00', origin: 'Jeddah', destination: 'Makkah',
        leg_status: 'scheduled', trip_number: 'TR-2026-0033', trip_status: 'confirmed',
        bus_id: 'b-1', bus_plate: 'ABC 123' },
    ]);
    // leaves query
    mockQ.mockResolvedValueOnce([
      { driver_id: 'd-1', leave_id: 'lv-1', leave_type: 'annual', start_date: '2026-12-02', end_date: '2026-12-03', reason: 'Vacation' },
    ]);

    const result = await getDriverCalendar(TID, {
      startDate: '2026-12-01',
      endDate: '2026-12-05',
    });

    expect(result.startDate).toBe('2026-12-01');
    expect(result.endDate).toBe('2026-12-05');
    expect(result.drivers).toHaveLength(1);
    const driver = result.drivers[0];
    expect(driver.name).toBe('Driver One');
    expect(driver.legs).toHaveLength(1);
    expect(driver.legs[0].legCode).toBe('TR-1-L1');
    expect(driver.leaves).toHaveLength(1);
    expect(driver.leaves[0].leaveType).toBe('annual');
    expect(driver.busyDateCount).toBe(3); // leg on 12-01 + leave 12-02..12-03
    expect(driver.totalDaysInRange).toBe(5);
  });

  it('filters by driverId when provided', async () => {
    mockQ.mockResolvedValueOnce([]); // drivers
    mockQ.mockResolvedValueOnce([]); // legs
    mockQ.mockResolvedValueOnce([]); // leaves

    await getDriverCalendar(TID, {
      startDate: '2026-12-01',
      endDate: '2026-12-05',
      driverId: 'd-99',
    });

    // drivers query should include driverId filter
    const driverSql = String(mockQ.mock.calls[0][0]);
    const driverParams = mockQ.mock.calls[0][1];
    expect(driverSql).toContain('u.id = ');
    expect(driverParams).toContain('d-99');

    // legs query should include driverId filter
    const legSql = String(mockQ.mock.calls[1][0]);
    const legParams = mockQ.mock.calls[1][1];
    expect(legSql).toContain('a.driver_id = ');
    expect(legParams).toContain('d-99');

    // leaves query should include driverId filter
    const leaveSql = String(mockQ.mock.calls[2][0]);
    const leaveParams = mockQ.mock.calls[2][1];
    expect(leaveSql).toContain('l.driver_id = ');
    expect(leaveParams).toContain('d-99');
  });

  it('returns empty drivers list when no drivers exist', async () => {
    mockQ.mockResolvedValueOnce([]);

    const result = await getDriverCalendar(TID, {
      startDate: '2026-12-01',
      endDate: '2026-12-05',
    });

    expect(result.drivers).toHaveLength(0);
  });
});

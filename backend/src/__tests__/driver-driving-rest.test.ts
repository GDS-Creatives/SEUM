import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const DRIVER_ID = 'd-1';
const USER_ID = 'u-1';

const { getDriverDrivingRestCompliance } = require('../services/tripLegService');

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('getDriverDrivingRestCompliance', () => {
  it('returns compliant when driving within limits', async () => {
    // settings queryOne
    mockQ1.mockResolvedValueOnce({ value: { maxDrivingHoursPerDay: 10, minRestHours: 8, breakWarningHours: 4.5 } });
    // driver exists
    mockQ1.mockResolvedValueOnce({ id: DRIVER_ID, name: 'Driver One' });
    // legs: two legs, 4h each, with 10h rest between
    mockQ.mockResolvedValueOnce([
      {
        leg_id: 'leg-1', leg_code: 'TR-1-L1', leg_date: '2026-12-01',
        departure_time: '08:00', arrival_time: '12:00',
        origin: 'Jeddah', destination: 'Makkah', status: 'scheduled',
        trip_number: 'TR-2026-0033', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
      {
        leg_id: 'leg-2', leg_code: 'TR-1-L2', leg_date: '2026-12-01',
        departure_time: '20:00', arrival_time: '23:00',
        origin: 'Makkah', destination: 'Jeddah', status: 'scheduled',
        trip_number: 'TR-2026-0033', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
    ]);

    const result = await getDriverDrivingRestCompliance(TID, DRIVER_ID, '2026-12-01');

    expect(result.driver.name).toBe('Driver One');
    expect(result.totalDrivingHours).toBe(7);
    expect(result.compliant).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('flags driving hours exceeded', async () => {
    mockQ1.mockResolvedValueOnce({ value: { maxDrivingHoursPerDay: 10, minRestHours: 8, breakWarningHours: 4.5 } });
    mockQ1.mockResolvedValueOnce({ id: DRIVER_ID, name: 'Driver One' });
    // 3 legs of 5h each = 15h > 10h limit
    mockQ.mockResolvedValueOnce([
      {
        leg_id: 'leg-1', leg_code: 'TR-1-L1', leg_date: '2026-12-01',
        departure_time: '06:00', arrival_time: '11:00',
        origin: 'Jeddah', destination: 'Makkah', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
      {
        leg_id: 'leg-2', leg_code: 'TR-1-L2', leg_date: '2026-12-01',
        departure_time: '13:00', arrival_time: '18:00',
        origin: 'Makkah', destination: 'Riyadh', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
      {
        leg_id: 'leg-3', leg_code: 'TR-1-L3', leg_date: '2026-12-01',
        departure_time: '18:00', arrival_time: '23:00',
        origin: 'Riyadh', destination: 'Dammam', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
    ]);

    const result = await getDriverDrivingRestCompliance(TID, DRIVER_ID, '2026-12-01');

    expect(result.totalDrivingHours).toBe(15);
    expect(result.compliant).toBe(false);
    const drivingViolation = result.violations.find((v: any) => v.type === 'driving_hours_exceeded');
    expect(drivingViolation).toBeDefined();
    expect(drivingViolation?.severity).toBe('error');
  });

  it('flags rest below minimum', async () => {
    mockQ1.mockResolvedValueOnce({ value: { maxDrivingHoursPerDay: 10, minRestHours: 8, breakWarningHours: 4.5 } });
    mockQ1.mockResolvedValueOnce({ id: DRIVER_ID, name: 'Driver One' });
    // Two legs with only 2h rest between (8h minimum)
    mockQ.mockResolvedValueOnce([
      {
        leg_id: 'leg-1', leg_code: 'TR-1-L1', leg_date: '2026-12-01',
        departure_time: '08:00', arrival_time: '12:00',
        origin: 'Jeddah', destination: 'Makkah', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
      {
        leg_id: 'leg-2', leg_code: 'TR-1-L2', leg_date: '2026-12-01',
        departure_time: '14:00', arrival_time: '16:00',
        origin: 'Makkah', destination: 'Riyadh', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
    ]);

    const result = await getDriverDrivingRestCompliance(TID, DRIVER_ID, '2026-12-01');

    expect(result.compliant).toBe(false);
    const restViolation = result.violations.find((v: any) => v.type === 'rest_below_min');
    expect(restViolation).toBeDefined();
    expect(restViolation?.value).toBe(2); // 2 hours rest
  });

  it('flags continuous driving exceeding break warning', async () => {
    mockQ1.mockResolvedValueOnce({ value: { maxDrivingHoursPerDay: 10, minRestHours: 8, breakWarningHours: 4.5 } });
    mockQ1.mockResolvedValueOnce({ id: DRIVER_ID, name: 'Driver One' });
    // Single leg of 6h > 4.5h break warning
    mockQ.mockResolvedValueOnce([
      {
        leg_id: 'leg-1', leg_code: 'TR-1-L1', leg_date: '2026-12-01',
        departure_time: '08:00', arrival_time: '14:00',
        origin: 'Jeddah', destination: 'Makkah', status: 'scheduled',
        trip_number: 'TR-1', bus_id: 'b-1', bus_plate: 'ABC 123',
      },
    ]);

    const result = await getDriverDrivingRestCompliance(TID, DRIVER_ID, '2026-12-01');

    expect(result.compliant).toBe(true); // warning only, not error
    const contViolation = result.violations.find((v: any) => v.type === 'continuous_driving_exceeded');
    expect(contViolation).toBeDefined();
    expect(contViolation?.severity).toBe('warning');
  });

  it('returns 404 when driver does not exist', async () => {
    mockQ1.mockResolvedValueOnce({ value: { maxDrivingHoursPerDay: 10, minRestHours: 8, breakWarningHours: 4.5 } });
    mockQ1.mockResolvedValueOnce(null); // driver not found

    await expect(getDriverDrivingRestCompliance(TID, 'd-missing', '2026-12-01')).rejects.toMatchObject({ statusCode: 404 });
  });
});

import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { suggestVehicles } = require('../services/tripService');

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('suggestVehicles', () => {
  it('returns closest-fit vehicle when pax fits capacity', async () => {
    // settings queryOne
    mockQ1.mockResolvedValueOnce({ value: { seatCapacity: { Bus: 45, Coaster: 22 } } });
    // buses query
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Coaster', capacity_seated: 22, status: 'active' },
      { id: 'bus-2', plate_number: 'XYZ 789', make: 'Mercedes', model: 'Sprinter', vehicle_type: 'Bus', capacity_seated: 45, status: 'active' },
    ]);
    // conflicts query (empty - both available)
    mockQ.mockResolvedValueOnce([]);
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 20,
      legDate: '2026-12-01',
      departureTime: '10:00',
      arrivalTime: '12:00',
    });

    expect(result.pax).toBe(20);
    expect(result.suggestedVehicles).toHaveLength(2);
    // Closest fit first: Coaster (22 seats, surplus 2) before Bus (45 seats, surplus 25)
    expect(result.suggestedVehicles[0].plateNumber).toBe('ABC 123');
    expect(result.best?.plateNumber).toBe('ABC 123');
  });

  it('returns no vehicles when pax exceeds all capacities', async () => {
    mockQ1.mockResolvedValueOnce({ value: { seatCapacity: { Bus: 45 } } });
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 50,
      legDate: '2026-12-01',
    });

    expect(result.suggestedVehicles).toHaveLength(0);
    expect(result.best).toBeNull();
  });

  it('filters by vehicleType when specified', async () => {
    mockQ1.mockResolvedValueOnce({ value: { seatCapacity: { Bus: 45, Coaster: 22 } } });
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Coaster', capacity_seated: 22, status: 'active' },
    ]);
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 10,
      vehicleType: 'Coaster',
      legDate: '2026-12-01',
    });

    // The buses query should only request Coaster type
    const busSql = String(mockQ.mock.calls[0][0]);
    const busParams = mockQ.mock.calls[0][1];
    expect(busParams).toContain('Coaster');
    expect(result.suggestedVehicles).toHaveLength(1);
  });

  it('excludes buses with conflicting legs', async () => {
    mockQ1.mockResolvedValueOnce({ value: { seatCapacity: { Bus: 45 } } });
    // buses query returns one bus
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Hiace', vehicle_type: 'Bus', capacity_seated: 45, status: 'active' },
    ]);
    // conflicts query returns a conflicting leg
    mockQ.mockResolvedValueOnce([
      { id: 'leg-1', leg_code: 'TR-1-L1', departure_time: '09:00', arrival_time: '11:00' },
    ]);

    const result = await suggestVehicles(TID, {
      pax: 10,
      legDate: '2026-12-01',
      departureTime: '10:00',
      arrivalTime: '12:00',
    });

    expect(result.suggestedVehicles).toHaveLength(0);
  });

  it('excludes the specified leg from conflict check', async () => {
    mockQ1.mockResolvedValueOnce({ value: { seatCapacity: { Bus: 45 } } });
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Hiace', vehicle_type: 'Bus', capacity_seated: 45, status: 'active' },
    ]);
    // conflicts query returns empty (excludeLegId filter applied)
    mockQ.mockResolvedValueOnce([]);

    const result = await suggestVehicles(TID, {
      pax: 10,
      legDate: '2026-12-01',
      departureTime: '10:00',
      arrivalTime: '12:00',
      excludeLegId: 'leg-999',
    });

    expect(result.suggestedVehicles).toHaveLength(1);
  });
});

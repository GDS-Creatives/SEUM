import { query } from '../db';
import { suggestVehicles } from '../services/tripService';
import { suggestVehiclesQuerySchema } from '../validators/operations';

jest.mock('../db', () => ({ query: jest.fn() }));
const mockQ = query as jest.Mock;
const TID = 'tenant-1';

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

describe('suggestVehicles', () => {
  it('returns available buses with their actual fleet seats', async () => {
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 1234', make: 'Toyota', model: 'Coaster', vehicle_type: 'Coaster', capacity_seated: 29, status: 'active' },
    ]);

    const result = await suggestVehicles(TID, {
      pax: 30, vehicleType: 'Coaster', legDate: '2026-12-15', departureTime: '10:00', arrivalTime: '12:00',
    });

    expect(result.best).toMatchObject({ id: 'bus-1', vehicleType: 'Coaster', seats: 29, surplus: -1 });
    expect(result.suggestedVehicles).toHaveLength(1);
  });

  it('excludes buses with a conflicting leg', async () => {
    mockQ
      .mockResolvedValueOnce([
        { id: 'bus-1', plate_number: 'ABC 1234', make: 'Toyota', model: 'Coaster', vehicle_type: 'Coaster', capacity_seated: 29, status: 'active' },
      ])
      .mockResolvedValueOnce([{ id: 'leg-1', leg_code: 'TR-1-S1', departure_time: '09:00', arrival_time: '11:00' }]);

    const result = await suggestVehicles(TID, {
      pax: 30, vehicleType: 'Coaster', legDate: '2026-12-15', departureTime: '10:00', arrivalTime: '12:00',
    });

    expect(result.best).toBeNull();
    expect(result.suggestedVehicles).toHaveLength(0);
  });
});

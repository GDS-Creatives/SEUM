import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

jest.mock('../services/customerCommunicationService', () => ({
  sendTripDelayAlerts: () => Promise.resolve(undefined),
}));

import { assignDriver, getAvailableDrivers, driverConfirmTrip, getDriverSchedule, getDriverLegs } from '../services/tripService';

const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const DRIVER_ID = 'driver-1';

const mockQuery = query as any;
const mockQueryOne = queryOne as any;

beforeEach(() => { jest.resetAllMocks(); });

describe('assignDriver', () => {
  it('assigns driver to a scheduled trip', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: 'scheduled' }) // trip exists
      .mockResolvedValueOnce({ id: DRIVER_ID }) // driver exists
      .mockResolvedValueOnce(null) // tripForEmail (email lookup)
      .mockResolvedValueOnce(null) // notification pref lookup
      .mockResolvedValueOnce({ // getTripById result
        id: TRIP_ID, tenant_id: TID, route_id: 'r1', bus_id: 'b1',
        driver_id: DRIVER_ID, trip_type: 'regular', status: 'scheduled',
        driver_confirmation_status: 'pending',
        scheduled_date: '2026-07-20', scheduled_start_time: '08:00:00',
        route_name: 'Test Route', plate_number: 'ABC 123', driver_name: 'John',
        origin: 'A', destination: 'B',
      });
    mockQuery.mockResolvedValueOnce(undefined); // UPDATE
    mockQuery.mockResolvedValueOnce(undefined); // createNotification
    mockQuery.mockResolvedValueOnce([]); // stops
    mockQuery.mockResolvedValueOnce([]); // passengers
    mockQuery.mockResolvedValueOnce([]); // legs

    const result = await assignDriver(TID, TRIP_ID, DRIVER_ID);
    expect(result.driverId).toBe(DRIVER_ID);
    expect(result.driverConfirmationStatus).toBe('pending');
  });

  it('throws ConflictError for completed trip', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: 'completed' });
    await expect(assignDriver(TID, TRIP_ID, DRIVER_ID)).rejects.toThrow('Cannot assign');
  });

  it('throws NotFoundError when driver missing', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: 'scheduled' })
      .mockResolvedValueOnce(null);
    await expect(assignDriver(TID, TRIP_ID, 'bad')).rejects.toThrow('Driver not found');
  });
});

describe('getAvailableDrivers', () => {
  it('returns drivers not on another trip for the date', async () => {
    mockQuery.mockResolvedValueOnce([
      { id: DRIVER_ID, email: 'john@test.com', name: 'John', roles: ['driver'] },
    ]);
    const result = await getAvailableDrivers(TID, '2026-07-20');
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('John');
  });

  it('returns empty array when no drivers', async () => {
    mockQuery.mockResolvedValueOnce([]);
    const result = await getAvailableDrivers(TID);
    expect(result).toHaveLength(0);
  });
});

describe('driverConfirmTrip', () => {
  it('accepts a pending trip', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: 'scheduled', driver_id: DRIVER_ID, driver_confirmation_status: 'pending' })
      .mockResolvedValueOnce({ // getTripById
        id: TRIP_ID, tenant_id: TID, route_id: 'r1', bus_id: 'b1',
        driver_id: DRIVER_ID, trip_type: 'regular', status: 'scheduled',
        driver_confirmation_status: 'accepted',
        scheduled_date: '2026-07-20', scheduled_start_time: '08:00:00',
        route_name: 'Test Route', plate_number: 'ABC 123', driver_name: 'John',
        origin: 'A', destination: 'B',
      });
    mockQuery.mockResolvedValueOnce(undefined); // UPDATE
    mockQuery.mockResolvedValueOnce([]); // stops
    mockQuery.mockResolvedValueOnce([]); // passengers
    mockQuery.mockResolvedValueOnce([]); // legs

    const result = await driverConfirmTrip(TID, TRIP_ID, 'accepted');
    expect(result.driverConfirmationStatus).toBe('accepted');
  });

  it('rejects already accepted trip', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: 'scheduled', driver_id: DRIVER_ID, driver_confirmation_status: 'accepted' });
    await expect(driverConfirmTrip(TID, TRIP_ID, 'accepted')).rejects.toThrow('already accepted');
  });
});

describe('getDriverLegs (driver mobile)', () => {
  it('returns only the driver legs for today/tomorrow with pickup and group contact details', async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: 'leg-1', trip_id: TRIP_ID, leg_code: 'TR-1-S1', leg_date: '2026-12-16',
        departure_time: '08:00', arrival_time: '10:00', origin: 'Jeddah', destination: 'Makkah',
        status: 'scheduled', pax_planned: 45, pax_actual: null,
        flight_number: 'SV123', flight_airline: 'Saudia', landing_time: null,
        delay_reason: null, estimated_at: null,
        trip_number: 'TR-1', trip_title: 'Umrah group',
        group_leader: 'Ali Hassan', group_leader_no: '+966500000001',
        agent_phone: '+966500000002', pickup_point: 'Arrivals hall', bus_plate: 'ABC 123',
      },
    ]);

    const legs = await getDriverLegs(TID, DRIVER_ID);

    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({
      legId: 'leg-1', tripId: TRIP_ID, pickupPoint: 'Arrivals hall',
      groupLeader: 'Ali Hassan', groupLeaderNo: '+966500000001',
      agentPhone: '+966500000002', busPlate: 'ABC 123', paxPlanned: 45,
    });
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain('LEFT JOIN locations ol ON ol.id = tl.origin_location_id');
    expect(sql).toContain('LEFT JOIN customers c ON c.id = t.agent_id');
    expect(sql).toContain("tl.status NOT IN ('cancelled')");
    const params = mockQuery.mock.calls[0][1];
    expect(params[0]).toBe(DRIVER_ID);
    expect(params[1]).toBe(TID);
    expect(params[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params[3]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params[2] <= params[3]).toBe(true);
  });
});

describe('getDriverSchedule', () => {
  it('returns trips for a driver', async () => {
    mockQuery.mockResolvedValueOnce([
      { id: TRIP_ID, route_id: 'r1', bus_id: 'b1', driver_id: DRIVER_ID,
        trip_type: 'regular', status: 'scheduled',
        driver_confirmation_status: 'accepted',
        scheduled_date: '2026-07-20', scheduled_start_time: '08:00:00',
        route_name: 'Test Route', plate_number: 'ABC 123',
        origin: 'A', destination: 'B',
      },
    ]);
    const result = await getDriverSchedule(TID, DRIVER_ID, '2026-07-20', '2026-07-20');
    expect(result).toHaveLength(1);
    expect(result[0].routeName).toBe('Test Route');
    expect(result[0].driverConfirmationStatus).toBe('accepted');
  });
});

import { query, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(),
}));

jest.mock('../services/tripLegService', () => ({
  getLegById: jest.fn(async (_tenantId: string, legId: string) => ({
    id: legId,
    legCode: 'TR-001-L1',
    origin: 'Jeddah',
    destination: 'Makkah',
    departureTime: '08:00',
    passengerCount: 40,
    groupLeader: null,
    tripId: 'trip-1',
    assignments: [
      { busId: 'bus-1', driverId: 'drv-1', plateNumber: 'BUS-1', driverName: 'Ahmed' },
    ],
  })),
  getTravelTime: jest.fn(async () => 0),
  syncLegAssignmentStatus: jest.fn(async () => {}),
  syncTripRollup: jest.fn(async () => {}),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(async () => ({
    maxDrivingHoursPerDay: 10,
    minRestHours: 8,
    breakWarningHours: 4.5,
  })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => {}),
}));

jest.mock('../middleware/audit', () => ({
  createAuditLog: jest.fn(async () => {}),
}));

import { getDayPlan, approveDayPlan } from '../services/dispatchPlanService';
import { createAuditLog } from '../middleware/audit';
import { createNotification } from '../services/notificationService';
import { getLegById, syncLegAssignmentStatus, syncTripRollup } from '../services/tripLegService';

const mockQ = query as jest.Mock;
const mockTx = transaction as jest.Mock;
const mockAudit = createAuditLog as jest.Mock;
const mockNotify = createNotification as jest.Mock;
const mockGetLeg = getLegById as jest.Mock;
const mockSyncStatus = syncLegAssignmentStatus as jest.Mock;
const mockSyncRollup = syncTripRollup as jest.Mock;

const TID = 'tenant-1';
const DATE = '2099-01-15';

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  trip_id: 'trip-1',
  trip_number: 'TR-001',
  trip_title: 'Trip One',
  leg_no: 1,
  leg_code: 'TR-001-L1',
  leg_date: DATE,
  departure_time: '08:00:00',
  arrival_time: '10:00:00',
  origin: 'Jeddah',
  destination: 'Makkah',
  origin_location_id: null,
  destination_location_id: null,
  status: 'scheduled',
  required_vehicle_count: 1,
  leg_vehicle_type: 'Bus',
  trip_status: 'scheduled',
  trip_closing_status: null,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  passenger_count: 40,
  assignment_json: null,
  ...over,
});

const busRow = (over: Record<string, any> = {}) => ({
  id: 'bus-1',
  plate_number: 'BUS-1',
  vehicle_type: 'Bus',
  capacity_seated: 50,
  status: 'active',
  ...over,
});

const driverRow = (over: Record<string, any> = {}) => ({
  id: 'drv-1',
  name: 'Ahmed',
  driver_row_id: 'driver-row-1',
  license_expiry: null,
  medical_fitness_expiry: null,
  ...over,
});

interface QueryData {
  legs?: any[];
  buses?: any[];
  readiness?: any[];
  expiredDocs?: any[];
  maintenance?: any[];
  drivers?: any[];
  leaves?: any[];
  routes?: any[];
  history?: any[];
}

function mockQueries(data: QueryData = {}) {
  mockQ.mockImplementation(async (sql: string) => {
    if (sql.includes('bus_readiness')) return data.readiness || [];
    if (sql.includes('bus_documents')) return data.expiredDocs || [];
    if (sql.includes('maintenance_tasks')) return data.maintenance || [];
    if (sql.includes('FROM buses') && sql.includes('is_active = true')) return data.buses ?? [busRow()];
    if (sql.includes('JOIN user_roles')) return data.drivers ?? [driverRow()];
    if (sql.includes('driver_leaves')) return data.leaves || [];
    if (sql.includes('FROM routes')) return data.routes || [];
    if (sql.includes('tl.trip_id = ANY')) return data.history || [];
    if (sql.includes('FROM trip_legs tl')) return data.legs ?? [legRow()];
    return [];
  });
}

let clientQuery: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  clientQuery = jest.fn(async () => ({ rows: [] }));
  mockTx.mockImplementation(async (fn: any) => fn({ query: clientQuery, queryOne: jest.fn() }));
  mockGetLeg.mockImplementation(async (_tenantId: string, legId: string) => ({
    id: legId,
    legCode: 'TR-001-L1',
    origin: 'Jeddah',
    destination: 'Makkah',
    departureTime: '08:00',
    passengerCount: 40,
    groupLeader: null,
    tripId: 'trip-1',
    assignments: [
      { busId: 'bus-1', driverId: 'drv-1', plateNumber: 'BUS-1', driverName: 'Ahmed' },
    ],
  }));
  mockQueries();
});

describe('dispatchPlanService', () => {
  describe('getDayPlan', () => {
    it('loads the day context and returns an optimised proposal with options', async () => {
      mockQueries({
        buses: [
          busRow(),
          busRow({ id: 'bus-2', plate_number: 'BUS-2', status: 'maintenance' }),
        ],
        drivers: [
          driverRow(),
          driverRow({ id: 'drv-2', name: 'Bilal', driver_row_id: 'driver-row-2' }),
        ],
        leaves: [{ driver_id: 'driver-row-2', leave_type: 'annual', start_date: DATE, end_date: DATE }],
      });

      const result = await getDayPlan(TID, DATE);

      expect(result.date).toBe(DATE);
      expect(result.plan.legs).toHaveLength(1);
      expect(result.plan.legs[0].slots[0]).toEqual(expect.objectContaining({
        busId: 'bus-1',
        driverId: 'drv-1',
        plateNumber: 'BUS-1',
        driverName: 'Ahmed',
      }));
      expect(result.options.buses).toEqual([
        expect.objectContaining({ id: 'bus-1', blocked: false }),
        expect.objectContaining({ id: 'bus-2', blocked: true, blockedReason: 'in maintenance' }),
      ]);
      expect(result.options.drivers).toEqual([
        expect.objectContaining({ id: 'drv-1', blocked: false }),
        expect.objectContaining({ id: 'drv-2', blocked: true, blockedReason: 'on approved annual leave' }),
      ]);
    });

    it('blocks buses from readiness, maintenance tasks and expired documents', async () => {
      mockQueries({
        buses: [
          busRow({ id: 'bus-1' }),
          busRow({ id: 'bus-2', plate_number: 'BUS-2' }),
          busRow({ id: 'bus-3', plate_number: 'BUS-3' }),
        ],
        readiness: [{ bus_id: 'bus-1', readiness_status: 'out_of_service' }],
        expiredDocs: [{ bus_id: 'bus-2' }],
        maintenance: [{ bus_id: 'bus-3' }],
        drivers: [driverRow()],
      });
      const result = await getDayPlan(TID, DATE);
      expect(result.options.buses.map((bus: any) => [bus.id, bus.blockedReason])).toEqual([
        ['bus-1', 'out of service'],
        ['bus-2', 'documents expired'],
        ['bus-3', 'in maintenance'],
      ]);
      expect(result.plan.unassigned[0].code).toBe('no_bus');
    });

    it('blocks a driver with an expired licence', async () => {
      mockQueries({
        drivers: [driverRow({ license_expiry: '2020-01-01' })],
      });
      const result = await getDayPlan(TID, DATE);
      expect(result.options.drivers[0]).toEqual(expect.objectContaining({
        blocked: true,
        blockedReason: 'license expired on 2020-01-01',
      }));
      expect(result.plan.unassigned[0].code).toBe('no_driver');
    });

    it('blocks a driver with an expired medical fitness certificate', async () => {
      mockQueries({
        drivers: [driverRow({ medical_fitness_expiry: '2025-12-31' })],
      });
      const result = await getDayPlan(TID, DATE);
      expect(result.options.drivers[0]).toEqual(expect.objectContaining({
        blocked: true,
        blockedReason: 'medical fitness expired on 2025-12-31',
      }));
      expect(result.plan.unassigned[0].code).toBe('no_driver');
    });

    it('prefers the same bus + driver pair already used on the trip on another date', async () => {
      mockQueries({
        legs: [legRow({ passenger_count: 40, required_vehicle_count: 1, assignment_json: null })],
        buses: [
          busRow({ id: 'bus-1', plate_number: 'BUS-1' }),
          busRow({ id: 'bus-2', plate_number: 'BUS-2' }),
        ],
        drivers: [
          driverRow({ id: 'drv-1', name: 'Ahmed' }),
          driverRow({ id: 'drv-2', name: 'Bilal' }),
        ],
        history: [
          { trip_id: 'trip-1', leg_date: '2099-01-14', bus_id: 'bus-2', driver_id: 'drv-2' },
        ],
      });
      const result = await getDayPlan(TID, DATE);
      expect(result.plan.legs).toHaveLength(1);
      expect(result.plan.legs[0].slots[0]).toEqual(expect.objectContaining({
        busId: 'bus-2',
        driverId: 'drv-2',
      }));
    });

    it('proposes a partial plan with the real shortage when only one driver is free (B23)', async () => {
      mockQueries({
        legs: [legRow({ required_vehicle_count: 2, passenger_count: 40 })],
        buses: [busRow(), busRow({ id: 'bus-2', plate_number: 'BUS-2' })],
        drivers: [driverRow()],
      });
      const result = await getDayPlan(TID, DATE);
      expect(result.plan.legs).toHaveLength(1);
      expect(result.plan.legs[0].slots).toHaveLength(1);
      expect(result.plan.legs[0].shortage).toEqual(expect.objectContaining({
        missingVehicles: 1,
        code: 'short_driver',
        availableDrivers: 1,
        availableBuses: 2,
      }));
      expect(result.plan.unassigned).toHaveLength(0);
    });

    it('rejects a past date before loading anything', async () => {
      await expect(getDayPlan(TID, '2020-01-01')).rejects.toMatchObject({
        statusCode: 422,
        message: 'Validation failed',
      });
      expect(mockQ).not.toHaveBeenCalled();
    });

    it('rejects a malformed date', async () => {
      await expect(getDayPlan(TID, '15-01-2099')).rejects.toMatchObject({ statusCode: 422 });
    });
  });

  describe('approveDayPlan', () => {
    it('validates, inserts proposed slots, syncs legs, audits and notifies drivers', async () => {
      const result = await approveDayPlan(
        TID,
        DATE,
        [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }],
        { userId: 'user-dispatcher', roles: ['dispatcher'] },
      );

      expect(result).toEqual(expect.objectContaining({
        date: DATE,
        approvedLegs: 1,
        assignedSlots: 1,
      }));
      expect(mockTx).toHaveBeenCalledTimes(1);
      expect(clientQuery).toHaveBeenCalledTimes(1);
      const [sql, values] = clientQuery.mock.calls[0];
      expect(sql).toContain('INSERT INTO trip_leg_assignments');
      expect(values).toEqual(expect.arrayContaining([
        TID,
        'leg-1',
        'bus-1',
        'drv-1',
        50,
        'user-dispatcher',
      ]));
      expect(mockSyncRollup).toHaveBeenCalledWith(TID, 'trip-1');
      expect(mockSyncStatus).toHaveBeenCalledWith(TID, 'leg-1', { userId: 'user-dispatcher', roles: ['dispatcher'] });
      expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: TID,
        actorId: 'user-dispatcher',
        action: 'dispatch.plan_approved',
        resource: 'trip_leg',
        resourceId: 'leg-1',
      }));
      expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: TID,
        userId: 'drv-1',
        type: 'trip_assigned',
      }));
    });

    it('rejects the whole approval when a hard rule is broken', async () => {
      mockQueries({
        buses: [busRow({ status: 'out_of_service' })],
      });

      await expect(approveDayPlan(
        TID,
        DATE,
        [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }],
        { userId: 'user-dispatcher', roles: [] },
      )).rejects.toMatchObject({
        statusCode: 409,
        message: 'The plan no longer satisfies the dispatch rules',
      });
      expect(mockTx).not.toHaveBeenCalled();
      expect(mockAudit).not.toHaveBeenCalled();
    });

    it('approves a partial plan when the seats still cover the passengers (B23)', async () => {
      mockQueries({
        legs: [legRow({ required_vehicle_count: 2, passenger_count: 40 })],
        drivers: [driverRow()],
      });
      const result = await approveDayPlan(
        TID,
        DATE,
        [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }],
        { userId: 'user-dispatcher', roles: [] },
      );
      expect(result).toEqual(expect.objectContaining({ assignedSlots: 1, approvedLegs: 1 }));
      expect(mockTx).toHaveBeenCalledTimes(1);
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('rejects an empty submission', async () => {
      await expect(approveDayPlan(TID, DATE, [], { userId: 'user-dispatcher', roles: [] }))
        .rejects.toMatchObject({ statusCode: 422 });
      expect(mockTx).not.toHaveBeenCalled();
    });

    it('rejects approval for a past date', async () => {
      await expect(approveDayPlan(
        TID,
        '2020-01-01',
        [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }],
        { userId: 'user-dispatcher', roles: [] },
      )).rejects.toMatchObject({ statusCode: 422 });
      expect(mockQ).not.toHaveBeenCalled();
    });
  });
});

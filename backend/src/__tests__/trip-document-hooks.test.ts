/**
 * D23 Phase 2A — trip-level document hooks.
 *
 * updateTrip(): after the trip save commits, every leg whose date/departure
 * moved (applyTripLegs `changes`) triggers notifyLegEvent(..., 'time_changed').
 * cancelTrip(): every open leg of the cancelled trip triggers
 * notifyLegEvent(..., 'leg_cancelled'). Messaging failures are swallowed so
 * trip saves/cancellations never fail because of messages.
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockRecalcTripAutoLegs = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));
jest.mock('../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../services/legMessageService', () => ({ notifyLegEvent: jest.fn() }));
jest.mock('../services/tripLegService', () => ({
  progressFromCounts: jest.fn(() => ({ completionPercent: 0, completionLabel: '', assignmentPercent: 0, assignmentLabel: '' })),
  syncTripRollup: jest.fn().mockResolvedValue(undefined),
  syncTripScheduleFromEarliestLeg: jest.fn().mockResolvedValue(undefined),
  findScheduleConflictsForLegChanges: jest.fn().mockResolvedValue([]),
}));
jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn().mockResolvedValue(true),
  emailChannelEnabled: jest.fn().mockResolvedValue(false),
}));
jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return { ...actual, getTripSettings: jest.fn() };
});
jest.mock('../services/customerCommunicationService', () => ({
  sendTripDelayAlerts: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/invoiceService', () => ({
  createInvoice: jest.fn(),
  generateInvoicePdf: jest.fn(),
}));
jest.mock('../services/fleetService', () => ({ checkBusReadiness: jest.fn() }));
jest.mock('../services/tripSaveCheckService', () => ({ assertTripCanBeConfirmed: jest.fn() }));
jest.mock('../middleware/audit', () => ({ createAuditLog: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/tripAutoLegService', () => {
  const actual = jest.requireActual('../services/tripAutoLegService');
  return { ...actual, recalcTripAutoLegs: (...args: any[]) => mockRecalcTripAutoLegs(...args) };
});

export {};

const { updateTrip, cancelTrip } = require('../services/tripService');
const mockNotifyLegEvent = require('../services/legMessageService').notifyLegEvent as jest.Mock;
const mockGetTripSettings = require('../services/companySettingsService').getTripSettings as jest.Mock;
const mockLoggerWarn = require('../utils/logger').logger.warn as jest.Mock;

const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const ACTOR = { userId: 'actor-1', roles: ['operations_manager'] };

const existingTrip = {
  id: TRIP_ID,
  status: 'scheduled',
  closing_status: 'open',
  vehicle_type: 'Bus',
  flights: [],
  hotels: [],
  updated_at: '2026-12-01T00:00:00.000Z',
  updated_by: null,
  program_status: 'confirmed',
};

const parentTrip = { trip_number: 'TR-1', no_of_pax: 20, vehicle_type: 'Bus' };

function makeTripRow(overrides: Record<string, any> = {}) {
  return {
    id: TRIP_ID,
    tenant_id: TID,
    route_id: null,
    bus_id: null,
    driver_id: null,
    trip_type: 'regular',
    trip_number: 'TR-1',
    scheduled_date: '2026-12-20',
    scheduled_start_time: '08:00:00',
    scheduled_end_time: null,
    actual_start_time: null,
    actual_end_time: null,
    status: 'scheduled',
    delay_minutes: null,
    delay_reason: null,
    notes: null,
    rejection_reason: null,
    driver_confirmation_status: 'pending',
    created_by: 'user-1',
    approved_by: null,
    trip_title: 'Test Trip',
    vehicle_type: 'Bus',
    vehicle_count: 1,
    group_leader: null,
    group_leader_no: null,
    nationality: null,
    agent: null,
    group_no: null,
    no_of_pax: 20,
    selling_price: null,
    unpriced: true,
    closing_status: 'open',
    nusuk_info: null,
    groups: [],
    flights: [],
    hotels: [],
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    deleted_at: null,
    route_name: null,
    origin: 'Jeddah',
    destination: 'Makkah',
    plate_number: null,
    driver_name: null,
    agent_id: null,
    agent_name: null,
    agent_company_name: null,
    agent_phone: null,
    agent_email: null,
    ...overrides,
  };
}

function makeExistingLegs() {
  return [
    {
      id: 'leg-1',
      leg_no: 1,
      leg_code: 'TR-1-S1',
      src_id: null,
      auto_key: null,
      auto_sig: null,
      origin: 'Jeddah',
      destination: 'Makkah',
      leg_date: '2026-12-20',
      departure_time: '08:00:00',
      arrival_time: '10:00:00',
      route_type: 'transfer',
      status: 'scheduled',
      assignment_count: 1,
    },
    {
      id: 'leg-2',
      leg_no: 2,
      leg_code: 'TR-1-S2',
      src_id: null,
      auto_key: null,
      auto_sig: null,
      origin: 'Makkah',
      destination: 'Madinah',
      leg_date: '2026-12-21',
      departure_time: '09:00:00',
      arrival_time: '12:00:00',
      route_type: 'transfer',
      status: 'scheduled',
      assignment_count: 0,
    },
  ];
}

function routeUpdateTripDb(existingLegs: any[], tripRow: any = makeTripRow()) {
  mockQuery.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.includes('AS assignment_count') && s.includes('FROM trip_legs tl')) return existingLegs;
    return [];
  });
  mockQueryOne.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.includes('updated_by, program_status FROM trips')) return existingTrip;
    if (s.includes('SELECT trip_number, no_of_pax, vehicle_type FROM trips')) return parentTrip;
    if (s.includes('FROM trips t')) return tripRow;
    return null;
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockQueryOne.mockReset();
  mockNotifyLegEvent.mockReset();
  mockRecalcTripAutoLegs.mockReset();
  mockGetTripSettings.mockReset();
  mockLoggerWarn.mockReset();
  mockNotifyLegEvent.mockResolvedValue({
    eventKey: 'evt',
    documents: { workOrderVersion: 2, confirmationVersion: 2 },
    sent: [],
    skipped: 0,
    failed: 0,
  });
  mockGetTripSettings.mockResolvedValue({ timezone: 'Asia/Riyadh', vatRate: 15, priceIncludesVat: false });
});

describe('updateTrip D23 document hooks', () => {
  it('notifies time_changed once per leg whose departure time changed, after the trip write', async () => {
    const existingLegs = makeExistingLegs();
    routeUpdateTripDb(existingLegs);

    const result = await updateTrip(
      TID,
      TRIP_ID,
      {
        legs: [
          {
            id: 'leg-1',
            origin: 'Jeddah',
            destination: 'Makkah',
            legDate: '2026-12-20',
            departureTime: '09:30',
            arrivalTime: '11:30',
            routeType: 'transfer',
            status: 'scheduled',
          },
          {
            id: 'leg-2',
            origin: 'Makkah',
            destination: 'Madinah',
            legDate: '2026-12-21',
            departureTime: '09:00',
            arrivalTime: '12:00',
            routeType: 'transfer',
            status: 'scheduled',
          },
          {
            id: 'leg-new',
            origin: 'Madinah',
            destination: 'Jeddah',
            legDate: '2026-12-22',
            departureTime: '07:00',
            arrivalTime: '10:00',
            routeType: 'transfer',
            status: 'scheduled',
          },
        ],
        confirmLegTimeChanges: true,
      } as any,
      ACTOR,
    );

    expect(result.id).toBe(TRIP_ID);
    // Only leg-1 moved; the unchanged leg and the new leg are not messaged.
    expect(mockNotifyLegEvent).toHaveBeenCalledTimes(1);
    expect(mockNotifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-1',
      eventType: 'time_changed',
      actorId: 'actor-1',
    });

    // The trip row UPDATE was committed before the message hook ran.
    const tripUpdateIdx = mockQuery.mock.calls.findIndex(([sql]) =>
      String(sql).includes('UPDATE trips SET updated_by'),
    );
    expect(tripUpdateIdx).toBeGreaterThanOrEqual(0);
    expect(mockNotifyLegEvent.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockQuery.mock.invocationCallOrder[tripUpdateIdx],
    );
  });

  it('notifies time_changed for legs recalculated from changed flights', async () => {
    const existingLegs = makeExistingLegs();
    routeUpdateTripDb(existingLegs);
    mockRecalcTripAutoLegs.mockResolvedValue([
      {
        id: 'leg-1',
        origin: 'Jeddah',
        destination: 'Makkah',
        legDate: '2026-12-20',
        departureTime: '15:00',
        arrivalTime: '17:00',
        routeType: 'arrival',
        source: 'auto',
        status: 'scheduled',
      },
    ]);

    await updateTrip(
      TID,
      TRIP_ID,
      {
        flights: [
          {
            _key: 'fl-1',
            flightNo: 'SV100',
            airline: 'Saudia',
            from: 'Cairo',
            to: 'Jeddah',
            date: '2026-12-20',
            time: '13:30',
            flightType: 'arrival',
          },
        ],
        confirmLegTimeChanges: true,
      } as any,
      ACTOR,
    );

    expect(mockRecalcTripAutoLegs).toHaveBeenCalledTimes(1);
    expect(mockNotifyLegEvent).toHaveBeenCalledTimes(1);
    expect(mockNotifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-1',
      eventType: 'time_changed',
      actorId: 'actor-1',
    });
  });

  it('does not notify when no leg schedule changed', async () => {
    routeUpdateTripDb(makeExistingLegs());

    const result = await updateTrip(TID, TRIP_ID, { notes: 'Updated notes' } as any, ACTOR);

    expect(result.id).toBe(TRIP_ID);
    expect(mockNotifyLegEvent).not.toHaveBeenCalled();
  });

  it('B32: syncs trips.scheduled_date/scheduled_start_time from the earliest leg after apply', async () => {
    routeUpdateTripDb(makeExistingLegs());

    await updateTrip(
      TID,
      TRIP_ID,
      {
        legs: [
          {
            id: 'leg-1',
            origin: 'Jeddah',
            destination: 'Makkah',
            legDate: '2026-12-20',
            departureTime: '11:00',
            arrivalTime: '13:00',
            routeType: 'transfer',
            status: 'scheduled',
          },
          {
            id: 'leg-2',
            origin: 'Makkah',
            destination: 'Madinah',
            legDate: '2026-12-21',
            departureTime: '09:00',
            arrivalTime: '12:00',
            routeType: 'transfer',
            status: 'scheduled',
          },
        ],
        confirmLegTimeChanges: true,
      } as any,
      ACTOR,
    );

    const scheduleSync = mockQuery.mock.calls.find(
      ([sql]) => String(sql).includes('UPDATE trips t') && String(sql).includes('scheduled_start_time'),
    );
    expect(scheduleSync).toBeDefined();
    expect(String(scheduleSync![0])).toContain('ORDER BY l.leg_date ASC');
    expect(scheduleSync![1]).toEqual([TRIP_ID, TID]);
  });

  it('B37: resolves promptly while notifyLegEvent is still pending and calls it detached', async () => {
    routeUpdateTripDb(makeExistingLegs());
    mockNotifyLegEvent.mockImplementationOnce(() => new Promise(() => {}));

    const result = await Promise.race([
      updateTrip(
        TID,
        TRIP_ID,
        {
          legs: [
            {
              id: 'leg-1',
              origin: 'Jeddah',
              destination: 'Makkah',
              legDate: '2026-12-20',
              departureTime: '09:30',
              arrivalTime: '11:30',
              routeType: 'transfer',
              status: 'scheduled',
            },
            {
              id: 'leg-2',
              origin: 'Makkah',
              destination: 'Madinah',
              legDate: '2026-12-21',
              departureTime: '09:00',
              arrivalTime: '12:00',
              routeType: 'transfer',
              status: 'scheduled',
            },
          ],
          confirmLegTimeChanges: true,
        } as any,
        ACTOR,
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error('updateTrip hung on messaging')), 500)),
    ]);

    expect((result as any).id).toBe(TRIP_ID);
    expect(mockNotifyLegEvent).toHaveBeenCalledTimes(1);
  });

  it('still saves the trip when notifyLegEvent throws', async () => {
    routeUpdateTripDb(makeExistingLegs());
    mockNotifyLegEvent.mockRejectedValueOnce(new Error('messaging down'));

    const result = await updateTrip(
      TID,
      TRIP_ID,
      {
        legs: [
          {
            id: 'leg-1',
            origin: 'Jeddah',
            destination: 'Makkah',
            legDate: '2026-12-20',
            departureTime: '10:45',
            arrivalTime: '12:45',
            routeType: 'transfer',
            status: 'scheduled',
          },
        ],
        confirmLegTimeChanges: true,
      } as any,
      ACTOR,
    );

    expect(result.id).toBe(TRIP_ID);
    expect(mockNotifyLegEvent).toHaveBeenCalledTimes(1);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-1' }),
      'Failed to send leg time-changed message',
    );
  });
});

describe('cancelTrip D23 document hooks', () => {
  function makeLegRow(id: string, legNo: number, status: string) {
    return {
      id,
      tenant_id: TID,
      trip_id: TRIP_ID,
      leg_no: legNo,
      leg_code: `TR-1-S${legNo}`,
      origin: 'Jeddah',
      destination: 'Makkah',
      leg_date: '2026-12-20',
      departure_time: '08:00:00',
      arrival_time: '10:00:00',
      overnight_flag: false,
      route_type: 'transfer',
      leg_type: null,
      notes: null,
      status,
      required_vehicle_count: 1,
      vehicle_type: 'Bus',
      source: 'manual',
      src_id: null,
      auto_key: null,
      auto_sig: null,
      started_at: null,
      completed_at: null,
      pickup_at: null,
      pax_planned: 20,
      pax_actual: null,
      delay_reason: null,
      pre_delay_status: null,
      estimated_at: null,
      at_pickup_at: null,
      picked_up_at: null,
      cancel_reason: null,
      flight_number: null,
      flight_airline: null,
      landing_time: null,
      assignment_json: [],
      trip_number: 'TR-1',
      trip_title: 'Test Trip',
      trip_status: 'cancelled',
      trip_closing_status: 'open',
      no_of_pax: 20,
      group_leader: null,
      group_leader_no: null,
      agent_id: null,
      agent_name: null,
      trip_vehicle_type: 'Bus',
      trip_vehicle_count: 1,
      trip_vehicles_required: 1,
      route_name: null,
      passenger_count: 20,
      assigned_bus_count: 0,
      assigned_capacity: 0,
    };
  }

  function routeCancelDb(legRows: any[]) {
    mockQuery.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('agg.assignment_json')) return legRows;
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT id, status, closing_status FROM trips')) {
        return { id: TRIP_ID, status: 'scheduled', closing_status: 'open' };
      }
      if (s.includes('FROM trips t')) {
        return makeTripRow({ status: 'cancelled', rejection_reason: 'No driver' });
      }
      return null;
    });
  }

  it('notifies leg_cancelled for every open leg of the cancelled trip', async () => {
    routeCancelDb([
      makeLegRow('leg-open-1', 1, 'scheduled'),
      makeLegRow('leg-open-2', 2, 'assigned'),
      makeLegRow('leg-done', 3, 'completed'),
      makeLegRow('leg-cancelled', 4, 'cancelled'),
    ]);

    const result = await cancelTrip(
      TID,
      TRIP_ID,
      { rejectionReason: 'No driver' },
      { userId: 'actor-9' },
    );

    expect(result.status).toBe('cancelled');
    expect(mockNotifyLegEvent).toHaveBeenCalledTimes(2);
    expect(mockNotifyLegEvent).toHaveBeenNthCalledWith(1, TID, {
      legId: 'leg-open-1',
      eventType: 'leg_cancelled',
      actorId: 'actor-9',
    });
    expect(mockNotifyLegEvent).toHaveBeenNthCalledWith(2, TID, {
      legId: 'leg-open-2',
      eventType: 'leg_cancelled',
      actorId: 'actor-9',
    });

    // Cancellation is committed before the messages are sent.
    const cancelIdx = mockQuery.mock.calls.findIndex(([sql]) =>
      String(sql).includes("SET status = 'cancelled'"),
    );
    expect(cancelIdx).toBeGreaterThanOrEqual(0);
    expect(mockNotifyLegEvent.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockQuery.mock.invocationCallOrder[cancelIdx],
    );
  });

  it('passes actorId null when no actor is supplied', async () => {
    routeCancelDb([makeLegRow('leg-open-1', 1, 'scheduled')]);

    await cancelTrip(TID, TRIP_ID, { rejectionReason: 'No driver' });

    expect(mockNotifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-open-1',
      eventType: 'leg_cancelled',
      actorId: null,
    });
  });

  it('still cancels the trip when notifyLegEvent throws', async () => {
    routeCancelDb([makeLegRow('leg-open-1', 1, 'scheduled')]);
    mockNotifyLegEvent.mockRejectedValueOnce(new Error('messaging down'));

    const result = await cancelTrip(TID, TRIP_ID, { rejectionReason: 'No driver' });

    expect(result.status).toBe('cancelled');
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-open-1' }),
      'Failed to send leg cancelled message',
    );
  });
});

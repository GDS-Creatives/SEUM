/**
 * D5 — flight time changes recalculate leg pickups and alert drivers.
 *
 * Covers the manual dispatch path (`PATCH /operations/trip-legs/:id/flight`)
 * and the trip-edit path (`updateTrip` recalculating auto legs on the server).
 */

import { query, queryOne } from '../db';

const mockQuery = query as jest.Mock;
const mockQueryOne = queryOne as jest.Mock;

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn().mockResolvedValue(true),
  emailChannelEnabled: jest.fn().mockResolvedValue(false),
}));

jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return { ...actual, getTripSettings: jest.fn() };
});

jest.mock('../services/locationTravelTimeService', () => ({
  lookupTravelTime: jest.fn(),
  estimateTravelMinutes: jest.fn(),
}));

jest.mock('../services/customerCommunicationService', () => ({
  sendTripDelayAlerts: jest.fn().mockResolvedValue(undefined),
}));

import { updateLegFlight } from '../services/tripLegService';
import { updateTrip } from '../services/tripService';
import { DEFAULT_TRIP_SETTINGS } from '../services/companySettingsService';
import { createNotification } from '../services/notificationService';
import { lookupTravelTime } from '../services/locationTravelTimeService';
import { updateLegFlightSchema } from '../validators/operations';
import { scheduleIntervalsOverlap } from '../utils/time';

const mockGetTripSettings = require('../services/companySettingsService').getTripSettings as jest.Mock;
const mockNotify = createNotification as jest.Mock;
const mockLookup = lookupTravelTime as jest.Mock;

const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };

function settings(overrides: Record<string, any> = {}) {
  return {
    ...DEFAULT_TRIP_SETTINGS,
    timezone: 'Asia/Riyadh',
    exitBufferMin: { JED: 60, MED: 60, default: 30 },
    departureBufferMin: { international: 180, domestic: 90 },
    ...overrides,
  };
}

function legRow(overrides: Record<string, any> = {}) {
  return {
    id: 'leg-1',
    tenant_id: TID,
    trip_id: TRIP_ID,
    leg_no: 1,
    leg_code: 'TR-2026-0001-S1',
    origin: 'Jeddah',
    destination: 'Makkah Hotel',
    leg_date: '2026-12-20',
    departure_time: '11:00:00',
    arrival_time: null,
    overnight_flag: false,
    route_type: 'arrival',
    leg_type: 'arrival',
    notes: null,
    status: 'scheduled',
    required_vehicle_count: 1,
    vehicle_type: null,
    trip_vehicle_type: 'Bus',
    source: 'auto',
    src_id: 'flight:fl-1',
    auto_key: 'flight|arrival|SV100|2026-12-20|Cairo|Jeddah',
    auto_sig: 'leg|Jeddah|Makkah Hotel|2026-12-20',
    started_at: null,
    completed_at: null,
    pickup_at: '2026-12-20T08:00:00.000Z',
    pax_planned: 30,
    pax_actual: null,
    delay_reason: null,
    pre_delay_status: null,
    estimated_at: null,
    at_pickup_at: null,
    picked_up_at: null,
    cancel_reason: null,
    origin_location_id: null,
    destination_location_id: null,
    flight_number: 'SV100',
    flight_airline: 'Saudia',
    landing_time: '2026-12-20T07:00:00.000Z',
    trip_number: 'TR-2026-0001',
    trip_title: 'Umrah Group',
    trip_status: 'scheduled',
    trip_closing_status: 'open',
    agent_id: null,
    agent_name: null,
    no_of_pax: 30,
    group_leader: null,
    group_leader_no: null,
    trip_vehicle_count: 1,
    trip_vehicles_required: 1,
    route_name: null,
    passenger_count: 30,
    assigned_bus_count: 0,
    assigned_capacity: 0,
    assignment_json: [],
    ...overrides,
  };
}

interface SetupOptions {
  trip?: { flights: any; hotels: any };
  locationCode?: string | null;
  settings?: Record<string, any>;
}

/** Route mocked SQL to the row each query expects. */
function setupLeg(leg: any, options: SetupOptions = {}) {
  const tripData = options.trip ?? {
    flights: [{
      _key: 'fl-1', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '10:00', flightType: 'arrival',
    }],
    hotels: [],
  };
  mockGetTripSettings.mockResolvedValue(options.settings ?? settings());
  mockQuery.mockResolvedValue([]);
  mockQueryOne.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text.includes('FROM trip_legs tl')) return leg;
    if (text.includes('SELECT flights, hotels FROM trips')) return tripData;
    if (text.includes('SELECT code FROM locations WHERE id = $1')) {
      return options.locationCode ? { code: options.locationCode } : null;
    }
    if (text.includes('COUNT(*)::int AS total') && text.includes('FROM trip_legs')) {
      return { total: 1, completed: 0, cancelled: 0, active: 0 };
    }
    return null;
  });
}

function callsMatching(pattern: RegExp) {
  return mockQuery.mock.calls.filter(([sql]) => pattern.test(String(sql)));
}

function legUpdateCalls() {
  return mockQuery.mock.calls.filter(([sql]) => /UPDATE\s+trip_legs\s+SET/i.test(String(sql)));
}

function auditCall() {
  return mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
}

const CONFLICT_SQL = 'SELECT DISTINCT tl.id AS leg_id';

function conflictLegRow(overrides: Record<string, any> = {}) {
  return {
    leg_id: 'leg-other',
    leg_code: 'TR-2-S1',
    trip_id: 'trip-2',
    trip_number: 'TR-2026-0002',
    leg_date: '2026-12-20',
    departure_time: '11:15:00',
    arrival_time: '13:00:00',
    origin: 'Jeddah',
    destination: 'Makkah',
    bus_id: 'bus-1',
    plate_number: 'ABC-123',
    driver_id: 'driver-1',
    driver_name: 'Ahmed Ali',
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockNotify.mockResolvedValue(true);
  mockGetTripSettings.mockResolvedValue(settings());
});

describe('updateLegFlight — arrival leg', () => {
  it('adds configured exit buffer and shifts pickup by +30 min when landing is +30 min', async () => {
    setupLeg(legRow({
      assignment_json: [
        { driverId: 'driver-1' },
        { driverId: 'driver-1' },
        { driverId: 'driver-2' },
      ],
    }));

    await updateLegFlight(
      TID,
      'leg-1',
      { landingTime: '2026-12-20T10:30:00' },
      ACTOR,
    );

    const update = legUpdateCalls()[0];
    expect(update).toBeDefined();
    const sql = String(update[0]);
    expect(sql).toContain('landing_time = $');
    expect(sql).toContain('leg_date = $');
    expect(sql).toContain('departure_time = $');
    expect(sql).toContain('pickup_at = $');
    const values = update[1];
    expect(values).toEqual([
      '2026-12-20T07:30:00.000Z', // 10:30 Riyadh
      '2026-12-20',
      '11:30', // landing + 60 min JED exit buffer
      '2026-12-20T08:30:00.000Z',
      'leg-1',
      TID,
    ]);
    const oldPickup = new Date('2026-12-20T08:00:00.000Z').getTime();
    const newPickup = new Date(values[3]).getTime();
    expect(newPickup - oldPickup).toBe(30 * 60_000);

    // Flight source row stays in sync so a later recalculation keeps the manual time.
    const flightUpdate = mockQuery.mock.calls.find(([q]) => String(q).includes('SET flights = $1::jsonb'));
    expect(flightUpdate).toBeDefined();
    const flights = JSON.parse(flightUpdate![1][0]);
    expect(flights[0]).toMatchObject({
      _key: 'fl-1', flightNo: 'SV100', date: '2026-12-20', time: '10:30',
    });

    // Deduped driver notification carries the computed pickup.
    expect(mockNotify).toHaveBeenCalledTimes(2);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: TID,
      userId: 'driver-1',
      type: 'trip_schedule_changed',
      title: 'Flight updated: TR-2026-0001-S1',
      data: expect.objectContaining({
        legId: 'leg-1',
        flightNumber: 'SV100',
        landingTime: '2026-12-20T07:30:00.000Z',
        legDate: '2026-12-20',
        departureTime: '11:30',
        pickupAt: '2026-12-20T08:30:00.000Z',
        previousPickupAt: '2026-12-20T08:00:00.000Z',
      }),
    }));
    const message = mockNotify.mock.calls[0][0].message;
    expect(message).toContain('New pickup: 2026-12-20 11:30');
    expect(message).toContain('was 2026-12-20 11:00');

    const audit = auditCall();
    expect(audit).toBeDefined();
    expect(audit![1][2]).toBe('leg.flight_updated');
    expect(JSON.parse(audit![1][5])).toMatchObject({
      landingTime: '2026-12-20T07:00:00.000Z',
      legDate: '2026-12-20',
      departureTime: '11:00',
      pickupAt: '2026-12-20T08:00:00.000Z',
    });
    expect(JSON.parse(audit![1][6])).toMatchObject({
      landingTime: '2026-12-20T07:30:00.000Z',
      flightDateTime: '2026-12-20T10:30',
      legDate: '2026-12-20',
      departureTime: '11:30',
      pickupAt: '2026-12-20T08:30:00.000Z',
    });
  });

  it('accepts UTC input and falls back to the default exit buffer when airport is unknown', async () => {
    setupLeg(legRow({
      origin: 'Dammam',
      origin_location_id: null,
      src_id: null,
      auto_key: null,
      landing_time: null,
      pickup_at: null,
      departure_time: null,
    }), {
      trip: { flights: [], hotels: [] },
      settings: settings({ exitBufferMin: { default: 30 } }),
    });

    await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:00:00Z' }, ACTOR);

    const update = legUpdateCalls()[0];
    expect(update[1]).toEqual([
      '2026-12-20T10:00:00.000Z',
      '2026-12-20',
      '13:30', // 13:00 Riyadh + 30 min
      '2026-12-20T10:30:00.000Z',
      'leg-1',
      TID,
    ]);
    expect(callsMatching(/SET flights = \$1::jsonb/)).toHaveLength(0);
  });

  it('uses the saved location airport code before the free-text city', async () => {
    setupLeg(legRow({ origin: 'Unknown Place', origin_location_id: 'loc-jed' }), {
      locationCode: 'JED',
      settings: settings({ exitBufferMin: { JED: 75, default: 20 } }),
    });

    await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:00:00' }, ACTOR);

    const values = legUpdateCalls()[0][1];
    expect(values[2]).toBe('11:15'); // 10:00 + JED 75 min
    expect(values[3]).toBe('2026-12-20T08:15:00.000Z');
  });

  it('does not alert drivers when the landing time did not change', async () => {
    setupLeg(legRow({ assignment_json: [{ driverId: 'driver-1' }] }));

    await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:00:00' }, ACTOR);

    expect(mockNotify).not.toHaveBeenCalled();
    expect(auditCall()).toBeDefined();
  });

  it('clearing landing time only clears the timestamp', async () => {
    setupLeg(legRow({ assignment_json: [{ driverId: 'driver-1' }] }));

    await updateLegFlight(TID, 'leg-1', { landingTime: null }, ACTOR);

    const update = legUpdateCalls()[0];
    expect(String(update[0])).toContain('landing_time = $');
    expect(String(update[0])).not.toContain('pickup_at');
    expect(update[1]).toEqual([null, 'leg-1', TID]);
    expect(mockNotify).not.toHaveBeenCalled();
  });
});

describe('updateLegFlight — departure leg', () => {
  function setupDeparture(overrides: Record<string, any> = {}, tripFlight: any = {}) {
    setupLeg(legRow({
      id: 'leg-dep',
      origin: 'Makkah Hotel',
      destination: 'Jeddah',
      departure_time: '10:00:00',
      pickup_at: '2026-12-20T07:00:00.000Z',
      landing_time: null,
      route_type: 'departure',
      leg_type: 'departure',
      flight_number: 'SV200',
      src_id: 'flight:fl-dep',
      auto_key: 'flight|departure|SV200|2026-12-20|Jeddah|Dubai',
      vehicle_type: null,
      trip_vehicle_type: 'Bus',
      assignment_json: [{ driverId: 'driver-3' }],
      ...overrides,
    }), {
      trip: {
        flights: [{
          _key: 'fl-dep', flightNo: 'SV200', airline: 'Saudia', from: 'Jeddah', to: 'Dubai',
          date: '2026-12-20', time: '12:00', flightType: 'departure', ...tripFlight,
        }],
        hotels: [{
          _key: 'h-1', city: 'Makkah', hotel: 'Makkah Hotel', from: '2026-12-18', to: '2026-12-20',
        }],
      },
    });
  }

  it('subtracts the international departure buffer and drive time from flight time', async () => {
    setupDeparture();
    mockLookup.mockResolvedValue({ minutes: 75, estimated: false, from: 'Makkah', to: 'Jeddah' });

    await updateLegFlight(
      TID,
      'leg-dep',
      { flightNumber: 'SV201', flightTime: '2026-12-20T12:00:00' },
      ACTOR,
    );

    expect(mockLookup).toHaveBeenCalledWith(TID, 'Makkah', 'Jeddah', 'Bus');
    const update = legUpdateCalls()[0];
    expect(String(update[0])).not.toContain('landing_time');
    // 12:00 - 180 min buffer - 75 min drive = 07:45 Riyadh (04:45 UTC)
    expect(update[1]).toEqual([
      'SV201',
      '2026-12-20',
      '07:45',
      '2026-12-20T04:45:00.000Z',
      'leg-dep',
      TID,
    ]);

    const flightUpdate = mockQuery.mock.calls.find(([q]) => String(q).includes('SET flights = $1::jsonb'));
    const flights = JSON.parse(flightUpdate![1][0]);
    expect(flights[0]).toMatchObject({
      _key: 'fl-dep', flightNo: 'SV201', date: '2026-12-20', time: '12:00',
    });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'driver-3',
      type: 'trip_schedule_changed',
      message: expect.stringContaining('Flight SV201 time updated'),
      data: expect.objectContaining({
        legDate: '2026-12-20',
        departureTime: '07:45',
        pickupAt: '2026-12-20T04:45:00.000Z',
      }),
    }));
    expect(mockNotify.mock.calls[0][0].message).toContain('New pickup: 2026-12-20 07:45');
    expect(mockNotify.mock.calls[0][0].message).toContain('was 2026-12-20 10:00');
  });

  it('uses the domestic departure buffer for a Saudi-to-Saudi flight', async () => {
    setupDeparture({ destination: 'Riyadh', auto_key: 'flight|departure|SV200|2026-12-20|Jeddah|Riyadh' }, {
      to: 'Riyadh',
    });
    mockLookup.mockResolvedValue({ minutes: 75, estimated: true });

    await updateLegFlight(TID, 'leg-dep', { flightTime: '2026-12-20T12:00:00' }, ACTOR);

    // 12:00 - 90 min buffer - 75 min drive = 09:15 Riyadh (06:15 UTC)
    const values = legUpdateCalls()[0][1];
    expect(values).toEqual([
      '2026-12-20',
      '09:15',
      '2026-12-20T06:15:00.000Z',
      'leg-dep',
      TID,
    ]);
  });
});

describe('updateLegFlight — validation and guards', () => {
  it('rejects invalid flight datetimes', async () => {
    setupLeg(legRow());
    await expect(
      updateLegFlight(TID, 'leg-1', { landingTime: '2026-02-30T10:00:00' }, ACTOR)
    ).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'landingTime', message: 'Flight time must be an ISO date-time or YYYY-MM-DD HH:mm' }],
    });
    expect(legUpdateCalls()).toHaveLength(0);
  });

  it('rejects unknown shapes in the update schema', () => {
    expect(updateLegFlightSchema.safeParse({ landingTime: '2026-12-20T14:30' }).success).toBe(true);
    expect(updateLegFlightSchema.safeParse({ flightTime: '2026-12-20T14:30:00+03:00' }).success).toBe(true);
    expect(updateLegFlightSchema.safeParse({ landingTime: '2026-02-30T10:00' }).success).toBe(false);
    expect(updateLegFlightSchema.safeParse({ landingTime: 'not-a-date' }).success).toBe(false);
  });

  it('refuses a closed trip before writing anything', async () => {
    setupLeg(legRow({ trip_closing_status: 'closed' }));
    await expect(
      updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:30:00' }, ACTOR)
    ).rejects.toThrow('closed and read-only');
    expect(legUpdateCalls()).toHaveLength(0);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('refuses a completed trip before writing anything', async () => {
    setupLeg(legRow({ trip_status: 'completed' }));
    await expect(
      updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:30:00' }, ACTOR)
    ).rejects.toThrow('Cannot edit a leg on a completed trip');
    expect(legUpdateCalls()).toHaveLength(0);
  });
});

describe('updateTrip — server-side leg recalculation', () => {
  const oldTripRow = {
    id: TRIP_ID,
    tenant_id: TID,
    route_id: null,
    bus_id: null,
    driver_id: null,
    trip_type: 'regular',
    trip_number: 'TR-2026-0001',
    scheduled_date: '2026-12-20',
    scheduled_start_time: '08:00:00',
    scheduled_end_time: null,
    actual_start_time: null,
    actual_end_time: null,
    status: 'scheduled',
    closing_status: 'open',
    driver_confirmation_status: 'pending',
    notes: null,
    rejection_reason: null,
    created_by: 'operator-1',
    approved_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    vehicle_type: 'Bus',
    vehicle_count: 1,
    vehicles_required: 1,
    no_of_pax: 30,
    selling_price: null,
    flights: JSON.stringify([{
      _key: 'fl-arr', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '09:00', flightType: 'arrival',
    }]),
    hotels: JSON.stringify([]),
  };

  const existingLegs = [
    {
      id: 'leg-arr', leg_no: 1, leg_code: 'TR-2026-0001-S1', origin: 'Jeddah', destination: '',
      leg_date: '2026-12-20', departure_time: '10:30:00', arrival_time: null,
      overnight_flag: false, route_type: 'arrival', leg_type: 'arrival', notes: null,
      status: 'scheduled', vehicle_type: 'Bus', required_vehicle_count: 1, pax_planned: 30,
      source: 'auto', src_id: 'flight:fl-arr', auto_key: null, auto_sig: 'leg|Jeddah||2026-12-20',
      assignment_count: 1,
    },
    {
      id: 'leg-manual', leg_no: 2, leg_code: 'TR-2026-0001-S2', origin: 'Makkah', destination: 'Madinah',
      leg_date: '2026-12-21', departure_time: '08:00:00', arrival_time: null,
      overnight_flag: false, route_type: 'intercity', leg_type: 'intercity', notes: 'Manual transfer',
      status: 'scheduled', vehicle_type: 'Bus', required_vehicle_count: 1, pax_planned: 30,
      source: 'manual', src_id: null, auto_key: null, auto_sig: null, assignment_count: 0,
    },
  ];

  function setupTripUpdate(options: { legAssignments?: any[]; conflicts?: any[] } = {}) {
    mockGetTripSettings.mockResolvedValue(settings({ exitBufferMin: { JED: 90, default: 60 } }));
    mockQuery.mockImplementation(async (sql: string) => {
      const text = String(sql);
      if (text.includes('SELECT id, leg_no, leg_code, origin, destination, leg_date') && text.includes('FROM trip_legs')) {
        return existingLegs;
      }
      if (text.includes('SELECT tl.id, tl.leg_no, tl.leg_code') && text.includes('FROM trip_legs tl')) {
        return existingLegs;
      }
      if (text.includes('SELECT DISTINCT a.trip_leg_id, a.driver_id')) {
        return [{ trip_leg_id: 'leg-arr', driver_id: 'driver-1' }];
      }
      if (text.includes('SELECT a.trip_leg_id, a.bus_id, COALESCE')) {
        return options.legAssignments || [];
      }
      if (text.includes('SELECT DISTINCT tl.id AS leg_id')) {
        return options.conflicts || [];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      const text = String(sql);
      if (text.includes('SELECT id, status, closing_status, vehicle_type, flights, hotels')) {
        return oldTripRow;
      }
      if (text.includes('SELECT trip_number, no_of_pax, vehicle_type FROM trips')) {
        return { trip_number: 'TR-2026-0001', no_of_pax: 30, vehicle_type: 'Bus' };
      }
      if (text.includes('FROM trips t')) return oldTripRow;
      return null;
    });
  }

  it('recalculates auto legs from changed flights, keeps manual legs, alerts drivers and audits', async () => {
    setupTripUpdate();
    const newFlights = [{
      _key: 'fl-arr', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '13:30', flightType: 'arrival',
    }];

    await updateTrip(TID, TRIP_ID, { flights: newFlights, confirmLegTimeChanges: true } as any, ACTOR);

    // Fresh arrival leg: 13:30 + JED 90 min = 15:00 local (12:00 UTC); landing 10:30 UTC.
    const legUpdates = legUpdateCalls();
    const arrivalUpdate = legUpdates.find(([, values]) => values[values.length - 1] === 'leg-arr');
    expect(arrivalUpdate).toBeDefined();
    expect(String(arrivalUpdate![0])).toContain('pickup_at = CASE WHEN');
    expect(String(arrivalUpdate![0])).toContain('landing_time = CASE WHEN');
    const values = arrivalUpdate![1];
    expect(values).toContain('2026-12-20');
    expect(values).toContain('15:00');
    expect(values).toContain('2026-12-20T12:00:00.000Z');
    expect(values).toContain('2026-12-20T10:30:00.000Z');

    // Manual leg is updated in place, never deleted or rewritten into an auto leg.
    const manualUpdate = legUpdates.find(([, values]) => values[2] === 'Makkah');
    expect(manualUpdate).toBeDefined();
    expect(manualUpdate![1][13]).toBe('manual');
    expect(manualUpdate![1][manualUpdate![1].length - 1]).toBe('leg-manual');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM trip_legs'))).toBe(false);

    // Driver alert and audit record the pickup shift.
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: TID,
      userId: 'driver-1',
      type: 'trip_schedule_changed',
      resourceId: 'leg-arr',
      data: expect.objectContaining({
        legId: 'leg-arr',
        tripId: TRIP_ID,
        previousDate: '2026-12-20',
        previousDepartureTime: '10:30',
        legDate: '2026-12-20',
        departureTime: '15:00',
      }),
    }));
    expect(mockNotify.mock.calls[0][0].message).toContain('pickup moved from 2026-12-20 10:30 to 2026-12-20 15:00');

    const audit = auditCall();
    expect(audit).toBeDefined();
    expect(audit![1][2]).toBe('trip.flights_rescheduled');
    expect(JSON.parse(audit![1][5])).toEqual({
      legs: [{
        legId: 'leg-arr', legCode: 'TR-2026-0001-S1',
        legDate: '2026-12-20', departureTime: '10:30',
      }],
    });
    expect(JSON.parse(audit![1][6])).toEqual({
      legs: [{
        legId: 'leg-arr', legCode: 'TR-2026-0001-S1',
        legDate: '2026-12-20', departureTime: '15:00',
      }],
    });
  });

  it('returns scheduleWarnings for recalculated legs that now overlap another leg', async () => {
    setupTripUpdate({
      legAssignments: [{
        trip_leg_id: 'leg-arr', bus_id: 'bus-1', plate_number: 'ABC-123',
        driver_id: 'driver-1', driver_name: 'Ahmed Ali',
      }],
      conflicts: [conflictLegRow({ departure_time: '14:30:00', arrival_time: '16:00:00' })],
    });
    const newFlights = [{
      _key: 'fl-arr', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '13:30', flightType: 'arrival',
    }];

    const result: any = await updateTrip(TID, TRIP_ID, { flights: newFlights, confirmLegTimeChanges: true } as any, ACTOR);

    expect(result.scheduleWarnings).toHaveLength(2);
    expect(result.scheduleWarnings.map((w: any) => w.code).sort()).toEqual(['bus_clash', 'driver_clash']);
    expect(result.scheduleWarnings[0]).toEqual(expect.objectContaining({
      legDate: '2026-12-20', departureTime: '14:30', tripNumber: 'TR-2026-0002',
    }));
  });

  it('omits scheduleWarnings when no recalculated leg clashes', async () => {
    setupTripUpdate({ conflicts: [] });
    const newFlights = [{
      _key: 'fl-arr', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '13:30', flightType: 'arrival',
    }];

    const result: any = await updateTrip(TID, TRIP_ID, { flights: newFlights, confirmLegTimeChanges: true } as any, ACTOR);
    expect(result.scheduleWarnings).toBeUndefined();
  });

  it('requires confirmation before moving leg times and flags assigned legs (B17)', async () => {
    setupTripUpdate();
    const newFlights = [{
      _key: 'fl-arr', flightNo: 'SV100', airline: 'Saudia', from: 'Cairo', to: 'Jeddah',
      date: '2026-12-20', time: '13:30', flightType: 'arrival',
    }];

    const err = await updateTrip(TID, TRIP_ID, { flights: newFlights } as any, ACTOR).catch((e) => e);

    expect(err).toMatchObject({ code: 'LEG_TIME_CHANGES_CONFIRMATION_REQUIRED', statusCode: 409 });
    expect(err.details.changes).toEqual([
      expect.objectContaining({
        legId: 'leg-arr', legCode: 'TR-2026-0001-S1', assigned: true,
        before: expect.objectContaining({ legDate: '2026-12-20', departureTime: '10:30' }),
        after: expect.objectContaining({ legDate: '2026-12-20', departureTime: '15:00' }),
      }),
    ]);
    // Nothing was written: no leg updates and no trip field update.
    expect(legUpdateCalls()).toHaveLength(0);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips SET'))).toBe(false);
  });
});

describe('D5 schedule clash warnings', () => {
  it('updateLegFlight flags bus and driver when the shifted pickup overlaps another leg', async () => {
    setupLeg(legRow({
      assignment_json: [
        { busId: 'bus-1', plateNumber: 'ABC-123', driverId: 'driver-1', driverName: 'Ahmed Ali' },
      ],
    }));
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes(CONFLICT_SQL)) return [conflictLegRow()];
      return [];
    });

    const result: any = await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:30:00' }, ACTOR);

    const conflictCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes(CONFLICT_SQL));
    expect(conflictCall).toBeDefined();
    expect(conflictCall![1]).toEqual([TID, 'leg-1', '2026-12-20', ['bus-1'], ['driver-1'], [], []]);
    expect(result.scheduleConflicts).toHaveLength(2);
    expect(result.scheduleConflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'bus_clash', busId: 'bus-1', plateNumber: 'ABC-123',
        legId: 'leg-other', legCode: 'TR-2-S1', tripNumber: 'TR-2026-0002',
        legDate: '2026-12-20', departureTime: '11:15', arrivalTime: '13:00',
        origin: 'Jeddah', destination: 'Makkah',
        message: expect.stringContaining('Bus ABC-123 is already assigned'),
      }),
      expect.objectContaining({
        code: 'driver_clash', driverId: 'driver-1', driverName: 'Ahmed Ali',
        legId: 'leg-other', legCode: 'TR-2-S1',
        message: expect.stringContaining('Driver Ahmed Ali is already assigned'),
      }),
    ]));
    expect(result.warnings.filter((w: any) => w.code === 'bus_clash' || w.code === 'driver_clash')).toHaveLength(2);
  });

  it('does not flag a leg whose window does not overlap the shifted pickup', async () => {
    setupLeg(legRow({ assignment_json: [{ busId: 'bus-1', driverId: 'driver-1' }] }));
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes(CONFLICT_SQL)) {
        return [conflictLegRow({ departure_time: '14:00:00', arrival_time: '16:00:00' })];
      }
      return [];
    });

    const result: any = await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:30:00' }, ACTOR);
    expect(result.scheduleConflicts).toEqual([]);
    expect(result.warnings.some((w: any) => w.code === 'bus_clash' || w.code === 'driver_clash')).toBe(false);
  });

  it('skips the clash lookup when the flight time did not change', async () => {
    setupLeg(legRow({ assignment_json: [{ busId: 'bus-1', driverId: 'driver-1' }] }));
    const result: any = await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:00:00' }, ACTOR);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes(CONFLICT_SQL))).toBe(false);
    expect(result.scheduleConflicts).toEqual([]);
  });

  it('B32: syncs trip scheduled date/start time when a flight shift moves the leg pickup', async () => {
    setupLeg(legRow());
    await updateLegFlight(TID, 'leg-1', { landingTime: '2026-12-20T10:30:00' }, ACTOR);
    const syncCall = callsMatching(/scheduled_start_time/).find(([sql]) =>
      String(sql).includes('UPDATE trips t'),
    );
    expect(syncCall).toBeDefined();
    expect(String(syncCall![0])).toContain('scheduled_date');
    expect(syncCall![1]).toEqual([TRIP_ID, TID]);
  });
});

describe('scheduleIntervalsOverlap', () => {
  it('checks same-day intervals and treats touching endpoints as not overlapping', () => {
    expect(scheduleIntervalsOverlap('2026-12-20', '10:00', '12:00', '2026-12-20', '11:00', '13:00')).toBe(true);
    expect(scheduleIntervalsOverlap('2026-12-20', '10:00', '12:00', '2026-12-20', '12:00', '14:00')).toBe(false);
    expect(scheduleIntervalsOverlap('2026-12-20', '10:00', '12:00', '2026-12-21', '10:00', '12:00')).toBe(false);
  });

  it('rolls an end time at/before the start into the next day', () => {
    expect(scheduleIntervalsOverlap('2026-12-20', '23:00', '01:00', '2026-12-21', '00:30', '02:00')).toBe(true);
    expect(scheduleIntervalsOverlap('2026-12-20', '00:30', '02:00', '2026-12-19', '23:30', '01:00')).toBe(true);
    expect(scheduleIntervalsOverlap('2026-12-20', '23:00', '01:00', '2026-12-21', '01:00', '03:00')).toBe(false);
  });

  it('treats a missing departure time as blocking the whole day and a missing end as 2 hours', () => {
    expect(scheduleIntervalsOverlap('2026-12-20', null, null, '2026-12-20', '10:00', '11:00')).toBe(true);
    expect(scheduleIntervalsOverlap('2026-12-20', null, null, '2026-12-21', '10:00', '11:00')).toBe(false);
    expect(scheduleIntervalsOverlap('2026-12-20', '10:00', null, '2026-12-20', '11:30', '12:00')).toBe(true);
    expect(scheduleIntervalsOverlap('2026-12-20', '10:00', null, '2026-12-20', '12:30', '13:00')).toBe(false);
  });
});

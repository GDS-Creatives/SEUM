jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn(), transaction: jest.fn() }));

import { query, transaction } from '../db';
import { ValidationError } from '../utils/errors';
import {
  DEFAULT_CLOSE_OLD_LEGS_REASON,
  NOT_CLOSED_LIMIT,
  RIYADH_TIMEZONE,
  classifyRiyadhTime,
  closeOldLegs,
  getLiveOperations,
  isValidIsoDate,
  normalizeTimeString,
  riyadhDateString,
  riyadhDateTimeToMs,
} from '../services/liveOperationsService';

const mockQ = query as jest.Mock;
const mockTx = transaction as jest.Mock;
const TID = 'tenant-1';
// 09:00 UTC = 12:00 Riyadh on Tuesday 29 Dec 2026.
const NOW = new Date('2026-12-29T09:00:00Z');

interface DbState {
  legs: any[];
  assignments: any[];
  positions: any[];
}

function installDb(state: Partial<DbState> = {}) {
  const db: DbState = {
    legs: state.legs || [],
    assignments: state.assignments || [],
    positions: state.positions || [],
  };
  mockQ.mockImplementation((sql: any) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl')) return Promise.resolve(db.legs);
    if (s.includes('FROM trip_leg_assignments')) {
      // The real query excludes rejected / withdrawn rows; mirror that here.
      return Promise.resolve(db.assignments.filter((a) => !a._rejected));
    }
    if (s.includes('FROM gps_positions')) return Promise.resolve(db.positions);
    return Promise.resolve([]);
  });
  return db;
}

function leg(over: Record<string, any> = {}) {
  return {
    id: 'leg-1',
    trip_id: 'trip-1',
    leg_no: 1,
    leg_code: 'TR-2026-0001-L1',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: '2026-12-29',
    departure_time: '11:00:00',
    arrival_time: '13:30:00',
    pickup_at: null,
    started_at: null,
    estimated_at: null,
    status: 'en_route',
    delay_reason: null,
    pax_planned: 40,
    pax_actual: null,
    trip_number: 'TR-2026-0001',
    trip_title: 'Umrah Group',
    group_no: 'GRP-1',
    trip_vehicle_count: 1,
    ...over,
  };
}

function assignment(over: Record<string, any> = {}) {
  return {
    trip_leg_id: 'leg-1',
    assignment_id: 'as-1',
    bus_id: 'bus-1',
    driver_id: 'drv-1',
    second_driver_id: null,
    partner_vehicle_id: null,
    partner_driver_id: null,
    bus_plate_number: 'BUS-101',
    bus_vehicle_type: 'Bus',
    partner_plate_number: null,
    partner_vehicle_type: null,
    driver_user_name: 'Ahmed Ali',
    driver_user_phone: '+966500000001',
    second_driver_name: null,
    second_driver_phone: null,
    partner_driver_name: null,
    partner_driver_phone: null,
    partner_company_name: null,
    ...over,
  };
}

function position(over: Record<string, any> = {}) {
  return {
    bus_id: 'bus-1',
    latitude: 21.4225,
    longitude: 39.8262,
    recorded_at: '2026-12-29T08:58:30Z',
    source: 'vehicle_screen',
    ...over,
  };
}

function isoDayFrom(base: string, offsetDays: number): string {
  const [y, m, d] = base.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

beforeEach(() => {
  jest.resetAllMocks();
});

// ─── pure helpers ───

describe('D25 live operations pure helpers', () => {
  it('validates YYYY-MM-DD calendar dates', () => {
    expect(isValidIsoDate('2026-12-29')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('29-12-2026')).toBe(false);
    expect(isValidIsoDate('2026-12-29T00:00:00Z')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
  });

  it('computes the Riyadh calendar date (UTC+3, no DST)', () => {
    expect(riyadhDateString(new Date('2026-12-29T20:59:59Z'))).toBe('2026-12-29');
    expect(riyadhDateString(new Date('2026-12-29T21:00:00Z'))).toBe('2026-12-30');
    expect(riyadhDateString(NOW)).toBe('2026-12-29');
  });

  it('normalizes DB time values and converts Riyadh wall-clock time to UTC', () => {
    expect(normalizeTimeString('08:00:00')).toBe('08:00');
    expect(normalizeTimeString('8:05')).toBe('08:05');
    expect(normalizeTimeString('')).toBeNull();
    expect(normalizeTimeString('25:00')).toBeNull();
    expect(riyadhDateTimeToMs('2026-12-29', '11:00:00')).toBe(Date.parse('2026-12-29T08:00:00Z'));
    expect(riyadhDateTimeToMs('2026-12-29', '00:00')).toBe(Date.parse('2026-12-28T21:00:00Z'));
    expect(riyadhDateTimeToMs('2026-12-29', null)).toBeNull();
  });

  it('classifies running / late / next-2h timing', () => {
    // en_route 11:00 -> 13:30 Riyadh (08:00Z -> 10:30Z); now 09:00Z: on time, 90 min left.
    const onTime = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '11:00', arrivalTime: '13:30', status: 'en_route' },
      NOW,
    );
    expect(onTime.effectiveStart).toBe('2026-12-29T08:00:00.000Z');
    expect(onTime.scheduledEnd).toBe('2026-12-29T10:30:00.000Z');
    expect(onTime.lateMinutes).toBe(0);
    expect(onTime.isLateNotStarted).toBe(false);
    expect(onTime.timeLeftSeconds).toBe(90 * 60);
    expect(onTime.isRunning).toBe(true);
    expect(onTime.isInNext2h).toBe(false);

    // Running leg past scheduled arrival (09:00 Riyadh = 06:00Z): still running, never late.
    const runningPastEnd = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '08:00', arrivalTime: '09:00', status: 'en_route' },
      NOW,
    );
    expect(runningPastEnd.isRunning).toBe(true);
    expect(runningPastEnd.isLateNotStarted).toBe(false);
    expect(runningPastEnd.lateMinutes).toBe(0);
    expect(runningPastEnd.timeLeftSeconds).toBe(0);

    // Delayed running leg past its start: running (badge from status), not in late.
    const delayed = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '11:30', arrivalTime: '14:00', status: 'delayed' },
      NOW,
    );
    expect(delayed.isRunning).toBe(true);
    expect(delayed.isLateNotStarted).toBe(false);
    expect(delayed.lateMinutes).toBe(0);
    expect(delayed.timeLeftSeconds).toBe(120 * 60);

    // Not-started leg past pickup: 11:30 Riyadh = 08:30Z -> 30 minutes late at 09:00Z.
    const lateAssigned = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '11:30', arrivalTime: '13:30', status: 'assigned' },
      NOW,
    );
    expect(lateAssigned.isLateNotStarted).toBe(true);
    expect(lateAssigned.isScheduledStatus).toBe(true);
    expect(lateAssigned.isRunning).toBe(false);
    expect(lateAssigned.lateMinutes).toBe(30);
    expect(lateAssigned.isInNext2h).toBe(false);
    expect(lateAssigned.timeLeftSeconds).toBe(0);

    // Scheduled leg 09:00 Riyadh = 06:00Z -> 180 minutes late.
    const lateScheduled = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '09:00', arrivalTime: '11:00', status: 'scheduled' },
      NOW,
    );
    expect(lateScheduled.isLateNotStarted).toBe(true);
    expect(lateScheduled.lateMinutes).toBe(180);

    // Within the first minute past pickup: floor is 0, minimum is 1.
    const justLate = classifyRiyadhTime(
      {
        legDate: '2026-12-29',
        departureTime: '12:00',
        arrivalTime: '14:00',
        pickupAt: '2026-12-29T08:59:30Z',
        status: 'scheduled',
      },
      NOW,
    );
    expect(justLate.isLateNotStarted).toBe(true);
    expect(justLate.lateMinutes).toBe(1);

    // At the exact pickup time the leg has not passed yet -> upcoming, not late.
    const exactNow = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '12:00', arrivalTime: '14:00', status: 'scheduled' },
      NOW,
    );
    expect(exactNow.isLateNotStarted).toBe(false);
    expect(exactNow.lateMinutes).toBe(0);
    expect(exactNow.isInNext2h).toBe(true);
    expect(exactNow.timeLeftSeconds).toBe(0);

    // Earlier-day not-started leg past pickup is late as well.
    const oldScheduled = classifyRiyadhTime(
      { legDate: '2026-12-28', departureTime: '10:00', arrivalTime: '12:00', status: 'scheduled' },
      NOW,
    );
    expect(oldScheduled.isLateNotStarted).toBe(true);
    expect(oldScheduled.lateMinutes).toBeGreaterThan(1000);

    // Scheduled leg in [now, now + 2h]: 13:00 Riyadh = 10:00Z (inclusive), 14:00 = boundary.
    const next = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '13:00', arrivalTime: '15:00', status: 'scheduled' },
      NOW,
    );
    expect(next.isInNext2h).toBe(true);
    expect(next.isLateNotStarted).toBe(false);
    expect(next.lateMinutes).toBe(0);
    expect(next.timeLeftSeconds).toBe(3600);

    const boundary = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '14:00', arrivalTime: '16:00', status: 'assigned' },
      NOW,
    );
    expect(boundary.isInNext2h).toBe(true);

    const outside = classifyRiyadhTime(
      { legDate: '2026-12-29', departureTime: '17:00', arrivalTime: '19:00', status: 'scheduled' },
      NOW,
    );
    expect(outside.isInNext2h).toBe(false);
  });

  it('uses pickup_at as effective start and departure as fallback arrival', () => {
    const withPickup = classifyRiyadhTime(
      {
        legDate: '2026-12-29',
        departureTime: '11:00',
        arrivalTime: null,
        pickupAt: '2026-12-29T09:30:00Z',
        status: 'scheduled',
      },
      NOW,
    );
    expect(withPickup.effectiveStart).toBe('2026-12-29T09:30:00.000Z');
    expect(withPickup.scheduledEnd).toBe('2026-12-29T08:00:00.000Z');
    expect(withPickup.timeLeftSeconds).toBe(1800);
    expect(withPickup.isInNext2h).toBe(true);
    expect(withPickup.isLateNotStarted).toBe(false);
    expect(withPickup.lateMinutes).toBe(0);
  });
});

// ─── service ───

const runningLateLeg = leg({
  id: 'leg-running-late',
  leg_code: 'TR-100-L1',
  trip_number: 'TR-100',
  trip_id: 'trip-run-late',
  status: 'en_route',
  departure_time: '08:00:00',
  arrival_time: '09:00:00',
  started_at: '2026-12-29T05:05:00Z',
  trip_vehicle_count: 2,
});

const runningOnTimeLeg = leg({
  id: 'leg-running-ontime',
  leg_code: 'TR-101-L1',
  trip_number: 'TR-101',
  trip_id: 'trip-run-ontime',
  status: 'en_route',
  departure_time: '11:00:00',
  arrival_time: '13:30:00',
  started_at: '2026-12-29T08:02:00Z',
  trip_vehicle_count: 2,
  pax_planned: null,
  pax_actual: 38,
});

const delayedLeg = leg({
  id: 'leg-delayed',
  leg_code: 'TR-102-L1',
  trip_number: 'TR-102',
  trip_id: 'trip-delayed',
  status: 'delayed',
  departure_time: '11:30:00',
  arrival_time: '14:00:00',
  started_at: '2026-12-29T08:31:00Z',
  delay_reason: 'Traffic on the highway',
});

const delayedFutureLeg = leg({
  id: 'leg-delayed-future',
  leg_code: 'TR-103-L1',
  trip_number: 'TR-103',
  trip_id: 'trip-delayed-future',
  status: 'delayed',
  departure_time: '13:00:00',
  arrival_time: '15:00:00',
});

const lateAssignedLeg = leg({
  id: 'leg-late-assigned',
  leg_code: 'TR-109-L1',
  trip_number: 'TR-109',
  trip_id: 'trip-late-assigned',
  status: 'assigned',
  departure_time: '09:00:00',
  arrival_time: '11:00:00',
});

const lateScheduledLeg = leg({
  id: 'leg-late-scheduled',
  leg_code: 'TR-110-L1',
  trip_number: 'TR-110',
  trip_id: 'trip-late-scheduled',
  status: 'scheduled',
  departure_time: '11:30:00',
  arrival_time: '13:30:00',
});

const next1hLeg = leg({
  id: 'leg-next-1h',
  leg_code: 'TR-104-L1',
  trip_number: 'TR-104',
  trip_id: 'trip-next-1h',
  status: 'scheduled',
  departure_time: '13:00:00',
  arrival_time: '15:00:00',
});

const nextBoundaryLeg = leg({
  id: 'leg-next-boundary',
  leg_code: 'TR-105-L1',
  trip_number: 'TR-105',
  trip_id: 'trip-next-boundary',
  status: 'assigned',
  departure_time: '14:00:00',
  arrival_time: '16:00:00',
});

const nextOutsideLeg = leg({
  id: 'leg-next-outside',
  leg_code: 'TR-106-L1',
  trip_number: 'TR-106',
  trip_id: 'trip-next-outside',
  status: 'scheduled',
  departure_time: '14:30:00',
  arrival_time: '16:30:00',
});

const unassignedOnlyLeg = leg({
  id: 'leg-unassigned-only',
  leg_code: 'TR-107-L1',
  trip_number: 'TR-107',
  trip_id: 'trip-unassigned-only',
  status: 'scheduled',
  departure_time: '16:00:00',
  arrival_time: '18:00:00',
  trip_vehicle_count: null,
});

const rejectedOnlyLeg = leg({
  id: 'leg-rejected-only',
  leg_code: 'TR-108-L1',
  trip_number: 'TR-108',
  trip_id: 'trip-rejected-only',
  status: 'scheduled',
  departure_time: '17:00:00',
  arrival_time: '19:00:00',
});

const oldScheduledLeg = leg({
  id: 'leg-old-scheduled',
  leg_code: 'TR-020-L1',
  trip_number: 'TR-020',
  trip_id: 'trip-old-scheduled',
  status: 'scheduled',
  leg_date: '2026-12-21',
  departure_time: '09:00:00',
  arrival_time: '11:00:00',
});

const oldRunningLeg = leg({
  id: 'leg-old-running',
  leg_code: 'TR-021-L1',
  trip_number: 'TR-021',
  trip_id: 'trip-old-running',
  status: 'en_route',
  leg_date: '2026-12-20',
  departure_time: '09:00:00',
  arrival_time: '11:00:00',
  started_at: '2026-12-20T06:00:00Z',
});

const mainDb: DbState = {
  legs: [
    runningLateLeg,
    runningOnTimeLeg,
    delayedLeg,
    delayedFutureLeg,
    lateAssignedLeg,
    lateScheduledLeg,
    next1hLeg,
    nextBoundaryLeg,
    nextOutsideLeg,
    unassignedOnlyLeg,
    rejectedOnlyLeg,
    oldScheduledLeg,
    oldRunningLeg,
  ],
  assignments: [
    // Running late leg: own bus + primary + second driver.
    assignment({
      trip_leg_id: 'leg-running-late',
      assignment_id: 'as-late-1',
      bus_id: 'bus-run-late',
      driver_id: 'drv-late',
      second_driver_id: 'drv-late-2',
      bus_plate_number: 'BUS-100',
      driver_user_name: 'Late Driver',
      driver_user_phone: '+966500000100',
      second_driver_name: 'Second Late Driver',
      second_driver_phone: '+966500000101',
    }),
    // Running on-time leg: own bus 1 (with second driver), own bus 2, partner vehicle+driver.
    assignment({
      trip_leg_id: 'leg-running-ontime',
      assignment_id: 'as-ontime-1',
      bus_id: 'bus-1',
      driver_id: 'drv-1',
      second_driver_id: 'drv-2',
      bus_plate_number: 'BUS-101',
      driver_user_name: 'Ahmed Ali',
      driver_user_phone: '+966500000001',
      second_driver_name: 'Omar Second',
      second_driver_phone: '+966500000002',
    }),
    assignment({
      trip_leg_id: 'leg-running-ontime',
      assignment_id: 'as-ontime-2',
      bus_id: 'bus-2',
      driver_id: 'drv-3',
      bus_plate_number: 'BUS-102',
      driver_user_name: 'Khalid Driver',
      driver_user_phone: '+966500000003',
    }),
    assignment({
      trip_leg_id: 'leg-running-ontime',
      assignment_id: 'as-ontime-3',
      bus_id: null,
      driver_id: null,
      partner_vehicle_id: 'pv-1',
      partner_driver_id: 'pd-1',
      partner_plate_number: 'PARTNER-9',
      partner_vehicle_type: 'Coaster',
      partner_driver_name: 'Partner Driver',
      partner_driver_phone: '+966511111111',
      partner_company_name: 'Al Safar Rentals',
    }),
    assignment({
      trip_leg_id: 'leg-late-scheduled',
      assignment_id: 'as-late-sched-1',
      bus_id: 'bus-late',
      driver_id: 'drv-late-sched',
      bus_plate_number: 'BUS-LATE',
      driver_user_name: 'Not Started Driver',
      driver_user_phone: '+966540000001',
    }),
    assignment({
      trip_leg_id: 'leg-next-1h',
      assignment_id: 'as-next-1',
      bus_id: 'bus-next',
      driver_id: 'drv-next',
      bus_plate_number: 'BUS-201',
      driver_user_name: 'Next Driver',
      driver_user_phone: '+966520000001',
    }),
    // Rejected assignment must not count (mock DB filters it out).
    assignment({
      trip_leg_id: 'leg-rejected-only',
      assignment_id: 'as-rejected',
      bus_id: 'bus-rejected',
      bus_plate_number: 'BUS-REJ',
      _rejected: true,
    }),
    assignment({
      trip_leg_id: 'leg-old-scheduled',
      assignment_id: 'as-old-1',
      bus_id: 'bus-old',
      bus_plate_number: 'BUS-OLD',
      driver_user_name: 'Old Driver',
      driver_user_phone: '+966530000001',
    }),
  ],
  positions: [
    position({ bus_id: 'bus-run-late', latitude: 21.1, longitude: 39.1, recorded_at: '2026-12-29T08:58:30Z', source: 'vehicle_screen' }),
    position({ bus_id: 'bus-1', latitude: 21.4, longitude: 39.8, recorded_at: '2026-12-29T08:58:30Z', source: 'vehicle_screen' }),
    position({ bus_id: 'bus-2', latitude: 21.5, longitude: 39.9, recorded_at: '2026-12-29T08:59:30Z', source: 'driver_phone' }),
  ],
};

describe('D25 getLiveOperations', () => {
  it('groups running, late, next 2h, unassigned and not-closed legs with summary counts', async () => {
    installDb(mainDb);

    const result = await getLiveOperations(TID, { now: NOW });

    expect(result.date).toBe('2026-12-29');
    expect(result.now).toBe(NOW.toISOString());
    expect(result.timezone).toBe(RIYADH_TIMEZONE);

    // Running now ordered by started_at (oldest first, then effective start).
    expect(result.runningNow.map((r) => r.legId)).toEqual([
      'leg-old-running',
      'leg-running-late',
      'leg-running-ontime',
      'leg-delayed',
      'leg-delayed-future',
    ]);

    // Running legs are never in late and always carry lateMinutes = 0
    // (a delayed running leg is identified by its status badge instead).
    expect(result.runningNow.every((r) => r.lateMinutes === 0)).toBe(true);

    // Late = not-started scheduled/assigned legs whose pickup time has passed,
    // ordered by effective start ASC (most overdue first).
    expect(result.late.map((r) => r.legId)).toEqual([
      'leg-old-scheduled',
      'leg-late-assigned',
      'leg-late-scheduled',
    ]);
    expect(result.late.map((r) => r.lateMinutes)).toEqual([11700, 180, 30]);
    expect(result.late.map((r) => r.status)).toEqual(['scheduled', 'assigned', 'scheduled']);
    expect(result.late.every((r) => r.timeLeftSeconds === 0)).toBe(true);
    // Running legs (en_route / delayed) are not repeated in late.
    expect(result.late.find((r) => r.legId === 'leg-running-late')).toBeUndefined();
    expect(result.late.find((r) => r.legId === 'leg-running-ontime')).toBeUndefined();
    expect(result.late.find((r) => r.legId === 'leg-delayed')).toBeUndefined();
    expect(result.late.find((r) => r.legId === 'leg-old-running')).toBeUndefined();
    // Upcoming legs and the unassigned-only future leg are not late.
    expect(result.late.find((r) => r.legId === 'leg-next-1h')).toBeUndefined();
    expect(result.late.find((r) => r.legId === 'leg-unassigned-only')).toBeUndefined();

    // Next 2h: 13:00 (inclusive) and 14:00 (exact boundary), ordered by effective start.
    expect(result.next2h.map((r) => r.legId)).toEqual(['leg-next-1h', 'leg-next-boundary']);

    // Unassigned: scheduled/assigned on the selected date with zero active assignments.
    // (leg-late-assigned has no assignments and is past pickup, so it is in both lists.)
    expect(result.unassigned.map((r) => r.legId)).toEqual([
      'leg-late-assigned',
      'leg-next-boundary',
      'leg-next-outside',
      'leg-unassigned-only',
      'leg-rejected-only',
    ]);
    expect(result.unassigned.every((r) => r.legDate === '2026-12-29')).toBe(true);
    expect(result.unassigned.every((r) => r.vehicles.length === 0)).toBe(true);
    // Assigned leg is in next 2h but not unassigned.
    expect(result.unassigned.find((r) => r.legId === 'leg-next-1h')).toBeUndefined();
    // Rejected-only leg has no active assignments -> no vehicles.
    expect(result.unassigned.find((r) => r.legId === 'leg-rejected-only')!.vehicles).toEqual([]);

    // Not closed: earlier-day open legs, newest date first, flagged.
    expect(result.notClosed.map((r) => r.legId)).toEqual(['leg-old-scheduled', 'leg-old-running']);
    expect(result.notClosed.every((r) => r.notClosed === true)).toBe(true);
    expect(result.notClosed.map((r) => r.legDate)).toEqual(['2026-12-21', '2026-12-20']);
    // Earlier-day running leg is also in runningNow and flagged notClosed there.
    expect(result.runningNow.find((r) => r.legId === 'leg-old-running')!.notClosed).toBe(true);
    expect(result.runningNow.find((r) => r.legId === 'leg-running-late')!.notClosed).toBe(false);
    // Earlier-day scheduled leg is not treated as unassigned/upcoming for the selected date.
    expect(result.unassigned.find((r) => r.legId === 'leg-old-scheduled')).toBeUndefined();
    // It is both late (pickup passed, not started) and not closed.
    expect(result.notClosed.find((r) => r.legId === 'leg-old-scheduled')!.lateMinutes).toBe(11700);

    expect(result.summary).toEqual({
      runningNow: 5,
      late: 3,
      next2h: 2,
      unassigned: 5,
      notClosed: 2,
    });
    // Summary counts are list lengths.
    expect(result.summary.runningNow).toBe(result.runningNow.length);
    expect(result.summary.late).toBe(result.late.length);
    expect(result.summary.next2h).toBe(result.next2h.length);
    expect(result.summary.unassigned).toBe(result.unassigned.length);
    expect(result.summary.notClosed).toBe(result.notClosed.length);
  });

  it('maps row fields, required vehicles, time left and own + partner vehicles with phones', async () => {
    installDb(mainDb);
    const result = await getLiveOperations(TID, { now: NOW });

    const runningLateRow = result.runningNow.find((r) => r.legId === 'leg-running-late')!;
    expect(runningLateRow).toMatchObject({
      legCode: 'TR-100-L1',
      tripId: 'trip-run-late',
      tripNumber: 'TR-100',
      tripTitle: 'Umrah Group',
      groupNo: 'GRP-1',
      legDate: '2026-12-29',
      origin: 'Jeddah',
      destination: 'Makkah',
      departureTime: '08:00',
      arrivalTime: '09:00',
      effectiveStart: '2026-12-29T05:00:00.000Z',
      status: 'en_route',
      requiredVehicles: 2,
      timeLeftSeconds: 0,
      lateMinutes: 0,
      notClosed: false,
    });
    expect(runningLateRow.vehicles).toHaveLength(1);
    expect(runningLateRow.vehicles[0]).toEqual({
      busId: 'bus-run-late',
      plateNumber: 'BUS-100',
      vehicleType: 'Bus',
      driverId: 'drv-late',
      driverName: 'Late Driver',
      driverPhone: '+966500000100',
      secondDriverId: 'drv-late-2',
      secondDriverName: 'Second Late Driver',
      secondDriverPhone: '+966500000101',
      isPartner: false,
      partnerCompanyName: null,
    });

    // Late list rows expose lateMinutes and effectiveStart and timeLeftSeconds = 0.
    const lateScheduledRow = result.late.find((r) => r.legId === 'leg-late-scheduled')!;
    expect(lateScheduledRow).toMatchObject({
      legCode: 'TR-110-L1',
      legDate: '2026-12-29',
      status: 'scheduled',
      departureTime: '11:30',
      arrivalTime: '13:30',
      effectiveStart: '2026-12-29T08:30:00.000Z',
      lateMinutes: 30,
      timeLeftSeconds: 0,
      notClosed: false,
    });
    expect(lateScheduledRow.vehicles).toHaveLength(1);
    expect(lateScheduledRow.vehicles[0]).toMatchObject({
      busId: 'bus-late',
      plateNumber: 'BUS-LATE',
      driverId: 'drv-late-sched',
      driverName: 'Not Started Driver',
      driverPhone: '+966540000001',
    });
    expect(lateScheduledRow.lastPosition).toBeNull();

    const lateAssignedRow = result.late.find((r) => r.legId === 'leg-late-assigned')!;
    expect(lateAssignedRow).toMatchObject({
      legCode: 'TR-109-L1',
      status: 'assigned',
      effectiveStart: '2026-12-29T06:00:00.000Z',
      lateMinutes: 180,
      timeLeftSeconds: 0,
    });
    expect(lateAssignedRow.vehicles).toEqual([]);

    const onTime = result.runningNow.find((r) => r.legId === 'leg-running-ontime')!;
    expect(onTime.paxPlanned).toBeNull();
    expect(onTime.paxActual).toBe(38);
    expect(onTime.timeLeftSeconds).toBe(5400);
    expect(onTime.requiredVehicles).toBe(2);
    expect(onTime.vehicles.map((v) => v.plateNumber)).toEqual(['BUS-101', 'BUS-102', 'PARTNER-9']);
    // Own primary + second driver phones.
    expect(onTime.vehicles[0]).toMatchObject({
      busId: 'bus-1',
      driverId: 'drv-1',
      driverName: 'Ahmed Ali',
      driverPhone: '+966500000001',
      secondDriverId: 'drv-2',
      secondDriverName: 'Omar Second',
      secondDriverPhone: '+966500000002',
      isPartner: false,
    });
    // Partner vehicle + partner driver phone + company.
    expect(onTime.vehicles[2]).toEqual({
      busId: null,
      plateNumber: 'PARTNER-9',
      vehicleType: 'Coaster',
      driverId: 'pd-1',
      driverName: 'Partner Driver',
      driverPhone: '+966511111111',
      secondDriverId: null,
      secondDriverName: null,
      secondDriverPhone: null,
      isPartner: true,
      partnerCompanyName: 'Al Safar Rentals',
    });

    const nextRow = result.next2h[0];
    expect(nextRow.legId).toBe('leg-next-1h');
    expect(nextRow.timeLeftSeconds).toBe(3600);
    expect(nextRow.effectiveStart).toBe('2026-12-29T10:00:00.000Z');
    expect(nextRow.vehicles[0].driverPhone).toBe('+966520000001');

    const delayedRow = result.runningNow.find((r) => r.legId === 'leg-delayed')!;
    expect(delayedRow.delayReason).toBe('Traffic on the highway');
    expect(delayedRow.lateMinutes).toBe(0);
    expect(delayedRow.timeLeftSeconds).toBe(7200);
    expect(delayedRow.vehicles).toEqual([]);

    const unassignedRow = result.unassigned.find((r) => r.legId === 'leg-unassigned-only')!;
    expect(unassignedRow.requiredVehicles).toBe(1);
    expect(unassignedRow.vehicles).toEqual([]);
  });

  it('computes lastPosition ageSeconds from the freshest bus and null when none', async () => {
    installDb(mainDb);
    const result = await getLiveOperations(TID, { now: NOW });

    const runningLateRow = result.runningNow.find((r) => r.legId === 'leg-running-late')!;
    expect(runningLateRow.lastPosition).toEqual({
      latitude: 21.1,
      longitude: 39.1,
      recordedAt: '2026-12-29T08:58:30.000Z',
      ageSeconds: 90,
      source: 'vehicle_screen',
    });

    // leg-running-ontime has two own buses: bus-2's position (08:59:30Z) is fresher than bus-1's.
    const onTime = result.runningNow.find((r) => r.legId === 'leg-running-ontime')!;
    expect(onTime.lastPosition).toEqual({
      latitude: 21.5,
      longitude: 39.9,
      recordedAt: '2026-12-29T08:59:30.000Z',
      ageSeconds: 30,
      source: 'driver_phone',
    });

    // No GPS row for the assigned bus -> null.
    expect(result.next2h[0].lastPosition).toBeNull();
    expect(result.runningNow.find((r) => r.legId === 'leg-delayed')!.lastPosition).toBeNull();
  });

  it('batches into <= 6 tenant-scoped queries and excludes rejected/withdrawn assignments', async () => {
    installDb(mainDb);
    await getLiveOperations(TID, { now: NOW });

    expect(mockQ.mock.calls.length).toBeLessThanOrEqual(6);
    expect(mockQ.mock.calls.length).toBe(3);

    const calls = mockQ.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as any[] }));
    for (const call of calls) {
      expect(call.sql).toContain('tenant_id = $1');
      expect(call.params[0]).toBe(TID);
    }

    // Leg query: tenant, selected date, and window end (now + 2h). The upper
    // bound also loads not-started legs whose pickup time has already passed.
    const legsCall = calls[0];
    expect(legsCall.sql).toContain("t.deleted_at IS NULL");
    expect(legsCall.sql).toContain("tl.status NOT IN ('completed', 'cancelled')");
    expect(legsCall.sql).toContain("t.status NOT IN ('cancelled', 'completed')");
    expect(legsCall.sql).toContain("AT TIME ZONE 'Asia/Riyadh'");
    expect(legsCall.sql).toContain('<= $3::timestamptz');
    expect(legsCall.params).toEqual([
      TID,
      '2026-12-29',
      '2026-12-29T11:00:00.000Z',
    ]);

    // Assignment query: tenant + leg ids, approval filter.
    const assignCall = calls[1];
    expect(assignCall.sql).toContain("COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')");
    expect(assignCall.sql).toContain('LEFT JOIN partner_drivers pd');
    expect(assignCall.sql).toContain('LEFT JOIN partner_companies');
    expect(assignCall.params[0]).toBe(TID);
    expect(assignCall.params[1]).toEqual(expect.arrayContaining(['leg-running-late', 'leg-running-ontime']));
    expect(assignCall.params[1]).toHaveLength(mainDb.legs.length);

    // Position query: tenant + distinct bus ids only.
    const posCall = calls[2];
    expect(posCall.sql).toContain('DISTINCT ON (p.bus_id)');
    expect(posCall.sql).toContain('ORDER BY p.bus_id, p.recorded_at DESC');
    expect(posCall.params[0]).toBe(TID);
    const busIds: string[] = posCall.params[1];
    expect(new Set(busIds).size).toBe(busIds.length);
    expect(busIds).toEqual(expect.arrayContaining(['bus-run-late', 'bus-1', 'bus-2', 'bus-next', 'bus-late']));
    expect(busIds).not.toContain('bus-rejected');
  });

  it('classifies not-started legs past pickup as late and never puts running legs in late', async () => {
    installDb({
      legs: [
        // Past pickup by 45 minutes, still scheduled.
        leg({ id: 'leg-sched-past', leg_code: 'TR-400-L1', status: 'scheduled', departure_time: '11:15:00', arrival_time: '13:15:00' }),
        // Past pickup by 2 minutes, still assigned.
        leg({ id: 'leg-assigned-past', leg_code: 'TR-401-L1', status: 'assigned', departure_time: '11:58:00', arrival_time: '13:58:00' }),
        // Pickup passed 30 seconds ago -> floor is 0, minimum 1 minute.
        leg({ id: 'leg-sched-just-past', leg_code: 'TR-402-L1', status: 'scheduled', departure_time: '12:00:00', arrival_time: '14:00:00', pickup_at: '2026-12-29T08:59:30Z' }),
        // Pickup is exactly now -> not late yet, upcoming within 2h.
        leg({ id: 'leg-sched-exact-now', leg_code: 'TR-403-L1', status: 'scheduled', departure_time: '12:00:00', arrival_time: '14:00:00' }),
        // Upcoming in 30 minutes.
        leg({ id: 'leg-upcoming', leg_code: 'TR-404-L1', status: 'scheduled', departure_time: '12:30:00', arrival_time: '14:30:00' }),
        // Running legs: en_route (past pickup) and delayed must never be in late.
        leg({ id: 'leg-running', leg_code: 'TR-405-L1', status: 'en_route', departure_time: '11:00:00', arrival_time: '13:00:00', started_at: '2026-12-29T08:05:00Z' }),
        leg({ id: 'leg-delayed', leg_code: 'TR-406-L1', status: 'delayed', departure_time: '11:30:00', arrival_time: '13:30:00' }),
        // Earlier-day not-started leg is late (any leg_date) and not closed.
        leg({ id: 'leg-old-not-started', leg_code: 'TR-407-L1', status: 'scheduled', leg_date: '2026-12-27', departure_time: '10:00:00', arrival_time: '12:00:00' }),
      ],
    });

    const result = await getLiveOperations(TID, { now: NOW });

    // Running legs belong only to runningNow (with zero lateMinutes).
    expect(result.runningNow.map((r) => r.legId).sort()).toEqual(['leg-delayed', 'leg-running']);
    expect(result.runningNow.every((r) => r.lateMinutes === 0)).toBe(true);

    // Late = not-started scheduled/assigned legs past pickup, ordered by effectiveStart ASC.
    expect(result.late.map((r) => r.legId)).toEqual([
      'leg-old-not-started',
      'leg-sched-past',
      'leg-assigned-past',
      'leg-sched-just-past',
    ]);
    expect(result.late.map((r) => r.lateMinutes)).toEqual([3000, 45, 2, 1]);
    expect(result.late.every((r) => r.status === 'scheduled' || r.status === 'assigned')).toBe(true);
    expect(result.late.every((r) => r.timeLeftSeconds === 0)).toBe(true);
    expect(result.late.map((r) => r.effectiveStart)).toEqual([
      '2026-12-27T07:00:00.000Z',
      '2026-12-29T08:15:00.000Z',
      '2026-12-29T08:58:00.000Z',
      '2026-12-29T08:59:30.000Z',
    ]);
    // No running leg or future leg leaks into late.
    for (const id of ['leg-running', 'leg-delayed', 'leg-sched-exact-now', 'leg-upcoming']) {
      expect(result.late.find((r) => r.legId === id)).toBeUndefined();
    }

    // Upcoming window still holds from now onwards (exact-now leg included at 0s left).
    expect(result.next2h.map((r) => r.legId)).toEqual(['leg-sched-exact-now', 'leg-upcoming']);
    expect(result.next2h[0].timeLeftSeconds).toBe(0);
    expect(result.next2h[1].timeLeftSeconds).toBe(1800);

    expect(result.summary.runningNow).toBe(2);
    expect(result.summary.late).toBe(result.late.length);
    expect(result.summary.late).toBe(4);
    expect(result.summary.next2h).toBe(2);
    // Earlier-day late leg is also flagged not closed.
    expect(result.notClosed.find((r) => r.legId === 'leg-old-not-started')!.notClosed).toBe(true);
  });

  it('includes next-day legs that fall inside the next 2 hours (any leg_date)', async () => {
    // 22:00Z on 29 Dec = 01:00 Riyadh on 30 Dec.
    const now = new Date('2026-12-29T22:00:00Z');
    installDb({
      legs: [
        leg({
          id: 'leg-next-day',
          leg_code: 'TR-300-L1',
          leg_date: '2026-12-30',
          departure_time: '02:00:00',
          arrival_time: '04:00:00',
          status: 'scheduled',
        }),
      ],
    });

    const result = await getLiveOperations(TID, { now, date: '2026-12-29' });
    expect(result.date).toBe('2026-12-29');
    expect(result.next2h.map((r) => r.legId)).toEqual(['leg-next-day']);
    expect(result.next2h[0].timeLeftSeconds).toBe(3600);
    // Next-day leg is not on the selected date -> not in unassigned.
    expect(result.unassigned).toEqual([]);

    // Default date follows Riyadh today (30 Dec at 01:00 Riyadh).
    const defaultDateResult = await getLiveOperations(TID, { now });
    expect(defaultDateResult.date).toBe('2026-12-30');
    const legDateParams = mockQ.mock.calls
      .filter(([sql]) => String(sql).includes('FROM trip_legs tl'))
      .map(([, params]) => params[1]);
    expect(legDateParams).toEqual(['2026-12-29', '2026-12-30']);
  });

  it('handles an empty tenant with a single query and zero summaries', async () => {
    installDb({});
    const result = await getLiveOperations(TID, { now: NOW });

    expect(result.summary).toEqual({ runningNow: 0, late: 0, next2h: 0, unassigned: 0, notClosed: 0 });
    expect(result.runningNow).toEqual([]);
    expect(result.late).toEqual([]);
    expect(result.next2h).toEqual([]);
    expect(result.unassigned).toEqual([]);
    expect(result.notClosed).toEqual([]);
    expect(mockQ).toHaveBeenCalledTimes(1);
    expect(mockQ.mock.calls[0][1]).toEqual([
      TID,
      '2026-12-29',
      '2026-12-29T11:00:00.000Z',
    ]);
  });

  it('caps and orders not-closed legs (leg_date DESC, leg_no ASC, max 50)', async () => {
    const base = '2026-11-01';
    const legs: any[] = [];
    // 51 unique days Nov 1 .. Dec 21.
    for (let i = 0; i <= 50; i++) {
      const date = isoDayFrom(base, i);
      legs.push(leg({
        id: `leg-old-${i}`,
        leg_no: 1,
        leg_code: `TR-${i}-L1`,
        leg_date: date,
        status: 'scheduled',
        trip_vehicle_count: 1,
      }));
    }
    // Second leg on the newest earlier day, higher leg_no -> must come after leg_no 1.
    legs.push(leg({
      id: 'leg-old-newest-2',
      leg_no: 2,
      leg_code: 'TR-50-L2',
      leg_date: isoDayFrom(base, 50),
      status: 'scheduled',
      trip_vehicle_count: 1,
    }));
    installDb({ legs });

    const result = await getLiveOperations(TID, { now: NOW });
    expect(result.notClosed).toHaveLength(NOT_CLOSED_LIMIT);
    expect(result.summary.notClosed).toBe(50);
    expect(result.notClosed[0].legDate).toBe('2026-12-21');
    expect(result.notClosed[0].legCode).toBe('TR-50-L1');
    expect(result.notClosed[1].legCode).toBe('TR-50-L2');
    expect(result.notClosed[2].legDate).toBe('2026-12-20');
    expect(result.notClosed[49].legDate).toBe('2026-11-03');
    expect(result.notClosed.every((r) => r.notClosed)).toBe(true);
  });

  it('rejects invalid dates with ValidationError before querying', async () => {
    installDb(mainDb);

    await expect(getLiveOperations(TID, { date: '2026-02-30', now: NOW })).rejects.toThrow(ValidationError);
    await expect(getLiveOperations(TID, { date: '29-12-2026', now: NOW })).rejects.toThrow(ValidationError);
    await expect(getLiveOperations(TID, { date: '', now: NOW })).rejects.toThrow(ValidationError);

    expect(mockQ).not.toHaveBeenCalled();
  });

  it('keeps the not-closed date helper sane across month boundaries', () => {
    expect(isoDayFrom('2026-11-01', 50)).toBe('2026-12-21');
    expect(NOT_CLOSED_LIMIT).toBe(50);
  });
});

// ─── B39 bulk close old legs ───

interface TxCall {
  sql: string;
  params: any[];
}

function setupCloseMocks(opts: {
  targets: Array<{ id: string; trip_id?: string }>;
  assignments?: any[];
} = { targets: [{ id: 'leg-old-1', trip_id: 'trip-1' }, { id: 'leg-old-2', trip_id: 'trip-2' }] }) {
  const txCalls: TxCall[] = [];
  mockQ.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_legs tl')) return Promise.resolve(opts.targets);
    return Promise.resolve([]);
  });
  mockTx.mockImplementation(async (fn: any) => {
    const client = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        txCalls.push({ sql: String(sql), params });
        if (String(sql).includes('UPDATE trip_legs')) {
          return { rows: opts.targets.slice() };
        }
        if (String(sql).includes('FROM trip_leg_assignments')) {
          return { rows: opts.assignments || [] };
        }
        return { rows: [] };
      }),
    };
    return fn(client);
  });
  return txCalls;
}

describe('B39 closeOldLegs', () => {
  it('closes earlier-day open legs for the tenant, frees assignments, writes history and audit', async () => {
    const txCalls = setupCloseMocks({
      targets: [{ id: 'leg-old-1', trip_id: 'trip-1' }, { id: 'leg-old-2', trip_id: 'trip-2' }],
      assignments: [
        {
          id: 'as-1',
          trip_leg_id: 'leg-old-1',
          bus_id: 'bus-1',
          driver_id: 'drv-1',
          second_driver_id: null,
          partner_vehicle_id: null,
          partner_driver_id: null,
        },
      ],
    });

    const result = await closeOldLegs(TID, { userId: 'ops-1' }, {
      olderThanDate: '2026-12-29',
      reason: '  Cleanup old legs  ',
    });

    expect(result).toEqual({ closed: 2, legIds: ['leg-old-1', 'leg-old-2'] });

    // Target selection: tenant scoped, open legs only, strictly earlier date.
    const selectCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM trip_legs tl'));
    expect(selectCall).toBeDefined();
    const selectSql = String(selectCall[0]);
    expect(selectSql).toContain('tl.tenant_id = $1');
    expect(selectSql).toContain('t.deleted_at IS NULL');
    expect(selectSql).toContain("t.status NOT IN ('cancelled', 'completed')");
    expect(selectSql).toContain("tl.status NOT IN ('completed', 'cancelled')");
    expect(selectSql).toContain("COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')");
    expect(selectSql).not.toContain('tl.deleted_at');
    expect(selectSql).toContain('tl.leg_date < $2::date');
    expect(selectCall[1]).toEqual([TID, '2026-12-29']);

    const updateCall = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.sql).toContain("status = 'cancelled'");
    expect(updateCall!.sql).toContain('cancel_reason = $2');
    expect(updateCall!.sql).toContain('cancelled_by = $3');
    expect(updateCall!.sql).toContain("cancelled_by_type = 'company'");
    expect(updateCall!.sql).toContain('cancelled_at = NOW()');
    expect(updateCall!.sql).toContain('pre_delay_status = NULL');
    expect(updateCall!.sql).toContain("status NOT IN ('completed', 'cancelled')");
    expect(updateCall!.params).toEqual([TID, 'Cleanup old legs', 'ops-1', ['leg-old-1', 'leg-old-2']]);

    const historyCall = txCalls.find((c) => c.sql.includes('INSERT INTO trip_leg_assignment_history'));
    expect(historyCall).toBeDefined();
    expect(historyCall!.sql).toContain("'cancelled'");
    expect(historyCall!.params).toEqual(expect.arrayContaining([
      TID,
      'leg-old-1',
      'as-1',
      'bus-1',
      'drv-1',
      'Cleanup old legs',
      'ops-1',
    ]));

    const deleteCall = txCalls.find((c) => c.sql.includes('DELETE FROM trip_leg_assignments'));
    expect(deleteCall).toBeDefined();
    expect(deleteCall!.params).toEqual([TID, ['leg-old-1', 'leg-old-2']]);

    const auditCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall[1]).toEqual(expect.arrayContaining([
      TID,
      'ops-1',
      'liveops.close_old_legs',
      'trip_legs',
    ]));
    const newValue = JSON.parse(auditCall[1][6]);
    expect(newValue).toEqual({ count: 2, legIds: ['leg-old-1', 'leg-old-2'] });
  });

  it('uses the default reason and Riyadh today when omitted, and returns zero when nothing matches', async () => {
    setupCloseMocks({ targets: [] });

    const result = await closeOldLegs(TID, { userId: 'ops-1' }, { reason: '   ' });
    expect(result).toEqual({ closed: 0, legIds: [] });
    const selectCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM trip_legs tl'));
    expect(selectCall[1]).toEqual([TID, riyadhDateString()]);
    expect(mockTx).not.toHaveBeenCalled();
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO audit_logs'))).toBe(false);
    expect(DEFAULT_CLOSE_OLD_LEGS_REASON).toBe('Closed as old unclosed leg');

    // Default reason is stored on the cancelled legs when targets exist.
    const txCalls = setupCloseMocks({ targets: [{ id: 'leg-old-1', trip_id: 'trip-1' }] });
    await closeOldLegs(TID, { userId: 'ops-1' }, { olderThanDate: '2026-12-29' });
    const updateCall = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(updateCall!.params[1]).toBe('Closed as old unclosed leg');
  });

  it('closes explicit legIds (tenant scoped) instead of by date', async () => {
    const txCalls = setupCloseMocks({ targets: [{ id: 'leg-x', trip_id: 'trip-x' }] });

    const result = await closeOldLegs(TID, { userId: 'ops-1' }, {
      legIds: ['leg-x', 'leg-x'],
      olderThanDate: '2026-12-29',
      reason: 'Duplicate cleanup',
    });

    expect(result).toEqual({ closed: 1, legIds: ['leg-x'] });
    const selectCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('FROM trip_legs tl'));
    expect(String(selectCall[0])).toContain('tl.id = ANY($2::uuid[])');
    expect(String(selectCall[0])).toContain('tl.tenant_id = $1');
    expect(String(selectCall[0])).not.toContain('tl.leg_date <');
    expect(selectCall[1]).toEqual([TID, ['leg-x']]);
    expect(txCalls.find((c) => c.sql.includes('UPDATE trip_legs'))!.params[3]).toEqual(['leg-x']);
  });

  it('validates reason length and olderThanDate before querying', async () => {
    await expect(
      closeOldLegs(TID, { userId: 'ops-1' }, { reason: 'x'.repeat(501) }),
    ).rejects.toThrow(ValidationError);
    await expect(
      closeOldLegs(TID, { userId: 'ops-1' }, { olderThanDate: '2026-02-30' }),
    ).rejects.toThrow(ValidationError);
    await expect(
      closeOldLegs(TID, { userId: 'ops-1' }, { olderThanDate: '29-12-2026' }),
    ).rejects.toThrow(ValidationError);
    expect(mockQ).not.toHaveBeenCalled();
    expect(mockTx).not.toHaveBeenCalled();
  });

  it('registers POST /close-legs on the live operations router', () => {
    const router = require('../routes/liveOperations').default;
    const routes = router.stack
      .filter((layer: any) => layer.route)
      .map((layer: any) => ({ path: layer.route.path, methods: layer.route.methods }));
    expect(routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/',
          methods: expect.objectContaining({ get: true }),
        }),
        expect.objectContaining({
          path: '/close-legs',
          methods: expect.objectContaining({ post: true }),
        }),
      ]),
    );
  });
});

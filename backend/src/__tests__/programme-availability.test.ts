import { query } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return { ...actual, getTripSettings: jest.fn() };
});

const mockQ = query as jest.Mock;
const { getTripSettings, DEFAULT_TRIP_SETTINGS } = require('../services/companySettingsService');
const {
  checkProgrammeAvailability,
  windowsOverlap,
  timeToMinutes,
  minutesToTime,
  resolveRequiredVehicles,
  vehicleTypeMatches,
  shiftDate,
  todayIso,
} = require('../services/programmeAvailabilityService');

const TID = 't1';
const BASE_DATE = shiftDate(todayIso(), 5);

interface DbState {
  buses?: any[];
  readiness?: any[];
  expiredDocs?: any[];
  maintenance?: any[];
  legs?: any[];
  holds?: any[];
  drivers?: any[];
  leaves?: any[];
  partners?: any[];
}

function setupDb(state: DbState = {}) {
  mockQ.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM bus_readiness')) return Promise.resolve(state.readiness || []);
    if (s.includes('FROM bus_documents')) return Promise.resolve(state.expiredDocs || []);
    if (s.includes('FROM maintenance_tasks')) return Promise.resolve(state.maintenance || []);
    if (s.includes('FROM buses')) return Promise.resolve(state.buses || []);
    if (s.includes('FROM trip_legs tl')) return Promise.resolve(state.legs || []);
    if (s.includes('FROM vehicle_holds')) return Promise.resolve(state.holds || []);
    if (s.includes('FROM driver_leaves')) return Promise.resolve(state.leaves || []);
    if (s.includes('FROM partner_vehicles')) return Promise.resolve(state.partners || []);
    if (s.includes('FROM users u')) return Promise.resolve(state.drivers || []);
    return Promise.resolve([]);
  });
}

const bus = (id: string, vehicleType = 'Bus', over: Record<string, any> = {}) => ({
  id, plate_number: `PLT-${id}`, vehicle_type: vehicleType, capacity_seated: 45, status: 'active', ...over,
});

const driver = (id: string, over: Record<string, any> = {}) => ({
  id, name: `Driver ${id}`, driver_row_id: `d-${id}`,
  license_expiry: '2030-01-01', medical_fitness_expiry: '2030-01-01', ...over,
});

const openLegRow = (over: Record<string, any> = {}) => ({
  id: 'other-leg', trip_id: 'other-trip', leg_date: BASE_DATE,
  departure_time: '08:00:00', arrival_time: '10:00:00', status: 'scheduled',
  required_vehicle_count: 1, leg_vehicle_type: 'Bus', pax_planned: 40,
  trip_status: 'scheduled', trip_program_status: 'draft',
  trip_vehicle_type: 'Bus', trip_vehicle_count: 1, trip_no_of_pax: 40,
  assignment_id: null, bus_id: null, driver_id: null, second_driver_id: null,
  partner_vehicle_id: null, partner_driver_id: null, approval_status: null,
  ...over,
});

function baseLeg(over: Record<string, any> = {}) {
  return {
    origin: 'JED', destination: 'Makkah', legDate: BASE_DATE,
    departureTime: '08:00', arrivalTime: '10:00', routeType: 'transfer',
    vehicleType: 'Bus', paxPlanned: 90, requiredVehicleCount: 3,
    ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (getTripSettings as jest.Mock).mockResolvedValue({ ...DEFAULT_TRIP_SETTINGS });
  setupDb({});
});

describe('programme availability — healthy fleet', () => {
  it('returns available when enough buses and drivers are free', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4'), bus('b5')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4'), driver('u5')],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg()] });

    expect(result.ok).toBe(true);
    const leg = result.legs[0];
    expect(leg.status).toBe('available');
    expect(leg.requiredVehicles).toBe(3);
    expect(leg.vehiclesAvailable).toBe(5);
    expect(leg.driversAvailable).toBe(5);
    expect(leg.vehiclesShort).toBe(0);
    expect(leg.driversShort).toBe(0);
    expect(leg.reason).toBeNull();
    expect(leg.alternatives).toEqual([]);
    expect(leg.legDate).toBe(BASE_DATE);
    expect(leg.departureTime).toBe('08:00');
  });

  it('returns ok with no legs for an empty list', async () => {
    const result = await checkProgrammeAvailability(TID, { legs: [] });
    expect(result).toEqual({ ok: true, legs: [] });
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('matches vehicle types case-insensitively', async () => {
    setupDb({
      buses: [bus('b1', 'bus'), bus('b2', 'BUS'), bus('b3', 'Coaster')],
      drivers: [driver('u1'), driver('u2')],
    });
    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2, vehicleType: 'Bus' })] });
    expect(result.legs[0].vehiclesAvailable).toBe(2);
    expect(result.legs[0].status).toBe('available');
  });
});

describe('programme availability — blocked buses', () => {
  it('excludes maintenance, readiness, expired documents and open maintenance tasks', async () => {
    setupDb({
      buses: [
        bus('b1'),
        bus('b2', 'Bus', { status: 'maintenance' }),
        bus('b3'),
        bus('b4'),
        bus('b5'),
      ],
      readiness: [{ bus_id: 'b3', readiness_status: 'in_maintenance' }],
      expiredDocs: [{ bus_id: 'b4' }],
      maintenance: [{ bus_id: 'b5' }],
      drivers: [driver('u1'), driver('u2'), driver('u3')],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2 })] });
    const leg = result.legs[0];
    expect(leg.vehiclesAvailable).toBe(1);
    expect(leg.vehiclesShort).toBe(1);
    expect(leg.status).toBe('not_available');
    expect(leg.reason).toContain('1 vehicle free (2 needed), 3 drivers free (2 needed) on');
    expect(result.ok).toBe(false);
  });
});

describe('programme availability — existing assignments', () => {
  it('deducts buses and drivers assigned to overlapping open legs', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4')],
      legs: [
        openLegRow({
          id: 'leg-x', assignment_id: 'a1', bus_id: 'b1', driver_id: 'u2', approval_status: 'approved',
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 4 })] });
    const leg = result.legs[0];
    expect(leg.vehiclesAvailable).toBe(3);
    expect(leg.driversAvailable).toBe(3);
    expect(leg.vehiclesShort).toBe(1);
    expect(leg.driversShort).toBe(1);
    expect(leg.status).toBe('not_available');
  });

  it('ignores non-overlapping legs, rejected assignments and the excluded trip', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4')],
      legs: [
        openLegRow({ id: 'leg-later', departure_time: '12:00:00', arrival_time: '14:00:00', assignment_id: 'a1', bus_id: 'b1', driver_id: 'u2' }),
        openLegRow({ id: 'leg-rejected', assignment_id: 'a2', bus_id: 'b2', driver_id: 'u3', approval_status: 'rejected' }),
        openLegRow({ id: 'leg-own', trip_id: 'own-trip', assignment_id: 'a3', bus_id: 'b3', driver_id: 'u4' }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 4 })],
      excludeTripId: 'own-trip',
    });
    const leg = result.legs[0];
    expect(leg.vehiclesAvailable).toBe(4);
    expect(leg.driversAvailable).toBe(4);
    expect(leg.status).toBe('available');
  });

  it('counts second drivers as busy too', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2')],
      drivers: [driver('u1'), driver('u2')],
      legs: [
        openLegRow({ id: 'leg-x', assignment_id: 'a1', bus_id: null, partner_vehicle_id: 'pv1', second_driver_id: 'u2', partner_driver_id: 'pd1' }),
      ],
    });
    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2 })] });
    expect(result.legs[0].driversAvailable).toBe(1);
    expect(result.legs[0].driversShort).toBe(1);
    // buses untouched (partner vehicle assignment)
    expect(result.legs[0].vehiclesAvailable).toBe(2);
    expect(result.legs[0].status).toBe('partly_available');
  });
});

describe('programme availability — temporary holds (D13)', () => {
  const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const hold = (over: Record<string, any> = {}) => ({
    id: 'h1', booking_id: 'other-booking', trip_id: null, leg_date: BASE_DATE,
    departure_time: '08:00:00', arrival_time: '10:00:00',
    vehicle_type: 'Bus', vehicle_count: 2, status: 'active', expires_at: futureIso(), ...over,
  });

  it('reduces available vehicles by active unexpired holds of other bookings', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4')],
      drivers: [driver('u1'), driver('u2'), driver('u3')],
      holds: [hold()],
    });
    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 3 })] });
    expect(result.legs[0].vehiclesAvailable).toBe(2);
    expect(result.legs[0].vehiclesShort).toBe(1);
    expect(result.legs[0].status).toBe('not_available');
  });

  it('skips holds of the excluded booking, other vehicle types, non-overlapping times and expired holds', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4')],
      holds: [
        hold({ id: 'h-own', booking_id: 'own-booking' }),
        hold({ id: 'h-type', vehicle_type: 'Coaster' }),
        hold({ id: 'h-later', departure_time: '12:00:00', arrival_time: '14:00:00' }),
        hold({ id: 'h-expired', expires_at: new Date(Date.now() - 60000).toISOString() }),
        hold({ id: 'h-released', status: 'released' }),
      ],
    });
    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 4 })],
      excludeBookingId: 'own-booking',
    });
    expect(result.legs[0].vehiclesAvailable).toBe(4);
    expect(result.legs[0].status).toBe('available');
  });
});

describe('programme availability — confirmed legs not yet assigned', () => {
  it('reserves remaining vehicles for a confirmed programme leg with no assignments (5 buses, two 3-bus bookings)', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4'), bus('b5')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4'), driver('u5')],
      legs: [
        openLegRow({
          id: 'prog-leg', trip_id: 'prog-trip', trip_program_status: 'confirmed',
          required_vehicle_count: 3, trip_vehicle_count: 3, assignment_id: null,
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 3 })] });
    const leg = result.legs[0];
    expect(leg.vehiclesAvailable).toBe(2);
    expect(leg.driversAvailable).toBe(2);
    expect(leg.vehiclesShort).toBe(1);
    expect(leg.driversShort).toBe(1);
    expect(leg.status).toBe('not_available');
    expect(result.ok).toBe(false);
  });

  it('does not reserve for draft programme legs and subtracts assigned own buses from confirmed demand', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4'), bus('b5')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4'), driver('u5')],
      legs: [
        openLegRow({ id: 'draft-leg', trip_id: 'draft-trip', trip_program_status: 'draft', required_vehicle_count: 3, assignment_id: null }),
        openLegRow({
          id: 'conf-leg', trip_id: 'conf-trip', trip_program_status: 'confirmed',
          required_vehicle_count: 3, trip_vehicle_count: 3,
          assignment_id: 'a1', bus_id: 'b1', driver_id: 'u1', approval_status: 'approved',
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 3 })] });
    // 5 buses - 1 assigned (b1) - 2 remaining demand = 2 free; drivers same.
    expect(result.legs[0].vehiclesAvailable).toBe(2);
    expect(result.legs[0].driversAvailable).toBe(2);
  });

  it('ignores demand from cancelled programme trips', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3')],
      drivers: [driver('u1'), driver('u2'), driver('u3')],
      legs: [
        openLegRow({ id: 'cancelled-prog', trip_program_status: 'cancelled', required_vehicle_count: 3 }),
      ],
    });
    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 3 })] });
    expect(result.legs[0].vehiclesAvailable).toBe(3);
    expect(result.legs[0].status).toBe('available');
  });
});

describe('programme availability — drivers', () => {
  it('excludes drivers on approved leave or with expired licence/medical fitness', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2')],
      drivers: [
        driver('u1'),
        driver('u2'),
        driver('u3', { license_expiry: '2020-01-01' }),
        driver('u4', { medical_fitness_expiry: '2020-01-01' }),
      ],
      leaves: [{ driver_id: 'd-u2', start_date: shiftDate(BASE_DATE, -1), end_date: shiftDate(BASE_DATE, 1) }],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2 })] });
    const leg = result.legs[0];
    expect(leg.vehiclesAvailable).toBe(2);
    expect(leg.driversAvailable).toBe(1);
    expect(leg.vehiclesShort).toBe(0);
    expect(leg.driversShort).toBe(1);
    expect(leg.status).toBe('partly_available');
    expect(leg.reason).toContain('2 vehicles free (2 needed), 1 driver free (2 needed) on');
  });
});

describe('programme availability — partner vehicles and alternatives', () => {
  it('returns needs_partner when short on vehicles and a matching partner vehicle exists, with partner alternative', async () => {
    setupDb({
      buses: [bus('b1')],
      drivers: [driver('u1'), driver('u2')],
      partners: [{ id: 'pv1', vehicle_type: 'Bus', capacity_seated: 45 }],
    });

    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2 })] });
    const leg = result.legs[0];
    expect(leg.status).toBe('needs_partner');
    expect(leg.vehiclesShort).toBe(1);
    expect(leg.driversShort).toBe(0);
    const partnerAlt = leg.alternatives.find((a: any) => a.type === 'partner');
    expect(partnerAlt).toBeTruthy();
    expect(partnerAlt.label).toBe('Use a partner vehicle (1 available)');
    expect(partnerAlt.available).toBe(1);
  });

  it('returns not_available without a partner alternative when no partner vehicle matches', async () => {
    setupDb({
      buses: [bus('b1')],
      drivers: [driver('u1'), driver('u2')],
      partners: [{ id: 'pv1', vehicle_type: 'Sedan', capacity_seated: 4 }],
    });
    const result = await checkProgrammeAvailability(TID, { legs: [baseLeg({ requiredVehicleCount: 2 })] });
    expect(result.legs[0].status).toBe('not_available');
    expect(result.legs[0].alternatives.some((a: any) => a.type === 'partner')).toBe(false);
  });

  it('suggests another time the same day when shifting +2h makes the leg available', async () => {
    setupDb({
      buses: [bus('b1')],
      drivers: [driver('u1')],
      legs: [
        openLegRow({
          id: 'busy-morning', departure_time: '08:00:00', arrival_time: '09:30:00',
          assignment_id: 'a1', bus_id: 'b1', driver_id: 'u1', approval_status: 'approved',
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 1, paxPlanned: 40 })],
    });
    const leg = result.legs[0];
    expect(leg.status).toBe('not_available');
    const timeAlt = leg.alternatives.find((a: any) => a.type === 'time');
    expect(timeAlt).toBeTruthy();
    expect(timeAlt.departureTime).toBe('10:00');
    expect(timeAlt.label).toBe('Depart at 10:00');
    expect(timeAlt.legDate).toBe(BASE_DATE);
    // No date alternative: the next day is busy too? Busy leg only on BASE_DATE, so next day IS available -> date alt also present.
    expect(leg.alternatives.some((a: any) => a.type === 'date')).toBe(true);
  });

  it('suggests another date when the next day is fully available', async () => {
    setupDb({
      buses: [bus('b1')],
      drivers: [driver('u1')],
      legs: [
        openLegRow({
          id: 'busy-allday', departure_time: '00:00:00', arrival_time: '23:59:00',
          assignment_id: 'a1', bus_id: 'b1', driver_id: 'u1', approval_status: 'approved',
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 1, paxPlanned: 40 })],
    });
    const leg = result.legs[0];
    expect(leg.status).toBe('not_available');
    const nextDay = shiftDate(BASE_DATE, 1);
    const dateAlt = leg.alternatives.find((a: any) => a.type === 'date' && a.legDate === nextDay);
    expect(dateAlt).toBeTruthy();
    expect(dateAlt.label).toContain('Move to');
    // time alternatives cannot help on a fully blocked day
    expect(leg.alternatives.some((a: any) => a.type === 'time')).toBe(false);
  });

  it('suggests another vehicle type when that fleet type is available and seats the pax', async () => {
    setupDb({
      buses: [bus('b1', 'Bus'), bus('b2', 'Coaster', { capacity_seated: 22 })],
      drivers: [driver('u1'), driver('u2')],
      legs: [
        openLegRow({
          id: 'busy-bus', vehicle_type: 'Bus', leg_vehicle_type: 'Bus', trip_vehicle_type: 'Bus',
          assignment_id: 'a1', bus_id: 'b1', driver_id: 'u1', approval_status: 'approved',
        }),
      ],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 1, paxPlanned: 10 })],
    });
    const leg = result.legs[0];
    expect(leg.status).toBe('not_available');
    const typeAlt = leg.alternatives.find((a: any) => a.type === 'vehicle_type');
    expect(typeAlt).toBeTruthy();
    expect(typeAlt.vehicleType).toBe('Coaster');
    expect(typeAlt.available).toBe(1);
  });

  it('does not suggest a vehicle type too small for the pax', async () => {
    setupDb({
      buses: [bus('b1', 'Bus'), bus('b2', 'Sedan', { capacity_seated: 4 })],
      drivers: [driver('u1'), driver('u2')],
      legs: [
        openLegRow({ id: 'busy-bus', assignment_id: 'a1', bus_id: 'b1', driver_id: 'u1', approval_status: 'approved' }),
      ],
    });
    const result = await checkProgrammeAvailability(TID, {
      legs: [baseLeg({ requiredVehicleCount: 1, paxPlanned: 10 })],
    });
    expect(result.legs[0].alternatives.some((a: any) => a.type === 'vehicle_type')).toBe(false);
  });
});

describe('programme availability — same-programme leg accumulation (FIX 9)', () => {
  it('compounds bus and driver usage across overlapping legs of the same programme', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3')],
      drivers: [driver('u1'), driver('u2'), driver('u3')],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [
        baseLeg({ departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
        baseLeg({ departureTime: '09:00', arrivalTime: '11:00', requiredVehicleCount: 2, paxPlanned: 40 }),
      ],
    });

    expect(result.ok).toBe(false);
    const [first, second] = result.legs;
    // Leg 1 sees the full free fleet.
    expect(first.status).toBe('available');
    expect(first.vehiclesAvailable).toBe(3);
    expect(first.driversAvailable).toBe(3);
    // Leg 2 must not double-book the 2 buses + 2 drivers claimed by leg 1.
    expect(second.vehiclesAvailable).toBe(1);
    expect(second.driversAvailable).toBe(1);
    expect(second.vehiclesShort).toBe(1);
    expect(second.driversShort).toBe(1);
    expect(second.status).toBe('not_available');
    expect(second.reason).toContain('1 vehicle free (2 needed), 1 driver free (2 needed) on');
  });

  it('reports reduced but sufficient capacity for a second overlapping leg when the fleet is large enough', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2'), bus('b3'), bus('b4')],
      drivers: [driver('u1'), driver('u2'), driver('u3'), driver('u4')],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [
        baseLeg({ departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
        baseLeg({ departureTime: '08:30', arrivalTime: '10:30', requiredVehicleCount: 2, paxPlanned: 40 }),
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.legs[0].vehiclesAvailable).toBe(4);
    expect(result.legs[0].driversAvailable).toBe(4);
    expect(result.legs[1].status).toBe('available');
    expect(result.legs[1].vehiclesAvailable).toBe(2);
    expect(result.legs[1].driversAvailable).toBe(2);
    expect(result.legs[1].vehiclesShort).toBe(0);
    expect(result.legs[1].driversShort).toBe(0);
  });

  it('does not compound non-overlapping same-day legs', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2')],
      drivers: [driver('u1'), driver('u2')],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [
        baseLeg({ departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
        baseLeg({ departureTime: '12:00', arrivalTime: '14:00', requiredVehicleCount: 2, paxPlanned: 40 }),
      ],
    });

    expect(result.ok).toBe(true);
    for (const leg of result.legs) {
      expect(leg.status).toBe('available');
      expect(leg.vehiclesAvailable).toBe(2);
      expect(leg.driversAvailable).toBe(2);
    }
  });

  it('does not compound legs on different dates', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2')],
      drivers: [driver('u1'), driver('u2')],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [
        baseLeg({ legDate: BASE_DATE, departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
        baseLeg({ legDate: shiftDate(BASE_DATE, 1), departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
      ],
    });

    expect(result.ok).toBe(true);
    for (const leg of result.legs) {
      expect(leg.status).toBe('available');
      expect(leg.vehiclesAvailable).toBe(2);
      expect(leg.driversAvailable).toBe(2);
    }
  });

  it('keeps alternatives consistent with earlier programme-leg consumption', async () => {
    setupDb({
      buses: [bus('b1'), bus('b2')],
      drivers: [driver('u1'), driver('u2')],
    });

    const result = await checkProgrammeAvailability(TID, {
      legs: [
        baseLeg({ departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 2, paxPlanned: 40 }),
        baseLeg({ departureTime: '08:00', arrivalTime: '10:00', requiredVehicleCount: 1, paxPlanned: 20 }),
      ],
    });

    expect(result.legs[0].status).toBe('available');
    const second = result.legs[1];
    expect(second.status).toBe('not_available');
    expect(second.vehiclesAvailable).toBe(0);
    expect(second.driversAvailable).toBe(0);
    // Moving to 10:00–12:00 no longer overlaps leg 1 → full free fleet returns.
    const timeAlt = second.alternatives.find((a: any) => a.type === 'time');
    expect(timeAlt).toBeTruthy();
    expect(timeAlt.departureTime).toBe('10:00');
    expect(timeAlt.available).toBe(2);
  });
});

describe('programme availability — exported helpers', () => {
  it('computes overlaps, times and required vehicles', () => {
    expect(windowsOverlap(480, 600, 600, 720)).toBe(false);
    expect(windowsOverlap(480, 600, 540, 660)).toBe(true);
    expect(timeToMinutes('08:30:00', 0)).toBe(510);
    expect(timeToMinutes(null, 60)).toBe(60);
    expect(minutesToTime(510)).toBe('08:30');
    expect(resolveRequiredVehicles({ paxPlanned: 100, vehicleType: 'Bus' }, DEFAULT_TRIP_SETTINGS)).toBe(3);
    expect(resolveRequiredVehicles({ paxPlanned: 50, vehicleType: 'Coaster' }, DEFAULT_TRIP_SETTINGS)).toBe(3);
    expect(resolveRequiredVehicles({ requiredVehicleCount: 4, paxPlanned: 10, vehicleType: 'Bus' }, DEFAULT_TRIP_SETTINGS)).toBe(4);
    expect(resolveRequiredVehicles({ paxPlanned: 10, vehicleType: 'Unknown' }, DEFAULT_TRIP_SETTINGS)).toBe(1);
    expect(vehicleTypeMatches('bus', 'Bus')).toBe(true);
    expect(vehicleTypeMatches('Coaster', 'Bus')).toBe(false);
    expect(vehicleTypeMatches(null, null)).toBe(true);
  });
});

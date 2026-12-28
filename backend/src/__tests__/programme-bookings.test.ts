import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

jest.mock('../services/customerCommunicationService', () => ({
  sendBookingConfirmationEmail: () => Promise.resolve(undefined),
  sendPaymentReceipt: () => Promise.resolve(undefined),
  sendCancellationNotification: () => Promise.resolve(undefined),
}));

jest.mock('../services/programmeAvailabilityService', () => ({
  checkProgrammeAvailability: jest.fn(),
}));

jest.mock('../services/vehicleHoldService', () => ({
  convertHoldsForBooking: jest.fn().mockResolvedValue([]),
}));

jest.mock('../services/tripAutoLegService', () => {
  const actual = jest.requireActual('../services/tripAutoLegService');
  return { ...actual, recalcTripAutoLegs: jest.fn() };
});

jest.mock('../services/tripService', () => ({
  createTrip: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 't1';
const CID = 'c1';
const BID = 'pb1';

const { createBooking, updateBooking, listBookings, confirmProgrammeBooking, getProgrammeAvailability } =
  require('../services/bookingService');
const { checkProgrammeAvailability } = require('../services/programmeAvailabilityService');
const { recalcTripAutoLegs } = require('../services/tripAutoLegService');
const { createTrip } = require('../services/tripService');
const { convertHoldsForBooking } = require('../services/vehicleHoldService');

const mockCheck = checkProgrammeAvailability as jest.Mock;
const mockRecalc = recalcTripAutoLegs as jest.Mock;
const mockCreateTrip = createTrip as jest.Mock;
const mockConvertHolds = convertHoldsForBooking as jest.Mock;

const FLIGHTS = [
  { flightNo: 'SV123', airline: 'Saudia', from: 'JED', to: 'MED', date: '2026-12-20', time: '09:30', flightType: 'arrival' },
  { flightNo: 'SV456', airline: 'Saudia', from: 'MED', to: 'JED', date: '2026-12-24', time: '18:00', flightType: 'departure' },
];
const HOTELS = [{ city: 'Makkah', hotel: 'Hilton', from: '2026-12-20', to: '2026-12-24' }];
const PROGRAMME_JSON = {
  noOfPax: 40,
  vehicleType: 'Bus',
  vehicleCount: 1,
  legs: [
    { origin: 'JED', destination: 'Makkah Hotel', legDate: '2026-12-20', departureTime: '09:30', routeType: 'arrival', vehicleType: 'Bus', paxPlanned: 40 },
    { origin: 'Makkah Hotel', destination: 'MED', legDate: '2026-12-24', departureTime: '15:00', routeType: 'departure', vehicleType: 'Bus', paxPlanned: 40 },
  ],
};

function programmeRow(over: Record<string, any> = {}) {
  return {
    id: BID, tenant_id: TID, customer_id: CID, trip_id: null,
    booking_reference: 'BK-2026-0100', number_of_passengers: 40, seat_numbers: [],
    total_amount: '12000.00', paid_amount: '2000.00', balance: '10000.00',
    status: 'draft', booking_date: '2026-12-27', payment_status: 'partial',
    notes: 'VIP group', cancel_reason: null, cancelled_at: null, refunded_at: null,
    created_at: '2026-12-27', updated_at: '2026-12-27',
    channel: 'internal', booking_type: 'programme',
    group_name: 'Al Noor Group', group_no: 'G-12', nusuk_group_no: 'NUS-9',
    supervisor_name: 'Supervisor Ali', supervisor_phone: '0500000000',
    flights: FLIGHTS, hotels: HOTELS, programme_json: PROGRAMME_JSON, language: 'en',
    shortage_override_reason: null, shortage_override_by: null, shortage_override_at: null,
    customer_name: 'Al Noor Travels', customer_phone: '0550000000', customer_email: null,
    customer_is_company: true, customer_company_name: 'Al Noor Travels',
    scheduled_date: null, scheduled_start_time: null, scheduled_end_time: null,
    trip_status: null, trip_type: null, route_name: null, origin: null, destination: null,
    bus_plate: null, bus_make: null, bus_model: null,
    trip_number: null, legs_total: 0, legs_assigned: 0, arrival_date: null, departure_date: null,
    ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockCheck.mockResolvedValue({ ok: true, legs: [] });
  mockConvertHolds.mockResolvedValue([]);
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('programme bookings — create draft (D11)', () => {
  it('creates a programme booking draft with group, flights, hotels and pax from programme_json', async () => {
    const row = programmeRow();
    mockQ1
      .mockResolvedValueOnce({ id: CID }) // customer exists
      .mockResolvedValueOnce(null) // next booking reference
      .mockResolvedValueOnce(row) // INSERT ... RETURNING *
      .mockResolvedValueOnce(row); // requireBooking in getBookingById

    const booking = await createBooking(TID, {
      customer_id: CID,
      booking_type: 'programme',
      group_name: 'Al Noor Group',
      group_no: 'G-12',
      nusuk_group_no: 'NUS-9',
      supervisor_name: 'Supervisor Ali',
      supervisor_phone: '0500000000',
      flights: FLIGHTS,
      hotels: HOTELS,
      programme_json: PROGRAMME_JSON,
      total_amount: 12000,
      paid_amount: 2000,
      notes: 'VIP group',
    } as any);

    expect(booking.bookingType).toBe('programme');
    expect(booking.status).toBe('draft');
    expect(booking.groupName).toBe('Al Noor Group');
    expect(booking.groupNo).toBe('G-12');
    expect(booking.nusukGroupNo).toBe('NUS-9');
    expect(booking.supervisorName).toBe('Supervisor Ali');
    expect(booking.supervisorPhone).toBe('0500000000');
    expect(booking.numberOfPassengers).toBe(40);
    expect(booking.flights).toHaveLength(2);
    expect(booking.hotels).toHaveLength(1);
    expect(booking.programmeJson).toMatchObject({ noOfPax: 40, vehicleType: 'Bus' });
    expect(booking.paymentStatus).toBe('partial');

    const insertCall = mockQ1.mock.calls.find((call: any[]) => String(call[0]).includes('INSERT INTO bookings'));
    expect(insertCall).toBeTruthy();
    const sql = String(insertCall![0]);
    expect(sql).toContain("'draft'");
    expect(sql).toContain("'programme'");
    expect(insertCall![1]).toContain(40);
    // Seats/trip validation skipped: the second queryOne was the reference lookup, not a trip context.
    expect(String(mockQ1.mock.calls[1][0])).toContain('booking_reference');
  });
});

describe('programme bookings — list summary (D11)', () => {
  it('returns legs assigned/total, arrival/departure dates and trip number', async () => {
    mockQ1.mockResolvedValue({ count: '1' });
    mockQ.mockResolvedValue([
      programmeRow({
        trip_id: 'trip-1', status: 'confirmed', trip_number: 'TR-2026-0007',
        trip_status: 'scheduled', legs_total: 5, legs_assigned: 2,
        arrival_date: '2026-12-20', departure_date: '2026-12-24',
      }),
    ]);

    const result = await listBookings(TID, { page: 1, pageSize: 50 } as any);

    expect(result.data).toHaveLength(1);
    const row = result.data[0];
    expect(row.bookingType).toBe('programme');
    expect(row.legsTotal).toBe(5);
    expect(row.legsAssigned).toBe(2);
    expect(row.arrivalDate).toBe('2026-12-20');
    expect(row.departureDate).toBe('2026-12-24');
    expect(row.tripNumber).toBe('TR-2026-0007');
    expect(row.tripStatus).toBe('scheduled');

    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('legs_assigned');
    expect(sql).toContain('arrival_date');
    expect(sql).toContain('departure_date');
  });
});

describe('programme bookings — update draft', () => {
  it('allows editing programme fields while draft', async () => {
    const updated = programmeRow({ group_name: 'Updated Group', number_of_passengers: 50, paid_amount: '3000.00' });
    mockQ1
      .mockResolvedValueOnce(programmeRow())
      .mockResolvedValueOnce(updated);

    const result = await updateBooking(TID, BID, {
      group_name: 'Updated Group',
      flights: [FLIGHTS[0]],
      programme_json: { noOfPax: 50, vehicleType: 'Bus' },
      paid_amount: 3000,
    } as any);

    expect(result.groupName).toBe('Updated Group');
    const updateCall = mockQ.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE bookings SET'));
    expect(updateCall).toBeTruthy();
    const sql = String(updateCall![0]);
    expect(sql).toContain('group_name =');
    expect(sql).toContain('flights =');
    expect(sql).toContain('programme_json =');
    expect(updateCall![1]).toContain('Updated Group');
    expect(updateCall![1]).toContain(50);
  });

  it('rejects programme field edits once the booking is no longer draft', async () => {
    mockQ1.mockResolvedValueOnce(programmeRow({ status: 'confirmed', trip_id: 'trip-1' }));
    await expect(updateBooking(TID, BID, { group_name: 'Nope' } as any))
      .rejects.toThrow('draft status');
    expect(mockQ.mock.calls.some((c: any[]) => String(c[0]).includes('UPDATE bookings SET'))).toBe(false);
  });
});

describe('programme bookings — confirm (D11/D12)', () => {
  it('creates the trip, links both ways, converts holds and returns the confirmed booking', async () => {
    const confirmedRow = programmeRow({
      status: 'confirmed', trip_id: 'trip-new', trip_number: 'TR-2026-0101',
      legs_total: 2, legs_assigned: 0, arrival_date: '2026-12-20', departure_date: '2026-12-24',
    });
    mockQ1
      .mockResolvedValueOnce(programmeRow()) // requireBooking
      .mockResolvedValueOnce({ id: CID }) // customer exists
      .mockResolvedValueOnce(confirmedRow); // requireBooking in final getBookingById
    mockCreateTrip.mockResolvedValue({ id: 'trip-new', tripNumber: 'TR-2026-0101' });

    const result = await confirmProgrammeBooking(
      TID, BID, { userId: 'u1', roles: ['operations_manager'] }, {},
    );

    expect(mockCheck).toHaveBeenCalledWith(TID, expect.objectContaining({ excludeBookingId: BID }));
    expect(mockCreateTrip).toHaveBeenCalledWith(
      TID,
      'u1',
      expect.objectContaining({
        tripTitle: 'Al Noor Group',
        agentId: CID,
        groupNo: 'G-12',
        groupLeader: 'Supervisor Ali',
        groupLeaderNo: '0500000000',
        noOfPax: 40,
        vehicleType: 'Bus',
        sellingPrice: 12000,
        scheduledDate: '2026-12-20',
        scheduledStartTime: '09:30',
        nusukInfo: { groupNo: 'NUS-9' },
      }),
    );
    const tripInput = mockCreateTrip.mock.calls[0][2];
    expect(tripInput.legs).toHaveLength(2);
    expect(tripInput.legs[0]).toMatchObject({ origin: 'JED', destination: 'Makkah Hotel', legDate: '2026-12-20' });

    const tripLink = mockQ.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE trips SET booking_id'));
    expect(tripLink).toBeTruthy();
    expect(tripLink![1]).toEqual([BID, 'trip-new', TID]);
    expect(String(tripLink![0])).toContain("program_status = 'confirmed'");

    const bookingLink = mockQ.mock.calls.find((c: any[]) =>
      String(c[0]).includes('UPDATE bookings') && String(c[0]).includes("status = 'confirmed'"));
    expect(bookingLink).toBeTruthy();
    expect(bookingLink![1]).toEqual(['trip-new', BID, TID, 'u1']);
    expect(String(bookingLink![0])).not.toContain('shortage_override_reason');

    expect(mockConvertHolds).toHaveBeenCalledWith(TID, BID, 'trip-new');
    expect(result.status).toBe('confirmed');
    expect(result.tripId).toBe('trip-new');
    expect(result.tripNumber).toBe('TR-2026-0101');
  });

  it('derives legs from flights/hotels via recalcTripAutoLegs when no explicit legs exist', async () => {
    const noLegsJson = { noOfPax: 40, vehicleType: 'Bus', vehicleCount: 1 };
    mockQ1
      .mockResolvedValueOnce(programmeRow({ programme_json: noLegsJson }))
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce(programmeRow({ programme_json: noLegsJson, status: 'confirmed', trip_id: 'trip-new' }));
    mockRecalc.mockResolvedValue([
      { origin: 'JED', destination: 'Makkah Hotel', legDate: '2026-12-20', departureTime: '11:00', routeType: 'arrival', source: 'auto' },
    ]);
    mockCreateTrip.mockResolvedValue({ id: 'trip-new' });

    await confirmProgrammeBooking(TID, BID, { userId: 'u1', roles: ['company_admin'] }, {});

    expect(mockRecalc).toHaveBeenCalledWith(TID, expect.objectContaining({
      vehicleType: 'Bus', flights: FLIGHTS, hotels: HOTELS, currentLegs: [],
    }));
    const tripInput = mockCreateTrip.mock.calls[0][2];
    expect(tripInput.legs).toHaveLength(1);
    expect(tripInput.legs[0]).toMatchObject({ origin: 'JED', destination: 'Makkah Hotel', legDate: '2026-12-20' });
  });

  it('rejects confirmation when no flights/hotels/legs can produce legs', async () => {
    mockQ1
      .mockResolvedValueOnce(programmeRow({ programme_json: { noOfPax: 40 }, flights: [], hotels: [] }))
      .mockResolvedValueOnce({ id: CID });
    mockRecalc.mockResolvedValue([]);

    await expect(confirmProgrammeBooking(TID, BID, { userId: 'u1', roles: ['company_admin'] }, {}))
      .rejects.toMatchObject({
        statusCode: 422,
        errors: [{ message: expect.stringContaining('Add flights/hotels or programme legs') }],
      });
    expect(mockCreateTrip).not.toHaveBeenCalled();
  });

  it('refuses confirmation with 409 and per-leg shortage messages when no override reason is given', async () => {
    mockQ1
      .mockResolvedValueOnce(programmeRow())
      .mockResolvedValueOnce({ id: CID });
    mockCheck.mockResolvedValue({
      ok: false,
      legs: [
        {
          index: 0, legDate: '2026-12-20', departureTime: '09:30', status: 'not_available',
          reason: 'Only 1 of 3 vehicles and 1 of 3 drivers are free on 20 Dec 09:30',
          vehiclesAvailable: 1, driversAvailable: 1, vehiclesShort: 2, driversShort: 2,
          requiredVehicles: 3, alternatives: [],
        },
      ],
    });

    let caught: any;
    try {
      await confirmProgrammeBooking(TID, BID, { userId: 'u1', roles: ['operations_manager'] }, {});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(caught.statusCode).toBe(409);
    expect(caught.message).toBe('Vehicle or driver shortage for this programme');
    expect(caught.errors[0].message).toContain('Only 1 of 3 vehicles and 1 of 3 drivers are free on 20 Dec 09:30');
    expect(mockCreateTrip).not.toHaveBeenCalled();
  });

  it('rejects a shortage override without the bookingsApprove capability (403)', async () => {
    mockQ1
      .mockResolvedValueOnce(programmeRow())
      .mockResolvedValueOnce({ id: CID });
    mockCheck.mockResolvedValue({
      ok: false,
      legs: [{ index: 0, legDate: '2026-12-20', status: 'not_available', reason: 'shortage', alternatives: [] }],
    });

    await expect(confirmProgrammeBooking(
      TID, BID, { userId: 'u2', roles: ['customer_service'] },
      { shortageOverrideReason: 'Client insists' },
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(mockCreateTrip).not.toHaveBeenCalled();
  });

  it('confirms with a shortage override by an approver and stores the reason/actor/time', async () => {
    const confirmedRow = programmeRow({
      status: 'confirmed', trip_id: 'trip-new',
      shortage_override_reason: 'Client approved partner buses',
      shortage_override_by: 'u1', shortage_override_at: '2026-12-27T10:00:00Z',
    });
    mockQ1
      .mockResolvedValueOnce(programmeRow())
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce(confirmedRow);
    mockCheck.mockResolvedValue({
      ok: false,
      legs: [{ index: 0, legDate: '2026-12-20', status: 'needs_partner', reason: 'Only 2 of 3 vehicles...', alternatives: [] }],
    });
    mockCreateTrip.mockResolvedValue({ id: 'trip-new' });

    const result = await confirmProgrammeBooking(
      TID, BID, { userId: 'u1', roles: ['operations_manager'] },
      { shortageOverrideReason: 'Client approved partner buses' },
    );

    expect(mockCreateTrip).toHaveBeenCalled();
    const bookingLink = mockQ.mock.calls.find((c: any[]) =>
      String(c[0]).includes('UPDATE bookings') && String(c[0]).includes('shortage_override_reason = $5'));
    expect(bookingLink).toBeTruthy();
    expect(String(bookingLink![0])).toContain('shortage_override_by = $6');
    expect(String(bookingLink![0])).toContain('shortage_override_at = NOW()');
    expect(bookingLink![1]).toEqual(['trip-new', BID, TID, 'u1', 'Client approved partner buses', 'u1']);
    expect(result.shortageOverrideReason).toBe('Client approved partner buses');
  });

  it('rejects seat bookings and non-draft programme bookings with a conflict', async () => {
    mockQ1.mockResolvedValueOnce(programmeRow({ booking_type: 'seat', status: 'pending' }));
    await expect(confirmProgrammeBooking(TID, BID, { userId: 'u1', roles: ['company_admin'] }, {}))
      .rejects.toThrow('Only programme bookings');

    mockQ1.mockResolvedValueOnce(programmeRow({ status: 'confirmed', trip_id: 'trip-1' }));
    await expect(confirmProgrammeBooking(TID, BID, { userId: 'u1', roles: ['company_admin'] }, {}))
      .rejects.toThrow('cannot be confirmed from status confirmed');
  });

  it('checks availability for the booking draft legs via getProgrammeAvailability', async () => {
    mockQ1.mockResolvedValueOnce(programmeRow());
    mockCheck.mockResolvedValue({ ok: true, legs: [{ index: 0, status: 'available', alternatives: [] }] });

    const result = await getProgrammeAvailability(TID, BID);

    expect(mockCheck).toHaveBeenCalledWith(TID, expect.objectContaining({
      excludeBookingId: BID,
      legs: expect.arrayContaining([
        expect.objectContaining({ legDate: '2026-12-20', origin: 'JED', requiredVehicleCount: 1 }),
      ]),
    }));
    expect(result.ok).toBe(true);
  });
});

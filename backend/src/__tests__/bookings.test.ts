import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

jest.mock('../services/customerCommunicationService', () => ({
  sendBookingConfirmationEmail: () => Promise.resolve(undefined),
  sendPaymentReceipt: () => Promise.resolve(undefined),
  sendCancellationNotification: () => Promise.resolve(undefined),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 't1', CID = 'c1', TRIP = 'tr1';

const TRIP_CTX = {
  id: TRIP, tenant_id: TID, status: 'scheduled', scheduled_date: '2099-08-20',
  scheduled_start_time: '08:00:00', actual_start_time: null, route_id: 'r1', bus_id: 'b1',
  route_name: 'Jeddah-Makkah', origin: 'Jeddah', destination: 'Makkah',
  capacity_seated: 50, capacity_standing: 0, plate_number: 'SEUM-100',
  no_of_pax: null, manifest_pax: 0,
};

const BOOKING = {
  id: 'bk1', tenant_id: TID, customer_id: CID, trip_id: TRIP,
  booking_reference: 'BK-2026-0001', number_of_passengers: 2,
  seat_numbers: [5, 6], total_amount: '400.00', paid_amount: '200.00',
  balance: '200.00', status: 'pending', booking_date: '2026-08-12',
  payment_status: 'partial', notes: null, cancel_reason: null,
  cancelled_at: null, refunded_at: null, created_at: '2026-08-12', updated_at: '2026-08-12',
  customer_name: 'Ahmed Al-Otaibi', customer_phone: '0551234567', customer_email: null,
  customer_is_company: false, customer_company_name: null,
  trip_status: 'scheduled', bus_plate: 'SEUM-100', bus_make: 'Mercedes', bus_model: 'Tourismo',
};

beforeEach(() => { jest.resetAllMocks(); });

describe('createBooking', () => {
  it('creates booking with reference and passengers', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...BOOKING, status: 'pending' })
      .mockResolvedValueOnce({ ...BOOKING, status: 'pending' });
    mockQ
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]); // getPassengers
    const { createBooking } = require('../services/bookingService');
    const b = await createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [5, 6],
      total_amount: 400, paid_amount: 200,
      passengers: [
        { passenger_name: 'Ahmed', seat_number: 5 },
        { passenger_name: 'Omar', seat_number: 6 },
      ],
    });
    expect(b.bookingReference).toMatch(/^BK-2026-\d{4}$/);
    expect(b.paymentStatus).toBe('partial');
    expect(mockQ).toHaveBeenCalledWith(expect.stringContaining('booking_passengers'), expect.anything());
  });

  it('rejects seats already taken', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX });
    mockQ.mockResolvedValueOnce([{ seat: 5 }, { seat: 6 }]);
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [5], total_amount: 100,
    })).rejects.toThrow('already taken');
  });

  it('rejects seat out of range', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX });
    mockQ.mockResolvedValueOnce([]);
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [51], total_amount: 100,
    })).rejects.toThrow('Validation failed');
  });

  it('rejects paid amount exceeding total', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX });
    mockQ.mockResolvedValueOnce([]);
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100, paid_amount: 200,
    })).rejects.toThrow('Validation failed');
  });

  it('rejects booking on completed trip', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX, status: 'completed' });
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100,
    })).rejects.toThrow('not available for booking');
  });

  it('rejects booking on a started (en_route) trip', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX, status: 'en_route' });
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100,
    })).rejects.toThrow('not available for booking');
  });

  it('rejects booking on a delayed trip', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX, status: 'delayed' });
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100,
    })).rejects.toThrow('not available for booking');
  });

  it('rejects booking on a past scheduled trip (B28)', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX, scheduled_date: '2020-01-01' });
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100,
    })).rejects.toThrow('in the past and not available for booking');
  });

  it('rejects booking a seat occupied by the trip group (B28)', async () => {
    mockQ1
      .mockResolvedValueOnce({ id: CID })
      .mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50 });
    mockQ.mockResolvedValueOnce([]);
    const { createBooking } = require('../services/bookingService');
    await expect(createBooking(TID, {
      customer_id: CID, trip_id: TRIP, seat_numbers: [1], total_amount: 100,
    })).rejects.toThrow('already taken');
  });
});

describe('getTripAvailability', () => {
  it('returns capacity, occupied and available seats', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX });
    mockQ.mockResolvedValueOnce([{ seat: 2 }]);
    const { getTripAvailability } = require('../services/bookingService');
    const a = await getTripAvailability(TID, TRIP);
    expect(a.capacity).toBe(50);
    expect(a.occupied).toEqual([2]);
    expect(a.available).toHaveLength(49);
    expect(a.available).not.toContain(2);
  });

  it('counts group passengers as occupied seats (B28)', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50, manifest_pax: 0 });
    mockQ.mockResolvedValueOnce([{ seat: 53 }]);
    const { getTripAvailability } = require('../services/bookingService');
    const a = await getTripAvailability(TID, TRIP);
    expect(a.capacity).toBe(53);
    expect(a.groupPax).toBe(50);
    expect(a.occupied).toEqual([...Array.from({ length: 50 }, (_, i) => i + 1), 53]);
    expect(a.available).toEqual([51, 52]);
    expect(a.bookedCount).toBe(51);
  });

  it('keeps booked seats and fills remaining group seats without double-counting (B28)', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50 });
    mockQ.mockResolvedValueOnce([{ seat: 1 }]);
    const { getTripAvailability } = require('../services/bookingService');
    const a = await getTripAvailability(TID, TRIP);
    expect(a.occupied).toEqual(Array.from({ length: 51 }, (_, i) => i + 1));
    expect(a.available).toEqual([52, 53]);
    expect(a.bookedCount).toBe(51);
  });

  it('prefers trip_passengers manifest count over no_of_pax (B28)', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 10, manifest_pax: 50 });
    mockQ.mockResolvedValueOnce([]);
    const { getTripAvailability } = require('../services/bookingService');
    const a = await getTripAvailability(TID, TRIP);
    expect(a.groupPax).toBe(50);
    expect(a.occupied).toHaveLength(50);
    expect(a.available).toEqual([51, 52, 53]);
  });

  it('caps group occupancy at bus capacity when the group exceeds it (B28)', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 45, no_of_pax: 50 });
    mockQ.mockResolvedValueOnce([]);
    const { getTripAvailability } = require('../services/bookingService');
    const a = await getTripAvailability(TID, TRIP);
    expect(a.occupied).toHaveLength(45);
    expect(a.available).toEqual([]);
    expect(a.bookedCount).toBe(45);
  });

  it('rejects availability for a started or past trip (B28)', async () => {
    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, status: 'en_route' });
    const { getTripAvailability } = require('../services/bookingService');
    await expect(getTripAvailability(TID, TRIP)).rejects.toThrow('not available for booking');

    mockQ1.mockResolvedValueOnce({ ...TRIP_CTX, scheduled_date: '2020-01-01' });
    await expect(getTripAvailability(TID, TRIP)).rejects.toThrow('not available for booking');
  });
});

describe('listBookings', () => {
  it('filters by status and search term', async () => {
    mockQ1.mockResolvedValue({ count: 1 });
    mockQ.mockResolvedValue([{ ...BOOKING }]);
    const { listBookings } = require('../services/bookingService');
    const r = await listBookings(TID, { page: 1, pageSize: 50, status: 'pending', search: 'Ahmed' });
    expect(r.data).toHaveLength(1);
    expect(r.meta.total).toBe(1);
    const sql = mockQ1.mock.calls[0][0] as string;
    expect(sql).toContain('bk.status = $2');
    expect(sql).toContain('ILIKE');
  });
});

describe('booking lifecycle', () => {
  it('confirms a pending booking', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, status: 'pending' })
      .mockResolvedValueOnce({ ...BOOKING, status: 'confirmed' });
    mockQ.mockResolvedValue([]);
    const { confirmBooking } = require('../services/bookingService');
    const b = await confirmBooking(TID, 'bk1');
    expect(b.status).toBe('confirmed');
  });

  it('rejects confirming a cancelled booking', async () => {
    mockQ1.mockResolvedValueOnce({ ...BOOKING, status: 'cancelled' });
    const { confirmBooking } = require('../services/bookingService');
    await expect(confirmBooking(TID, 'bk1')).rejects.toThrow('Only pending bookings');
  });

  it('cancels with reason', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, status: 'confirmed' })
      .mockResolvedValueOnce({ ...BOOKING, status: 'cancelled', cancel_reason: 'Customer request' });
    mockQ.mockResolvedValue([]);
    const { cancelBooking } = require('../services/bookingService');
    const b = await cancelBooking(TID, 'bk1', 'Customer request');
    expect(b.status).toBe('cancelled');
    expect(b.cancelReason).toBe('Customer request');
  });

  it('requires a reason to cancel', async () => {
    mockQ1.mockResolvedValueOnce({ ...BOOKING, status: 'confirmed' });
    const { cancelBooking } = require('../services/bookingService');
    await expect(cancelBooking(TID, 'bk1', '   ')).rejects.toThrow('Validation failed');
  });

  it('refunds paid booking and zeroes paid amount', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, status: 'confirmed', paid_amount: '200.00' })
      .mockResolvedValueOnce({ ...BOOKING, status: 'refunded', paid_amount: '0.00', balance: '400.00' });
    mockQ.mockResolvedValue([]);
    const { refundBooking } = require('../services/bookingService');
    const b = await refundBooking(TID, 'bk1');
    expect(b.status).toBe('refunded');
    const vals = mockQ.mock.calls[0][1] as any[];
    expect(vals).toContain(400);
  });

  it('rejects refund when nothing was paid', async () => {
    mockQ1.mockResolvedValueOnce({ ...BOOKING, status: 'confirmed', paid_amount: '0.00' });
    const { refundBooking } = require('../services/bookingService');
    await expect(refundBooking(TID, 'bk1')).rejects.toThrow('Validation failed');
  });

  it('updates seats with conflict exclusion', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING })
      .mockResolvedValueOnce({ ...TRIP_CTX })
      .mockResolvedValueOnce({ seat_numbers: [5, 6] })
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [7, 8] });
    mockQ
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const { updateBooking } = require('../services/bookingService');
    const b = await updateBooking(TID, 'bk1', { seat_numbers: [7, 8] });
    expect(b.seatNumbers).toEqual([7, 8]);
    const vals = mockQ.mock.calls[0][1] as any[];
    expect(vals).toContain('bk1');
  });
});

describe('updateBooking seat edits (B28 follow-ups)', () => {
  it('allows seat edits on an en_route trip (bookable checks skipped)', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING })
      .mockResolvedValueOnce({ ...TRIP_CTX, status: 'en_route', actual_start_time: '2026-08-20T08:00:00Z' })
      .mockResolvedValueOnce({ seat_numbers: [5, 6] })
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [7, 8] });
    mockQ.mockResolvedValue([]);
    const { updateBooking } = require('../services/bookingService');
    const b = await updateBooking(TID, 'bk1', { seat_numbers: [7, 8] });
    expect(b.seatNumbers).toEqual([7, 8]);
    const updateCall = mockQ.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE bookings SET'));
    expect(updateCall).toBeDefined();
    expect(updateCall![1]).toContain('bk1');
  });

  it('allows seat edits on a past scheduled trip', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING })
      .mockResolvedValueOnce({ ...TRIP_CTX, scheduled_date: '2020-01-01' })
      .mockResolvedValueOnce({ seat_numbers: [5, 6] })
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [9, 10] });
    mockQ.mockResolvedValue([]);
    const { updateBooking } = require('../services/bookingService');
    const b = await updateBooking(TID, 'bk1', { seat_numbers: [9, 10] });
    expect(b.seatNumbers).toEqual([9, 10]);
    expect(mockQ.mock.calls.some((c: any[]) => String(c[0]).includes('UPDATE bookings SET'))).toBe(true);
  });

  it('keeps its own seats when group pax fills the lowest remaining seats', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [1, 2] })
      .mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50, manifest_pax: 0 })
      .mockResolvedValueOnce({ seat_numbers: [1, 2] })
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [1, 2] });
    mockQ.mockResolvedValue([]);
    const { updateBooking } = require('../services/bookingService');
    const b = await updateBooking(TID, 'bk1', { seat_numbers: [1, 2] });
    expect(b.seatNumbers).toEqual([1, 2]);
    expect(mockQ.mock.calls.some((c: any[]) => String(c[0]).includes('UPDATE bookings SET'))).toBe(true);
  });

  it('rejects choosing a seat held by the group', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [1, 2] })
      .mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50, manifest_pax: 0 })
      .mockResolvedValueOnce({ seat_numbers: [1, 2] });
    mockQ.mockResolvedValueOnce([]);
    const { updateBooking } = require('../services/bookingService');
    await expect(updateBooking(TID, 'bk1', { seat_numbers: [3] }))
      .rejects.toThrow('Seat 3 is already taken');
  });

  it('allows a seat outside the group range when own seats are reserved', async () => {
    mockQ1
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [1, 2] })
      .mockResolvedValueOnce({ ...TRIP_CTX, capacity_seated: 53, no_of_pax: 50, manifest_pax: 0 })
      .mockResolvedValueOnce({ seat_numbers: [1, 2] })
      .mockResolvedValueOnce({ ...BOOKING, seat_numbers: [53] });
    mockQ.mockResolvedValue([]);
    const { updateBooking } = require('../services/bookingService');
    const b = await updateBooking(TID, 'bk1', { seat_numbers: [53] });
    expect(b.seatNumbers).toEqual([53]);
    expect(mockQ.mock.calls.some((c: any[]) => String(c[0]).includes('UPDATE bookings SET'))).toBe(true);
  });
});

describe('generateTicketPdf', () => {
  it('produces a pdf buffer', async () => {
    mockQ1.mockResolvedValueOnce({ ...BOOKING, status: 'confirmed' });
    mockQ.mockResolvedValue([
      { id: 'p1', booking_id: 'bk1', passenger_name: 'Ahmed', id_number: null, seat_number: 5, age: 30, special_requirements: null },
    ]);
    const { generateTicketPdf } = require('../services/bookingService');
    const buf = await generateTicketPdf(TID, 'bk1');
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(100);
    expect(buf.slice(0, 4).toString()).toBe('%PDF');
  });
});

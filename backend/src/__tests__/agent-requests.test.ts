/**
 * D9 — agent portal: own bookings, programme confirmation PDF, and the agent
 * request flow (agent submits → office approves/rejects).
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: jest.fn(),
}));

jest.mock('../services/legVehicleManifestService', () => ({
  getVehicleManifest: jest.fn(),
}));
jest.mock('../services/invoiceService', () => ({
  getInvoiceDetail: jest.fn(),
  generateInvoicePdf: jest.fn(),
}));
jest.mock('../services/authService', () => ({
  registerUser: jest.fn(),
}));
jest.mock('bcrypt', () => ({
  __esModule: true,
  default: { hash: jest.fn(async () => 'hashed'), compare: jest.fn() },
}));

const mockCreateAuditLog = jest.fn();
jest.mock('../middleware/audit', () => ({
  createAuditLog: (...args: any[]) => mockCreateAuditLog(...args),
}));

const mockCreateBooking = jest.fn();
jest.mock('../services/bookingService', () => ({
  createBooking: (...args: any[]) => mockCreateBooking(...args),
}));

const mockCreateNotification = jest.fn((..._args: any[]) => Promise.resolve({ id: 'notif-1' }));
jest.mock('../services/notificationService', () => ({
  createNotification: (...args: any[]) => mockCreateNotification(...args),
}));

import {
  cancelAgentRequest,
  createAgentRequest,
  generateAgentTripConfirmationPdf,
  getAgentBooking,
  listAgentBookings,
  listAgentRequests,
} from '../services/agentPortalService';
import {
  approveAgentRequest,
  listAgentRequests as listOfficeRequests,
  rejectAgentRequest,
} from '../services/agentRequestService';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';

const TID = 'tenant-1';
const UID = 'user-1';
const AGENT_ID = 'agent-1';
const BOOKING_ID = 'booking-1';
const TRIP_ID = 'trip-1';
const REQUEST_ID = 'request-1';

const contextRow = {
  id: AGENT_ID,
  name: 'Al Noor Travel',
  company_name: 'Al Noor Travel Co',
  phone: '+966500000001',
  email: 'agent@example.com',
  address: 'Riyadh',
  user_id: UID,
  user_name: 'Agent Login',
  user_email: 'agent@example.com',
};

const bookingRow = {
  id: BOOKING_ID,
  booking_reference: 'BK-2026-0001',
  booking_type: 'programme',
  status: 'draft',
  payment_status: 'unpaid',
  customer_id: AGENT_ID,
  trip_id: null,
  trip_number: null,
  trip_title: null,
  trip_status: null,
  trip_program_status: null,
  group_name: 'Umrah Group A',
  group_no: 'GRP-1',
  nusuk_group_no: 'NSK-9',
  supervisor_name: 'Ali Hassan',
  supervisor_phone: '+966511111111',
  number_of_passengers: 45,
  total_amount: '5000.00',
  paid_amount: '1000.00',
  balance: '4000.00',
  legs_total: 4,
  legs_assigned: 2,
  arrival_date: new Date('2026-12-20T00:00:00Z'),
  departure_date: '2026-12-24',
  flights: JSON.stringify([{ flightNo: 'SV123', flightType: 'arrival' }]),
  hotels: [{ city: 'Makkah', hotel: 'Hilton' }],
  programme_json: { noOfPax: 45, vehicleType: 'Bus' },
  booking_date: '2026-12-01T10:00:00Z',
  notes: 'VIP',
  language: 'en',
  created_at: '2026-12-01T10:00:00Z',
};

const tripRow = {
  id: TRIP_ID,
  booking_id: BOOKING_ID,
  trip_number: 'TR-2026-0001',
  trip_title: 'Umrah Group',
  scheduled_date: '2026-12-20',
  scheduled_start_time: '08:00',
  no_of_pax: 45,
  status: 'confirmed',
  program_status: 'confirmed',
  ops_status: 'confirmed',
  closing_status: 'open',
  vehicle_type: 'Bus',
  vehicle_count: 1,
  group_leader: 'Ali Hassan',
  group_leader_no: '+966511111111',
  selling_price: '5000.00',
};

function legRow(overrides: Record<string, any> = {}) {
  return {
    id: 'leg-1',
    trip_id: TRIP_ID,
    leg_no: 1,
    leg_code: 'TR-2026-0001-1',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: '2026-12-20',
    departure_time: '08:00',
    arrival_time: '10:00',
    pickup_at: null,
    landing_time: null,
    status: 'scheduled',
    pre_delay_status: null,
    delay_reason: null,
    estimated_at: null,
    started_at: null,
    completed_at: null,
    pax_planned: 45,
    pax_actual: null,
    flight_number: null,
    flight_airline: null,
    vehicles_json: [],
    ...overrides,
  };
}

function requestRow(overrides: Record<string, any> = {}) {
  return {
    id: REQUEST_ID,
    tenant_id: TID,
    agent_id: AGENT_ID,
    requested_by: UID,
    request_type: 'new_booking',
    booking_id: null,
    trip_id: null,
    status: 'pending',
    payload: { bookingType: 'programme', groupName: 'Umrah Group B', noOfPax: 20, vehicleType: 'Bus' },
    reason: null,
    decision_note: null,
    decided_by: null,
    decided_at: null,
    created_at: '2026-12-27T09:00:00Z',
    updated_at: '2026-12-27T09:00:00Z',
    booking_reference: null,
    trip_number: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockQueryOne.mockReset();
  mockQuery.mockReset();
  mockCreateBooking.mockReset();
  mockCreateNotification.mockReset();
  mockCreateNotification.mockResolvedValue({ id: 'notif-1' });
  mockCreateAuditLog.mockReset();
  mockCreateAuditLog.mockResolvedValue(undefined);
});

describe('agent own bookings', () => {
  it('lists only the agent bookings with legs assigned/total, dates and payment', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([bookingRow]);

    const bookings = await listAgentBookings(TID, UID);

    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({
      id: BOOKING_ID,
      bookingType: 'programme',
      groupName: 'Umrah Group A',
      groupNo: 'GRP-1',
      nusukGroupNo: 'NSK-9',
      legsAssigned: 2,
      legsTotal: 4,
      arrivalDate: '2026-12-20',
      departureDate: '2026-12-24',
      totalAmount: 5000,
      paidAmount: 1000,
      balance: 4000,
      paymentStatus: 'unpaid',
    });
    expect(bookings[0].flights).toHaveLength(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('bk.customer_id = $2');
    expect(sql).toContain('bk.deleted_at IS NULL');
    expect(params).toEqual([TID, AGENT_ID]);
  });

  it('returns a single owned booking with its linked trip and legs', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ ...bookingRow, trip_id: TRIP_ID, trip_number: 'TR-2026-0001' });
    mockQueryOne.mockResolvedValueOnce(tripRow);
    mockQuery.mockResolvedValueOnce([legRow()]);

    const booking = await getAgentBooking(TID, UID, BOOKING_ID);

    expect(booking.id).toBe(BOOKING_ID);
    expect(booking.trip).toMatchObject({ id: TRIP_ID, tripNumber: 'TR-2026-0001', bookingId: BOOKING_ID });
    expect(booking.trip!.legs).toHaveLength(1);
    const [bookingSql, bookingParams] = mockQueryOne.mock.calls[1];
    expect(bookingSql).toContain('bk.customer_id = $3');
    expect(bookingParams).toEqual([BOOKING_ID, TID, AGENT_ID]);
  });

  it('does not expose a booking owned by another agent', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getAgentBooking(TID, UID, 'other-booking')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('generates a versioned programme confirmation PDF', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID });
    mockQueryOne.mockResolvedValueOnce(tripRow);
    mockQuery.mockResolvedValueOnce([legRow()]);
    mockQueryOne.mockResolvedValueOnce({ version: 3 });

    const pdf = await generateAgentTripConfirmationPdf(TID, UID, TRIP_ID);

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    const [docSql, docParams] = mockQueryOne.mock.calls[3];
    expect(docSql).toContain('leg_documents');
    expect(docParams).toEqual([TID, `trip:${TRIP_ID}`]);
  });
});

describe('agent requests (agent side)', () => {
  it('requires a group name for a programme booking request', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    await expect(
      createAgentRequest(TID, UID, { requestType: 'new_booking', payload: { noOfPax: 10 } } as any),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('creates a pending new booking request scoped to the agent', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(requestRow());

    const created = await createAgentRequest(TID, UID, {
      requestType: 'new_booking',
      payload: { bookingType: 'programme', groupName: 'Umrah Group B', noOfPax: 20, vehicleType: 'Bus' },
    } as any);

    expect(created).toMatchObject({ id: REQUEST_ID, requestType: 'new_booking', status: 'pending' });
    const [sql, params] = mockQueryOne.mock.calls[1];
    expect(sql).toContain('INSERT INTO agent_requests');
    expect(params[0]).toBe(TID);
    expect(params[1]).toBe(AGENT_ID);
    expect(params[2]).toBe(UID);
    expect(params[3]).toBe('new_booking');
    expect(JSON.parse(params[6])).toMatchObject({ groupName: 'Umrah Group B' });
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent.request.create' }));
  });

  it('rejects a change request for a booking the agent does not own', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(
      createAgentRequest(TID, UID, {
        requestType: 'change_request',
        bookingId: 'other-booking',
        reason: 'Move pickup',
      } as any),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('creates a change request with reason and owned booking', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: BOOKING_ID });
    mockQueryOne.mockResolvedValueOnce(requestRow({
      request_type: 'change_request',
      booking_id: BOOKING_ID,
      reason: 'Move pickup to 09:00',
      payload: { changes: { departureTime: '09:00' } },
    }));

    const created = await createAgentRequest(TID, UID, {
      requestType: 'change_request',
      bookingId: BOOKING_ID,
      reason: 'Move pickup to 09:00',
      payload: { changes: { departureTime: '09:00' } },
    } as any);

    expect(created).toMatchObject({ requestType: 'change_request', bookingId: BOOKING_ID, reason: 'Move pickup to 09:00' });
  });

  it('lists the agent own requests', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([requestRow({ booking_reference: 'BK-2026-0009' })]);
    const rows = await listAgentRequests(TID, UID);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bookingReference: 'BK-2026-0009', status: 'pending' });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('ar.agent_id = $2');
    expect(params).toEqual([TID, AGENT_ID]);
  });

  it('cancels own pending request and refuses a decided one', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(requestRow({ status: 'cancelled' }));
    const cancelled = await cancelAgentRequest(TID, UID, REQUEST_ID);
    expect(cancelled.status).toBe('cancelled');

    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID, status: 'approved' });
    await expect(cancelAgentRequest(TID, UID, REQUEST_ID)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('agent requests (office side)', () => {
  const officeRow = requestRow({
    agent_name: 'Al Noor Travel Co',
    requested_by_name: 'Agent Login',
  });

  it('lists requests for the tenant, pending first, with optional status filter', async () => {
    mockQuery.mockResolvedValueOnce([officeRow]);
    const rows = await listOfficeRequests(TID, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agentName: 'Al Noor Travel Co', status: 'pending' });
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('ar.tenant_id = $1');
    expect(sql).toContain("CASE WHEN ar.status = 'pending' THEN 0 ELSE 1 END");

    mockQuery.mockResolvedValueOnce([]);
    await listOfficeRequests(TID, { status: 'approved' });
    const [filteredSql, filteredParams] = mockQuery.mock.calls[1];
    expect(filteredSql).toContain('ar.status = $2');
    expect(filteredParams).toEqual([TID, 'approved']);
  });

  it('approving a new booking request creates a draft programme booking and links it', async () => {
    mockQueryOne.mockResolvedValueOnce(requestRow());
    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID }); // atomic claim
    mockCreateBooking.mockResolvedValueOnce({ id: 'booking-created' });
    mockQueryOne.mockResolvedValueOnce({
      ...officeRow,
      status: 'approved',
      booking_id: 'booking-created',
      decision_note: 'Looks good',
    });

    const result = await approveAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, { decisionNote: 'Looks good' });

    expect(result).toMatchObject({ status: 'approved', bookingId: 'booking-created', decisionNote: 'Looks good' });
    expect(mockCreateBooking).toHaveBeenCalledWith(
      TID,
      expect.objectContaining({
        customer_id: AGENT_ID,
        booking_type: 'programme',
        group_name: 'Umrah Group B',
        number_of_passengers: 20,
        total_amount: 0,
        channel: 'b2b_portal',
      }),
    );
    const [updateSql, updateParams] = mockQueryOne.mock.calls[1];
    expect(updateSql).toContain("status = 'approved'");
    expect(updateSql).toContain("AND status = 'pending'");
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET booking_id = $3'))).toBe(true);
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent.request.approve' }));
  });

  it('does not approve a request that was already decided', async () => {
    mockQueryOne.mockResolvedValueOnce(requestRow({ status: 'rejected' }));
    await expect(
      approveAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, {}),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(mockCreateBooking).not.toHaveBeenCalled();
  });

  it('keeps the request pending when creating the draft booking fails', async () => {
    mockQueryOne.mockResolvedValueOnce(requestRow());
    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID }); // atomic claim
    mockCreateBooking.mockRejectedValueOnce(new Error('Customer not found'));
    await expect(
      approveAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, {}),
    ).rejects.toBeInstanceOf(ValidationError);
    // The claim was reverted back to pending so the request can be retried.
    expect(mockQueryOne).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'pending'"))).toBe(true);
  });

  it('does not create a booking when the atomic claim fails (concurrent approver)', async () => {
    mockQueryOne.mockResolvedValueOnce(requestRow());
    mockQueryOne.mockResolvedValueOnce(null); // claim lost to another approver
    await expect(
      approveAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, {}),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(mockCreateBooking).not.toHaveBeenCalled();
  });

  it('approving a change request appends the note to the booking and notifies the agent', async () => {
    const changeRow = requestRow({
      request_type: 'change_request',
      booking_id: BOOKING_ID,
      reason: 'Move pickup to 09:00',
      payload: { changes: 'Move pickup to 09:00' },
    });
    mockQueryOne.mockResolvedValueOnce(changeRow);
    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID }); // atomic claim
    mockQueryOne.mockResolvedValueOnce({ ...officeRow, request_type: 'change_request', booking_id: BOOKING_ID, status: 'approved' });
    mockQuery.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM users WHERE tenant_id')) return Promise.resolve([{ id: 'agent-user-1' }]);
      return Promise.resolve([]);
    });

    const result = await approveAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, { decisionNote: 'Done' });
    expect(result).toMatchObject({ status: 'approved', bookingId: BOOKING_ID });
    expect(mockQuery.mock.calls.some(([sql, params]) =>
      String(sql).includes('UPDATE bookings') && String(params?.[2] || '').includes('Move pickup to 09:00'),
    )).toBe(true);
  });

  it('rejecting requires a reason and records it', async () => {
    await expect(
      rejectAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, {}),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(mockQueryOne).not.toHaveBeenCalled();

    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID, status: 'pending', agent_id: AGENT_ID, booking_id: null, trip_id: null });
    mockQueryOne.mockResolvedValueOnce({ id: REQUEST_ID });
    mockQueryOne.mockResolvedValueOnce({ ...officeRow, status: 'rejected', decision_note: 'Duplicate' });

    const result = await rejectAgentRequest(TID, REQUEST_ID, { userId: 'admin-1' }, { reason: 'Duplicate' });
    expect(result).toMatchObject({ status: 'rejected', decisionNote: 'Duplicate' });
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent.request.reject' }));
  });
});

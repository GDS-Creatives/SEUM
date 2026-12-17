/**
 * D9 — agent portal: own trips with live leg status, invoices, payments and
 * manifest/invoice downloads, all strictly scoped to the linked agent.
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: jest.fn(),
}));

const mockGetVehicleManifest = jest.fn();
jest.mock('../services/legVehicleManifestService', () => ({
  getVehicleManifest: (...args: any[]) => mockGetVehicleManifest(...args),
}));

const mockGetInvoiceDetail = jest.fn();
const mockGenerateInvoicePdf = jest.fn();
jest.mock('../services/invoiceService', () => ({
  getInvoiceDetail: (...args: any[]) => mockGetInvoiceDetail(...args),
  generateInvoicePdf: (...args: any[]) => mockGenerateInvoicePdf(...args),
}));

const mockRegisterUser = jest.fn();
jest.mock('../services/authService', () => ({
  registerUser: (...args: any[]) => mockRegisterUser(...args),
}));

const mockCreateAuditLog = jest.fn();
jest.mock('../middleware/audit', () => ({
  createAuditLog: (...args: any[]) => mockCreateAuditLog(...args),
}));

jest.mock('bcrypt', () => ({
  __esModule: true,
  default: { hash: jest.fn(async () => 'hashed-password'), compare: jest.fn() },
}));

import {
  generateAgentInvoicePdf,
  generateAgentLegManifestPdf,
  getAgentContext,
  getAgentInvoiceDetail,
  getAgentLegManifest,
  getAgentTrip,
  listAgentInvoices,
  listAgentPayments,
  listAgentTrips,
  provisionAgentLogin,
} from '../services/agentPortalService';
import { ForbiddenError, NotFoundError } from '../utils/errors';
import {
  agentInvoicesQuerySchema,
  agentPaymentsQuerySchema,
  agentPortalLoginSchema,
  agentTripsQuerySchema,
} from '../validators/agentPortal';

const TID = 'tenant-1';
const UID = 'user-1';
const AGENT_ID = 'agent-1';
const TRIP_ID = 'trip-1';
const LEG_ID = 'leg-1';
const INVOICE_ID = 'invoice-1';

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

const tripRow = {
  id: TRIP_ID,
  trip_number: 'TR-2026-0001',
  trip_title: 'Umrah Group',
  scheduled_date: '2026-12-20',
  scheduled_start_time: '08:00',
  no_of_pax: 45,
  status: 'in_progress',
  program_status: 'confirmed',
  ops_status: 'in_progress',
  closing_status: 'open',
  vehicle_type: 'Bus',
  vehicle_count: 1,
  group_leader: 'Ali Hassan',
  group_leader_no: '+966511111111',
  selling_price: '5000.00',
};

function legRow(overrides: Record<string, any> = {}) {
  return {
    id: LEG_ID,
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
    status: 'en_route',
    pre_delay_status: null,
    delay_reason: null,
    estimated_at: null,
    started_at: '2026-12-20T08:05:00Z',
    completed_at: null,
    pax_planned: 45,
    pax_actual: null,
    flight_number: null,
    flight_airline: null,
    vehicles_json: [
      { plateNumber: 'BUS-1', vehicleType: 'Bus', driverName: 'Driver One' },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  resetMocks();
});

function resetMocks() {
  jest.clearAllMocks();
  mockCreateAuditLog.mockResolvedValue(undefined);
}

describe('agent context scoping', () => {
  it('resolves the linked company customer for the signed-in user', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    const ctx = await getAgentContext(TID, UID);
    expect(ctx).toMatchObject({
      id: AGENT_ID,
      displayName: 'Al Noor Travel Co',
      userId: UID,
    });
    const [sql, params] = mockQueryOne.mock.calls[0];
    expect(sql).toContain('c.id = u.agent_id');
    expect(sql).toContain('c.is_company = true');
    expect(params).toEqual([UID, TID]);
  });

  it('rejects a login that has no linked agent', async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getAgentContext(TID, UID)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('agent trips', () => {
  it('lists only the agent trips with live leg status and vehicle details', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([tripRow]);
    mockQuery.mockResolvedValueOnce([legRow(), legRow({ id: 'leg-2', leg_no: 2, status: 'completed', vehicles_json: [] })]);

    const trips = await listAgentTrips(TID, UID, {});

    expect(trips).toHaveLength(1);
    expect(trips[0]).toMatchObject({
      id: TRIP_ID,
      tripNumber: 'TR-2026-0001',
      status: 'in_progress',
      legSummary: { total: 2, inProgress: 1, completed: 1, scheduled: 0, delayed: 0, cancelled: 0 },
    });
    expect(trips[0].legs[0]).toMatchObject({
      id: LEG_ID,
      status: 'en_route',
      vehicleCount: 1,
      manifestAvailable: true,
      vehicles: [{ plateNumber: 'BUS-1', vehicleType: 'Bus', driverName: 'Driver One' }],
    });
    expect(trips[0].legs[1]).toMatchObject({ manifestAvailable: false, vehicles: [] });

    const [tripSql, tripParams] = mockQuery.mock.calls[0];
    expect(tripSql).toContain('t.agent_id = $2');
    expect(tripSql).toContain('t.deleted_at IS NULL');
    expect(tripParams).toEqual([TID, AGENT_ID]);
    const [legSql, legParams] = mockQuery.mock.calls[1];
    expect(legSql).toContain('a.trip_leg_id = tl.id');
    expect(legParams[0]).toBe(TID);
  });

  it('applies status and date filters to the agent trip query', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([]);
    await listAgentTrips(TID, UID, { status: 'confirmed', from: '2026-12-01', to: '2026-12-31' });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('t.status = $3');
    expect(sql).toContain('t.scheduled_date >= $4');
    expect(sql).toContain('t.scheduled_date <= $5');
    expect(params).toEqual([TID, AGENT_ID, 'confirmed', '2026-12-01', '2026-12-31']);
  });

  it('returns a single owned trip with its legs', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(tripRow);
    mockQuery.mockResolvedValueOnce([legRow()]);
    const trip = await getAgentTrip(TID, UID, TRIP_ID);
    expect(trip.id).toBe(TRIP_ID);
    expect(trip.legs).toHaveLength(1);
    const [tripSql, tripParams] = mockQueryOne.mock.calls[1];
    expect(tripSql).toContain('t.agent_id = $3');
    expect(tripParams).toEqual([TRIP_ID, TID, AGENT_ID]);
  });

  it('does not expose a trip owned by another agent', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getAgentTrip(TID, UID, 'other-trip')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('agent manifest download', () => {
  it('blocks a leg that does not belong to an agent trip', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getAgentLegManifest(TID, UID, LEG_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(mockGetVehicleManifest).not.toHaveBeenCalled();
  });

  it('returns the manifest for an owned leg', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: LEG_ID, trip_id: TRIP_ID });
    mockGetVehicleManifest.mockResolvedValueOnce({ leg: { id: LEG_ID }, vehicles: [], totalPassengers: 0 });
    const manifest = await getAgentLegManifest(TID, UID, LEG_ID);
    expect(manifest).toEqual({ leg: { id: LEG_ID }, vehicles: [], totalPassengers: 0 });
    expect(mockGetVehicleManifest).toHaveBeenCalledWith(TID, LEG_ID);
  });

  it('builds a PDF manifest with per-vehicle passenger tables', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: LEG_ID, trip_id: TRIP_ID });
    mockGetVehicleManifest.mockResolvedValueOnce({
      leg: {
        id: LEG_ID,
        tripNumber: 'TR-2026-0001',
        tripTitle: 'Umrah Group',
        legCode: 'TR-2026-0001-1',
        origin: 'Jeddah',
        destination: 'Makkah',
        legDate: '2026-12-20',
        departureTime: '08:00',
        arrivalTime: '10:00',
        agentName: 'Al Noor Travel',
        groupLeader: 'Ali Hassan',
        groupLeaderNo: '+966511111111',
      },
      totalPassengers: 1,
      vehicles: [
        {
          plateNumber: 'BUS-1',
          driverName: 'Driver One',
          passengerCount: 1,
          isPartner: false,
          passengers: [
            {
              seatNumber: '1',
              passengerName: 'Passenger One',
              passengerIdNumber: 'ID-1',
              contactNumber: '+966500000009',
              bookingReference: 'BK-1',
            },
          ],
        },
      ],
    });
    const pdf = await generateAgentLegManifestPdf(TID, UID, LEG_ID);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(100);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('agent invoices', () => {
  const invoiceRow = {
    id: INVOICE_ID,
    invoice_number: 'INV-2026-0001',
    customer_name: 'Al Noor Travel',
    invoice_date: '2026-12-10',
    due_date: '2026-12-25',
    subtotal: '1000.00',
    tax_amount: '150.00',
    total: '1150.00',
    paid_amount: '500.00',
    status: 'issued',
    notes: null,
    reference_trip_ids: [TRIP_ID],
    line_count: 2,
    created_at: '2026-12-10T10:00:00Z',
  };

  it('scopes invoices to the agent directly or through referenced/line-item trips', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ count: '1' });
    mockQuery.mockResolvedValueOnce([invoiceRow]);

    const result = await listAgentInvoices(TID, UID, { page: 1, pageSize: 50 });

    expect(result.meta).toEqual({ total: 1, page: 1, pageSize: 50 });
    expect(result.data[0]).toMatchObject({
      id: INVOICE_ID,
      invoiceNumber: 'INV-2026-0001',
      total: 1150,
      paidAmount: 500,
      balance: 650,
      status: 'issued',
      lineCount: 2,
    });
    const [countSql, countParams] = mockQueryOne.mock.calls[1];
    expect(countSql).toContain('i.agent_id = $2');
    expect(countSql).toContain('i.reference_trip_ids');
    expect(countSql).toContain('invoice_line_items li');
    expect(countParams).toEqual([TID, AGENT_ID]);
  });

  it('filters invoices by status and date range', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ count: '0' });
    mockQuery.mockResolvedValueOnce([]);
    await listAgentInvoices(TID, UID, {
      status: 'paid',
      from: '2026-12-01',
      to: '2026-12-31',
      page: 2,
      pageSize: 10,
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('i.status = $3');
    expect(sql).toContain('i.invoice_date >= $4');
    expect(sql).toContain('i.invoice_date <= $5');
    expect(params).toEqual([TID, AGENT_ID, 'paid', '2026-12-01', '2026-12-31', 10, 10]);
  });

  it('rejects an invoice that is not in the agent scope', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getAgentInvoiceDetail(TID, UID, INVOICE_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(mockGetInvoiceDetail).not.toHaveBeenCalled();
  });

  it('returns owned invoice detail with its payments and balance', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: INVOICE_ID });
    mockGetInvoiceDetail.mockResolvedValueOnce({
      id: INVOICE_ID,
      invoiceNumber: 'INV-2026-0001',
      total: 1150,
      paidAmount: 500,
      lineItems: [],
    });
    mockQuery.mockResolvedValueOnce([
      {
        id: 'payment-1',
        invoice_id: INVOICE_ID,
        invoice_number: 'INV-2026-0001',
        invoice_status: 'issued',
        amount: '500.00',
        method: 'bank_transfer',
        reference: 'TX-1',
        received_at: '2026-12-12',
        notes: null,
        created_at: '2026-12-12T10:00:00Z',
      },
    ]);
    const detail = await getAgentInvoiceDetail(TID, UID, INVOICE_ID);
    expect(detail.balance).toBe(650);
    expect(detail.payments).toEqual([
      {
        id: 'payment-1',
        invoiceId: INVOICE_ID,
        invoiceNumber: 'INV-2026-0001',
        invoiceStatus: 'issued',
        amount: 500,
        method: 'bank_transfer',
        reference: 'TX-1',
        receivedAt: '2026-12-12',
        notes: null,
        createdAt: '2026-12-12T10:00:00Z',
      },
    ]);
  });

  it('downloads the invoice PDF only for an owned invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(generateAgentInvoicePdf(TID, UID, INVOICE_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(mockGenerateInvoicePdf).not.toHaveBeenCalled();

    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQueryOne.mockResolvedValueOnce({ id: INVOICE_ID });
    const buffer = Buffer.from('%PDF-test');
    mockGenerateInvoicePdf.mockResolvedValueOnce(buffer);
    await expect(generateAgentInvoicePdf(TID, UID, INVOICE_ID)).resolves.toBe(buffer);
    expect(mockGenerateInvoicePdf).toHaveBeenCalledWith(TID, INVOICE_ID);
  });
});

describe('agent payments', () => {
  it('lists own payments and totals them', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([
      {
        id: 'payment-1',
        invoice_id: INVOICE_ID,
        invoice_number: 'INV-2026-0001',
        invoice_status: 'paid',
        amount: '500.00',
        method: 'bank_transfer',
        reference: 'TX-1',
        received_at: '2026-12-12',
        notes: null,
        created_at: '2026-12-12T10:00:00Z',
      },
      {
        id: 'payment-2',
        invoice_id: null,
        invoice_number: null,
        invoice_status: null,
        amount: '250.50',
        method: 'cash',
        reference: null,
        received_at: '2026-12-13',
        notes: 'Advance',
        created_at: '2026-12-13T10:00:00Z',
      },
    ]);
    const result = await listAgentPayments(TID, UID, {});
    expect(result.summary).toEqual({ count: 2, totalAmount: 750.5 });
    expect(result.data[1]).toMatchObject({ id: 'payment-2', amount: 250.5, method: 'cash' });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('p.agent_id = $2');
    expect(params).toEqual([TID, AGENT_ID]);
  });

  it('applies date filters to payments', async () => {
    mockQueryOne.mockResolvedValueOnce(contextRow);
    mockQuery.mockResolvedValueOnce([]);
    await listAgentPayments(TID, UID, { from: '2026-12-01', to: '2026-12-31' });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('p.received_at >= $3');
    expect(sql).toContain('p.received_at <= $4');
    expect(params).toEqual([TID, AGENT_ID, '2026-12-01', '2026-12-31']);
  });
});

describe('agent portal login provisioning', () => {
  it('creates a new agent login linked to the company customer', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: AGENT_ID, name: 'Al Noor', company_name: 'Al Noor Travel Co' });
    mockQueryOne.mockResolvedValueOnce(null);
    mockQueryOne.mockResolvedValueOnce(null);
    mockRegisterUser.mockResolvedValueOnce({ id: 'new-user', email: 'agent@example.com' });

    const result = await provisionAgentLogin(
      TID,
      AGENT_ID,
      { email: 'agent@example.com', password: 'secret123', name: 'Agent Login' },
      { userId: 'admin-1' },
    );

    expect(result).toMatchObject({
      userId: 'new-user',
      agentId: AGENT_ID,
      email: 'agent@example.com',
      name: 'Agent Login',
      created: true,
    });
    expect(mockRegisterUser).toHaveBeenCalledWith(
      TID,
      'agent@example.com',
      'secret123',
      'Agent Login',
      ['agent'],
      AGENT_ID,
    );
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'agent.portal_login.create',
      resourceId: AGENT_ID,
    }));
  });

  it('resets the password and revokes sessions for an existing agent login', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: AGENT_ID, name: 'Al Noor', company_name: 'Al Noor Travel Co' });
    mockQueryOne.mockResolvedValueOnce({ id: 'existing-user', email: 'old@example.com', name: 'Old' });

    const result = await provisionAgentLogin(
      TID,
      AGENT_ID,
      { email: 'agent@example.com', password: 'newsecret123' },
      { userId: 'admin-1' },
    );

    expect(result).toMatchObject({ userId: 'existing-user', created: false });
    const updateCall = mockQuery.mock.calls.find(([sql]: any[]) => String(sql).includes('UPDATE users'));
    expect(updateCall?.[0]).toContain('password_hash = $3');
    expect(updateCall?.[0]).toContain('is_active = true');
    const revokeCall = mockQuery.mock.calls.find(([sql]: any[]) => String(sql).includes('UPDATE sessions'));
    expect(revokeCall?.[1]).toEqual(['existing-user']);
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'agent.portal_login.reset',
    }));
  });

  it('rejects provisioning for a customer that is not an agent company', async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(
      provisionAgentLogin(TID, AGENT_ID, { email: 'a@b.com', password: 'secret123' }, { userId: 'admin-1' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(mockRegisterUser).not.toHaveBeenCalled();
  });
});

describe('agent portal validators', () => {
  it('parses trips, invoices, payments queries and login input', () => {
    expect(agentTripsQuerySchema.parse({ status: 'confirmed', from: '2026-12-01' })).toEqual({
      status: 'confirmed',
      from: '2026-12-01',
    });
    expect(agentInvoicesQuerySchema.parse({})).toEqual({ page: 1, pageSize: 50 });
    expect(agentInvoicesQuerySchema.parse({ status: 'paid', page: '2', pageSize: '10' })).toEqual({
      status: 'paid',
      page: 2,
      pageSize: 10,
    });
    expect(agentPaymentsQuerySchema.parse({})).toEqual({});
    expect(agentPortalLoginSchema.parse({ email: 'a@b.com', password: 'secret123' })).toEqual({
      email: 'a@b.com',
      password: 'secret123',
    });
    expect(() => agentPortalLoginSchema.parse({ email: 'bad', password: 'short' })).toThrow();
  });
});

/**
 * D23 — work orders, programme confirmations, automatic leg messages and the
 * per-leg message log.
 *
 * The database module is mocked with a small in-memory fake that understands
 * the handful of SQL statements these two services issue. Snapshots,
 * versioning, dedupe, PDF generation, list/resend all run through the real
 * service code (pdfkit is NOT mocked).
 */

const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const LEG_ID = 'leg-1';
const AGENT_ID = 'agent-1';

// ─── Fixtures ───

function makeWorkOrderRow(overrides: Record<string, any> = {}) {
  return {
    id: LEG_ID,
    tenant_id: TID,
    trip_id: TRIP_ID,
    leg_no: 1,
    leg_code: 'TR-2026-0035-S1',
    origin: 'Jeddah Airport',
    destination: 'Makkah Hotel',
    leg_date: '2026-12-20',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    pickup_point: 'Jeddah Airport T1',
    pickup_at: '2026-12-20T04:30:00.000Z',
    flight_number: 'SV123',
    flight_airline: 'Saudia',
    flight_terminal: '1',
    landing_time: '2026-12-20T03:45:00.000Z',
    status: 'scheduled',
    vehicle_type: 'Bus',
    required_vehicle_count: 1,
    vehicle_requirements: { wifi: true, water: true },
    pax_planned: 2,
    pax_actual: null,
    luggage: '2 bags each',
    special_requests: 'Wheelchair access',
    updated_at: '2026-12-20T05:00:00.000Z',
    trip_number: 'TR-2026-0035',
    trip_title: 'Umrah Group',
    group_no: 'G-100',
    group_leader: 'Ahmed Ali',
    group_leader_no: '+966500000001',
    agent_id: AGENT_ID,
    agent: 'ABC Travel',
    no_of_pax: 2,
    booking_id: 'booking-1',
    trip_vehicle_type: 'Bus',
    trip_vehicle_count: 1,
    scheduled_date: '2026-12-20',
    scheduled_start_time: '08:00:00',
    trip_status: 'scheduled',
    trip_flights: [],
    trip_hotels: [],
    booking_group_name: 'Umrah Group A',
    booking_group_no: 'G-100',
    booking_nusuk_group_no: 'NUSK-9',
    booking_supervisor_name: 'Supervisor Sam',
    booking_flights: [],
    booking_hotels: [],
    agent_customer_name: 'ABC Travel',
    agent_company_name: 'ABC Travel Co',
    ...overrides,
  };
}

function makeOwnAssignment(overrides: Record<string, any> = {}) {
  return {
    id: 'assign-own',
    trip_leg_id: LEG_ID,
    tenant_id: TID,
    bus_id: 'bus-1',
    driver_id: 'driver-user-1',
    second_driver_id: 'driver-user-2',
    partner_vehicle_id: null,
    partner_driver_id: null,
    partner_company_id: null,
    plate_number: 'ABC-1234',
    vehicle_type: 'Bus',
    make: 'Mercedes',
    model: 'Tourismo',
    driver_name: 'Driver One',
    driver_phone: '+966511111111',
    second_driver_name: 'Driver Two',
    second_driver_phone: '+966522222222',
    partner_driver_name: null,
    partner_driver_phone: null,
    partner_company_name: null,
    partner_cost: 1500,
    partner_currency: 'SAR',
    approval_status: 'approved',
    ...overrides,
  };
}

function makePartnerAssignment(overrides: Record<string, any> = {}) {
  return {
    id: 'assign-partner',
    trip_leg_id: LEG_ID,
    tenant_id: TID,
    bus_id: null,
    driver_id: null,
    second_driver_id: null,
    partner_vehicle_id: 'pv-1',
    partner_driver_id: 'pd-1',
    partner_company_id: 'pc-1',
    plate_number: 'XYZ-9999',
    vehicle_type: 'Hiace',
    make: 'Toyota',
    model: 'Hiace',
    driver_name: null,
    driver_phone: null,
    second_driver_name: null,
    second_driver_phone: null,
    partner_driver_name: 'Partner Driver',
    partner_driver_phone: '+966533333333',
    partner_company_name: 'Partner Rentals',
    partner_cost: 800,
    partner_currency: 'SAR',
    approval_status: 'approved',
    ...overrides,
  };
}

function makeProposedAssignment(overrides: Record<string, any> = {}) {
  return makeOwnAssignment({
    id: 'assign-proposed',
    plate_number: 'PROP-000',
    driver_name: 'Proposed Driver',
    driver_id: 'driver-user-9',
    second_driver_id: null,
    approval_status: 'proposed',
    ...overrides,
  });
}

function makeTripRow(overrides: Record<string, any> = {}) {
  return {
    id: TRIP_ID,
    tenant_id: TID,
    trip_number: 'TR-2026-0035',
    trip_title: 'Umrah Group',
    group_no: 'G-100',
    group_leader: 'Ahmed Ali',
    group_leader_no: '+966500000001',
    agent_id: AGENT_ID,
    agent: 'ABC Travel',
    scheduled_date: '2026-12-20',
    scheduled_start_time: '08:00:00',
    no_of_pax: 2,
    vehicle_type: 'Bus',
    vehicle_count: 1,
    flights: [
      {
        flightNo: 'SV123',
        airline: 'Saudia',
        from: 'JED',
        to: 'MED',
        date: '2026-12-20',
        time: '03:45',
        flightType: 'arrival',
      },
    ],
    hotels: [{ city: 'Makkah', hotel: 'Hilton', from: '2026-12-20', to: '2026-12-22' }],
    nusuk_info: null,
    booking_id: 'booking-1',
    status: 'scheduled',
    updated_at: '2026-12-20T05:00:00.000Z',
    agent_customer_name: 'ABC Travel',
    agent_company_name: 'ABC Travel Co',
    booking_group_name: 'Umrah Group A',
    booking_group_no: 'G-100',
    booking_nusuk_group_no: 'NUSK-9',
    booking_supervisor_name: 'Supervisor Sam',
    booking_flights: [],
    booking_hotels: [],
    selling_price: 12345,
    ...overrides,
  };
}

function makeProgrammeLegRow(overrides: Record<string, any> = {}) {
  return {
    id: LEG_ID,
    trip_id: TRIP_ID,
    tenant_id: TID,
    leg_no: 1,
    leg_code: 'TR-2026-0035-S1',
    leg_date: '2026-12-20',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    origin: 'Jeddah Airport',
    destination: 'Makkah Hotel',
    status: 'scheduled',
    flight_number: 'SV123',
    flight_airline: 'Saudia',
    flight_terminal: '1',
    pickup_point: 'Jeddah Airport T1',
    pickup_at: '2026-12-20T04:30:00.000Z',
    pax_planned: 2,
    vehicle_type: 'Bus',
    required_vehicle_count: 1,
    updated_at: '2026-12-20T05:00:00.000Z',
    ...overrides,
  };
}

function makeLegEventRow(overrides: Record<string, any> = {}) {
  return {
    id: LEG_ID,
    tenant_id: TID,
    leg_code: 'TR-2026-0035-S1',
    leg_no: 1,
    trip_id: TRIP_ID,
    leg_date: '2026-12-20',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    origin: 'Jeddah Airport',
    destination: 'Makkah Hotel',
    status: 'scheduled',
    updated_at: '2026-12-20T05:00:00.000Z',
    trip_number: 'TR-2026-0035',
    trip_title: 'Umrah Group',
    agent_id: AGENT_ID,
    agent: 'ABC Travel',
    booking_id: 'booking-1',
    agent_customer_name: 'ABC Travel',
    agent_company_name: 'ABC Travel Co',
    agent_email: 'agent@example.com',
    agent_phone: '+966500000009',
    booking_language: 'en',
    ...overrides,
  };
}

function makeDriverRecipientRow(overrides: Record<string, any> = {}) {
  return {
    assignment_id: 'assign-own',
    trip_leg_id: LEG_ID,
    tenant_id: TID,
    driver_id: 'driver-user-1',
    second_driver_id: null,
    partner_driver_id: null,
    driver_user_id: 'driver-user-1',
    driver_name: 'Driver One',
    driver_email: 'driver1@example.com',
    driver_phone: '+966511111111',
    second_driver_user_id: null,
    second_driver_name: null,
    second_driver_email: null,
    second_driver_phone: null,
    partner_driver_row_id: null,
    partner_driver_name: null,
    partner_driver_phone: null,
    approval_status: 'approved',
    ...overrides,
  };
}

// ─── In-memory fake DB ───

interface FakeState {
  docs: any[];
  logs: any[];
  legTrip: any | null;
  workOrderAssignments: any[];
  passengers: any[];
  tripRow: any | null;
  tripLegs: any[];
  tripAssignments: any[];
  legEventRow: any | null;
  driverRows: any[];
  legDrivers: Record<string, string[]>;
  users: any[];
  customers: any[];
  clock: number;
  conflictOnce: boolean;
  insertDocAttempts: number;
  unhandled: string[];
}

const mockState: FakeState = {} as FakeState;

function defaultState(): FakeState {
  return {
    docs: [],
    logs: [],
    legTrip: makeWorkOrderRow(),
    workOrderAssignments: [makeOwnAssignment(), makePartnerAssignment(), makeProposedAssignment()],
    passengers: [
      { trip_id: TRIP_ID, passenger_name: 'Passenger One', seat_number: '1' },
      { trip_id: TRIP_ID, passenger_name: 'Passenger Two', seat_number: '2' },
    ],
    tripRow: makeTripRow(),
    tripLegs: [makeProgrammeLegRow()],
    tripAssignments: [makeOwnAssignment(), makePartnerAssignment(), makeProposedAssignment()],
    legEventRow: makeLegEventRow(),
    driverRows: [makeDriverRecipientRow()],
    legDrivers: {
      [LEG_ID]: ['driver-user-1', 'driver-user-2'],
    },
    users: [
      {
        id: 'agent-user-1',
        tenant_id: TID,
        agent_id: AGENT_ID,
        name: 'Agent Login',
        email: 'agent@example.com',
        phone: '+966544444444',
        is_active: true,
      },
      {
        id: 'driver-user-1',
        tenant_id: TID,
        name: 'Driver One',
        email: 'driver1@example.com',
        phone: '+966511111111',
        is_active: true,
      },
      {
        id: 'driver-user-2',
        tenant_id: TID,
        name: 'Driver Two',
        email: 'driver2@example.com',
        phone: '+966522222222',
        is_active: true,
      },
    ],
    customers: [
      {
        id: AGENT_ID,
        tenant_id: TID,
        name: 'ABC Travel',
        company_name: 'ABC Travel Co',
        email: 'agent@example.com',
        phone: '+966500000009',
        deleted_at: null,
      },
    ],
    clock: 0,
    conflictOnce: false,
    insertDocAttempts: 0,
    unhandled: [],
  };
}

function resetState(overrides: Partial<FakeState> = {}): void {
  Object.assign(mockState, defaultState(), overrides);
}

function nextTs(): string {
  mockState.clock += 1;
  return new Date(Date.UTC(2026, 11, 29, 10, 0, mockState.clock)).toISOString();
}

function fakeQuery(sql: string, params: any[] = []): any[] {
  const s = String(sql);

  if (s.includes('INSERT INTO leg_documents')) {
    const [id, tenantId, tripId, tripLegId, scopeKey, docType, version, language, snapshotJson, createdBy] = params;
    const versionNum = Number(version);
    mockState.insertDocAttempts += 1;
    const duplicate = mockState.docs.some(
      (d) =>
        d.tenant_id === tenantId &&
        d.scope_key === scopeKey &&
        d.doc_type === docType &&
        Number(d.version) === versionNum,
    );
    if (duplicate) {
      throw Object.assign(new Error('duplicate key value violates unique constraint "uq_leg_documents_version"'), {
        code: '23505',
      });
    }
    const snapshot = JSON.parse(snapshotJson);
    if (mockState.conflictOnce) {
      mockState.conflictOnce = false;
      mockState.docs.push({
        id: `competing-${versionNum}`,
        tenant_id: tenantId,
        trip_id: tripId ?? null,
        trip_leg_id: tripLegId ?? null,
        scope_key: scopeKey,
        doc_type: docType,
        version: versionNum,
        language,
        snapshot: { ...snapshot, competing: true },
        created_by: 'other-user',
        created_at: nextTs(),
      });
      throw Object.assign(new Error('duplicate key value violates unique constraint "uq_leg_documents_version"'), {
        code: '23505',
      });
    }
    const row = {
      id,
      tenant_id: tenantId,
      trip_id: tripId ?? null,
      trip_leg_id: tripLegId ?? null,
      scope_key: scopeKey,
      doc_type: docType,
      version: versionNum,
      language,
      snapshot,
      created_by: createdBy ?? null,
      created_at: nextTs(),
    };
    mockState.docs.push(row);
    return [row];
  }

  if (s.includes('FROM leg_documents')) {
    let rows = mockState.docs.slice();
    const condRegex = /(?:WHERE|AND)\s+([a-z_]+)\s*=\s*\$(\d+)/g;
    let match: RegExpExecArray | null;
    while ((match = condRegex.exec(s)) !== null) {
      const column = match[1];
      const value = params[Number(match[2]) - 1];
      rows = rows.filter((row) => row[column] === value);
    }
    rows.sort(
      (a, b) =>
        Number(b.version) - Number(a.version) || String(b.created_at).localeCompare(String(a.created_at)),
    );
    if (s.includes('ORDER BY version DESC LIMIT 1')) return rows.slice(0, 1);
    const limitMatch = s.match(/LIMIT \$(\d+)/);
    if (limitMatch) rows = rows.slice(0, Number(params[Number(limitMatch[1]) - 1]));
    return rows;
  }

  if (s.includes('INSERT INTO leg_message_log')) {
    const [
      id,
      tenantId,
      tripId,
      legId,
      eventKey,
      recipientType,
      recipientKey,
      recipientName,
      channel,
      language,
      docVersion,
      payloadJson,
    ] = params;
    const duplicate = mockState.logs.some(
      (l) =>
        l.tenant_id === tenantId &&
        l.event_key === eventKey &&
        l.recipient_type === recipientType &&
        l.recipient_key === recipientKey,
    );
    if (duplicate) return [];
    const row = {
      id,
      tenant_id: tenantId,
      trip_id: tripId ?? null,
      trip_leg_id: legId ?? null,
      event_key: eventKey,
      recipient_type: recipientType,
      recipient_key: recipientKey,
      recipient_name: recipientName ?? null,
      channel,
      status: 'pending',
      error: null,
      language,
      document_version: docVersion ?? null,
      payload: JSON.parse(payloadJson),
      created_at: nextTs(),
    };
    mockState.logs.push(row);
    return [row];
  }

  if (s.includes('UPDATE leg_message_log')) {
    const [logId, tenantId, status, error, payloadJson] = params;
    const row = mockState.logs.find((l) => l.id === logId && l.tenant_id === tenantId);
    if (!row) return [];
    row.status = status;
    row.error = error ?? null;
    row.payload = JSON.parse(payloadJson);
    return [row];
  }

  if (s.includes('FROM leg_message_log')) {
    if (/WHERE id = \$1/.test(s)) {
      const [logId, tenantId] = params;
      const row = mockState.logs.find((l) => l.id === logId && l.tenant_id === tenantId);
      return row ? [row] : [];
    }
    const [tenantId, legId] = params;
    return mockState.logs
      .filter((l) => l.tenant_id === tenantId && l.trip_leg_id === legId)
      .sort(
        (a, b) =>
          String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)),
      );
  }

  if (s.includes('partner_driver_row_id')) {
    const [legId, tenantId] = params;
    return mockState.driverRows.filter(
      (r) =>
        (r.trip_leg_id ?? LEG_ID) === legId &&
        (r.tenant_id ?? TID) === tenantId &&
        (r.approval_status ?? 'approved') === 'approved',
    );
  }

  if (s.includes('b.language AS booking_language')) {
    const [legId, tenantId] = params;
    const row = mockState.legEventRow;
    return row && row.id === legId && (row.tenant_id ?? TID) === tenantId ? [row] : [];
  }

  if (s.includes('FROM trip_passengers')) {
    const [tripId] = params;
    return tripId === TRIP_ID ? mockState.passengers.slice() : [];
  }

  if (s.includes('FROM trip_leg_assignments a')) {
    if (s.includes('ANY($2::uuid[])')) {
      const [tenantId, legIds] = params;
      return mockState.tripAssignments.filter(
        (r) =>
          (r.tenant_id ?? TID) === tenantId &&
          (r.approval_status ?? 'approved') === 'approved' &&
          (legIds || []).includes(r.trip_leg_id),
      );
    }
    const [legId, tenantId] = params;
    return mockState.workOrderAssignments.filter(
      (r) =>
        r.trip_leg_id === legId &&
        (r.tenant_id ?? TID) === tenantId &&
        (r.approval_status ?? 'approved') === 'approved',
    );
  }

  if (s.includes('FROM users')) {
    if (s.includes('agent_id = $2')) {
      const [tenantId, agentId] = params;
      return mockState.users.filter(
        (u) => u.tenant_id === tenantId && u.agent_id === agentId && u.is_active !== false,
      );
    }
    if (/WHERE id = \$1/.test(s)) {
      const [userId, tenantId] = params;
      return mockState.users.filter((u) => u.id === userId && u.tenant_id === tenantId);
    }
  }

  if (s.includes('FROM customers') && /WHERE id = \$1/.test(s)) {
    const [customerId, tenantId] = params;
    return mockState.customers.filter(
      (c) => c.id === customerId && c.tenant_id === tenantId && !c.deleted_at,
    );
  }

  // D23 recipient-scoped access: assigned driver (primary or second) on this leg.
  if (s.includes('FROM trip_leg_assignments') && s.includes('driver_id = $3 OR second_driver_id = $3')) {
    const [legId, tenantId, userId] = params;
    const drivers = (mockState.legDrivers || {})[legId] || [];
    return tenantId === TID && drivers.includes(userId) ? [{ allowed: 1 }] : [];
  }

  // D23 recipient-scoped access: trip belongs to the agent's customer account.
  if (s.includes('FROM trips') && s.includes('agent_id = $3')) {
    const [tenantId, tripId, agentId] = params;
    const row = mockState.tripRow;
    return row && row.tenant_id === tenantId && row.id === tripId && row.agent_id === agentId
      ? [{ id: tripId }]
      : [];
  }

  if (s.includes('FROM trip_legs tl')) {
    if (s.includes('JOIN trips t')) {
      const [legId, tenantId] = params;
      const row = mockState.legTrip;
      return row && row.id === legId && row.tenant_id === tenantId ? [row] : [];
    }
    const [tripId, tenantId] = params;
    return mockState.tripLegs.filter(
      (l) => (l.trip_id ?? TRIP_ID) === tripId && (l.tenant_id ?? TID) === tenantId,
    );
  }

  if (s.includes('FROM trips t')) {
    const [tripId, tenantId] = params;
    const row = mockState.tripRow;
    return row && row.id === tripId && row.tenant_id === tenantId ? [row] : [];
  }

  mockState.unhandled.push(s.slice(0, 140));
  return [];
}

function fakeQueryOne(sql: string, params: any[] = []): any | null {
  const rows = fakeQuery(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

jest.mock('../db', () => ({
  query: jest.fn((sql: string, params?: any[]) => Promise.resolve(fakeQuery(sql, params || []))),
  queryOne: jest.fn((sql: string, params?: any[]) => Promise.resolve(fakeQueryOne(sql, params || []))),
}));
jest.mock('../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../services/notificationService', () => ({ createNotification: jest.fn() }));
jest.mock('../services/emailService', () => ({
  sendEmail: jest.fn(),
  sendEmailDetailed: jest.fn(),
  sendEmailAsync: jest.fn(),
}));
jest.mock('../services/companySettingsService', () => ({ getTripSettings: jest.fn() }));
jest.mock('../services/agentPortalService', () => ({ getAgentContext: jest.fn() }));

export {};

// Required after the mocks + fake state above are initialised.
const docService = require('../services/legDocumentService');
const msgService = require('../services/legMessageService');
const legDocumentController = require('../controllers/legDocumentController');
const mockCreateNotification = require('../services/notificationService').createNotification as jest.Mock;
const mockSendEmailDetailed = require('../services/emailService').sendEmailDetailed as jest.Mock;
const mockGetTripSettings = require('../services/companySettingsService').getTripSettings as jest.Mock;
const mockGetAgentContext = require('../services/agentPortalService').getAgentContext as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateNotification.mockReset();
  mockSendEmailDetailed.mockReset();
  mockGetTripSettings.mockReset();
  mockGetAgentContext.mockReset();
  resetState();
  mockCreateNotification.mockResolvedValue(true);
  mockSendEmailDetailed.mockResolvedValue({ ok: true });
  mockGetTripSettings.mockResolvedValue({
    sellerLegalName: 'SEUM Transport Co',
    sellerLogoUrl: null,
    timezone: 'Asia/Riyadh',
  });
  mockGetAgentContext.mockResolvedValue({
    id: AGENT_ID,
    name: 'ABC Travel',
    companyName: 'ABC Travel Co',
    displayName: 'ABC Travel Co',
    phone: '+966500000009',
    email: 'agent@example.com',
    address: null,
    userId: 'agent-user-1',
    userName: 'Agent Login',
    userEmail: 'agent@example.com',
  });
});

afterEach(() => {
  if (mockState.unhandled.length > 0) {
    throw new Error(`Unhandled SQL in fake DB: ${mockState.unhandled.join(' || ')}`);
  }
});

// ─── Snapshot builders ───

describe('buildWorkOrderSnapshot', () => {
  it('includes vehicles, drivers, passengers and leader phone, with no prices or costs', async () => {
    const snapshot = await docService.buildWorkOrderSnapshot(TID, LEG_ID);

    expect(snapshot).toMatchObject({
      docType: 'work_order',
      legId: LEG_ID,
      legCode: 'TR-2026-0035-S1',
      legNo: 1,
      tripId: TRIP_ID,
      tripNumber: 'TR-2026-0035',
      tripTitle: 'Umrah Group',
      groupNo: 'G-100',
      groupLeader: 'Ahmed Ali',
      groupLeaderPhone: '+966500000001',
      agentName: 'ABC Travel Co',
      legDate: '2026-12-20',
      departureTime: '08:00',
      arrivalTime: '10:00',
      pickupPoint: 'Jeddah Airport T1',
      pickupAt: '2026-12-20T04:30:00.000Z',
      origin: 'Jeddah Airport',
      destination: 'Makkah Hotel',
      flightNumber: 'SV123',
      flightAirline: 'Saudia',
      flightTerminal: '1',
      landingTime: '2026-12-20T03:45:00.000Z',
      status: 'scheduled',
      vehicleType: 'Bus',
      requiredVehicles: 1,
      vehicleRequirements: { wifi: true, water: true },
      passengerCount: 2,
      luggage: '2 bags each',
      specialRequests: 'Wheelchair access',
      updatedAt: '2026-12-20T05:00:00.000Z',
    });

    // Approved assignments only (the proposed row is excluded); partner driver
    // fields are flattened into the vehicle row for the driver-facing sheet.
    expect(snapshot.assignments).toEqual([
      {
        plateNumber: 'ABC-1234',
        vehicleType: 'Bus',
        driverName: 'Driver One',
        driverPhone: '+966511111111',
        secondDriverName: 'Driver Two',
        secondDriverPhone: '+966522222222',
        isPartner: false,
        partnerCompanyName: null,
      },
      {
        plateNumber: 'XYZ-9999',
        vehicleType: 'Hiace',
        driverName: 'Partner Driver',
        driverPhone: '+966533333333',
        secondDriverName: null,
        secondDriverPhone: null,
        isPartner: true,
        partnerCompanyName: 'Partner Rentals',
      },
    ]);
    expect(snapshot.passengers).toEqual([
      { name: 'Passenger One', seatNumber: '1' },
      { name: 'Passenger Two', seatNumber: '2' },
    ]);

    const serialized = JSON.stringify(snapshot).toLowerCase();
    for (const forbidden of ['price', 'cost', 'selling', 'amount', 'currency', 'partner_cost', 'notes']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('enriches missing flight number/airline/terminal from trip.flights matching the landing date+time', async () => {
    mockState.legTrip = makeWorkOrderRow({
      leg_date: '2027-01-10',
      departure_time: '11:00:00',
      pickup_at: '2027-01-10T08:00:00.000Z',
      flight_number: null,
      flight_airline: null,
      flight_terminal: null,
      landing_time: '2027-01-10T06:00:00.000Z', // 09:00 Asia/Riyadh
      trip_flights: [
        { flightNo: 'SV 999', airline: 'Other', date: '2027-01-11', time: '09:00', flightType: 'arrival' },
        {
          flightNo: 'SV 811',
          airline: 'Saudia',
          date: '2027-01-10',
          time: '09:00',
          from: 'Cairo',
          to: 'Jeddah',
          flightType: 'arrival',
          terminal: '1',
        },
      ],
      booking_flights: [],
    });

    const snapshot = await docService.buildWorkOrderSnapshot(TID, LEG_ID);

    expect(snapshot.flightNumber).toBe('SV 811');
    expect(snapshot.flightAirline).toBe('Saudia');
    expect(snapshot.flightTerminal).toBe('1');
    expect(snapshot.landingTime).toBe('2027-01-10T06:00:00.000Z');
    expect(snapshot.departureTime).toBe('11:00');
  });

  it('falls back to booking.flights and prefers an arrival flight over a departure flight', async () => {
    mockState.legTrip = makeWorkOrderRow({
      leg_date: '2027-01-10',
      flight_number: null,
      flight_airline: null,
      flight_terminal: null,
      landing_time: '2027-01-10T06:00:00.000Z',
      trip_flights: [],
      booking_flights: [
        { flightNo: 'SV 1', airline: 'Departure Air', date: '2027-01-10', time: '09:00', flightType: 'departure' },
        {
          flightNo: 'SV 811',
          airline: 'Saudia',
          date: '2027-01-10',
          time: '09:00',
          flightType: 'arrival',
          terminal: '3',
        },
      ],
    });

    const snapshot = await docService.buildWorkOrderSnapshot(TID, LEG_ID);
    expect(snapshot.flightNumber).toBe('SV 811');
    expect(snapshot.flightAirline).toBe('Saudia');
    expect(snapshot.flightTerminal).toBe('3');
  });

  it('matches only the departure flight on a departure leg and skips non-flight legs', async () => {
    const flights = [
      { flightNo: 'SV 700', airline: 'Arrival Air', date: '2027-01-16', time: '09:00', flightType: 'arrival' },
      { flightNo: 'SV 900', airline: 'Departure Air', date: '2027-01-16', time: '14:00', flightType: 'departure' },
    ];
    // Departure leg with both flights in the manifest gets the departure one.
    mockState.legTrip = makeWorkOrderRow({
      id: 'leg-dep',
      leg_date: '2027-01-16',
      departure_time: '14:00:00',
      landing_time: null,
      route_type: 'departure',
      flight_number: null,
      flight_airline: null,
      flight_terminal: null,
      trip_flights: flights,
      booking_flights: [],
    });
    const departure = await docService.buildWorkOrderSnapshot(TID, 'leg-dep');
    expect(departure.flightNumber).toBe('SV 900');
    expect(departure.flightAirline).toBe('Departure Air');

    // A hotel transfer leg must not inherit either flight.
    mockState.legTrip = makeWorkOrderRow({
      id: 'leg-hotel',
      leg_date: '2027-01-11',
      landing_time: null,
      route_type: 'transfer',
      flight_number: null,
      flight_airline: null,
      flight_terminal: null,
      trip_flights: flights,
      booking_flights: [],
    });
    const hotel = await docService.buildWorkOrderSnapshot(TID, 'leg-hotel');
    expect(hotel.flightNumber).toBeNull();
    expect(hotel.flightAirline).toBeNull();
    expect(hotel.flightTerminal).toBeNull();

    // An arrival leg with only a departure flight in the manifest gets nothing.
    mockState.legTrip = makeWorkOrderRow({
      id: 'leg-arr',
      leg_date: '2027-01-16',
      landing_time: '2027-01-16T06:00:00.000Z',
      route_type: 'arrival',
      flight_number: null,
      flight_airline: null,
      flight_terminal: null,
      trip_flights: [flights[1]],
      booking_flights: [],
    });
    const arrival = await docService.buildWorkOrderSnapshot(TID, 'leg-arr');
    expect(arrival.flightNumber).toBeNull();
    expect(arrival.flightAirline).toBeNull();
  });

  it('throws 404 when the leg does not exist', async () => {
    mockState.legTrip = null;
    await expect(docService.buildWorkOrderSnapshot(TID, 'missing-leg')).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe('buildProgrammeConfirmationSnapshot', () => {
  it('includes every leg with vehicles, drivers, flights and hotels, with no prices', async () => {
    const snapshot = await docService.buildProgrammeConfirmationSnapshot(TID, TRIP_ID);

    expect(snapshot).toMatchObject({
      docType: 'programme_confirmation',
      tripId: TRIP_ID,
      tripNumber: 'TR-2026-0035',
      tripTitle: 'Umrah Group',
      groupNo: 'G-100',
      groupName: 'Umrah Group A',
      nusukGroupNo: 'NUSK-9',
      agentName: 'ABC Travel Co',
      supervisorName: 'Supervisor Sam',
      scheduledDate: '2026-12-20',
      scheduledStartTime: '08:00',
      noOfPax: 2,
      vehicleType: 'Bus',
      vehicleCount: 1,
    });
    expect(snapshot.flights).toHaveLength(1);
    expect(snapshot.hotels).toHaveLength(1);
    expect(snapshot.legs).toHaveLength(1);
    expect(snapshot.legs[0]).toMatchObject({
      legCode: 'TR-2026-0035-S1',
      legNo: 1,
      legDate: '2026-12-20',
      departureTime: '08:00',
      arrivalTime: '10:00',
      origin: 'Jeddah Airport',
      destination: 'Makkah Hotel',
      status: 'scheduled',
      flightNumber: 'SV123',
      flightAirline: 'Saudia',
      flightTerminal: '1',
      pickupPoint: 'Jeddah Airport T1',
      paxPlanned: 2,
    });
    expect(snapshot.legs[0].vehicles).toEqual([
      {
        plateNumber: 'ABC-1234',
        vehicleType: 'Bus',
        driverName: 'Driver One',
        secondDriverName: 'Driver Two',
        isPartner: false,
        partnerCompanyName: null,
      },
      {
        plateNumber: 'XYZ-9999',
        vehicleType: 'Hiace',
        driverName: 'Partner Driver',
        secondDriverName: null,
        isPartner: true,
        partnerCompanyName: 'Partner Rentals',
      },
    ]);

    const serialized = JSON.stringify(snapshot).toLowerCase();
    for (const forbidden of ['price', 'cost', 'selling', 'amount', 'currency']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('B32 derives scheduledDate/scheduledStartTime from the earliest non-cancelled leg', async () => {
    mockState.tripRow = makeTripRow({
      scheduled_date: '2026-12-20',
      scheduled_start_time: '08:00:00',
    });
    mockState.tripLegs = [
      makeProgrammeLegRow({
        id: 'leg-cancelled',
        leg_no: 1,
        leg_code: 'TR-2026-0035-S1',
        leg_date: '2026-12-19',
        departure_time: '07:00:00',
        status: 'cancelled',
      }),
      makeProgrammeLegRow({
        id: 'leg-1',
        leg_no: 2,
        leg_code: 'TR-2026-0035-S2',
        leg_date: '2026-12-20',
        departure_time: '11:00:00',
        status: 'scheduled',
      }),
      makeProgrammeLegRow({
        id: 'leg-2',
        leg_no: 3,
        leg_code: 'TR-2026-0035-S3',
        leg_date: '2026-12-21',
        departure_time: '09:00:00',
        status: 'scheduled',
      }),
    ];

    const snapshot = await docService.buildProgrammeConfirmationSnapshot(TID, TRIP_ID);
    expect(snapshot.scheduledDate).toBe('2026-12-20');
    expect(snapshot.scheduledStartTime).toBe('11:00');
  });

  it('enriches leg flight fields from trip/booking flights when the leg row is missing them', async () => {
    mockState.tripRow = makeTripRow({
      flights: [
        {
          flightNo: 'SV 811',
          airline: 'Saudia',
          date: '2027-01-10',
          time: '09:00',
          flightType: 'arrival',
          terminal: '2',
        },
      ],
    });
    mockState.tripLegs = [
      makeProgrammeLegRow({
        leg_date: '2027-01-10',
        departure_time: '11:00:00',
        flight_number: null,
        flight_airline: null,
        flight_terminal: null,
        landing_time: '2027-01-10T06:00:00.000Z',
      }),
    ];

    const snapshot = await docService.buildProgrammeConfirmationSnapshot(TID, TRIP_ID);
    expect(snapshot.legs[0]).toMatchObject({
      legDate: '2027-01-10',
      departureTime: '11:00',
      flightNumber: 'SV 811',
      flightAirline: 'Saudia',
      flightTerminal: '2',
    });
    expect(snapshot.scheduledStartTime).toBe('11:00');
  });

  it('throws 404 when the trip does not exist', async () => {
    mockState.tripRow = null;
    await expect(docService.buildProgrammeConfirmationSnapshot(TID, 'missing-trip')).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe('snapshot equality helpers', () => {
  it('ignores key order and volatile fields', () => {
    expect(
      docService.snapshotsEqual(
        { a: 1, b: { c: 2, d: 3 }, updatedAt: '2026-01-01T00:00:00.000Z' },
        { b: { d: 3, c: 2 }, a: 1, updatedAt: '2026-02-02T00:00:00.000Z' },
      ),
    ).toBe(true);
    expect(docService.snapshotsEqual({ a: 1, generatedAt: 'x' }, { a: 1 })).toBe(true);
    expect(docService.snapshotsEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(docService.stableStringify({ b: 1, a: { d: 2, c: 3 }, updatedAt: 'z' })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
  });
});

// ─── Versioning ───

describe('document versioning', () => {
  it('creates work order v1, reuses it when unchanged and creates v2 when the leg changes', async () => {
    const first = await docService.ensureWorkOrderDocument(TID, LEG_ID, { actorId: 'user-admin' });
    expect(first.version).toBe(1);
    expect(first.docType).toBe('work_order');
    expect(first.scopeKey).toBe(`leg:${LEG_ID}`);
    expect(first.tripId).toBe(TRIP_ID);
    expect(first.tripLegId).toBe(LEG_ID);
    expect(first.language).toBe('en');
    expect(first.createdBy).toBe('user-admin');
    expect(mockState.docs).toHaveLength(1);

    // Same leg data with a different volatile updatedAt → still the same version.
    mockState.legTrip = makeWorkOrderRow({ updated_at: '2026-12-20T05:05:00.000Z' });
    const repeat = await docService.ensureWorkOrderDocument(TID, LEG_ID);
    expect(repeat.version).toBe(1);
    expect(repeat.id).toBe(first.id);
    expect(mockState.docs).toHaveLength(1);
    expect(mockState.insertDocAttempts).toBe(1);

    // Departure time changes → a new version is inserted.
    mockState.legTrip = makeWorkOrderRow({
      departure_time: '09:30:00',
      updated_at: '2026-12-20T06:00:00.000Z',
    });
    const second = await docService.ensureWorkOrderDocument(TID, LEG_ID);
    expect(second.version).toBe(2);
    expect(second.snapshot.departureTime).toBe('09:30');
    expect(mockState.docs).toHaveLength(2);

    const versions = await docService.listDocumentVersions(TID, { scopeKey: `leg:${LEG_ID}` });
    expect(versions.map((d: any) => d.version)).toEqual([2, 1]);
    expect(versions[0].snapshot.departureTime).toBe('09:30');
    expect(versions[1].snapshot.departureTime).toBe('08:00');
    expect(versions[0].scopeKey).toBe(`leg:${LEG_ID}`);
  });

  it('versions programme confirmations the same way and preserves the stored language', async () => {
    const first = await docService.ensureProgrammeConfirmationDocument(TID, TRIP_ID, {
      language: 'ar',
      actorId: 'user-admin',
    });
    expect(first.version).toBe(1);
    expect(first.docType).toBe('programme_confirmation');
    expect(first.scopeKey).toBe(`trip:${TRIP_ID}`);
    expect(first.tripId).toBe(TRIP_ID);
    expect(first.language).toBe('ar');
    expect(mockState.docs).toHaveLength(1);

    const repeat = await docService.ensureProgrammeConfirmationDocument(TID, TRIP_ID);
    expect(repeat.version).toBe(1);
    expect(mockState.docs).toHaveLength(1);

    mockState.tripLegs = [
      makeProgrammeLegRow({ departure_time: '11:15:00', updated_at: '2026-12-20T07:00:00.000Z' }),
    ];
    const second = await docService.ensureProgrammeConfirmationDocument(TID, TRIP_ID);
    expect(second.version).toBe(2);
    expect(second.snapshot.legs[0].departureTime).toBe('11:15');
    expect(second.language).toBe('ar');

    const versions = await docService.listDocumentVersions(TID, {
      tripId: TRIP_ID,
      docType: 'programme_confirmation',
    });
    expect(versions.map((d: any) => d.version)).toEqual([2, 1]);
  });

  it('retries once when a concurrent insert hits the unique version index', async () => {
    await docService.ensureWorkOrderDocument(TID, LEG_ID);
    mockState.legTrip = makeWorkOrderRow({
      departure_time: '09:00:00',
      updated_at: '2026-12-20T06:30:00.000Z',
    });
    mockState.conflictOnce = true;

    const result = await docService.ensureWorkOrderDocument(TID, LEG_ID);
    expect(result.version).toBe(3);
    expect(result.snapshot.departureTime).toBe('09:00');
    expect(mockState.docs.map((d: any) => d.version).sort()).toEqual([1, 2, 3]);
  });
});

// ─── PDF generation ───

describe('PDF generation', () => {
  it('generateWorkOrderPdf returns a versioned PDF buffer and reuses the version', async () => {
    const pdf = await docService.generateWorkOrderPdf(TID, LEG_ID);

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(500);
    expect(mockState.docs).toHaveLength(1);
    expect(mockState.docs[0]).toMatchObject({
      doc_type: 'work_order',
      scope_key: `leg:${LEG_ID}`,
      version: 1,
    });

    await docService.generateWorkOrderPdf(TID, LEG_ID);
    expect(mockState.docs).toHaveLength(1);
  });

  it('paginates long passenger lists without throwing', async () => {
    mockState.passengers = Array.from({ length: 65 }, (_, i) => ({
      trip_id: TRIP_ID,
      passenger_name: `Passenger ${i + 1}`,
      seat_number: String(i + 1),
    }));

    const pdf = await docService.generateWorkOrderPdf(TID, LEG_ID);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('generateProgrammeConfirmationPdf returns a versioned PDF buffer and bumps on change', async () => {
    const pdf = await docService.generateProgrammeConfirmationPdf(TID, TRIP_ID);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(500);
    expect(mockState.docs).toHaveLength(1);
    expect(mockState.docs[0]).toMatchObject({
      doc_type: 'programme_confirmation',
      scope_key: `trip:${TRIP_ID}`,
      version: 1,
    });

    mockState.tripLegs = [
      makeProgrammeLegRow({ departure_time: '12:00:00', updated_at: '2026-12-20T08:00:00.000Z' }),
    ];
    const pdf2 = await docService.generateProgrammeConfirmationPdf(TID, TRIP_ID);
    expect(pdf2.subarray(0, 5).toString()).toBe('%PDF-');
    expect(mockState.docs.map((d: any) => d.version).sort()).toEqual([1, 2]);
  });

  it('B39 renders arrows and Arabic names with the bundled Amiri fonts', async () => {
    mockState.legTrip = makeWorkOrderRow({
      origin: 'جدة',
      destination: 'مكة',
      group_leader: 'أحمد علي',
      pickup_point: 'صالة 1',
    });
    mockState.passengers = [
      { trip_id: TRIP_ID, passenger_name: 'محمد عبدالله', seat_number: '1' },
    ];

    const pdf = await docService.generateWorkOrderPdf(TID, LEG_ID);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    // The bundled font files are embedded rather than falling back to Helvetica.
    expect(pdf.toString('latin1')).not.toContain('/BaseFont /Helvetica');
  });
});

// ─── Message templates ───

describe('buildLegMessageContent', () => {
  const base = {
    legCode: 'TR-2026-0035-S1',
    tripNumber: 'TR-2026-0035',
    origin: 'Jeddah Airport',
    destination: 'Makkah Hotel',
    legDate: '2026-12-20',
    departureTime: '08:00:00',
    workOrderVersion: 3,
  };

  it('renders English titles and bodies for all four events', () => {
    const approved = msgService.buildLegMessageContent({ ...base, eventType: 'assignment_approved', language: 'en' });
    expect(approved.title).toBe('Your leg TR-2026-0035-S1 is confirmed');
    expect(approved.message).toContain('Trip TR-2026-0035 · Jeddah Airport → Makkah Hotel · 2026-12-20 08:00');
    expect(approved.message).toContain('Work order v3 attached (download in the app).');

    expect(
      msgService.buildLegMessageContent({ ...base, eventType: 'time_changed', language: 'en' }).title,
    ).toBe('Time changed for leg TR-2026-0035-S1');
    expect(
      msgService.buildLegMessageContent({ ...base, eventType: 'assignment_changed', language: 'en' }).title,
    ).toBe('Vehicle or driver changed for leg TR-2026-0035-S1');

    const cancelled = msgService.buildLegMessageContent({ ...base, eventType: 'leg_cancelled', language: 'en' });
    expect(cancelled.title).toBe('Leg TR-2026-0035-S1 was cancelled');
    expect(cancelled.message).toContain('This leg has been cancelled.');
    expect(cancelled.message).toContain('Work order v3 attached (download in the app).');
  });

  it('renders Arabic titles and bodies for all four events', () => {
    const approved = msgService.buildLegMessageContent({ ...base, eventType: 'assignment_approved', language: 'ar' });
    expect(approved.title).toBe('تم تأكيد رحلتك TR-2026-0035-S1');
    expect(approved.message).toContain('الرحلة TR-2026-0035');
    expect(approved.message).toContain('مرفق أمر العمل الإصدار 3 (يمكن تنزيله من التطبيق).');

    expect(
      msgService.buildLegMessageContent({ ...base, eventType: 'time_changed', language: 'ar' }).title,
    ).toBe('تم تغيير وقت الرحلة TR-2026-0035-S1');
    expect(
      msgService.buildLegMessageContent({ ...base, eventType: 'assignment_changed', language: 'ar' }).title,
    ).toBe('تم تغيير المركبة أو السائق للرحلة TR-2026-0035-S1');

    const cancelled = msgService.buildLegMessageContent({ ...base, eventType: 'leg_cancelled', language: 'ar' });
    expect(cancelled.title).toBe('تم إلغاء الرحلة TR-2026-0035-S1');
    expect(cancelled.message).toContain('تم إلغاء هذه الرحلة.');
  });
});

// ─── notifyLegEvent ───

describe('notifyLegEvent', () => {
  it('sends one message to the driver and one to the agent, then dedupes repeats; a time change issues v2 and sends again', async () => {
    const first = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
      actorId: 'admin-1',
    });

    expect(first.eventKey).toBe('assignment_approved:leg:leg-1:wo1:2026-12-20T05:00:00.000Z');
    expect(first.documents).toEqual({ workOrderVersion: 1, confirmationVersion: 1 });
    expect(first.sent).toHaveLength(2);
    expect(first.skipped).toBe(0);
    expect(first.failed).toBe(0);
    expect(mockState.logs).toHaveLength(2);
    expect(mockCreateNotification).toHaveBeenCalledTimes(2);

    expect(mockCreateNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tenantId: TID,
        userId: 'driver-user-1',
        type: 'leg_assignment_approved',
        title: 'Your leg TR-2026-0035-S1 is confirmed',
        message: expect.stringContaining('Work order v1 attached (download in the app).'),
        resource: 'trip_leg',
        resourceId: LEG_ID,
        data: expect.objectContaining({
          legId: LEG_ID,
          legCode: 'TR-2026-0035-S1',
          tripId: TRIP_ID,
          eventKey: 'assignment_approved:leg:leg-1:wo1:2026-12-20T05:00:00.000Z',
          documentVersion: 1,
          confirmationVersion: 1,
          pdfUrl: `/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`,
          link: '/dashboard/schedules',
        }),
      }),
    );
    expect(mockCreateNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        tenantId: TID,
        userId: 'agent-user-1',
        type: 'leg_assignment_approved',
        data: expect.objectContaining({
          link: '/dashboard/agent',
          documentVersion: 1,
          confirmationPdfUrl: `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
        }),
      }),
    );
    // Each role gets only the PDF link its own scoped endpoint serves.
    expect((mockCreateNotification.mock.calls[0][0].data as any).confirmationPdfUrl).toBeUndefined();
    expect((mockCreateNotification.mock.calls[1][0].data as any).pdfUrl).toBeUndefined();

    const driverLog = first.sent.find((m: any) => m.recipientType === 'driver');
    const agentLog = first.sent.find((m: any) => m.recipientType === 'agent');
    expect(driverLog).toMatchObject({
      tripId: TRIP_ID,
      tripLegId: LEG_ID,
      eventKey: first.eventKey,
      eventType: 'assignment_approved',
      recipientKey: 'user:driver-user-1',
      recipientName: 'Driver One',
      channel: 'in_app',
      status: 'sent',
      error: null,
      language: 'en',
      documentVersion: 1,
      attempts: 1,
    });
    expect(driverLog.payload).toMatchObject({
      title: 'Your leg TR-2026-0035-S1 is confirmed',
      documentVersion: 1,
      workOrderVersion: 1,
      confirmationVersion: 1,
      eventType: 'assignment_approved',
      legCode: 'TR-2026-0035-S1',
      tripNumber: 'TR-2026-0035',
      pdfUrl: `/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`,
    });
    expect(driverLog.payload.confirmationPdfUrl).toBeUndefined();
    expect(agentLog).toMatchObject({
      recipientKey: 'user:agent-user-1',
      recipientName: 'Agent Login',
      channel: 'in_app',
      status: 'sent',
    });
    expect(agentLog.payload).toMatchObject({
      confirmationPdfUrl: `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
      workOrderVersion: 1,
      confirmationVersion: 1,
    });
    expect(agentLog.payload.pdfUrl).toBeUndefined();

    // Same event again → no new documents, no new rows, no duplicate notifications.
    mockCreateNotification.mockClear();
    const repeat = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
      actorId: 'admin-1',
    });
    expect(repeat.eventKey).toBe(first.eventKey);
    expect(repeat.documents).toEqual({ workOrderVersion: 1, confirmationVersion: 1 });
    expect(repeat.sent).toEqual([]);
    expect(repeat.skipped).toBe(2);
    expect(repeat.failed).toBe(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
    expect(mockState.logs).toHaveLength(2);
    expect(mockState.docs).toHaveLength(2); // work order v1 + confirmation v1

    // Leg time changes → work order v2, programme confirmation v2, new event key.
    mockState.legTrip = makeWorkOrderRow({
      departure_time: '09:30:00',
      updated_at: '2026-12-20T06:00:00.000Z',
    });
    mockState.legEventRow = makeLegEventRow({
      departure_time: '09:30:00',
      updated_at: '2026-12-20T06:00:00.000Z',
    });
    mockState.tripLegs = [
      makeProgrammeLegRow({ departure_time: '09:30:00', updated_at: '2026-12-20T06:00:00.000Z' }),
    ];

    const changed = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'time_changed',
      actorId: 'admin-1',
    });
    expect(changed.documents).toEqual({ workOrderVersion: 2, confirmationVersion: 2 });
    expect(changed.eventKey).toBe('time_changed:leg:leg-1:wo2:2026-12-20T06:00:00.000Z');
    expect(changed.sent).toHaveLength(2);
    expect(changed.skipped).toBe(0);
    expect(changed.failed).toBe(0);
    expect(mockState.logs).toHaveLength(4);
    expect(mockCreateNotification).toHaveBeenCalledTimes(2);
    expect(mockCreateNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        userId: 'driver-user-1',
        type: 'leg_time_changed',
        title: 'Time changed for leg TR-2026-0035-S1',
        message: expect.stringContaining('Work order v2 attached (download in the app).'),
        data: expect.objectContaining({
          documentVersion: 2,
          confirmationVersion: 2,
          eventKey: 'time_changed:leg:leg-1:wo2:2026-12-20T06:00:00.000Z',
        }),
      }),
    );

    // Repeating the same time change is a no-op.
    mockCreateNotification.mockClear();
    const changedRepeat = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'time_changed',
      actorId: 'admin-1',
    });
    expect(changedRepeat.skipped).toBe(2);
    expect(changedRepeat.sent).toEqual([]);
    expect(mockCreateNotification).not.toHaveBeenCalled();
    expect(mockState.logs).toHaveLength(4);
    expect(
      mockState.docs
        .filter((d: any) => d.doc_type === 'work_order')
        .map((d: any) => d.version)
        .sort(),
    ).toEqual([1, 2]);
    expect(
      mockState.docs
        .filter((d: any) => d.doc_type === 'programme_confirmation')
        .map((d: any) => d.version)
        .sort(),
    ).toEqual([1, 2]);
  });

  it('records a failed delivery without throwing and keeps the other recipient sent', async () => {
    mockCreateNotification.mockRejectedValueOnce(new Error('in-app down'));

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
      actorId: 'admin-1',
    });

    expect(result.failed).toBe(1);
    expect(result.sent).toHaveLength(1);
    expect(result.sent[0].recipientType).toBe('agent');
    expect(result.skipped).toBe(0);

    const driverRow = mockState.logs.find((l: any) => l.recipient_type === 'driver');
    const agentRow = mockState.logs.find((l: any) => l.recipient_type === 'agent');
    expect(driverRow.status).toBe('failed');
    expect(driverRow.error).toBe('in-app down');
    expect(driverRow.payload.title).toBe('Your leg TR-2026-0035-S1 is confirmed');
    expect(agentRow.status).toBe('sent');
    expect(agentRow.error).toBeNull();

    // A failed event is not retried automatically by re-invoking the same event.
    mockCreateNotification.mockClear();
    const repeat = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
      actorId: 'admin-1',
    });
    expect(repeat.skipped).toBe(2);
    expect(repeat.failed).toBe(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('uses Arabic when the booking language is Arabic', async () => {
    mockState.legEventRow = makeLegEventRow({ booking_language: 'ar' });

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
    });

    expect(result.sent).toHaveLength(2);
    expect(result.sent[0].language).toBe('ar');
    expect(mockCreateNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        userId: 'driver-user-1',
        title: 'تم تأكيد رحلتك TR-2026-0035-S1',
        message: expect.stringContaining('مرفق أمر العمل الإصدار 1 (يمكن تنزيله من التطبيق).'),
      }),
    );
    expect(mockCreateNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        userId: 'agent-user-1',
        title: 'تم تأكيد رحلتك TR-2026-0035-S1',
      }),
    );
    const workOrderDoc = mockState.docs.find((d: any) => d.doc_type === 'work_order');
    expect(workOrderDoc.language).toBe('ar');
  });

  it('falls back to the agent customer email when no agent portal user exists', async () => {
    mockState.users = mockState.users.filter((u: any) => u.agent_id !== AGENT_ID);

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
    });

    expect(result.sent).toHaveLength(2);
    expect(result.failed).toBe(0);
    expect(mockCreateNotification).toHaveBeenCalledTimes(1); // driver only
    expect(mockSendEmailDetailed).toHaveBeenCalledTimes(1);
    expect(mockSendEmailDetailed).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'agent@example.com',
        subject: 'Your leg TR-2026-0035-S1 is confirmed',
        heading: 'Your leg TR-2026-0035-S1 is confirmed',
        bodyHtml: expect.stringContaining('Work order v1 attached (download in the app).'),
        action: expect.objectContaining({
          label: 'Open agent portal',
          url: expect.stringContaining('/dashboard/agent'),
        }),
      }),
    );
    // The agent's email carries the agent-scoped PDF link, never the office one.
    const agentEmail = mockSendEmailDetailed.mock.calls[0][0];
    expect(agentEmail.bodyHtml).toContain(
      `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
    );
    expect(agentEmail.bodyHtml).not.toContain('/api/v1/leg-documents/trips/');
    expect(agentEmail.bodyHtml).not.toContain('/api/v1/leg-documents/legs/');
    // The programme confirmation PDF is attached to the email itself.
    expect(agentEmail.attachments).toEqual([
      expect.objectContaining({
        filename: 'programme-confirmation-TR-2026-0035-v1.pdf',
        contentType: 'application/pdf',
        content: expect.any(Buffer),
      }),
    ]);
    const attachedPdf = agentEmail.attachments[0].content as Buffer;
    expect(attachedPdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(attachedPdf.length).toBeGreaterThan(500);
    const agentLog = result.sent.find((m: any) => m.recipientType === 'agent');
    expect(agentLog).toMatchObject({
      recipientKey: `customer:${AGENT_ID}`,
      recipientName: 'ABC Travel Co',
      channel: 'email',
      status: 'sent',
      error: null,
    });
    expect(agentLog.payload).toMatchObject({
      title: 'Your leg TR-2026-0035-S1 is confirmed',
      confirmationPdfUrl: `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
    });
    expect(agentLog.payload.pdfUrl).toBeUndefined();
  });

  it('records the real provider error when email delivery fails without throwing', async () => {
    mockState.users = mockState.users.filter((u: any) => u.agent_id !== AGENT_ID);
    mockSendEmailDetailed.mockResolvedValueOnce({
      ok: false,
      error: 'SMTP 535 5.7.8 Authentication failed',
    });

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
    });

    expect(result.failed).toBe(1);
    expect(result.sent).toHaveLength(1);
    const agentRow = mockState.logs.find((l: any) => l.recipient_type === 'agent');
    expect(agentRow.channel).toBe('email');
    expect(agentRow.status).toBe('failed');
    expect(agentRow.error).toBe('SMTP 535 5.7.8 Authentication failed');
  });

  it('handles a missing agent and a driver without a user account gracefully', async () => {
    mockState.legEventRow = makeLegEventRow({
      agent_id: null,
      agent: null,
      agent_customer_name: null,
      agent_company_name: null,
      agent_email: null,
      agent_phone: null,
    });
    mockState.driverRows = [
      makeDriverRecipientRow({
        driver_user_id: null,
        driver_name: null,
        driver_email: null,
        driver_phone: null,
      }),
    ];

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
    });

    expect(result.documents).toEqual({ workOrderVersion: 1, confirmationVersion: 1 });
    expect(result.sent).toEqual([]);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(mockState.logs).toHaveLength(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
    expect(mockSendEmailDetailed).not.toHaveBeenCalled();
  });

  it('returns skipped when the leg or trip is missing', async () => {
    mockState.legEventRow = null;

    const result = await msgService.notifyLegEvent(TID, {
      legId: 'missing-leg',
      eventType: 'assignment_approved',
    });

    expect(result).toEqual({
      eventKey: null,
      documents: { workOrderVersion: null, confirmationVersion: null },
      sent: [],
      skipped: 1,
      failed: 0,
    });
    expect(mockCreateNotification).not.toHaveBeenCalled();
    expect(mockState.docs).toHaveLength(0);
  });

  it('notifies the second driver and logs a partner driver without a user account', async () => {
    mockState.driverRows = [
      makeDriverRecipientRow({
        second_driver_id: 'driver-user-2',
        second_driver_user_id: 'driver-user-2',
        second_driver_name: 'Driver Two',
        second_driver_email: 'driver2@example.com',
        second_driver_phone: '+966522222222',
        partner_driver_id: 'pd-1',
        partner_driver_row_id: 'pd-1',
        partner_driver_name: 'Partner Driver',
        partner_driver_phone: '+966533333333',
      }),
    ];

    const result = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_changed',
    });

    expect(result.sent).toHaveLength(4);
    expect(result.failed).toBe(0);
    expect(mockCreateNotification).toHaveBeenCalledTimes(3); // driver 1, driver 2, agent
    expect(mockCreateNotification.mock.calls.map((call: any[]) => call[0].userId)).toEqual([
      'driver-user-1',
      'driver-user-2',
      'agent-user-1',
    ]);
    expect(mockCreateNotification.mock.calls[0][0].title).toBe(
      'Vehicle or driver changed for leg TR-2026-0035-S1',
    );
    const partner = result.sent.find((m: any) => m.recipientKey === 'partner_driver:pd-1');
    expect(partner).toMatchObject({
      recipientType: 'driver',
      recipientName: 'Partner Driver',
      channel: 'log',
      status: 'sent',
      error: null,
    });
    expect(mockSendEmailDetailed).not.toHaveBeenCalled();
  });
});

// ─── listLegMessages ───

describe('listLegMessages', () => {
  it('maps rows and returns newest first', async () => {
    await msgService.notifyLegEvent(TID, { legId: LEG_ID, eventType: 'assignment_approved', actorId: 'admin-1' });

    mockState.legTrip = makeWorkOrderRow({
      departure_time: '09:30:00',
      updated_at: '2026-12-20T06:00:00.000Z',
    });
    mockState.legEventRow = makeLegEventRow({
      departure_time: '09:30:00',
      updated_at: '2026-12-20T06:00:00.000Z',
    });
    mockState.tripLegs = [
      makeProgrammeLegRow({ departure_time: '09:30:00', updated_at: '2026-12-20T06:00:00.000Z' }),
    ];
    await msgService.notifyLegEvent(TID, { legId: LEG_ID, eventType: 'time_changed', actorId: 'admin-1' });

    const messages = await msgService.listLegMessages(TID, LEG_ID);
    expect(messages).toHaveLength(4);
    expect(messages.map((m: any) => m.eventType)).toEqual([
      'time_changed',
      'time_changed',
      'assignment_approved',
      'assignment_approved',
    ]);
    expect(messages[0]).toMatchObject({
      tripId: TRIP_ID,
      tripLegId: LEG_ID,
      eventKey: 'time_changed:leg:leg-1:wo2:2026-12-20T06:00:00.000Z',
      status: 'sent',
      error: null,
      language: 'en',
      documentVersion: 2,
      attempts: 1,
    });
    expect(messages[0].payload).toMatchObject({
      title: 'Time changed for leg TR-2026-0035-S1',
      eventType: 'time_changed',
      workOrderVersion: 2,
      confirmationVersion: 2,
    });
    expect(messages[0].createdAt).toEqual(expect.any(String));

    const driverMessage = messages.find((m: any) => m.recipientKey === 'user:driver-user-1');
    expect(driverMessage).toMatchObject({
      recipientType: 'driver',
      recipientName: 'Driver One',
      channel: 'in_app',
      status: 'sent',
    });
    expect(driverMessage.payload.pdfUrl).toBe(
      `/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`,
    );
    expect(driverMessage.payload.confirmationPdfUrl).toBeUndefined();
    const agentMessage = messages.find((m: any) => m.recipientKey === 'user:agent-user-1');
    expect(agentMessage).toMatchObject({
      recipientType: 'agent',
      recipientName: 'Agent Login',
      channel: 'in_app',
    });
    expect(agentMessage.payload.confirmationPdfUrl).toBe(
      `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
    );
    expect(agentMessage.payload.pdfUrl).toBeUndefined();

    expect(await msgService.listLegMessages(TID, 'other-leg')).toEqual([]);
  });
});

// ─── resendLegMessage ───

describe('resendLegMessage', () => {
  it('appends an attempt, resends the notification and marks a failed message as sent', async () => {
    mockCreateNotification.mockRejectedValueOnce(new Error('timeout'));
    const first = await msgService.notifyLegEvent(TID, {
      legId: LEG_ID,
      eventType: 'assignment_approved',
      actorId: 'admin-1',
    });
    expect(first.failed).toBe(1);

    const failedRow = mockState.logs.find((l: any) => l.status === 'failed');
    expect(failedRow).toBeDefined();
    const failedId = failedRow.id;

    mockCreateNotification.mockClear();
    mockCreateNotification.mockResolvedValueOnce(true);

    const resent = await msgService.resendLegMessage(TID, failedId, 'manager-1');
    expect(resent.status).toBe('sent');
    expect(resent.error).toBeNull();
    expect(resent.attempts).toBe(2);
    expect(resent.payload.attempts).toEqual([
      { at: expect.any(String), by: 'manager-1', status: 'sent' },
    ]);
    expect(mockCreateNotification).toHaveBeenCalledTimes(1);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TID,
        userId: 'driver-user-1',
        type: 'leg_assignment_approved',
        title: 'Your leg TR-2026-0035-S1 is confirmed',
        message: expect.stringContaining('Work order v1 attached'),
        resource: 'trip_leg',
        resourceId: LEG_ID,
        data: expect.objectContaining({
          pdfUrl: `/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`,
        }),
      }),
    );
    expect((mockCreateNotification.mock.calls[0][0].data as any).confirmationPdfUrl).toBeUndefined();

    const stored = mockState.logs.find((l: any) => l.id === failedId);
    expect(stored.status).toBe('sent');
    expect(stored.error).toBeNull();
    expect(stored.payload.attempts).toHaveLength(1);
    expect(stored.payload.pdfUrl).toBe(`/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`);
    expect(resent.payload.pdfUrl).toBe(`/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`);
    expect(resent.payload.confirmationPdfUrl).toBeUndefined();
  });

  it('fails the resend when the user is inactive and records the error', async () => {
    mockCreateNotification.mockRejectedValueOnce(new Error('timeout'));
    await msgService.notifyLegEvent(TID, { legId: LEG_ID, eventType: 'assignment_approved' });
    const failedRow = mockState.logs.find((l: any) => l.status === 'failed');
    const driverUser = mockState.users.find((u: any) => u.id === 'driver-user-1');
    driverUser.is_active = false;

    mockCreateNotification.mockClear();
    const resent = await msgService.resendLegMessage(TID, failedRow.id, 'manager-1');
    expect(resent.status).toBe('failed');
    expect(resent.error).toBe('Recipient user not found or inactive');
    expect(resent.attempts).toBe(2);
    expect(resent.payload.attempts).toEqual([
      { at: expect.any(String), by: 'manager-1', status: 'failed', error: 'Recipient user not found or inactive' },
    ]);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('resends an email to a customer recipient with the PDF attached and flips failed to sent', async () => {
    mockState.users = mockState.users.filter((u: any) => u.agent_id !== AGENT_ID);
    mockSendEmailDetailed.mockResolvedValueOnce({
      ok: false,
      error: 'SMTP credentials not configured (SMTP_USER / SMTP_PASS missing on server)',
    });

    const first = await msgService.notifyLegEvent(TID, { legId: LEG_ID, eventType: 'leg_cancelled' });
    expect(first.failed).toBe(1);
    const agentFailed = mockState.logs.find((l: any) => l.recipient_type === 'agent');
    expect(agentFailed.status).toBe('failed');
    expect(agentFailed.error).toBe(
      'SMTP credentials not configured (SMTP_USER / SMTP_PASS missing on server)',
    );
    expect(agentFailed.channel).toBe('email');

    mockSendEmailDetailed.mockClear();
    mockSendEmailDetailed.mockResolvedValueOnce({ ok: true });
    const resent = await msgService.resendLegMessage(TID, agentFailed.id, 'manager-1');
    expect(resent.status).toBe('sent');
    expect(resent.error).toBeNull();
    expect(resent.attempts).toBe(2);
    expect(mockSendEmailDetailed).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'agent@example.com',
        subject: 'Leg TR-2026-0035-S1 was cancelled',
        attachments: [
          expect.objectContaining({
            filename: 'programme-confirmation-TR-2026-0035-v1.pdf',
            contentType: 'application/pdf',
            content: expect.any(Buffer),
          }),
        ],
      }),
    );
    const resentEmail = mockSendEmailDetailed.mock.calls[0][0];
    expect(resentEmail.bodyHtml).toContain(
      `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
    );
    expect((resentEmail.attachments[0].content as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(resent.payload.confirmationPdfUrl).toBe(
      `/api/v1/leg-documents/agent/trips/${TRIP_ID}/programme-confirmation/pdf`,
    );
    expect(resent.payload.pdfUrl).toBeUndefined();
  });

  it('reuses role-scoped stored payload URLs on resend and upgrades legacy office URLs', async () => {
    mockState.logs.push({
      id: 'legacy-log',
      tenant_id: TID,
      trip_id: TRIP_ID,
      trip_leg_id: LEG_ID,
      event_key: 'assignment_approved:leg:leg-1:wo1:2026-12-20T05:00:00.000Z',
      recipient_type: 'driver',
      recipient_key: 'user:driver-user-1',
      recipient_name: 'Driver One',
      channel: 'in_app',
      status: 'failed',
      error: 'timeout',
      language: 'en',
      document_version: 1,
      payload: {
        title: 'Your leg TR-2026-0035-S1 is confirmed',
        message: 'Work order v1 attached (download in the app).',
        eventType: 'assignment_approved',
        legCode: 'TR-2026-0035-S1',
        tripNumber: 'TR-2026-0035',
        pdfUrl: `/api/v1/leg-documents/legs/${LEG_ID}/work-order/pdf`,
        confirmationPdfUrl: `/api/v1/leg-documents/trips/${TRIP_ID}/programme-confirmation/pdf`,
      },
      created_at: '2026-12-29T10:00:00.000Z',
    });
    mockCreateNotification.mockResolvedValueOnce(true);

    const resent = await msgService.resendLegMessage(TID, 'legacy-log', 'manager-1');

    expect(resent.status).toBe('sent');
    expect(resent.payload.pdfUrl).toBe(`/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`);
    expect(resent.payload.confirmationPdfUrl).toBeUndefined();
    expect(mockCreateNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'driver-user-1',
        data: expect.objectContaining({
          pdfUrl: `/api/v1/leg-documents/driver/legs/${LEG_ID}/work-order/pdf`,
        }),
      }),
    );
    expect((mockCreateNotification.mock.calls[0][0].data as any).confirmationPdfUrl).toBeUndefined();
  });

  it('throws 404 when the log row does not exist', async () => {
    await expect(msgService.resendLegMessage(TID, 'missing-log', 'manager-1')).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

// ─── Recipient-scoped PDF access (D23 links) ───

describe('recipient-scoped PDF endpoints', () => {
  function makeRes() {
    const res: any = {
      setHeader: jest.fn(),
      send: jest.fn(),
      status: jest.fn(),
      json: jest.fn(),
    };
    res.status.mockReturnValue(res);
    return res;
  }

  it('lets an assigned primary or second driver download the work order PDF', async () => {
    const primary = await docService.generateDriverWorkOrderPdfFile(TID, LEG_ID, 'driver-user-1');
    expect(Buffer.isBuffer(primary.buffer)).toBe(true);
    expect(primary.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(primary.document.docType).toBe('work_order');
    expect(primary.document.version).toBe(1);

    const second = await docService.generateDriverWorkOrderPdfFile(TID, LEG_ID, 'driver-user-2');
    expect(second.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(second.document.version).toBe(1);

    const accessCalls = require('../db').queryOne.mock.calls.filter(([sql]: any[]) =>
      String(sql).includes('driver_id = $3 OR second_driver_id = $3'),
    );
    expect(accessCalls.length).toBeGreaterThanOrEqual(2);
    const accessCall = accessCalls[accessCalls.length - 1];
    expect(String(accessCall[0])).toContain("COALESCE(approval_status, 'approved') = 'approved'");
    expect(accessCall[1]).toEqual([LEG_ID, TID, 'driver-user-2']);
  });

  it('rejects a driver who is not assigned to the leg with 404', async () => {
    await expect(
      docService.generateDriverWorkOrderPdfFile(TID, LEG_ID, 'driver-foreign'),
    ).rejects.toMatchObject({ statusCode: 404, message: 'Leg not found' });
    expect(mockState.docs).toHaveLength(0);
  });

  it('lets the trip agent download the programme confirmation PDF but rejects another agent with 404', async () => {
    const own = await docService.generateAgentProgrammeConfirmationPdfFile(TID, TRIP_ID, 'agent-user-1');
    expect(Buffer.isBuffer(own.buffer)).toBe(true);
    expect(own.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(own.document.docType).toBe('programme_confirmation');
    expect(own.document.version).toBe(1);
    expect(mockGetAgentContext).toHaveBeenCalledWith(TID, 'agent-user-1');

    mockGetAgentContext.mockResolvedValueOnce({
      id: 'agent-other',
      name: 'Other Agent',
      companyName: 'Other Travel',
      displayName: 'Other Travel',
    });
    await expect(
      docService.generateAgentProgrammeConfirmationPdfFile(TID, TRIP_ID, 'agent-other-user'),
    ).rejects.toMatchObject({ statusCode: 404, message: 'Trip not found' });
    // No extra document version was created for the rejected request.
    expect(mockState.docs).toHaveLength(1);
  });

  it('controller driver endpoint sends a private PDF with the versioned filename', async () => {
    const req: any = {
      user: { tenantId: TID, userId: 'driver-user-1', roles: ['driver'] },
      params: { legId: LEG_ID },
    };
    const res = makeRes();
    const next = jest.fn();

    await legDocumentController.downloadDriverWorkOrderPdf(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="work-order-TR-2026-0035-S1-v1.pdf"',
    );
    const pdf = res.send.mock.calls[0][0];
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('controller driver endpoint forwards 404 for a foreign leg', async () => {
    const req: any = {
      user: { tenantId: TID, userId: 'driver-foreign', roles: ['driver'] },
      params: { legId: LEG_ID },
    };
    const res = makeRes();
    const next = jest.fn();

    await legDocumentController.downloadDriverWorkOrderPdf(req, res, next);

    expect(res.send).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it('controller agent endpoint sends the private programme PDF and forwards 404 for another agent', async () => {
    const req: any = {
      user: { tenantId: TID, userId: 'agent-user-1', roles: ['agent'] },
      params: { tripId: TRIP_ID },
    };
    const res = makeRes();
    const next = jest.fn();

    await legDocumentController.downloadAgentProgrammeConfirmationPdf(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="programme-confirmation-TR-2026-0035-v1.pdf"',
    );
    expect(Buffer.isBuffer(res.send.mock.calls[0][0])).toBe(true);

    mockGetAgentContext.mockResolvedValueOnce({ id: 'agent-other', name: 'Other' });
    const foreignRes = makeRes();
    const foreignNext = jest.fn();
    await legDocumentController.downloadAgentProgrammeConfirmationPdf(req, foreignRes, foreignNext);
    expect(foreignRes.send).not.toHaveBeenCalled();
    expect(foreignNext).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it('registers the driver and agent scoped PDF routes', () => {
    const router = require('../routes/legDocuments').default;
    const routes = router.stack
      .filter((layer: any) => layer.route)
      .map((layer: any) => ({ path: layer.route.path, methods: layer.route.methods }));
    expect(routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/driver/legs/:legId/work-order/pdf',
          methods: expect.objectContaining({ get: true }),
        }),
        expect.objectContaining({
          path: '/agent/trips/:tripId/programme-confirmation/pdf',
          methods: expect.objectContaining({ get: true }),
        }),
      ]),
    );
  });
});

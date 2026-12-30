import { query, queryOne, pool } from '../db';
import bookingsRouter from '../routes/bookings';
import vehicleHoldsRouter from '../routes/vehicleHolds';
import * as bookingController from '../controllers/bookingController';
import { checkDuplicateBooking, type DuplicateBookingMatch } from '../services/bookingService';
import { importBookings, TEMPLATE_HEADERS } from '../services/bookingImportService';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn(), pool: { connect: jest.fn() } }));

jest.mock('../services/customerCommunicationService', () => ({
  sendBookingConfirmationEmail: () => Promise.resolve(undefined),
  sendPaymentReceipt: () => Promise.resolve(undefined),
  sendCancellationNotification: () => Promise.resolve(undefined),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require('xlsx');

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockConnect = pool.connect as jest.Mock;

const TID = 't1';
const CID = 'c1';
const OTHER_CID = 'c2';

function bookingRow(over: Record<string, any> = {}) {
  return {
    id: 'bk-5',
    customer_id: CID,
    booking_reference: 'BK-2026-0005',
    status: 'draft',
    group_name: 'Al Noor Group',
    group_no: 'TEST-004',
    nusuk_group_no: 'NSK-TEST-004',
    flights: [{ flightNo: 'SV811', date: '2027-01-10', time: '10:00', flightType: 'arrival' }],
    trip_id: 'trip-5',
    trip_number: 'TR-2026-0005',
    ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
});

describe('checkDuplicateBooking (B35)', () => {
  it('returns no duplicates and skips the query when customerId is missing', async () => {
    const res = await checkDuplicateBooking(TID, { groupNo: 'TEST-004', nusukGroupNo: 'NSK-TEST-004' });
    expect(res).toEqual({ duplicates: [] });
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('returns no duplicates when no matching criterion is supplied', async () => {
    const res = await checkDuplicateBooking(TID, { customerId: CID });
    expect(res).toEqual({ duplicates: [] });
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('matches the same group number for the same agent (case/whitespace insensitive)', async () => {
    mockQ.mockResolvedValueOnce([bookingRow()]);
    const res = await checkDuplicateBooking(TID, { customerId: CID, groupNo: '  test-004 ' });

    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0]).toMatchObject({
      bookingId: 'bk-5',
      bookingReference: 'BK-2026-0005',
      status: 'draft',
      groupName: 'Al Noor Group',
      groupNo: 'TEST-004',
      nusukGroupNo: 'NSK-TEST-004',
      tripId: 'trip-5',
      tripNumber: 'TR-2026-0005',
      reasons: ['Same group number'],
    });
    const [sql, params] = mockQ.mock.calls[0];
    expect(String(sql)).toContain('bk.tenant_id = $1');
    expect(String(sql)).toContain('bk.customer_id = $2');
    expect(String(sql)).toContain('bk.deleted_at IS NULL');
    expect(String(sql)).toContain("bk.status <> 'cancelled'");
    expect(String(sql)).toContain('LEFT JOIN trips t');
    expect(String(sql)).toContain('t.trip_number');
    expect(params).toEqual([TID, CID]);
  });

  it('matches the same Nusuk group number', async () => {
    mockQ.mockResolvedValueOnce([bookingRow()]);
    const res = await checkDuplicateBooking(TID, { customerId: CID, nusukGroupNo: 'nsk-test-004' });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].reasons).toEqual(['Same Nusuk group number']);
  });

  it('matches the same arrival flight on the same date with SV 811 vs SV811 normalization', async () => {
    mockQ.mockResolvedValueOnce([bookingRow()]);
    const res = await checkDuplicateBooking(TID, {
      customerId: CID,
      arrivalFlight: 'SV 811',
      arrivalDate: '2027-01-10',
    });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].reasons).toEqual(['Same arrival flight on same date']);
    expect(res.duplicates[0].arrivalFlight).toBe('SV811');
    expect(res.duplicates[0].arrivalDate).toBe('2027-01-10');

    // Reverse spacing/case: stored "SV 811", input "sv-811".
    mockQ.mockResolvedValueOnce([bookingRow({ flights: [{ flightNo: 'SV 811', date: '2027-01-10', flightType: 'arrival' }] })]);
    const res2 = await checkDuplicateBooking(TID, {
      customerId: CID,
      arrivalFlight: 'sv-811',
      arrivalDate: '2027-01-10',
    });
    expect(res2.duplicates).toHaveLength(1);
    expect(res2.duplicates[0].reasons).toEqual(['Same arrival flight on same date']);
  });

  it('does not match an arrival flight on a different date, a departure flight, or an empty flight number', async () => {
    mockQ.mockResolvedValue([bookingRow()]);
    await expect(checkDuplicateBooking(TID, { customerId: CID, arrivalFlight: 'SV811', arrivalDate: '2027-01-11' }))
      .resolves.toEqual({ duplicates: [] });

    mockQ.mockResolvedValue([bookingRow({ flights: [{ flightNo: 'SV811', date: '2027-01-10', flightType: 'departure' }] })]);
    await expect(checkDuplicateBooking(TID, { customerId: CID, arrivalFlight: 'SV811', arrivalDate: '2027-01-10' }))
      .resolves.toEqual({ duplicates: [] });

    mockQ.mockResolvedValue([bookingRow({ flights: [{ flightNo: '', date: '2027-01-10', flightType: 'arrival' }] })]);
    await expect(checkDuplicateBooking(TID, { customerId: CID, arrivalFlight: 'SV811', arrivalDate: '2027-01-10' }))
      .resolves.toEqual({ duplicates: [] });
  });

  it('combines multiple match reasons for the same booking', async () => {
    mockQ.mockResolvedValueOnce([bookingRow({ flights: [{ flightNo: 'SV 811', date: '2027-01-10', flightType: 'arrival' }] })]);
    const res = await checkDuplicateBooking(TID, {
      customerId: CID,
      groupNo: 'TEST-004',
      nusukGroupNo: 'NSK-TEST-004',
      arrivalFlight: 'SV811',
      arrivalDate: '2027-01-10',
    });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].reasons).toEqual([
      'Same group number',
      'Same Nusuk group number',
      'Same arrival flight on same date',
    ]);
  });

  it('does not match a different agent (queries by customer and guards mismatched rows)', async () => {
    mockQ.mockResolvedValueOnce([bookingRow({ id: 'bk-other', customer_id: OTHER_CID })]);
    const res = await checkDuplicateBooking(TID, { customerId: CID, groupNo: 'TEST-004' });
    expect(res.duplicates).toEqual([]);
    expect(String(mockQ.mock.calls[0][0])).toContain('bk.customer_id = $2');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, CID]);
  });

  it('excludes cancelled bookings', async () => {
    mockQ.mockResolvedValueOnce([bookingRow({ status: 'cancelled' })]);
    const res = await checkDuplicateBooking(TID, { customerId: CID, groupNo: 'TEST-004' });
    expect(res.duplicates).toEqual([]);
    // Cancelled status is also filtered in SQL for real queries.
    expect(String(mockQ.mock.calls[0][0])).toContain("bk.status <> 'cancelled'");
  });

  it('honours excludeBookingId in SQL and in the result filter', async () => {
    mockQ.mockResolvedValueOnce([
      bookingRow({ id: 'bk-self' }),
      bookingRow({ id: 'bk-5', booking_reference: 'BK-2026-0005' }),
    ]);
    const res = await checkDuplicateBooking(TID, {
      customerId: CID,
      groupNo: 'TEST-004',
      excludeBookingId: 'bk-self',
    });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].bookingId).toBe('bk-5');
    const [sql, params] = mockQ.mock.calls[0];
    expect(String(sql)).toContain('bk.id <> $3');
    expect(params).toEqual([TID, CID, 'bk-self']);
  });

  it('parses flights stored as a JSON string', async () => {
    mockQ.mockResolvedValueOnce([bookingRow({
      flights: JSON.stringify([{ flightNo: 'SV811', date: '2027-01-10', flightType: 'arrival' }]),
    })]);
    const res = await checkDuplicateBooking(TID, {
      customerId: CID,
      arrivalFlight: 'SV 811',
      arrivalDate: '2027-01-10',
    });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].reasons).toEqual(['Same arrival flight on same date']);
  });
});

describe('duplicate-check controller (B35)', () => {
  function makeRes() {
    const state: { statusCode: number; payload: any } = { statusCode: 0, payload: null };
    const res: any = {
      status(code: number) { state.statusCode = code; return res; },
      json(body: any) { state.payload = body; return res; },
    };
    return { res, state };
  }

  it('accepts camelCase and snake_case query params and returns duplicates', async () => {
    mockQ.mockResolvedValueOnce([bookingRow()]);
    const { res, state } = makeRes();
    const next = jest.fn();
    const req: any = {
      user: { tenantId: TID, id: 'u1', roles: ['company_admin'] },
      query: {
        customer_id: CID,
        group_no: 'TEST-004',
        nusuk_group_no: 'NSK-TEST-004',
        arrival_flight: 'SV 811',
        arrival_date: '2027-01-10',
      },
    };

    await bookingController.checkDuplicateBooking(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(state.statusCode).toBe(200);
    expect(state.payload.success).toBe(true);
    const duplicates = state.payload.data.duplicates as DuplicateBookingMatch[];
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0].bookingReference).toBe('BK-2026-0005');
    expect(duplicates[0].reasons).toHaveLength(3);
  });

  it('accepts camelCase query params', async () => {
    mockQ.mockResolvedValueOnce([bookingRow()]);
    const { res, state } = makeRes();
    const next = jest.fn();
    const req: any = {
      user: { tenantId: TID, id: 'u1', roles: ['company_admin'] },
      query: { customerId: CID, groupNo: 'TEST-004', excludeBookingId: 'bk-other' },
    };
    await bookingController.checkDuplicateBooking(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(state.payload.data.duplicates).toHaveLength(1);
    expect(mockQ.mock.calls[0][1]).toEqual([TID, CID, 'bk-other']);
  });

  it('rejects an invalid arrival date before querying', async () => {
    const { res } = makeRes();
    const next = jest.fn();
    const req: any = {
      user: { tenantId: TID, id: 'u1', roles: ['company_admin'] },
      query: { customerId: CID, arrivalDate: '2026-02-31' },
    };
    await bookingController.checkDuplicateBooking(req, res, next);
    expect(mockQ).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect((next.mock.calls[0][0] as Error).name).toBe('ZodError');
  });
});

describe('routes (B33/B35)', () => {
  function routeEntries(router: any) {
    return router.stack
      .filter((layer: any) => layer.route)
      .map((layer: any) => ({
        path: layer.route.path,
        methods: layer.route.methods,
        handlers: layer.route.stack || [],
      }));
  }

  it('vehicleHolds router defines POST/GET / and extend/release routes wired to bookingController', () => {
    const routes = routeEntries(vehicleHoldsRouter);
    const find = (method: string, path: string) =>
      routes.find((r: any) => r.path === path && r.methods[method]);
    const create = find('post', '/');
    const list = find('get', '/');
    const extend = find('post', '/:id/extend');
    const release = find('post', '/:id/release');
    expect(create).toBeDefined();
    expect(list).toBeDefined();
    expect(extend).toBeDefined();
    expect(release).toBeDefined();
    // authenticate + requireRole + controller handler
    expect(create.handlers.length).toBeGreaterThanOrEqual(3);
    expect(create.handlers[create.handlers.length - 1].handle).toBe(bookingController.createVehicleHolds);
    expect(list.handlers[list.handlers.length - 1].handle).toBe(bookingController.listVehicleHolds);
    expect(extend.handlers[extend.handlers.length - 1].handle).toBe(bookingController.extendVehicleHold);
    expect(release.handlers[release.handlers.length - 1].handle).toBe(bookingController.releaseVehicleHold);
  });

  it('bookings router keeps the legacy /vehicle-holds alias and registers /duplicate-check before /:id', () => {
    const routes = routeEntries(bookingsRouter);
    const paths = routes.map((r: any) => r.path);

    expect(paths).toContain('/vehicle-holds');
    expect(paths).toContain('/vehicle-holds/:id/extend');
    expect(paths).toContain('/vehicle-holds/:id/release');
    const aliasCreate = routes.find((r: any) => r.path === '/vehicle-holds' && r.methods.post);
    expect(aliasCreate).toBeDefined();
    expect(aliasCreate.handlers[aliasCreate.handlers.length - 1].handle).toBe(bookingController.createVehicleHolds);

    const dupIndex = paths.indexOf('/duplicate-check');
    const idIndex = paths.indexOf('/:id');
    expect(dupIndex).toBeGreaterThanOrEqual(0);
    expect(dupIndex).toBeLessThan(idIndex);
    const dupRoute = routes[dupIndex];
    expect(dupRoute.methods.get).toBe(true);
    expect(dupRoute.handlers[dupRoute.handlers.length - 1].handle).toBe(bookingController.checkDuplicateBooking);
  });
});

describe('booking import duplicate check (B35)', () => {
  const IMPORT_HEADERS = [
    'customer_name',
    'customer_phone',
    'pickup_location',
    'destination_location',
    'requested_date',
    'requested_time',
    'number_of_passengers',
    'total_amount',
    'group_no',
    'nusuk_group_no',
    'arrival_flight',
    'arrival_date',
  ];

  function buildWorkbook(rows: any[][]) {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([IMPORT_HEADERS, ...rows]);
    XLSX.utils.book_append_sheet(wb, ws, 'Bookings');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  function setupImportDb() {
    mockQ1.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM customers')) return Promise.resolve({ id: CID });
      return Promise.resolve(null);
    });
    const clientQuery = jest.fn();
    const release = jest.fn();
    mockConnect.mockResolvedValue({ query: clientQuery, release });
    clientQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT booking_reference')) return Promise.resolve({ rows: [] });
      if (s.includes('INSERT INTO bookings')) {
        return Promise.resolve({ rows: [{ id: 'bk-new', booking_reference: 'BK-2026-0006' }] });
      }
      return Promise.resolve({ rows: [] });
    });
    return { clientQuery, release };
  }

  it('ships optional duplicate-check headers in the template header list', () => {
    expect(TEMPLATE_HEADERS).toEqual(expect.arrayContaining([
      'group_no', 'nusuk_group_no', 'arrival_flight', 'arrival_date',
    ]));
  });

  it('skips duplicate rows, reports existing bookings, and still creates non-duplicate rows', async () => {
    const { clientQuery, release } = setupImportDb();
    mockQ.mockResolvedValue([bookingRow()]);

    const buf = buildWorkbook([
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-10', '08:00', '25', '2500', 'TEST-004', '', '', ''],
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-11', '09:00', '10', '1000', 'OTHER-9', 'OTHER-NUSUK', 'SV 999', '2027-01-11'],
    ]);
    const res = await importBookings(TID, buf, 'u1');

    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(1);
    expect(res.created).toEqual([{ bookingReference: 'BK-2026-0006', row: 3, customerName: 'Ahmed' }]);
    expect(res.duplicates).toEqual([
      { row: 2, bookingId: 'bk-5', bookingReference: 'BK-2026-0005', reasons: ['Same group number'] },
    ]);
    const inserts = clientQuery.mock.calls.filter(([s]) => String(s).includes('INSERT INTO bookings'));
    expect(inserts).toHaveLength(1);
    expect(release).toHaveBeenCalled();
  });

  it('matches an arrival flight row by normalized flight number + date and skips all-duplicate imports', async () => {
    setupImportDb();
    mockQ.mockResolvedValue([bookingRow({ group_no: 'OTHER', nusuk_group_no: 'OTHER' })]);

    const buf = buildWorkbook([
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-10', '08:00', '25', '2500', '', '', 'SV 811', '2027-01-10'],
    ]);
    const res = await importBookings(TID, buf, 'u1');

    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(0);
    expect(res.created).toEqual([]);
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates![0]).toMatchObject({
      row: 2,
      bookingId: 'bk-5',
      bookingReference: 'BK-2026-0005',
      reasons: ['Same arrival flight on same date'],
    });
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('rejects an invalid optional arrival_date with a row error', async () => {
    setupImportDb();
    mockQ.mockResolvedValue([]);
    const buf = buildWorkbook([
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-10', '08:00', '25', '2500', '', '', 'SV 811', 'not-a-date'],
    ]);
    const res = await importBookings(TID, buf, 'u1');
    expect(res.success).toBe(false);
    expect(res.errors.some((e) => e.field === 'arrival_date')).toBe(true);
  });

  it('persists group/Nusuk/flight keys on imported bookings and skips same-file duplicates', async () => {
    const clientQuery = jest.fn();
    mockQ1.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM customers')) return Promise.resolve({ id: CID });
      return Promise.resolve(null);
    });
    mockConnect.mockResolvedValue({ query: clientQuery, release: jest.fn() });
    let insertSeq = 0;
    clientQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT booking_reference')) return Promise.resolve({ rows: [] });
      if (s.includes('INSERT INTO bookings')) {
        insertSeq += 1;
        return Promise.resolve({ rows: [{ id: `bk-${insertSeq}`, booking_reference: `BK-2026-000${insertSeq}` }] });
      }
      return Promise.resolve({ rows: [] });
    });
    mockQ.mockResolvedValue([]);

    const buf = buildWorkbook([
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-10', '08:00', '25', '2500', 'GRP-77', 'NSK-77', 'SV 811', '2027-01-10'],
      ['Ahmed', '0551234567', 'Jeddah', 'Makkah', '2027-01-12', '09:00', '25', '2500', 'GRP-77', '', 'SV 811', '2027-01-10'],
    ]);
    const res = await importBookings(TID, buf, 'u1');

    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(1);
    const inserts = clientQuery.mock.calls.filter(([s]) => String(s).includes('INSERT INTO bookings'));
    expect(inserts).toHaveLength(1);
    const insertSql = String(inserts[0][0]);
    expect(insertSql).toContain('group_no, nusuk_group_no, flights');
    const params = inserts[0][1];
    expect(params[11]).toBe('GRP-77');
    expect(params[12]).toBe('NSK-77');
    expect(JSON.parse(params[13])).toEqual([{ flightNo: 'SV 811', date: '2027-01-10', flightType: 'arrival' }]);

    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates![0]).toMatchObject({
      row: 3,
      bookingId: 'bk-1',
      bookingReference: 'BK-2026-0001',
    });
    expect(res.duplicates![0].reasons).toEqual(expect.arrayContaining([
      'Same group number',
      'Same arrival flight on same date',
      'Duplicate within import file',
    ]));
  });
});

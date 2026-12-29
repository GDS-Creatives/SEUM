import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
  resolveExitBuffer: jest.fn(() => 60),
}));

jest.mock('../services/authService', () => ({
  listTenants: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const { createNotification } = require('../services/notificationService');
const { getTripSettings } = require('../services/companySettingsService');

const {
  markLegReceived,
  getDriverLegs,
  updateLeg,
  updateLegAssignment,
} = require('../services/tripLegService');
const {
  runDriverReceiptAlertsForTenant,
  runDriverReceiptAlertJob,
  DRIVER_RECEIPT_REMINDER_TYPE,
  DRIVER_RECEIPT_ESCALATION_TYPE,
} = require('../services/driverReceiptAlertService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  tenant_id: TID,
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_date: '2027-01-15',
  departure_time: '10:00',
  arrival_time: '12:00',
  overnight_flag: false,
  route_type: 'arrival',
  leg_type: 'arrival',
  notes: null,
  status: 'scheduled',
  required_vehicle_count: 1,
  vehicle_type: 'Bus',
  source: 'auto',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pickup_at: null,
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
  trip_number: 'TR-2026-0001',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  trip_closing_status: 'open',
  agent_id: null,
  agent_name: null,
  no_of_pax: 30,
  group_leader: 'Ali Hassan',
  group_leader_no: null,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  route_name: 'Jeddah - Makkah',
  passenger_count: 30,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  assignment_json: [],
  ...over,
});

describe('D27 driver leg receipt', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (createNotification as jest.Mock).mockResolvedValue(true);
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: false,
      driverReceiptReminderHours: 12,
      driverReceiptEscalationHours: 4,
      timezone: 'Asia/Riyadh',
    });
  });

  it('marks the received timestamp for the logged-in driver only', async () => {
    const ts = '2027-01-14T08:30:00.000Z';
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      if (String(sql).includes('UPDATE trip_leg_assignments') && String(sql).includes('RETURNING id, driver_received_at')) {
        return Promise.resolve({ id: 'as-1', driver_received_at: ts });
      }
      return Promise.resolve(null);
    });

    const result = await markLegReceived(TID, 'leg-1', DRIVER_A);
    expect(result).toEqual({ legId: 'leg-1', driverReceivedAt: ts });

    const call = mockQ1.mock.calls.find(([sql]) => String(sql).includes('RETURNING id, driver_received_at'));
    expect(String(call[0])).toContain('driver_id = $3');
    expect(String(call[0])).toContain("COALESCE(approval_status, 'approved') = 'approved'");
    expect(call[1]).toEqual(['leg-1', TID, DRIVER_A, null]);
  });

  it('keeps the real event time for a queued offline receipt (never future)', async () => {
    const ts = '2027-01-14T08:30:00.000Z';
    mockQ1.mockResolvedValue({ id: 'as-1', driver_received_at: ts });
    await markLegReceived(TID, 'leg-1', DRIVER_A, '2026-12-28T06:15:00.000Z');
    let call = mockQ1.mock.calls.find(([sql]) => String(sql).includes('RETURNING id, driver_received_at'));
    expect(call[1][3]).toBe('2026-12-28T06:15:00.000Z');

    mockQ1.mockClear();
    await markLegReceived(TID, 'leg-1', DRIVER_A, '2999-01-01T00:00:00.000Z');
    call = mockQ1.mock.calls.find(([sql]) => String(sql).includes('RETURNING id, driver_received_at'));
    expect(call[1][3]).toBeNull();
  });

  it('returns 404 when the driver has no approved assignment on the leg', async () => {
    mockQ1.mockResolvedValue(null);
    await expect(markLegReceived(TID, 'leg-1', 'someone-else')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('returns driverReceivedAt in the driver legs payload and hides non-approved rows', async () => {
    mockQ.mockResolvedValue([
      { id: 'leg-1', trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15', status: 'assigned', driver_received_at: '2027-01-14T09:00:00.000Z' },
      { id: 'leg-2', trip_id: 'trip-1', leg_code: 'TR-1-L2', leg_date: '2027-01-15', status: 'assigned', driver_received_at: null },
    ]);

    const legs = await getDriverLegs(TID, DRIVER_A);
    expect(legs[0].driverReceivedAt).toBe('2027-01-14T09:00:00.000Z');
    expect(legs[1].driverReceivedAt).toBeNull();

    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain("COALESCE(a.approval_status, 'approved') = 'approved'");
    expect(sql).toContain('a.driver_received_at');
    expect(mockQ.mock.calls[0][1][0]).toBe(DRIVER_A);
  });

  it('clears driver_received_at when the leg time/date/pickup point changes', async () => {
    mockQ1.mockImplementation((sql: string) => {
      if (String(sql).includes('SELECT tl.*')) return Promise.resolve(legRow());
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    await updateLeg(TID, 'leg-1', { departureTime: '11:30' });
    const reset = mockQ.mock.calls.find(([sql]) => String(sql).includes('driver_received_at = NULL'));
    expect(reset).toBeTruthy();
    expect(reset[1]).toEqual(['leg-1', TID]);

    mockQ.mockClear();
    await updateLeg(TID, 'leg-1', { notes: 'Call group leader' });
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('driver_received_at = NULL'))).toBe(false);

    mockQ.mockClear();
    await updateLeg(TID, 'leg-1', { origin: 'New Pickup Point' });
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('driver_received_at = NULL'))).toBe(true);
  });

  it('clears driver_received_at when an assignment is updated', async () => {
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('company_settings')) return Promise.resolve({ value: { assignmentApprovalRequired: false } });
      if (s.includes('FROM trip_leg_assignments WHERE id = $1')) {
        return Promise.resolve({ id: 'as-1', tenant_id: TID, trip_leg_id: 'leg-1', bus_id: 'bus-1', driver_id: DRIVER_A, notes: null });
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow());
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    await updateLegAssignment(TID, 'leg-1', 'as-1', { notes: 'New note' }, ACTOR);
    const update = mockQ.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE trip_leg_assignments') && String(sql).includes('driver_received_at = NULL'),
    );
    expect(update).toBeTruthy();
  });
});

function candidateRow(over: Record<string, any> = {}) {
  const inHours = over.hoursUntilPickup ?? 2;
  delete over.hoursUntilPickup;
  return {
    assignment_id: 'as-1',
    driver_id: DRIVER_A,
    leg_id: 'leg-1',
    leg_no: 1,
    leg_code: 'TR-2026-0001-S1',
    trip_id: 'trip-1',
    trip_number: 'TR-2026-0001',
    origin: 'Jeddah',
    destination: 'Makkah',
    leg_date: '2027-01-15',
    departure_time: '10:00',
    pickup_at: null,
    leg_updated_at: new Date(Date.now() - 3600_000).toISOString(),
    effective_pickup: new Date(Date.now() + inHours * 3600_000).toISOString(),
    driver_name: 'Driver A',
    ...over,
  };
}

const RECIPIENTS = [
  { id: 'admin-1', name: 'Admin One', email: 'admin@example.com' },
  { id: 'ops-1', name: 'Ops One', email: 'ops@example.com' },
];

function setupAlertMocks(opts: {
  candidates?: any[];
  recipients?: any[];
  alreadyNotified?: boolean;
  settings?: Record<string, any>;
} = {}) {
  jest.resetAllMocks();
  (createNotification as jest.Mock).mockResolvedValue(true);
  (getTripSettings as jest.Mock).mockResolvedValue({
    driverReceiptReminderHours: 12,
    driverReceiptEscalationHours: 4,
    timezone: 'Asia/Riyadh',
    ...(opts.settings || {}),
  });
  mockQ.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('a.driver_received_at IS NULL')) return Promise.resolve(opts.candidates ?? []);
    if (s.includes("r.name IN ('company_admin', 'operations_manager')")) {
      return Promise.resolve(opts.recipients ?? RECIPIENTS);
    }
    if (s.includes('FROM notifications n')) {
      return Promise.resolve(opts.alreadyNotified ? [{ one: 1 }] : []);
    }
    return Promise.resolve([]);
  });
}

describe('D27 driver receipt reminder and escalation job', () => {
  it('reminds the driver once when pickup is inside the reminder window', async () => {
    setupAlertMocks({ candidates: [candidateRow({ hoursUntilPickup: 8 })] });

    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 1, remindersSent: 1, escalationsSent: 0 });
    expect(createNotification).toHaveBeenCalledTimes(1);
    const notif = (createNotification as jest.Mock).mock.calls[0][0];
    expect(notif.type).toBe(DRIVER_RECEIPT_REMINDER_TYPE);
    expect(notif.userId).toBe(DRIVER_A);
    expect(notif.resource).toBe('trip_leg');
    expect(notif.resourceId).toBe('leg-1');
    expect(notif.title).toContain('Confirm receipt of leg TR-2026-0001-S1');
    expect(notif.data.link).toBe('/dashboard/schedules');
  });

  it('escalates to active company admins and operations managers inside the escalation window', async () => {
    setupAlertMocks({ candidates: [candidateRow({ hoursUntilPickup: 2 })] });

    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 1, remindersSent: 1, escalationsSent: 2 });

    const calls = (createNotification as jest.Mock).mock.calls.map(([arg]: any[]) => arg);
    const escalations = calls.filter((c: any) => c.type === DRIVER_RECEIPT_ESCALATION_TYPE);
    expect(escalations).toHaveLength(2);
    expect(escalations.map((c: any) => c.userId).sort()).toEqual(['admin-1', 'ops-1']);
    expect(escalations[0].title).toBe('Leg not received by driver: TR-2026-0001-S1');
    expect(escalations[0].data.link).toBe('/dashboard/trips/dispatch?tripId=trip-1&legId=leg-1');
    expect(escalations[0].resource).toBe('trip_leg');
  });

  it('does not duplicate a reminder or escalation already sent since the leg was last updated', async () => {
    setupAlertMocks({ candidates: [candidateRow({ hoursUntilPickup: 2 })], alreadyNotified: true });

    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 1, remindersSent: 0, escalationsSent: 0 });
    expect(createNotification).not.toHaveBeenCalled();

    const dedupeCalls = mockQ.mock.calls.filter(([sql]) => String(sql).includes('FROM notifications n'));
    expect(dedupeCalls.length).toBeGreaterThanOrEqual(1);
    expect(dedupeCalls[0][1][1]).toBe(DRIVER_RECEIPT_REMINDER_TYPE);
    expect(dedupeCalls[0][1][3]).toBe('leg-1');
    expect(dedupeCalls[0][1][4]).toBe(DRIVER_A);
  });

  it('sends nothing when the leg is outside the reminder window', async () => {
    setupAlertMocks({ candidates: [candidateRow({ hoursUntilPickup: 20 })] });
    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 1, remindersSent: 0, escalationsSent: 0 });
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('disables both steps when the configured hours are 0', async () => {
    setupAlertMocks({
      candidates: [candidateRow({ hoursUntilPickup: 1 })],
      settings: { driverReceiptReminderHours: 0, driverReceiptEscalationHours: 0 },
    });
    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 0, remindersSent: 0, escalationsSent: 0 });
    expect(mockQ).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('can disable only the reminder while keeping escalation active', async () => {
    setupAlertMocks({
      candidates: [candidateRow({ hoursUntilPickup: 2 })],
      settings: { driverReceiptReminderHours: 0, driverReceiptEscalationHours: 4 },
    });
    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 1, remindersSent: 0, escalationsSent: 2 });
    const types = (createNotification as jest.Mock).mock.calls.map(([arg]: any[]) => arg.type);
    expect(types.every((t: string) => t === DRIVER_RECEIPT_ESCALATION_TYPE)).toBe(true);
  });

  it('runs across all active tenants and aggregates counts', async () => {
    setupAlertMocks({ candidates: [candidateRow({ hoursUntilPickup: 8 })] });
    const { listTenants } = require('../services/authService');
    listTenants.mockResolvedValue([{ id: 'tenant-1' }, { id: 'tenant-2' }]);
    const totals = await runDriverReceiptAlertJob();
    expect(totals).toEqual({ tenantsChecked: 2, legsChecked: 2, remindersSent: 2, escalationsSent: 0 });
    expect(getTripSettings).toHaveBeenCalledTimes(2);
  });
});

describe('Review fix 4 — per-driver receipts and alerts', () => {
  const DRIVER_B = 'user-driver-b';

  it('primary driver confirmation only updates driver_received_at and stops there', async () => {
    jest.resetAllMocks();
    mockQ1.mockImplementation((sql: string) => {
      if (String(sql).includes('WHERE trip_leg_id = $1 AND tenant_id = $2 AND driver_id = $3')) {
        return Promise.resolve({ id: 'as-1', driver_received_at: '2027-01-14T08:00:00.000Z' });
      }
      return Promise.resolve(null);
    });
    const result = await markLegReceived(TID, 'leg-1', DRIVER_A);
    expect(result).toEqual({ legId: 'leg-1', driverReceivedAt: '2027-01-14T08:00:00.000Z' });
    expect(mockQ1).toHaveBeenCalledTimes(1);
    const sql = String(mockQ1.mock.calls[0][0]);
    expect(sql).toContain('SET driver_received_at = COALESCE(driver_received_at');
    expect(sql).not.toContain('second_driver_received_at');
  });

  it('second driver confirmation updates only second_driver_received_at', async () => {
    jest.resetAllMocks();
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('WHERE trip_leg_id = $1 AND tenant_id = $2 AND driver_id = $3')) {
        return Promise.resolve(null);
      }
      if (s.includes('WHERE trip_leg_id = $1 AND tenant_id = $2 AND second_driver_id = $3')) {
        return Promise.resolve({ id: 'as-1', driver_received_at: '2026-12-28T09:30:00.000Z' });
      }
      return Promise.resolve(null);
    });
    const result = await markLegReceived(TID, 'leg-1', DRIVER_B, '2026-12-28T09:30:00.000Z');
    expect(result).toEqual({ legId: 'leg-1', driverReceivedAt: '2026-12-28T09:30:00.000Z' });
    expect(mockQ1).toHaveBeenCalledTimes(2);
    const primarySql = String(mockQ1.mock.calls[0][0]);
    expect(primarySql).toContain('SET driver_received_at = COALESCE(driver_received_at');
    const secondSql = String(mockQ1.mock.calls[1][0]);
    expect(secondSql).toContain('SET second_driver_received_at = COALESCE(second_driver_received_at');
    expect(secondSql).toContain('RETURNING id, second_driver_received_at AS driver_received_at');
    expect(mockQ1.mock.calls[1][1]).toEqual(['leg-1', TID, DRIVER_B, '2026-12-28T09:30:00.000Z']);
  });

  it('getDriverLegs reads the receipt belonging to the signed-in driver (primary vs second)', async () => {
    jest.resetAllMocks();
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      if (!String(sql).includes('FROM trip_leg_assignments a')) return Promise.resolve([]);
      return Promise.resolve([{
        id: 'leg-1', trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15',
        status: 'assigned', primary_driver_id: DRIVER_A, second_driver_id: DRIVER_B,
        primary_driver_name: 'Driver A', second_driver_name: 'Driver B',
        driver_received_at: params?.[0] === DRIVER_A ? '2027-01-14T08:00:00.000Z' : null,
        bus_plate: 'ABC 123',
      }]);
    });
    const forPrimary = await getDriverLegs(TID, DRIVER_A);
    expect(forPrimary[0].driverReceivedAt).toBe('2027-01-14T08:00:00.000Z');
    expect(forPrimary[0].role).toBe('primary');
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('CASE WHEN a.driver_id = $1 THEN a.driver_received_at ELSE a.second_driver_received_at END AS driver_received_at');

    const forSecond = await getDriverLegs(TID, DRIVER_B);
    expect(forSecond[0].driverReceivedAt).toBeNull();
    expect(forSecond[0].role).toBe('second');
  });

  it('queries candidates for both the primary and second driver when either receipt is missing', async () => {
    setupAlertMocks({ candidates: [] });
    await runDriverReceiptAlertsForTenant(TID);
    const candidateSql = String(mockQ.mock.calls[0][0]);
    expect(candidateSql).toContain('a.second_driver_id AS driver_id');
    expect(candidateSql).toContain('a.second_driver_id IS NOT NULL');
    expect(candidateSql).toContain('a.second_driver_received_at IS NULL');
    expect(candidateSql).toContain('UNION ALL');
    expect(candidateSql).toContain('a.driver_received_at IS NULL');
  });

  it('dual-driver leg reminds and escalates for each unreceived driver separately', async () => {
    setupAlertMocks({
      candidates: [
        candidateRow({ driver_id: DRIVER_A, driver_name: 'Driver A', hoursUntilPickup: 1 }),
        candidateRow({ driver_id: DRIVER_B, driver_name: 'Driver B', hoursUntilPickup: 1 }),
      ],
    });
    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result).toEqual({ legsChecked: 2, remindersSent: 2, escalationsSent: 4 });

    const calls = (createNotification as jest.Mock).mock.calls.map(([arg]: any[]) => arg);
    const reminders = calls.filter((c: any) => c.type === DRIVER_RECEIPT_REMINDER_TYPE);
    expect(reminders).toHaveLength(2);
    expect(reminders.map((c: any) => c.userId).sort()).toEqual([DRIVER_A, DRIVER_B]);
    const escalations = calls.filter((c: any) => c.type === DRIVER_RECEIPT_ESCALATION_TYPE);
    expect(escalations).toHaveLength(4);
    expect(escalations.filter((c: any) => c.data.driverId === DRIVER_A)).toHaveLength(2);
    expect(escalations.filter((c: any) => c.data.driverId === DRIVER_B)).toHaveLength(2);
    expect(escalations.find((c: any) => c.data.driverId === DRIVER_B).message).toContain('Driver B');

    const dedupeCalls = mockQ.mock.calls.filter(([sql]) => String(sql).includes('FROM notifications n'));
    expect(dedupeCalls.length).toBeGreaterThanOrEqual(2);
    expect(String(dedupeCalls[0][0])).toContain("n.data->>'driverId'");
    const escalationDedupe = dedupeCalls.find(([, params]) => params[1] === DRIVER_RECEIPT_ESCALATION_TYPE);
    expect(escalationDedupe[1][6]).toBeTruthy();
  });

  it('a reminder already sent for the primary driver does not suppress the second driver reminder', async () => {
    setupAlertMocks({
      candidates: [
        candidateRow({ driver_id: DRIVER_A, driver_name: 'Driver A', hoursUntilPickup: 8 }),
        candidateRow({ driver_id: DRIVER_B, driver_name: 'Driver B', hoursUntilPickup: 8 }),
      ],
      settings: { driverReceiptReminderHours: 12, driverReceiptEscalationHours: 0 },
    });
    // Simulate the primary already reminded (dedupe row only for driver A),
    // while the second driver still gets his own reminder.
    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('a.driver_received_at IS NULL')) {
        return Promise.resolve([
          candidateRow({ driver_id: DRIVER_A, driver_name: 'Driver A', hoursUntilPickup: 8 }),
          candidateRow({ driver_id: DRIVER_B, driver_name: 'Driver B', hoursUntilPickup: 8 }),
        ]);
      }
      if (s.includes('FROM notifications n')) {
        return Promise.resolve(params?.[4] === DRIVER_A ? [{ one: 1 }] : []);
      }
      return Promise.resolve([]);
    });
    const result = await runDriverReceiptAlertsForTenant(TID);
    expect(result.remindersSent).toBe(1);
    const reminders = (createNotification as jest.Mock).mock.calls
      .map(([arg]: any[]) => arg)
      .filter((c: any) => c.type === DRIVER_RECEIPT_REMINDER_TYPE);
    expect(reminders).toHaveLength(1);
    expect(reminders[0].userId).toBe(DRIVER_B);
  });
});

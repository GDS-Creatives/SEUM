import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../services/companySettingsService', () => ({ getTripSettings: jest.fn() }));
jest.mock('../services/notificationService', () => ({ createNotification: jest.fn() }));
jest.mock('../services/authService', () => ({ listTenants: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockGetTripSettings = require('../services/companySettingsService').getTripSettings as jest.Mock;
const mockCreateNotification = require('../services/notificationService').createNotification as jest.Mock;
const mockListTenants = require('../services/authService').listTenants as jest.Mock;

const {
  runUnassignedLegAlertJob,
  runUnassignedLegAlertsForTenant,
  buildUnassignedLegNotification,
  OVERDUE_LOOKBACK_DAYS,
  UNASSIGNED_LEG_NOTIFICATION_TYPE,
  UNASSIGNED_LEG_RESOURCE,
} = require('../services/unassignedLegAlertService');

const TID = 'tenant-1';

const LEG = {
  id: 'leg-s1',
  leg_no: 1,
  leg_code: 'TR-2026-0035-S1',
  trip_id: 'trip-35',
  trip_number: 'TR-2026-0035',
  origin: 'Jeddah Airport',
  destination: 'Makkah Hotel',
  leg_date: '2026-12-20',
  departure_time: '08:00:00',
  pickup_at: null,
  effective_pickup: '2026-12-20T05:00:00.000Z',
};

const RECIPIENTS = [
  { id: 'u-admin', email: 'admin@example.com', name: 'Admin' },
  { id: 'u-ops', email: 'ops@example.com', name: 'Ops' },
];

beforeEach(() => {
  jest.resetAllMocks();
  mockGetTripSettings.mockResolvedValue({ unassignedAlertHours: 12 });
  mockCreateNotification.mockResolvedValue(true);
});

describe('unassigned leg alerts', () => {
  it('alerts for an unassigned open leg within the pickup window, including overdue legs', async () => {
    mockQ
      .mockResolvedValueOnce([LEG]) // candidate legs
      .mockResolvedValueOnce(RECIPIENTS); // recipients

    const result = await runUnassignedLegAlertsForTenant(TID);

    expect(result).toEqual({ legsChecked: 1, alertsSent: 2 });
    expect(mockCreateNotification).toHaveBeenCalledTimes(2);

    const legSql = String(mockQ.mock.calls[0][0]);
    const legParams = mockQ.mock.calls[0][1];
    // Unassigned check: no assignment row with a driver or partner driver.
    expect(legSql).toContain('trip_leg_assignments');
    expect(legSql).toContain('a.driver_id IS NOT NULL OR a.partner_driver_id IS NOT NULL');
    // Pickup window (falls back to leg_date + departure_time in Asia/Riyadh) and overdue lookback.
    expect(legSql).toContain("TIME ZONE 'Asia/Riyadh'");
    expect(legSql).toContain("<= NOW() + ($2::int * INTERVAL '1 hour')");
    expect(legSql).toContain('tl.leg_date >=');
    expect(legParams[0]).toBe(TID);
    expect(legParams[1]).toBe(12);
    expect(legParams[2]).toBe(OVERDUE_LOOKBACK_DAYS);
    expect(OVERDUE_LOOKBACK_DAYS).toBeGreaterThanOrEqual(7);

    expect(mockCreateNotification).toHaveBeenNthCalledWith(1, expect.objectContaining({
      tenantId: TID,
      userId: 'u-admin',
      type: UNASSIGNED_LEG_NOTIFICATION_TYPE,
      title: 'Unassigned leg: TR-2026-0035-S1',
      message: 'Leg TR-2026-0035-S1 on 20 Dec 08:00 still has no driver',
      resource: UNASSIGNED_LEG_RESOURCE,
      resourceId: 'leg-s1',
      data: expect.objectContaining({
        legId: 'leg-s1',
        legCode: 'TR-2026-0035-S1',
        tripId: 'trip-35',
        tripNumber: 'TR-2026-0035',
        legDate: '2026-12-20',
        departureTime: '08:00',
        pickupTime: '08:00',
        link: '/dashboard/trips/dispatch?tripId=trip-35&legId=leg-s1',
      }),
    }));
    expect(mockCreateNotification).toHaveBeenNthCalledWith(2, expect.objectContaining({ userId: 'u-ops' }));
  });

  it('skips assigned, completed and cancelled legs and closed, cancelled or deleted trips', async () => {
    mockQ.mockResolvedValueOnce([]); // SQL filters return no candidates

    const result = await runUnassignedLegAlertsForTenant(TID);

    expect(result).toEqual({ legsChecked: 0, alertsSent: 0 });
    expect(mockCreateNotification).not.toHaveBeenCalled();

    const legSql = String(mockQ.mock.calls[0][0]);
    expect(legSql).toContain("tl.status NOT IN ('completed', 'cancelled')");
    expect(legSql).toContain('t.deleted_at IS NULL');
    expect(legSql).toContain("t.status NOT IN ('completed', 'cancelled')");
    expect(legSql).toContain("COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')");
    expect(legSql).toContain("COALESCE(t.program_status, 'draft') NOT IN ('cancelled', 'closed', 'completed')");
    expect(legSql).toContain('NOT EXISTS');
    expect(legSql).toContain('a.driver_id IS NOT NULL OR a.partner_driver_id IS NOT NULL');
  });

  it('notifies only active company_admin and operations_manager users', async () => {
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS);

    await runUnassignedLegAlertsForTenant(TID);

    const recipientsSql = String(mockQ.mock.calls[1][0]);
    expect(recipientsSql).toContain('u.is_active = true');
    expect(recipientsSql).toContain("r.name IN ('company_admin', 'operations_manager')");
    expect(mockCreateNotification.mock.calls.map((call) => call[0].userId)).toEqual(['u-admin', 'u-ops']);
  });

  it('sends once per leg per recipient and retries only the recipients still missing', async () => {
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS)
      .mockResolvedValueOnce([]); // nobody notified yet

    const first = await runUnassignedLegAlertsForTenant(TID);
    expect(first).toEqual({ legsChecked: 1, alertsSent: 2 });

    // Third query checks existing leg_unassigned notification rows for this leg.
    const dedupeSql = String(mockQ.mock.calls[2][0]);
    expect(dedupeSql).toContain('FROM notifications n');
    expect(dedupeSql).toContain('SELECT DISTINCT n.user_id');
    expect(mockQ.mock.calls[2][1]).toEqual([
      TID,
      'leg-s1',
      UNASSIGNED_LEG_NOTIFICATION_TYPE,
      UNASSIGNED_LEG_RESOURCE,
    ]);

    // Second run: both recipients already notified -> nothing sent.
    mockQ.mockClear();
    mockCreateNotification.mockClear();
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS)
      .mockResolvedValueOnce([{ user_id: 'u-admin' }, { user_id: 'u-ops' }]);

    const second = await runUnassignedLegAlertsForTenant(TID);
    expect(second).toEqual({ legsChecked: 1, alertsSent: 0 });
    expect(mockCreateNotification).not.toHaveBeenCalled();

    // Partial failure retry: only u-admin was stored previously -> only u-ops is sent.
    mockQ.mockClear();
    mockCreateNotification.mockClear();
    mockCreateNotification.mockResolvedValueOnce(true);
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS)
      .mockResolvedValueOnce([{ user_id: 'u-admin' }]);

    const retry = await runUnassignedLegAlertsForTenant(TID);
    expect(retry).toEqual({ legsChecked: 1, alertsSent: 1 });
    expect(mockCreateNotification).toHaveBeenCalledTimes(1);
    expect(mockCreateNotification.mock.calls[0][0]).toEqual(expect.objectContaining({
      userId: 'u-ops',
      data: expect.objectContaining({
        link: '/dashboard/trips/dispatch?tripId=trip-35&legId=leg-s1',
      }),
    }));
  });

  it('treats unassignedAlertHours = 0 as disabled', async () => {
    mockGetTripSettings.mockResolvedValue({ unassignedAlertHours: 0 });

    const result = await runUnassignedLegAlertsForTenant(TID);

    expect(result).toEqual({ legsChecked: 0, alertsSent: 0 });
    expect(mockQ).not.toHaveBeenCalled();
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('does not crash or notify when there are no unassigned legs', async () => {
    mockQ.mockResolvedValueOnce([]);

    await expect(runUnassignedLegAlertsForTenant(TID)).resolves.toEqual({ legsChecked: 0, alertsSent: 0 });
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('does not notify when no active recipients exist', async () => {
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce([]);

    const result = await runUnassignedLegAlertsForTenant(TID);

    expect(result).toEqual({ legsChecked: 1, alertsSent: 0 });
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });
});

describe('buildUnassignedLegNotification', () => {
  it('falls back to trip number + leg number and Riyadh pickup_at time', () => {
    const payload = buildUnassignedLegNotification({
      ...LEG,
      id: 'leg-s3',
      leg_no: 3,
      leg_code: null,
      leg_date: '2026-12-26',
      departure_time: null,
      pickup_at: '2026-12-26T05:30:00.000Z',
      effective_pickup: '2026-12-26T05:30:00.000Z',
    });

    expect(payload.title).toBe('Unassigned leg: TR-2026-0035-S3');
    expect(payload.message).toBe('Leg TR-2026-0035-S3 on 26 Dec 08:30 still has no driver');
    expect(payload.data.link).toBe('/dashboard/trips/dispatch?tripId=trip-35&legId=leg-s3');
  });

  it('uses the effective pickup time in the message when it differs from departure time', () => {
    const payload = buildUnassignedLegNotification({
      ...LEG,
      departure_time: '08:00:00',
      pickup_at: '2026-12-20T02:30:00.000Z', // 05:30 Asia/Riyadh
      effective_pickup: '2026-12-20T02:30:00.000Z',
    });

    expect(payload.message).toBe('Leg TR-2026-0035-S1 on 20 Dec 05:30 still has no driver');
    expect(payload.data.pickupTime).toBe('05:30');
    expect(payload.data.departureTime).toBe('08:00');
  });
});

describe('runUnassignedLegAlertJob', () => {
  it('runs for active tenants only and aggregates counts', async () => {
    mockListTenants.mockResolvedValue([{ id: 'tenant-1' }, { id: 'tenant-2' }]);
    mockGetTripSettings.mockImplementation(async (tenantId: string) => ({
      unassignedAlertHours: tenantId === 'tenant-1' ? 12 : 0,
    }));
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS);

    const result = await runUnassignedLegAlertJob();

    expect(mockListTenants).toHaveBeenCalledWith(true);
    expect(result).toEqual({ tenantsChecked: 2, legsChecked: 1, alertsSent: 2 });
  });

  it('returns zeros when there are no active tenants', async () => {
    mockListTenants.mockResolvedValue([]);

    await expect(runUnassignedLegAlertJob()).resolves.toEqual({ tenantsChecked: 0, legsChecked: 0, alertsSent: 0 });
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('continues other tenants when one tenant fails', async () => {
    mockListTenants.mockResolvedValue([{ id: 'tenant-bad' }, { id: 'tenant-good' }]);
    mockGetTripSettings.mockImplementation(async (tenantId: string) => {
      if (tenantId === 'tenant-bad') throw new Error('boom');
      return { unassignedAlertHours: 12 };
    });
    mockQ
      .mockResolvedValueOnce([LEG])
      .mockResolvedValueOnce(RECIPIENTS);

    const result = await runUnassignedLegAlertJob();

    expect(result).toEqual({ tenantsChecked: 2, legsChecked: 1, alertsSent: 2 });
  });
});

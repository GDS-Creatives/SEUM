/**
 * D2 — close trip checklist, manager reopen reason and the closed-trip lock.
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));

jest.mock('../services/customerCommunicationService', () => ({
  sendTripDelayAlerts: () => Promise.resolve(undefined),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(() => Promise.resolve({ vatRate: 15, priceIncludesVat: false })),
}));

import { closeTrip, reopenTrip, updateTrip } from '../services/tripService';
import { updateLegStatus } from '../services/tripLegService';

const TID = 'tenant-1';
const TRIP_ID = 'trip-1';
const ACTOR = 'manager-1';

function tripRow(overrides: Record<string, any> = {}) {
  return {
    id: TRIP_ID,
    tenant_id: TID,
    route_id: 'route-1',
    bus_id: 'bus-1',
    driver_id: null,
    trip_type: 'regular',
    trip_number: 'TR-2026-0001',
    scheduled_date: '2026-12-16',
    scheduled_start_time: '08:00:00',
    scheduled_end_time: '10:00:00',
    actual_start_time: null,
    actual_end_time: null,
    status: 'completed',
    closing_status: 'closed',
    driver_confirmation_status: 'accepted',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function mockCloseChecklist(overrides: Record<string, any> = {}) {
  const values = {
    existing: { id: TRIP_ID, status: 'completed', closing_status: 'open' },
    legs: { total: 2, completed: 1, cancelled: 1, missing_pax: 0 },
    pendingExpenses: { cnt: 0 },
    issuedInvoices: { cnt: 1 },
    missingAllowances: { cnt: 0 },
    ...overrides,
  };
  mockQueryOne
    .mockResolvedValueOnce(values.existing)
    .mockResolvedValueOnce(values.legs)
    .mockResolvedValueOnce(values.pendingExpenses)
    .mockResolvedValueOnce(values.issuedInvoices)
    .mockResolvedValueOnce(values.missingAllowances);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue([]);
});

describe('closeTrip checklist', () => {
  it('refuses to close twice', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: 'completed', closing_status: 'closed' });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('already closed');
  });

  it('refuses while any leg is open', async () => {
    mockCloseChecklist({ legs: { total: 3, completed: 1, cancelled: 1, missing_pax: 0 } });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('1 leg(s) are not completed or cancelled');
    expect(mockQueryOne).toHaveBeenCalledTimes(2);
  });

  it('requires actual pax on every completed leg', async () => {
    mockCloseChecklist({ legs: { total: 1, completed: 1, cancelled: 0, missing_pax: 1 } });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('actual pax is missing on 1 completed leg');
  });

  it('refuses while expenses are pending', async () => {
    mockCloseChecklist({ pendingExpenses: { cnt: 2 } });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('pending expenses');
  });

  it('requires an issued invoice', async () => {
    mockCloseChecklist({ issuedInvoices: { cnt: 0 } });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('no issued invoice');
  });

  it('requires allowances on every completed leg that had a driver', async () => {
    mockCloseChecklist({ missingAllowances: { cnt: 1 } });
    await expect(closeTrip(TID, TRIP_ID, ACTOR)).rejects.toThrow('driver allowances have not been created');
  });

  it('closes when every checklist item passes and writes an audit entry', async () => {
    mockCloseChecklist();
    mockQueryOne.mockResolvedValueOnce(tripRow()); // getTripById after the update

    const trip = await closeTrip(TID, TRIP_ID, ACTOR);

    expect(trip.closing_status).toBe('closed');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("SET closing_status = 'closed'"),
      [TRIP_ID, TID]
    );
    const audit = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(audit).toBeDefined();
    expect(audit![1][2]).toBe('trip.close');
    expect(JSON.parse(audit![1][6])).toEqual({ closing_status: 'closed' });
  });
});

describe('reopenTrip', () => {
  it('requires a reason before touching the database', async () => {
    await expect(reopenTrip(TID, TRIP_ID, ACTOR, '')).rejects.toMatchObject({ code: 'REOPEN_REASON_REQUIRED' });
    await expect(reopenTrip(TID, TRIP_ID, ACTOR, 'x')).rejects.toMatchObject({ code: 'REOPEN_REASON_REQUIRED' });
    expect(mockQueryOne).not.toHaveBeenCalled();
  });

  it('refuses to reopen a trip that is not closed', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, closing_status: 'open' });
    await expect(reopenTrip(TID, TRIP_ID, ACTOR, 'Correct invoice')).rejects.toThrow('not closed');
  });

  it('reopens with the manager reason recorded in the audit log', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, closing_status: 'closed' })
      .mockResolvedValueOnce(tripRow({ closing_status: 'open' }));

    const trip = await reopenTrip(TID, TRIP_ID, ACTOR, 'Invoice correction requested by finance');

    expect(trip.closing_status).toBe('open');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("SET closing_status = 'open'"),
      [TRIP_ID, TID]
    );
    const audit = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(audit![1][2]).toBe('trip.reopen');
    expect(JSON.parse(audit![1][6])).toEqual({
      closing_status: 'open',
      reason: 'Invoice correction requested by finance',
    });
  });
});

describe('closed trip is read-only', () => {
  it('refuses trip edits while closed', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: 'scheduled', closing_status: 'closed' });

    await expect(updateTrip(TID, TRIP_ID, { notes: 'changed' } as any)).rejects.toThrow('closed and read-only');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('refuses leg status changes while the parent trip is closed', async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: 'leg-1',
      tenant_id: TID,
      trip_id: TRIP_ID,
      status: 'picked_up',
      trip_status: 'completed',
      trip_closing_status: 'closed',
    });

    await expect(
      updateLegStatus(TID, 'leg-1', { status: 'completed' }, { userId: 'dispatcher-1', roles: ['operations_manager'] })
    ).rejects.toThrow('closed and read-only');
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

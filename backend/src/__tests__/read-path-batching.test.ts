/**
 * B16: read endpoints must not add sequential DB round-trips. On the deployed
 * database each round-trip costs ~300ms, so independent reads are issued in
 * parallel and notification list count/rows start together.
 */
const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(),
  getNotificationPreferences: jest.fn(),
  updateNotificationPreferences: jest.fn(),
}));

import { listNotifications } from '../controllers/notificationController';
const { getDriverAvailability } = require('../services/tripLegService');

const TID = 'tenant-1';

function fakeRes() {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('driver availability batching (B16)', () => {
  it('starts all four independent queries before awaiting any result', async () => {
    const resolvers: Array<(value: any) => void> = [];
    mockQuery.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));

    const pending = getDriverAvailability(TID, { date: '2026-12-20' });
    await Promise.resolve();

    // drivers, leaves, leg conflicts, trip conflicts — all in flight together.
    expect(mockQuery).toHaveBeenCalledTimes(4);
    resolvers.forEach((resolve) => resolve([]));
    const result = await pending;
    expect(result.drivers).toEqual([]);
  });
});

describe('notification list batching (B16)', () => {
  it('starts the count and rows queries together', async () => {
    const resolvers: Array<(value: any) => void> = [];
    mockQuery.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));

    const res = fakeRes();
    const next = jest.fn();
    const pending = listNotifications(
      {
        query: { page: '1', pageSize: '5' },
        user: { userId: 'user-1', tenantId: TID, roles: ['company_admin'] },
      } as any,
      res,
      next,
    );
    await Promise.resolve();

    expect(mockQuery).toHaveBeenCalledTimes(2);
    resolvers[0]([{ count: '3' }]);
    resolvers[1]([{ id: 'n1', title: 'Hello' }]);
    await pending;

    expect(next).not.toHaveBeenCalled();
    const payload = res.json.mock.calls[0][0];
    expect(payload.data).toHaveLength(1);
    expect(payload.meta.total).toBe(3);
  });
});

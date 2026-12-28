import { queryOne } from '../db';
import { createNotificationHandler } from '../controllers/notificationController';
import notificationsRouter from '../routes/notifications';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../utils/response', () => ({ sendSuccess: jest.fn() }));
jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
  getNotificationPreferences: jest.fn(),
  updateNotificationPreferences: jest.fn(),
}));

const mockQ1 = queryOne as jest.Mock;
const mockCreate = require('../services/notificationService').createNotification as jest.Mock;

const TID = 'tenant-1';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN = { userId: ADMIN_ID, tenantId: TID, roles: ['company_admin'] };

function reqFor(body: any, user: any = ADMIN) {
  return { body, user } as any;
}

beforeEach(() => jest.resetAllMocks());

describe('createNotificationHandler hardening (B31 follow-up)', () => {
  const baseBody = {
    userId: TARGET_ID,
    type: 'leg_unassigned',
    title: 'Leg unassigned',
    message: 'Leg X still has no driver',
    data: { link: '/dashboard/trips/dispatch?tripId=t1&legId=l1' },
    resource: 'trip_leg',
    resourceId: 'l1',
  };

  it('refuses a recipient outside the caller tenant', async () => {
    mockQ1.mockResolvedValueOnce(null);
    const next = jest.fn();

    await createNotificationHandler(reqFor(baseBody), {} as any, next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects a non-internal notification link', async () => {
    for (const link of ['https://evil.example/x', '//evil.example', '/\\evil', '/dashboard\tX']) {
      mockQ1.mockResolvedValueOnce({ id: TARGET_ID });
      const next = jest.fn();
      await createNotificationHandler(reqFor({ ...baseBody, data: { link } }), {} as any, next);
      expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 422 });
    }
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('creates the notification for a valid same-tenant recipient and internal link', async () => {
    mockQ1.mockResolvedValueOnce({ id: TARGET_ID });
    const next = jest.fn();

    await createNotificationHandler(reqFor(baseBody), {} as any, next);

    expect(next).not.toHaveBeenCalled();
    expect(mockQ1).toHaveBeenCalledWith(
      expect.stringContaining('FROM users WHERE id = $1 AND tenant_id = $2'),
      [TARGET_ID, TID],
    );
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: TID,
      userId: TARGET_ID,
      type: 'leg_unassigned',
      data: { link: '/dashboard/trips/dispatch?tripId=t1&legId=l1' },
    }));
  });

  it('wires POST /notifications with authenticate + requireRole (admin only)', () => {
    const routes = (notificationsRouter as any).stack.filter((layer: any) => layer.route);
    const post = routes.find((layer: any) => layer.route.path === '/' && layer.route.methods.post);
    expect(post).toBeTruthy();
    // authenticate + requireRole + controller (previously authenticate + controller)
    expect(post.route.stack.length).toBe(3);
    const handlerNames = post.route.stack.map((s: any) => s.name);
    expect(handlerNames).toContain('authenticate');
  });
});

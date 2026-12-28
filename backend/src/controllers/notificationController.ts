import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db';
import { sendSuccess } from '../utils/response';
import { ForbiddenError, ValidationError } from '../utils/errors';
import {
  createNotification,
  getNotificationPreferences,
  updateNotificationPreferences,
} from '../services/notificationService';

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(50).default(20),
  unread: z.coerce.boolean().optional(),
  type: z.string().optional(),
});

const createSchema = z.object({
  userId: z.string().uuid(),
  type: z.string().min(1).max(50),
  title: z.string().min(1).max(255),
  message: z.string().optional(),
  data: z.record(z.unknown()).optional(),
  resource: z.string().optional(),
  resourceId: z.string().optional(),
});

const updatePrefsSchema = z.object({
  preferences: z.array(
    z.object({
      eventType: z.string().min(1).max(50),
      inApp: z.boolean(),
      email: z.boolean(),
    })
  ).max(50),
});

export async function listNotifications(req: Request, res: Response, next: NextFunction) {
  try {
    const queryParams = listQuerySchema.parse(req.query);
    const userId = req.user!.userId;
    const tenantId = req.user!.tenantId;

    const conditions = ['n.user_id = $1', 'n.tenant_id = $2'];
    const values: any[] = [userId, tenantId];
    let paramIndex = 3;

    if (queryParams.unread) {
      conditions.push(`n.is_read = $${paramIndex}`);
      values.push(false);
      paramIndex++;
    }
    if (queryParams.type) {
      conditions.push(`n.type = $${paramIndex}`);
      values.push(queryParams.type);
      paramIndex++;
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const offset = (queryParams.page - 1) * queryParams.pageSize;

    // B16: count and rows are independent — run them in parallel (one
    // round-trip latency instead of two sequential queries).
    const [countResult, rows] = await Promise.all([
      query<{ count: string }>(
        `SELECT COUNT(*) FROM notifications n ${whereClause}`, values
      ),
      query(
        `SELECT n.* FROM notifications n ${whereClause}
         ORDER BY n.is_read ASC, n.created_at DESC
         LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
        [...values, queryParams.pageSize, offset]
      ),
    ]);
    const total = parseInt(countResult[0]?.count || '0', 10);

    return sendSuccess(res, rows, 'Notifications retrieved', {
      page: queryParams.page,
      pageSize: queryParams.pageSize,
      total,
      totalPages: Math.ceil(total / queryParams.pageSize),
    });
  } catch (err) {
    next(err);
  }
}

export async function createNotificationHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const body = createSchema.parse(req.body);
    const tenantId = req.user!.tenantId;
    // The recipient must be an active user of the caller's own tenant.
    const target = await queryOne<{ id: string }>(
      'SELECT id FROM users WHERE id = $1 AND tenant_id = $2 AND is_active = true',
      [body.userId, tenantId]
    );
    if (!target) {
      return next(new ForbiddenError('Recipient not found in your company'));
    }
    // Notifications may carry an internal deep link; reject anything that is
    // not a plain same-origin path.
    const rawLink = body.data && typeof (body.data as any).link === 'string' ? String((body.data as any).link) : '';
    if (rawLink) {
      const safeLink = rawLink.startsWith('/')
        && !rawLink.startsWith('//')
        && !rawLink.includes('\\')
        && !/[\u0000-\u001f]/.test(rawLink);
      if (!safeLink) {
        return next(new ValidationError([{ field: 'data.link', message: 'Notification link must be an internal path' }]));
      }
    }
    const created = await createNotification({
      tenantId,
      userId: body.userId,
      type: body.type,
      title: body.title,
      message: body.message,
      data: body.data,
      resource: body.resource,
      resourceId: body.resourceId,
    });
    if (!created) return sendSuccess(res, null, 'Notification suppressed by preferences');
    return sendSuccess(res, { userId: body.userId, type: body.type }, 'Notification created');
  } catch (err) {
    next(err);
  }
}

export async function getUnreadCount(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    const tenantId = req.user!.tenantId;

    const result = await queryOne<{ count: string }>(
      `SELECT COUNT(*)::text as count FROM notifications
       WHERE user_id = $1 AND tenant_id = $2 AND is_read = false`,
      [userId, tenantId]
    );

    return sendSuccess(res, { unreadCount: parseInt(result?.count || '0', 10) });
  } catch (err) {
    next(err);
  }
}

export async function markAsRead(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    await query(
      `UPDATE notifications SET is_read = true, read_at = NOW() WHERE id = $1 AND user_id = $2`,
      [req.params.id, userId]
    );
    return sendSuccess(res, null, 'Notification marked as read');
  } catch (err) {
    next(err);
  }
}

export async function markAllAsRead(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    await query(
      `UPDATE notifications SET is_read = true, read_at = NOW() WHERE user_id = $1 AND is_read = false`,
      [userId]
    );
    return sendSuccess(res, null, 'All notifications marked as read');
  } catch (err) {
    next(err);
  }
}

export async function dismissNotification(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    const tenantId = req.user!.tenantId;
    await query(
      `DELETE FROM notifications WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
      [req.params.id, userId, tenantId]
    );
    return sendSuccess(res, null, 'Notification dismissed');
  } catch (err) {
    next(err);
  }
}

export async function getUserPreferences(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    const tenantId = req.user!.tenantId;
    const prefs = await getNotificationPreferences(tenantId, userId);
    return sendSuccess(res, prefs, 'Notification preferences');
  } catch (err) {
    next(err);
  }
}

export async function saveUserPreferences(req: Request, res: Response, next: NextFunction) {
  try {
    const body = updatePrefsSchema.parse(req.body);
    const userId = req.user!.userId;
    const tenantId = req.user!.tenantId;
    const prefs = await updateNotificationPreferences(tenantId, userId, body.preferences);
    return sendSuccess(res, prefs, 'Notification preferences saved');
  } catch (err) {
    next(err);
  }
}
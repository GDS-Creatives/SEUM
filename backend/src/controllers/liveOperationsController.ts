import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as liveOperationsService from '../services/liveOperationsService';
import { isValidIsoDate } from '../services/liveOperationsService';
import { sendSuccess } from '../utils/response';

const closeOldLegsSchema = z.object({
  legIds: z.array(z.string().uuid()).optional(),
  olderThanDate: z
    .string()
    .refine(isValidIsoDate, { message: 'Date must be a valid YYYY-MM-DD date' })
    .optional(),
  reason: z.string().max(500).optional(),
});

/** GET /api/v1/live-operations?date=YYYY-MM-DD — D25 live operations by leg. */
export async function getLiveOperations(req: Request, res: Response, next: NextFunction) {
  try {
    const rawDate = req.query.date;
    const date = typeof rawDate === 'string' && rawDate.trim() !== '' ? rawDate.trim() : undefined;
    const data = await liveOperationsService.getLiveOperations(req.user!.tenantId, { date });
    return sendSuccess(res, data, 'Live operations retrieved');
  } catch (err) {
    next(err);
  }
}

/** POST /api/v1/live-operations/close-legs — B39 bulk close old unclosed legs. */
export async function closeOldLegs(req: Request, res: Response, next: NextFunction) {
  try {
    const input = closeOldLegsSchema.parse(req.body ?? {});
    const result = await liveOperationsService.closeOldLegs(
      req.user!.tenantId,
      { userId: req.user!.userId },
      input,
    );
    return sendSuccess(res, result, 'Old legs closed');
  } catch (err) {
    next(err);
  }
}

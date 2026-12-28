import { Request, Response, NextFunction } from 'express';
import * as liveOperationsService from '../services/liveOperationsService';
import { sendSuccess } from '../utils/response';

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

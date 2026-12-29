import { Request, Response, NextFunction } from 'express';
import * as dispatchBoardService from '../services/dispatchBoardService';
import { sendSuccess } from '../utils/response';

/** GET /api/v1/dispatch-board?date=YYYY-MM-DD — D19/D22 day timeline board. */
export async function getDispatchBoard(req: Request, res: Response, next: NextFunction) {
  try {
    const rawDate = req.query.date;
    const date = typeof rawDate === 'string' ? rawDate.trim() : '';
    const data = await dispatchBoardService.getDispatchBoard(req.user!.tenantId, { date });
    return sendSuccess(res, data, 'Dispatch board retrieved');
  } catch (err) {
    next(err);
  }
}

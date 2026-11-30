import { Request, Response, NextFunction } from 'express';
import * as seasonService from '../services/seasonService';
import { sendSuccess, sendPaginated } from '../utils/response';
import { z } from 'zod';

const createSeasonSchema = z.object({
  name: z.string().min(1).max(100),
  startDate: z.string(),
  endDate: z.string(),
  isActive: z.boolean().optional(),
});

const updateSeasonSchema = createSeasonSchema.partial();

const listSeasonsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
  isActive: z.coerce.boolean().optional(),
});

export async function createSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createSeasonSchema.parse(req.body);
    const result = await seasonService.createSeason(req.user!.tenantId, input);
    sendSuccess(res, result, 'Season created', undefined, 201);
  } catch (err) { next(err); }
}

export async function listSeasons(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listSeasonsSchema.parse(req.query);
    const result = await seasonService.listSeasons(req.user!.tenantId, {
      isActive: query.isActive,
      page: query.page,
      pageSize: query.pageSize,
    });
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Seasons fetched');
  } catch (err) { next(err); }
}

export async function getSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await seasonService.getSeason(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Season fetched');
  } catch (err) { next(err); }
}

export async function updateSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateSeasonSchema.parse(req.body);
    const result = await seasonService.updateSeason(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, result, 'Season updated');
  } catch (err) { next(err); }
}

export async function deleteSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await seasonService.deleteSeason(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Season deleted');
  } catch (err) { next(err); }
}

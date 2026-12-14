import { Request, Response, NextFunction } from 'express';
import * as seasonService from '../services/seasonService';
import { sendSuccess, sendPaginated } from '../utils/response';
import { z } from 'zod';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const seasonFieldsSchema = z.object({
  /** Compatibility alias for nameEn. */
  name: z.string().trim().min(1).max(100).optional(),
  nameEn: z.string().trim().min(1).max(100).optional(),
  nameAr: z.string().trim().min(1).max(100).optional(),
  startDate: z.string().regex(DATE_REGEX, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(DATE_REGEX, 'End date must be YYYY-MM-DD'),
  isRecurring: z.boolean().optional(),
  hijriStart: z.string().max(20).nullable().optional(),
  hijriEnd: z.string().max(20).nullable().optional(),
  priority: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();

const createSeasonSchema = seasonFieldsSchema.refine(
  (value) => !!(value.nameEn || value.name),
  { message: 'Season name is required', path: ['nameEn'] }
);

const updateSeasonSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  nameEn: z.string().trim().min(1).max(100).optional(),
  nameAr: z.string().trim().min(1).max(100).optional(),
  startDate: z.string().regex(DATE_REGEX, 'Start date must be YYYY-MM-DD').optional(),
  endDate: z.string().regex(DATE_REGEX, 'End date must be YYYY-MM-DD').optional(),
  isRecurring: z.boolean().optional(),
  hijriStart: z.string().max(20).nullable().optional(),
  hijriEnd: z.string().max(20).nullable().optional(),
  priority: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();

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

/**
 * C2 (13 Dec report): the Super Admin manages a company's seasons from the
 * company screen. Companies only read seasons (for rate cards), so writes are
 * gated by `requireRole(...CAP.platformAdmin)` on the tenant routes.
 */
export async function listTenantSeasons(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listSeasonsSchema.parse(req.query);
    const result = await seasonService.listSeasons(req.params.id, {
      isActive: query.isActive,
      page: query.page,
      pageSize: query.pageSize,
    });
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Seasons fetched');
  } catch (err) { next(err); }
}

export async function createTenantSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createSeasonSchema.parse(req.body);
    const result = await seasonService.createSeason(req.params.id, input);
    sendSuccess(res, result, 'Season created', undefined, 201);
  } catch (err) { next(err); }
}

export async function updateTenantSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateSeasonSchema.parse(req.body);
    const result = await seasonService.updateSeason(req.params.id, req.params.seasonId, input);
    sendSuccess(res, result, 'Season updated');
  } catch (err) { next(err); }
}

export async function deleteTenantSeason(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await seasonService.deleteSeason(req.params.id, req.params.seasonId);
    sendSuccess(res, result, 'Season deleted');
  } catch (err) { next(err); }
}

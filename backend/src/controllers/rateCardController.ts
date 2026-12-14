import { Request, Response, NextFunction } from 'express';
import * as rateCardService from '../services/rateCardService';
import { sendSuccess, sendPaginated } from '../utils/response';
import { z } from 'zod';

const createRateCardSchema = z.object({
  legType: z.enum(['arrival', 'departure', 'intercity', 'intracity', 'ziyarah']),
  fromCity: z.string().trim().min(1).max(100),
  toCity: z.string().trim().min(1).max(100),
  vehicleType: z.string().trim().min(1).max(100),
  seasonId: z.string().uuid().optional().nullable(),
  agentId: z.string().uuid().optional().nullable(),
  pricePerVehicle: z.number().min(0),
  currency: z.string().length(3).optional(),
  isActive: z.boolean().optional(),
}).strict();

const updateRateCardSchema = createRateCardSchema.partial();

const listRateCardsSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
  legType: z.string().optional(),
  fromCity: z.string().optional(),
  toCity: z.string().optional(),
  vehicleType: z.string().optional(),
  seasonId: z.string().optional(),
  agentId: z.string().optional(),
  isActive: z.coerce.boolean().optional(),
});

export async function createRateCard(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createRateCardSchema.parse(req.body);
    const result = await rateCardService.createRateCard(req.user!.tenantId, input);
    sendSuccess(res, result, 'Rate card created', undefined, 201);
  } catch (err) { next(err); }
}

export async function listRateCards(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listRateCardsSchema.parse(req.query);
    const result = await rateCardService.listRateCards(req.user!.tenantId, {
      legType: query.legType,
      fromCity: query.fromCity,
      toCity: query.toCity,
      vehicleType: query.vehicleType,
      seasonId: query.seasonId,
      agentId: query.agentId,
      isActive: query.isActive,
      page: query.page,
      pageSize: query.pageSize,
    });
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Rate cards fetched');
  } catch (err) { next(err); }
}

export async function getRateCard(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await rateCardService.getRateCard(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Rate card fetched');
  } catch (err) { next(err); }
}

export async function updateRateCard(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateRateCardSchema.parse(req.body);
    const result = await rateCardService.updateRateCard(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, result, 'Rate card updated');
  } catch (err) { next(err); }
}

export async function deleteRateCard(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await rateCardService.deleteRateCard(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Rate card deleted');
  } catch (err) { next(err); }
}

export async function findRateCard(req: Request, res: Response, next: NextFunction) {
  try {
    const input = z.object({
      legType: z.enum(['arrival', 'departure', 'intercity', 'intracity', 'ziyarah']),
      fromCity: z.string().trim().min(1).max(100),
      toCity: z.string().trim().min(1).max(100),
      vehicleType: z.string().trim().min(1).max(100),
      seasonId: z.string().uuid().optional().nullable(),
      agentId: z.string().uuid().optional().nullable(),
      // Client sends the leg/trip date under any of these names; all resolve to
      // the season lookup (B6, 13 Dec report).
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
      legDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
      tripDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    }).parse(req.query);

    const result = await rateCardService.findRateCard(req.user!.tenantId, {
      legType: input.legType,
      fromCity: input.fromCity,
      toCity: input.toCity,
      vehicleType: input.vehicleType,
      seasonId: input.seasonId ?? null,
      agentId: input.agentId ?? null,
      date: input.date || input.legDate || input.tripDate || null,
    });
    sendSuccess(res, result, 'Rate card found');
  } catch (err) { next(err); }
}

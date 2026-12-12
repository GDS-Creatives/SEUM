import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as allowanceRuleService from '../services/allowanceRuleService';
import { sendSuccess, sendPaginated } from '../utils/response';

const fields = {
  legType: z.enum(['arrival', 'departure', 'intercity', 'intracity', 'ziyarah']),
  fromCity: z.string().trim().max(100).nullable().optional(),
  toCity: z.string().trim().max(100).nullable().optional(),
  amount: z.number().min(0).max(1000000),
  /** null = both; true = overnight only; false = non-overnight only. */
  overnight: z.boolean().nullable().optional(),
  isActive: z.boolean().optional(),
};

const createSchema = z.object(fields).strict();
const updateSchema = z.object({
  legType: fields.legType.optional(),
  fromCity: fields.fromCity,
  toCity: fields.toCity,
  amount: fields.amount.optional(),
  overnight: fields.overnight,
  isActive: fields.isActive,
}).strict();

const listSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(100),
  legType: fields.legType.optional(),
  isActive: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createSchema.parse(req.body);
    const result = await allowanceRuleService.createAllowanceRule(req.user!.tenantId, input);
    sendSuccess(res, result, 'Allowance rule created', undefined, 201);
  } catch (err) { next(err); }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const input = listSchema.parse(req.query);
    const result = await allowanceRuleService.listAllowanceRules(req.user!.tenantId, input);
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Allowance rules retrieved');
  } catch (err) { next(err); }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateSchema.parse(req.body);
    const result = await allowanceRuleService.updateAllowanceRule(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, result, 'Allowance rule updated');
  } catch (err) { next(err); }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await allowanceRuleService.deleteAllowanceRule(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Allowance rule deleted');
  } catch (err) { next(err); }
}

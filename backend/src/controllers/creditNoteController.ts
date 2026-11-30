import { Request, Response, NextFunction } from 'express';
import * as creditNoteService from '../services/creditNoteService';
import { sendSuccess, sendPaginated } from '../utils/response';
import { z } from 'zod';

const createCreditNoteSchema = z.object({
  invoiceId: z.string().min(1),
  creditNoteNumber: z.string().min(1),
  reason: z.string().min(1),
  subtotal: z.number().min(0),
  vatAmount: z.number().min(0),
  total: z.number().min(0),
  status: z.string().optional(),
  createdBy: z.string().optional(),
});

const updateCreditNoteSchema = createCreditNoteSchema.partial();

const listCreditNotesSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
  invoiceId: z.string().optional(),
  status: z.string().optional(),
});

export async function createCreditNote(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createCreditNoteSchema.parse(req.body);
    const result = await creditNoteService.createCreditNote(req.user!.tenantId, input);
    sendSuccess(res, result, 'Credit note created', undefined, 201);
  } catch (err) { next(err); }
}

export async function listCreditNotes(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listCreditNotesSchema.parse(req.query);
    const result = await creditNoteService.listCreditNotes(req.user!.tenantId, {
      invoiceId: query.invoiceId,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Credit notes fetched');
  } catch (err) { next(err); }
}

export async function getCreditNote(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await creditNoteService.getCreditNote(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Credit note fetched');
  } catch (err) { next(err); }
}

export async function updateCreditNote(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateCreditNoteSchema.parse(req.body);
    const result = await creditNoteService.updateCreditNote(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, result, 'Credit note updated');
  } catch (err) { next(err); }
}

export async function deleteCreditNote(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await creditNoteService.deleteCreditNote(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Credit note deleted');
  } catch (err) { next(err); }
}

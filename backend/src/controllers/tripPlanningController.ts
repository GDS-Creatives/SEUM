import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as tripSaveCheckService from '../services/tripSaveCheckService';
import * as tripImportService from '../services/tripImportService';
import { sendSuccess } from '../utils/response';

const duplicateQuerySchema = z.object({
  agentId: z.string().optional(),
  groupNo: z.string().optional(),
  nusukGroupNo: z.string().optional(),
  arrivalFlight: z.string().optional(),
  arrivalDate: z.string().optional(),
  excludeTripId: z.string().optional(),
});

const emptyToUndefined = (v: string | undefined) => {
  const trimmed = String(v ?? '').trim();
  return trimmed ? trimmed : undefined;
};

export async function duplicateCheck(req: Request, res: Response, next: NextFunction) {
  try {
    const q = duplicateQuerySchema.parse(req.query);
    const result = await tripSaveCheckService.checkDuplicateTrip(req.user!.tenantId, {
      agentId: emptyToUndefined(q.agentId),
      groupNo: emptyToUndefined(q.groupNo),
      nusukGroupNo: emptyToUndefined(q.nusukGroupNo),
      arrivalFlight: emptyToUndefined(q.arrivalFlight),
      arrivalDate: emptyToUndefined(q.arrivalDate),
      excludeTripId: emptyToUndefined(q.excludeTripId),
    });
    return sendSuccess(res, result, 'Duplicate check completed');
  } catch (err) { next(err); }
}

export async function confirmCheck(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await tripSaveCheckService.validateTripForConfirm(req.user!.tenantId, req.params.id);
    return sendSuccess(res, result, result.ok ? 'Trip is ready to confirm' : 'Trip has missing or conflicting leg details');
  } catch (err) { next(err); }
}

export async function importProgramme(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: { message: 'No file uploaded — attach an .xlsx, .xls or .csv file as field "file"' },
      });
    }
    const name = (req.file.originalname || '').toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.xls') && !name.endsWith('.csv')) {
      return res.status(400).json({
        success: false,
        error: { message: 'Invalid file type — only .xlsx, .xls or .csv is accepted' },
      });
    }
    const allowDuplicates = req.query.allowDuplicates === 'true'
      || req.body?.allowDuplicates === true
      || req.body?.allowDuplicates === 'true';
    const result = await tripImportService.importTrips(
      req.user!.tenantId,
      req.file.buffer,
      req.user!.userId,
      { allowDuplicates },
    );
    if (!result.success) {
      return res.status(422).json({
        success: false,
        error: { message: 'Import validation failed — no trips created', details: result.errors },
        data: result,
      });
    }
    return sendSuccess(res, result, `Imported ${result.createdCount} trip(s)`, undefined, 201);
  } catch (err) { next(err); }
}

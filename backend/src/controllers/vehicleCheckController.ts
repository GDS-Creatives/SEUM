import { Request, Response, NextFunction } from 'express';
import * as fs from 'fs';
import { z } from 'zod';
import * as vehicleCheckService from '../services/vehicleCheckService';
import { query } from '../db';
import { sendSuccess } from '../utils/response';
import { ValidationError } from '../utils/errors';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalQueryString = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional(),
  );

const dateSchema = z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD');

const checklistItemSchema = z.object({
  key: z.string().min(1).max(50),
  ok: z.boolean(),
  note: z.string().max(2000).nullish(),
  photoUrl: z.string().max(1000).nullish(),
});

const submitCheckSchema = z.object({
  busId: z.string().uuid(),
  checkDate: dateSchema.optional(),
  odometerKm: z.number().int().min(0).max(10_000_000).nullish(),
  items: z.array(checklistItemSchema).min(1).max(50),
  notes: z.string().max(2000).nullish(),
});

const clearCheckSchema = z.object({
  note: z.string().max(1000).nullish(),
});

const listQuerySchema = z.object({
  busId: optionalQueryString(z.string().uuid()),
  date: optionalQueryString(dateSchema),
  status: optionalQueryString(z.enum(['passed', 'failed'])),
});

const ALLOWED_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
];

export async function getChecklist(req: Request, res: Response, next: NextFunction) {
  try {
    const checklist = await vehicleCheckService.getChecklist(req.user!.tenantId);
    return sendSuccess(res, { checklist }, 'Vehicle checklist retrieved');
  } catch (err) {
    next(err);
  }
}

export async function getMyVehicleCheck(req: Request, res: Response, next: NextFunction) {
  try {
    const { date } = z.object({ date: optionalQueryString(dateSchema) }).parse(req.query);
    const result = await vehicleCheckService.getMyVehicleCheck(
      req.user!.tenantId,
      req.user!.userId,
      date,
    );
    return sendSuccess(res, result, 'Vehicle check day retrieved');
  } catch (err) {
    next(err);
  }
}

export async function uploadPhoto(req: Request, res: Response, next: NextFunction) {
  try {
    const file = req.file;
    if (!file) {
      throw new ValidationError([{ field: 'photo', message: 'No photo uploaded' }]);
    }
    if (!ALLOWED_PHOTO_TYPES.includes(file.mimetype)) {
      try {
        fs.unlinkSync(file.path);
      } catch {
        // The temp file may already be gone; the type rejection still stands.
      }
      throw new ValidationError([
        {
          field: 'photo',
          message: 'Only JPEG, PNG, WEBP or HEIC photos are accepted',
        },
      ]);
    }
    const url = `/uploads/${file.filename}`;
    try {
      await query(
        `INSERT INTO upload_uploads (url, tenant_id, uploaded_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (url) DO NOTHING`,
        [url, req.user!.tenantId, req.user!.userId],
      );
    } catch (err) {
      try {
        fs.unlinkSync(file.path);
      } catch {
        // The temp file may already be gone; surface the original database error.
      }
      throw err;
    }
    return sendSuccess(res, { url }, 'Photo uploaded');
  } catch (err) {
    next(err);
  }
}

export async function submitVehicleCheck(req: Request, res: Response, next: NextFunction) {
  try {
    const input = submitCheckSchema.parse(req.body);
    const result = await vehicleCheckService.submitVehicleCheck(
      req.user!.tenantId,
      req.user!.userId,
      req.user!.roles,
      input,
    );
    return sendSuccess(
      res,
      result,
      result.criticalFailure ? 'Vehicle check recorded — bus out of service' : 'Vehicle check recorded',
      undefined,
      201,
    );
  } catch (err) {
    next(err);
  }
}

export async function clearVehicleCheck(req: Request, res: Response, next: NextFunction) {
  try {
    const input = clearCheckSchema.parse(req.body ?? {});
    const result = await vehicleCheckService.clearVehicleCheck(
      req.user!.tenantId,
      req.params.id,
      req.user!.userId,
      req.user!.roles,
      { note: input.note ?? undefined },
    );
    return sendSuccess(res, result, 'Vehicle check cleared');
  } catch (err) {
    next(err);
  }
}

export async function listVehicleChecks(req: Request, res: Response, next: NextFunction) {
  try {
    const filters = listQuerySchema.parse(req.query);
    const rows = await vehicleCheckService.listVehicleChecks(req.user!.tenantId, {
      busId: filters.busId,
      date: filters.date,
      status: filters.status,
    });
    return sendSuccess(res, rows, 'Vehicle checks retrieved');
  } catch (err) {
    next(err);
  }
}

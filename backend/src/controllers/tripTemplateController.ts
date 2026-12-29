import { Request, Response, NextFunction } from 'express';
import * as tripTemplateService from '../services/tripTemplateService';
import {
  buildTripTemplateSchema,
  createTripTemplateSchema,
  saveTripAsTemplateSchema,
} from '../validators/operations';
import { sendSuccess } from '../utils/response';

export async function listTemplates(req: Request, res: Response, next: NextFunction) {
  try {
    const templates = await tripTemplateService.listTripTemplates(req.user!.tenantId);
    return sendSuccess(res, templates, 'Trip templates retrieved');
  } catch (err) { next(err); }
}

export async function getTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await tripTemplateService.getTripTemplate(req.user!.tenantId, req.params.id);
    return sendSuccess(res, template, 'Trip template retrieved');
  } catch (err) { next(err); }
}

export async function createTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createTripTemplateSchema.parse(req.body);
    const template = await tripTemplateService.createTripTemplate(
      req.user!.tenantId,
      req.user!.userId,
      input,
    );
    return sendSuccess(res, template, 'Trip template created', undefined, 201);
  } catch (err) { next(err); }
}

export async function saveTripAsTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = saveTripAsTemplateSchema.parse(req.body);
    const template = await tripTemplateService.saveTripAsTemplate(
      req.user!.tenantId,
      req.user!.userId,
      req.params.tripId,
      input,
    );
    return sendSuccess(res, template, 'Trip saved as template', undefined, 201);
  } catch (err) { next(err); }
}

export async function buildFromTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = buildTripTemplateSchema.parse(req.body);
    const template = await tripTemplateService.getTripTemplate(req.user!.tenantId, req.params.id);
    const result = await tripTemplateService.buildLegsFromTemplate(req.user!.tenantId, template, input);
    return sendSuccess(res, result, 'Legs built from template');
  } catch (err) { next(err); }
}

export async function deleteTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await tripTemplateService.deleteTripTemplate(req.user!.tenantId, req.params.id);
    return sendSuccess(res, result, 'Trip template deleted');
  } catch (err) { next(err); }
}

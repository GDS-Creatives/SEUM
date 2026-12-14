import type { Request, Response, NextFunction } from 'express';
import {
  createTravelTimeSchema,
  updateTravelTimeSchema,
  listTravelTimesQuerySchema,
  listLocationsQuerySchema,
  lookupTravelTimeQuerySchema,
} from '../validators/travelTimes';
import * as travelTimeService from '../services/locationTravelTimeService';
import { sendSuccess, sendPaginated } from '../utils/response';

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listTravelTimesQuerySchema.parse(req.query);
    const result = await travelTimeService.listTravelTimes(req.user!.tenantId, query);
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Travel times retrieved');
  } catch (err) { next(err); }
}

export async function listLocations(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listLocationsQuerySchema.parse(req.query);
    const result = await travelTimeService.listLocations(req.user!.tenantId, query);
    sendSuccess(res, result, 'Locations retrieved');
  } catch (err) { next(err); }
}

export async function lookup(req: Request, res: Response, next: NextFunction) {
  try {
    const query = lookupTravelTimeQuerySchema.parse(req.query);
    const result = await travelTimeService.lookupTravelTime(
      req.user!.tenantId,
      query.from,
      query.to,
      query.vehicleType,
    );
    sendSuccess(res, result, 'Travel time lookup completed');
  } catch (err) { next(err); }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createTravelTimeSchema.parse(req.body);
    const result = await travelTimeService.createTravelTime(req.user!.tenantId, input);
    sendSuccess(res, result, 'Travel time created', undefined, 201);
  } catch (err) { next(err); }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateTravelTimeSchema.parse(req.body);
    const result = await travelTimeService.updateTravelTime(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, result, 'Travel time updated');
  } catch (err) { next(err); }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await travelTimeService.deleteTravelTime(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Travel time deleted');
  } catch (err) { next(err); }
}

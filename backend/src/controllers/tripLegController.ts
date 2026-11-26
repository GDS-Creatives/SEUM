import { Request, Response, NextFunction } from 'express';
import * as legService from '../services/tripLegService';
import {
  bulkLegAssignmentSchema,
  bulkTripAssignSchema,
  driverAvailabilityQuerySchema,
  legAssignmentSchema,
  tripLegQuerySchema,
  updateLegAssignmentSchema,
  updateLegStatusSchema,
  updateTripLegSchema,
} from '../validators/operations';
import { sendSuccess, sendPaginated } from '../utils/response';

const actorOf = (req: Request) => ({ userId: req.user!.userId, roles: req.user!.roles });

export async function listDispatch(req: Request, res: Response, next: NextFunction) {
  try {
    const query = tripLegQuerySchema.parse(req.query);
    const result = await legService.listDispatchLegs(req.user!.tenantId, query);
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Dispatch legs retrieved');
  } catch (err) { next(err); }
}

export async function getLeg(req: Request, res: Response, next: NextFunction) {
  try {
    const leg = await legService.getLegById(req.user!.tenantId, req.params.id);
    sendSuccess(res, leg, 'Trip leg retrieved');
  } catch (err) { next(err); }
}

export async function updateLeg(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateTripLegSchema.parse(req.body);
    const leg = await legService.updateLeg(req.user!.tenantId, req.params.id, input);
    sendSuccess(res, leg, 'Trip leg updated');
  } catch (err) { next(err); }
}

export async function updateLegStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateLegStatusSchema.parse(req.body);
    const leg = await legService.updateLegStatus(req.user!.tenantId, req.params.id, input, actorOf(req));
    sendSuccess(res, leg, `Trip leg marked ${input.status.replace('_', ' ')}`);
  } catch (err) { next(err); }
}

export async function listAssignments(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.listLegAssignments(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Leg assignments retrieved');
  } catch (err) { next(err); }
}

export async function addAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const input = legAssignmentSchema.parse(req.body);
    const result = await legService.addLegAssignment(req.user!.tenantId, req.params.id, input, actorOf(req));
    sendSuccess(res, result, 'Vehicle assigned to leg', undefined, 201);
  } catch (err) { next(err); }
}

export async function assignLegSlots(req: Request, res: Response, next: NextFunction) {
  try {
    const input = bulkLegAssignmentSchema.parse(req.body);
    const result = await legService.assignLegSlots(req.user!.tenantId, req.params.id, input, actorOf(req));
    sendSuccess(res, result, 'Leg slots assigned');
  } catch (err) { next(err); }
}

export async function assignTripLegsBulk(req: Request, res: Response, next: NextFunction) {
  try {
    const input = bulkTripAssignSchema.parse(req.body);
    const result = await legService.assignTripLegsBulk(req.user!.tenantId, req.params.id, input, actorOf(req));
    sendSuccess(res, result, 'Bulk trip leg assignment complete');
  } catch (err) { next(err); }
}

export async function updateAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateLegAssignmentSchema.parse(req.body);
    const result = await legService.updateLegAssignment(
      req.user!.tenantId, req.params.id, req.params.assignmentId, input, actorOf(req),
    );
    sendSuccess(res, result, 'Leg assignment updated');
  } catch (err) { next(err); }
}

export async function removeAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.removeLegAssignment(
      req.user!.tenantId, req.params.id, req.params.assignmentId, actorOf(req),
    );
    sendSuccess(res, result, 'Leg assignment removed');
  } catch (err) { next(err); }
}

export async function busAvailability(req: Request, res: Response, next: NextFunction) {
  try {
    const { date, startTime, endTime, excludeLegId } = req.query;
    const buses = await legService.getBusAvailability(
      req.user!.tenantId,
      String(date),
      startTime ? String(startTime) : null,
      endTime ? String(endTime) : null,
      excludeLegId ? String(excludeLegId) : undefined,
    );
    sendSuccess(res, buses, 'Bus availability retrieved');
  } catch (err) { next(err); }
}

export async function driverAvailability(req: Request, res: Response, next: NextFunction) {
  try {
    const query = driverAvailabilityQuerySchema.parse(req.query);
    const result = await legService.getDriverAvailability(req.user!.tenantId, query);
    sendSuccess(res, result, 'Driver availability retrieved');
  } catch (err) { next(err); }
}

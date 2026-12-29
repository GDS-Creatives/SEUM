import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { LEG_TYPES } from '@seum/shared';
import * as legService from '../services/tripLegService';
import * as tripService from '../services/tripService';
import * as expenseService from '../services/expenseService';
import * as vehicleManifestService from '../services/legVehicleManifestService';
import * as partnerService from '../services/partnerService';
import * as dispatchPlanService from '../services/dispatchPlanService';
import * as legChangeRequestService from '../services/legChangeRequestService';
import * as driverTurnService from '../services/driverTurnService';
import {
  approveDispatchPlanSchema,
  bulkLegAssignmentSchema,
  bulkTripAssignSchema,
  changeRequestDecisionSchema,
  changeRequestQuerySchema,
  createLegChangeRequestSchema,
  DATE_REGEX,
  dispatchPlanQuerySchema,
  driverAvailabilityQuerySchema,
  driverCalendarQuerySchema,
  legAssignmentSchema,
  partnerAssignmentSchema,
  partnerCompanySchema,
  partnerDriverSchema,
  partnerQuerySchema,
  partnerVehicleSchema,
  programStatusSchema,
  recordTurnSkipSchema,
  rejectAssignmentSchema,
  removeAssignmentSchema,
  suggestVehiclesQuerySchema,
  tripLegQuerySchema,
  updateLegAssignmentSchema,
  updateLegFlightSchema,
  updateLegStatusSchema,
  updatePartnerAssignmentSchema,
  updatePartnerCompanySchema,
  updatePartnerDriverSchema,
  updatePartnerVehicleSchema,
  updateTripLegSchema,
  vehiclePassengerAllocationsSchema,
} from '../validators/operations';
import { createExpenseSchema } from '../validators/expenses';
import { sendSuccess, sendPaginated } from '../utils/response';

const actorOf = (req: Request) => ({ userId: req.user!.userId, roles: req.user!.roles });

export async function listDispatch(req: Request, res: Response, next: NextFunction) {
  try {
    const query = tripLegQuerySchema.parse(req.query);
    const result = await legService.listDispatchLegs(req.user!.tenantId, query);
    sendPaginated(res, result.data, result.meta.total, result.meta.page, result.meta.pageSize, 'Dispatch legs retrieved');
  } catch (err) { next(err); }
}

export async function getDispatchPlan(req: Request, res: Response, next: NextFunction) {
  try {
    const query = dispatchPlanQuerySchema.parse(req.query);
    const result = await dispatchPlanService.getDayPlan(req.user!.tenantId, query.date);
    sendSuccess(res, result, 'Dispatch plan proposal generated');
  } catch (err) { next(err); }
}

export async function approveDispatchPlan(req: Request, res: Response, next: NextFunction) {
  try {
    const input = approveDispatchPlanSchema.parse(req.body);
    const result = await dispatchPlanService.approveDayPlan(
      req.user!.tenantId,
      input.date,
      input.legs,
      actorOf(req),
    );
    sendSuccess(res, result, 'Dispatch plan approved and applied');
  } catch (err) { next(err); }
}

export async function getLeg(req: Request, res: Response, next: NextFunction) {
  try {
    const leg = await legService.getLegById(req.user!.tenantId, req.params.id);
    sendSuccess(res, leg, 'Trip leg retrieved');
  } catch (err) { next(err); }
}

export async function getVehicleManifest(req: Request, res: Response, next: NextFunction) {
  try {
    const manifest = await vehicleManifestService.getVehicleManifest(req.user!.tenantId, req.params.id);
    sendSuccess(res, manifest, 'Per-vehicle passenger manifest retrieved');
  } catch (err) { next(err); }
}

export async function saveVehiclePassengerAllocations(req: Request, res: Response, next: NextFunction) {
  try {
    const input = vehiclePassengerAllocationsSchema.parse(req.body);
    const manifest = await vehicleManifestService.saveVehiclePassengerAllocations(
      req.user!.tenantId,
      req.params.id,
      req.user!.userId,
      input,
    );
    sendSuccess(res, manifest, 'Passengers split across vehicles');
  } catch (err) { next(err); }
}

export async function updateLeg(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateTripLegSchema.parse(req.body);
    const leg = await legService.updateLeg(req.user!.tenantId, req.params.id, input, actorOf(req));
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
    const input = removeAssignmentSchema.parse({
      changeReason: req.body?.changeReason ?? req.query?.changeReason ?? undefined,
    });
    const result = await legService.removeLegAssignment(
      req.user!.tenantId, req.params.id, req.params.assignmentId, actorOf(req), input.changeReason,
    );
    sendSuccess(res, result, 'Leg assignment removed');
  } catch (err) { next(err); }
}

// ─── D8: Partner (rented) companies, vehicles, drivers and leg costs ───

export async function listPartnerCompanies(req: Request, res: Response, next: NextFunction) {
  try {
    const query = partnerQuerySchema.parse(req.query);
    const partners = await partnerService.listPartnerCompanies(req.user!.tenantId, query);
    sendSuccess(res, partners, 'Partner companies retrieved');
  } catch (err) { next(err); }
}

export async function createPartnerCompany(req: Request, res: Response, next: NextFunction) {
  try {
    const input = partnerCompanySchema.parse(req.body);
    const partner = await partnerService.createPartnerCompany(req.user!.tenantId, input, req.user!.userId);
    sendSuccess(res, partner, 'Partner company created', undefined, 201);
  } catch (err) { next(err); }
}

export async function getPartnerCompany(req: Request, res: Response, next: NextFunction) {
  try {
    const partner = await partnerService.getPartnerCompany(req.user!.tenantId, req.params.id);
    sendSuccess(res, partner, 'Partner company retrieved');
  } catch (err) { next(err); }
}

export async function updatePartnerCompany(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updatePartnerCompanySchema.parse(req.body);
    const partner = await partnerService.updatePartnerCompany(req.user!.tenantId, req.params.id, input, req.user!.userId);
    sendSuccess(res, partner, 'Partner company updated');
  } catch (err) { next(err); }
}

export async function deletePartnerCompany(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await partnerService.deletePartnerCompany(req.user!.tenantId, req.params.id, req.user!.userId);
    sendSuccess(res, result, 'Partner company deleted');
  } catch (err) { next(err); }
}

export async function createPartnerVehicle(req: Request, res: Response, next: NextFunction) {
  try {
    const input = partnerVehicleSchema.parse(req.body);
    const vehicle = await partnerService.createPartnerVehicle(req.user!.tenantId, req.params.id, input, req.user!.userId);
    sendSuccess(res, vehicle, 'Partner vehicle added', undefined, 201);
  } catch (err) { next(err); }
}

export async function updatePartnerVehicle(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updatePartnerVehicleSchema.parse(req.body);
    const vehicle = await partnerService.updatePartnerVehicle(req.user!.tenantId, req.params.vehicleId, input, req.user!.userId);
    sendSuccess(res, vehicle, 'Partner vehicle updated');
  } catch (err) { next(err); }
}

export async function deletePartnerVehicle(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await partnerService.deletePartnerVehicle(req.user!.tenantId, req.params.vehicleId, req.user!.userId);
    sendSuccess(res, result, 'Partner vehicle deleted');
  } catch (err) { next(err); }
}

export async function createPartnerDriver(req: Request, res: Response, next: NextFunction) {
  try {
    const input = partnerDriverSchema.parse(req.body);
    const driver = await partnerService.createPartnerDriver(req.user!.tenantId, req.params.id, input, req.user!.userId);
    sendSuccess(res, driver, 'Partner driver added', undefined, 201);
  } catch (err) { next(err); }
}

export async function updatePartnerDriver(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updatePartnerDriverSchema.parse(req.body);
    const driver = await partnerService.updatePartnerDriver(req.user!.tenantId, req.params.driverId, input, req.user!.userId);
    sendSuccess(res, driver, 'Partner driver updated');
  } catch (err) { next(err); }
}

export async function deletePartnerDriver(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await partnerService.deletePartnerDriver(req.user!.tenantId, req.params.driverId, req.user!.userId);
    sendSuccess(res, result, 'Partner driver deleted');
  } catch (err) { next(err); }
}

export async function addPartnerAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const input = partnerAssignmentSchema.parse(req.body);
    const result = await partnerService.addPartnerLegAssignment(req.user!.tenantId, req.params.id, input, req.user!.userId);
    sendSuccess(res, result, 'Partner vehicle assigned to leg', undefined, 201);
  } catch (err) { next(err); }
}

export async function updatePartnerAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updatePartnerAssignmentSchema.parse(req.body);
    const result = await partnerService.updatePartnerLegAssignment(
      req.user!.tenantId, req.params.id, req.params.assignmentId, input, req.user!.userId,
    );
    sendSuccess(res, result, 'Partner leg assignment updated');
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

export async function driverCalendar(req: Request, res: Response, next: NextFunction) {
  try {
    const query = driverCalendarQuerySchema.parse(req.query);
    const result = await legService.getDriverCalendar(req.user!.tenantId, query);
    sendSuccess(res, result, 'Driver calendar retrieved');
  } catch (err) { next(err); }
}

export async function driverDrivingRestCompliance(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.getDriverDrivingRestCompliance(
      req.user!.tenantId,
      req.params.id,
      req.query.date as string
    );
    sendSuccess(res, result, 'Driving/rest compliance retrieved');
  } catch (err) { next(err); }
}

export async function setProgramStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = programStatusSchema.parse(req.body);
    const result = await tripService.setProgramStatus(
      req.user!.tenantId,
      req.params.id,
      input,
      { userId: req.user!.userId, roles: req.user!.roles }
    );
    sendSuccess(res, result, `Program status set to ${input.targetStatus}`);
  } catch (err) { next(err); }
}

export async function updateLegFlight(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateLegFlightSchema.parse(req.body);
    const result = await legService.updateLegFlight(
      req.user!.tenantId,
      req.params.id,
      input,
      actorOf(req)
    );
    sendSuccess(res, result, 'Flight updated');
  } catch (err) { next(err); }
}

export async function getDriverLegs(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.getDriverLegs(req.user!.tenantId, req.user!.userId);
    sendSuccess(res, result, 'Driver legs retrieved');
  } catch (err) { next(err); }
}

// ─── D17: assignment approvals ───

export async function listPendingApprovals(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.listPendingApprovals(req.user!.tenantId);
    sendSuccess(res, result, 'Pending assignment approvals retrieved');
  } catch (err) { next(err); }
}

export async function approveAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.approveAssignment(req.user!.tenantId, req.params.id, actorOf(req));
    sendSuccess(res, result, 'Assignment approved');
  } catch (err) { next(err); }
}

export async function rejectAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const input = rejectAssignmentSchema.parse(req.body);
    const result = await legService.rejectAssignment(
      req.user!.tenantId, req.params.id, actorOf(req), input.reason,
    );
    sendSuccess(res, result, 'Assignment rejected');
  } catch (err) { next(err); }
}

export async function withdrawAssignment(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.withdrawAssignment(req.user!.tenantId, req.params.id, actorOf(req));
    sendSuccess(res, result, 'Assignment withdrawn');
  } catch (err) { next(err); }
}

// ─── D18: assignment history + change requests ───

export async function getLegHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legService.getLegAssignmentHistory(req.user!.tenantId, req.params.legId);
    sendSuccess(res, result, 'Leg assignment history retrieved');
  } catch (err) { next(err); }
}

export async function createLegChangeRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createLegChangeRequestSchema.parse(req.body);
    const result = await legChangeRequestService.createLegChangeRequest(
      req.user!.tenantId, req.params.legId, actorOf(req), input,
    );
    sendSuccess(res, result, 'Change request submitted', undefined, 201);
  } catch (err) { next(err); }
}

export async function listLegChangeRequests(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await legChangeRequestService.listLegChangeRequests(
      req.user!.tenantId, { legId: req.params.legId },
    );
    sendSuccess(res, result, 'Change requests retrieved');
  } catch (err) { next(err); }
}

export async function listChangeRequests(req: Request, res: Response, next: NextFunction) {
  try {
    const query = changeRequestQuerySchema.parse(req.query);
    const result = await legChangeRequestService.listLegChangeRequests(req.user!.tenantId, query);
    sendSuccess(res, result, 'Change requests retrieved');
  } catch (err) { next(err); }
}

export async function acceptChangeRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = changeRequestDecisionSchema.parse(req.body || {});
    const result = await legChangeRequestService.acceptLegChangeRequest(
      req.user!.tenantId, req.params.id, actorOf(req), input,
    );
    sendSuccess(res, result, 'Change request accepted');
  } catch (err) { next(err); }
}

export async function rejectChangeRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = changeRequestDecisionSchema.parse(req.body || {});
    const result = await legChangeRequestService.rejectLegChangeRequest(
      req.user!.tenantId, req.params.id, actorOf(req), input,
    );
    sendSuccess(res, result, 'Change request rejected');
  } catch (err) { next(err); }
}

// ─── D21: driver turn order ───

export async function getDriverTurnOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await driverTurnService.getDriverTurnOrder(req.user!.tenantId, req.params.legId);
    sendSuccess(res, result, 'Driver turn order retrieved');
  } catch (err) { next(err); }
}

export async function listDriverTurnSkips(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await driverTurnService.listTurnSkips(req.user!.tenantId, req.params.legId);
    sendSuccess(res, result, 'Driver turn skips retrieved');
  } catch (err) { next(err); }
}

export async function recordDriverTurnSkip(req: Request, res: Response, next: NextFunction) {
  try {
    const input = recordTurnSkipSchema.parse(req.body);
    const result = await driverTurnService.recordTurnSkip(req.user!.tenantId, input, actorOf(req));
    sendSuccess(res, result, 'Driver turn skip recorded', undefined, 201);
  } catch (err) { next(err); }
}

// ─── D27: driver confirms he received the leg ───

export async function markDriverLegReceived(req: Request, res: Response, next: NextFunction) {
  try {
    const legId = req.params.legId || req.params.id;
    const occurredAt = typeof req.body?.occurredAt === 'string' ? req.body.occurredAt : null;
    const result = await legService.markLegReceived(req.user!.tenantId, legId, req.user!.userId, occurredAt);
    sendSuccess(res, result, 'Leg receipt confirmed');
  } catch (err) { next(err); }
}

export async function updateDriverLegStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateLegStatusSchema.parse(req.body);
    const result = await legService.updateLegStatus(
      req.user!.tenantId,
      req.params.id,
      input,
      { userId: req.user!.userId, roles: req.user!.roles }
    );
    sendSuccess(res, result, 'Leg status updated');
  } catch (err) { next(err); }
}

export async function createDriverExpense(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createExpenseSchema.parse(req.body);
    const result = await expenseService.createExpense(
      req.user!.tenantId,
      // Driver self-service expenses are always paid by the logged-in driver;
      // this also scopes the receipt-upload permission below.
      { ...input, paid_by: req.user!.userId },
      req.user!.userId
    );
    sendSuccess(res, result, 'Expense created', undefined, 201);
  } catch (err) { next(err); }
}

const MAX_DRIVER_RECEIPT_SIZE = 5 * 1024 * 1024; // 5 MB
const DRIVER_RECEIPT_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'application/pdf'];

/** Driver PWA: attach a receipt photo to the expense they just created. */
export async function uploadDriverExpenseReceipt(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: { message: 'No file uploaded' } });

    const file = req.file as Express.Multer.File;
    if (file.size > MAX_DRIVER_RECEIPT_SIZE) {
      return res.status(400).json({
        success: false,
        error: { message: 'File too large. Maximum receipt size is 5 MB.' },
      });
    }
    if (!DRIVER_RECEIPT_TYPES.includes(file.mimetype)) {
      return res.status(400).json({
        success: false,
        error: { message: 'Invalid file type. Only JPEG, PNG, GIF, and PDF receipts are accepted.' },
      });
    }

    const fileUrl = `/uploads/${file.filename}`;
    const result = await expenseService.attachDriverReceipt(
      req.user!.tenantId,
      req.params.id,
      req.user!.userId,
      fileUrl
    );
    sendSuccess(res, result, 'Receipt uploaded');
  } catch (err) { next(err); }
}

export async function calculateTripPrice(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await tripService.calculateTripPrice(req.user!.tenantId, req.params.id);
    sendSuccess(res, result, 'Trip price calculated');
  } catch (err) { next(err); }
}

/**
 * Price a set of draft legs without saving anything (New Trip / Edit Trip
 * suggestion). Each leg: rate card for its route type, date-resolved season and
 * agent, × its required vehicle count.
 */
export async function previewTripPrice(req: Request, res: Response, next: NextFunction) {
  try {
    const input = z.object({
      legs: z.array(z.object({
        origin: z.string().trim().min(1).max(255),
        destination: z.string().trim().min(1).max(255),
        legDate: z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD').optional().nullable(),
        routeType: z.enum(LEG_TYPES).optional().nullable(),
        vehicleType: z.string().trim().max(100).optional().nullable(),
        requiredVehicleCount: z.number().int().min(1).max(100).optional().nullable(),
        paxPlanned: z.number().int().min(0).optional().nullable(),
      })).min(1, 'At least one leg is required'),
      hotels: z.array(z.object({
        hotel: z.string().trim().max(255).optional().nullable(),
        name: z.string().trim().max(255).optional().nullable(),
        city: z.string().trim().max(255).optional().nullable(),
      })).max(100).optional(),
      vehicleType: z.string().trim().max(100).optional().nullable(),
      vehicleCount: z.number().int().min(1).max(100).optional().nullable(),
      agentId: z.string().uuid().optional().nullable(),
    }).parse(req.body);

    const result = await tripService.previewTripPrice(req.user!.tenantId, input);
    sendSuccess(res, result, 'Trip price suggestion calculated');
  } catch (err) { next(err); }
}

export async function setTripPrice(req: Request, res: Response, next: NextFunction) {
  try {
    const input = z.object({
      sellingPrice: z.number().min(0),
      reason: z.string().min(1).max(500),
    }).parse(req.body);
    const result = await tripService.setTripPrice(
      req.user!.tenantId,
      req.params.id,
      input,
      { userId: req.user!.userId, roles: req.user!.roles }
    );
    sendSuccess(res, result, 'Trip price set');
  } catch (err) { next(err); }
}

export async function suggestVehicles(req: Request, res: Response, next: NextFunction) {
  try {
    const input = suggestVehiclesQuerySchema.parse(req.query);
    const result = await tripService.suggestVehicles(req.user!.tenantId, input);
    sendSuccess(res, result, 'Vehicle suggestions retrieved');
  } catch (err) { next(err); }
}

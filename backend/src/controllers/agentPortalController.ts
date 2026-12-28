import { Request, Response, NextFunction } from 'express';
import * as agentPortalService from '../services/agentPortalService';
import {
  agentInvoicesQuerySchema,
  agentPaymentsQuerySchema,
  agentRequestCreateSchema,
  agentTripsQuerySchema,
} from '../validators/agentPortal';
import { sendSuccess, sendPaginated } from '../utils/response';

export async function getMe(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await agentPortalService.getAgentProfile(req.user!.tenantId, req.user!.userId);
    sendSuccess(res, profile, 'Agent profile retrieved');
  } catch (err) { next(err); }
}

export async function listTrips(req: Request, res: Response, next: NextFunction) {
  try {
    const query = agentTripsQuerySchema.parse(req.query);
    const trips = await agentPortalService.listAgentTrips(req.user!.tenantId, req.user!.userId, query);
    sendSuccess(res, trips, 'Agent trips retrieved');
  } catch (err) { next(err); }
}

export async function getTrip(req: Request, res: Response, next: NextFunction) {
  try {
    const trip = await agentPortalService.getAgentTrip(req.user!.tenantId, req.user!.userId, req.params.id);
    sendSuccess(res, trip, 'Agent trip retrieved');
  } catch (err) { next(err); }
}

export async function getLegManifest(req: Request, res: Response, next: NextFunction) {
  try {
    const manifest = await agentPortalService.getAgentLegManifest(
      req.user!.tenantId, req.user!.userId, req.params.legId,
    );
    sendSuccess(res, manifest, 'Trip manifest retrieved');
  } catch (err) { next(err); }
}

export async function downloadLegManifestPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const pdf = await agentPortalService.generateAgentLegManifestPdf(
      req.user!.tenantId, req.user!.userId, req.params.legId,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="manifest-${req.params.legId.slice(0, 8)}.pdf"`);
    res.send(pdf);
  } catch (err) { next(err); }
}

export async function listInvoices(req: Request, res: Response, next: NextFunction) {
  try {
    const query = agentInvoicesQuerySchema.parse(req.query);
    const result = await agentPortalService.listAgentInvoices(req.user!.tenantId, req.user!.userId, query);
    sendPaginated(
      res,
      result.data,
      result.meta.total,
      result.meta.page,
      result.meta.pageSize,
      'Agent invoices retrieved',
    );
  } catch (err) { next(err); }
}

export async function getInvoice(req: Request, res: Response, next: NextFunction) {
  try {
    const invoice = await agentPortalService.getAgentInvoiceDetail(
      req.user!.tenantId, req.user!.userId, req.params.id,
    );
    sendSuccess(res, invoice, 'Agent invoice retrieved');
  } catch (err) { next(err); }
}

export async function downloadInvoicePdf(req: Request, res: Response, next: NextFunction) {
  try {
    const pdf = await agentPortalService.generateAgentInvoicePdf(
      req.user!.tenantId, req.user!.userId, req.params.id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${req.params.id.slice(0, 8)}.pdf"`);
    res.send(pdf);
  } catch (err) { next(err); }
}

export async function listPayments(req: Request, res: Response, next: NextFunction) {
  try {
    const query = agentPaymentsQuerySchema.parse(req.query);
    const result = await agentPortalService.listAgentPayments(req.user!.tenantId, req.user!.userId, query);
    sendSuccess(res, result, 'Agent payments retrieved');
  } catch (err) { next(err); }
}

export async function listBookings(req: Request, res: Response, next: NextFunction) {
  try {
    const bookings = await agentPortalService.listAgentBookings(req.user!.tenantId, req.user!.userId);
    sendSuccess(res, bookings, 'Agent bookings retrieved');
  } catch (err) { next(err); }
}

export async function getBooking(req: Request, res: Response, next: NextFunction) {
  try {
    const booking = await agentPortalService.getAgentBooking(
      req.user!.tenantId, req.user!.userId, req.params.id,
    );
    sendSuccess(res, booking, 'Agent booking retrieved');
  } catch (err) { next(err); }
}

export async function downloadTripConfirmationPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const pdf = await agentPortalService.generateAgentTripConfirmationPdf(
      req.user!.tenantId, req.user!.userId, req.params.id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="confirmation-${req.params.id.slice(0, 8)}.pdf"`);
    res.send(pdf);
  } catch (err) { next(err); }
}

export async function listRequests(req: Request, res: Response, next: NextFunction) {
  try {
    const requests = await agentPortalService.listAgentRequests(req.user!.tenantId, req.user!.userId);
    sendSuccess(res, requests, 'Agent requests retrieved');
  } catch (err) { next(err); }
}

export async function createRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const input = agentRequestCreateSchema.parse(req.body || {});
    const created = await agentPortalService.createAgentRequest(
      req.user!.tenantId,
      req.user!.userId,
      input,
      { ipAddress: req.ip || null, userAgent: req.headers['user-agent'] || null },
    );
    sendSuccess(res, created, 'Request submitted for office approval', undefined, 201);
  } catch (err) { next(err); }
}

export async function cancelRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const cancelled = await agentPortalService.cancelAgentRequest(
      req.user!.tenantId, req.user!.userId, req.params.id,
    );
    sendSuccess(res, cancelled, 'Request cancelled');
  } catch (err) { next(err); }
}

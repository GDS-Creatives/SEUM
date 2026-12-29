import { Request, Response, NextFunction } from 'express';
import * as legDocumentService from '../services/legDocumentService';
import * as legMessageService from '../services/legMessageService';
import { sendSuccess } from '../utils/response';

/** Make a value safe to embed inside a Content-Disposition filename. */
function safeFilenamePart(value: unknown, fallback: string): string {
  const raw = String(value ?? '').trim();
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function sendPdf(res: Response, buffer: Buffer, filename: string): void {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}

/** GET /driver/legs/:legId/work-order/pdf — recipient-scoped driver PDF (automatic-message links). */
export async function downloadDriverWorkOrderPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const { buffer, document } = await legDocumentService.generateDriverWorkOrderPdfFile(
      req.user!.tenantId,
      req.params.legId,
      req.user!.userId,
    );
    const legCode = safeFilenamePart(
      document.snapshot.legCode,
      document.tripLegId || req.params.legId,
    );
    sendPdf(res, buffer, `work-order-${legCode}-v${document.version}.pdf`);
  } catch (err) {
    next(err);
  }
}

/** GET /agent/trips/:tripId/programme-confirmation/pdf — recipient-scoped agent PDF. */
export async function downloadAgentProgrammeConfirmationPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const { buffer, document } = await legDocumentService.generateAgentProgrammeConfirmationPdfFile(
      req.user!.tenantId,
      req.params.tripId,
      req.user!.userId,
    );
    const tripNumber = safeFilenamePart(document.snapshot.tripNumber, req.params.tripId);
    sendPdf(res, buffer, `programme-confirmation-${tripNumber}-v${document.version}.pdf`);
  } catch (err) {
    next(err);
  }
}

/** GET /legs/:legId/work-order — ensure and return the latest work order. */
export async function getWorkOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const document = await legDocumentService.ensureWorkOrderDocument(req.user!.tenantId, req.params.legId);
    sendSuccess(res, { document, snapshot: document.snapshot }, 'Work order retrieved');
  } catch (err) {
    next(err);
  }
}

/** GET /legs/:legId/work-order/pdf — ensure, render and download the work order PDF. */
export async function downloadWorkOrderPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const { buffer, document } = await legDocumentService.generateWorkOrderPdfFile(
      req.user!.tenantId,
      req.params.legId,
    );
    const legCode = safeFilenamePart(
      document.snapshot.legCode,
      document.tripLegId || req.params.legId,
    );
    sendPdf(res, buffer, `work-order-${legCode}-v${document.version}.pdf`);
  } catch (err) {
    next(err);
  }
}

/** GET /trips/:tripId/programme-confirmation — ensure and return the latest confirmation. */
export async function getProgrammeConfirmation(req: Request, res: Response, next: NextFunction) {
  try {
    const document = await legDocumentService.ensureProgrammeConfirmationDocument(
      req.user!.tenantId,
      req.params.tripId,
    );
    sendSuccess(res, { document, snapshot: document.snapshot }, 'Programme confirmation retrieved');
  } catch (err) {
    next(err);
  }
}

/** GET /trips/:tripId/programme-confirmation/pdf — ensure, render and download the PDF. */
export async function downloadProgrammeConfirmationPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const { buffer, document } = await legDocumentService.generateProgrammeConfirmationPdfFile(
      req.user!.tenantId,
      req.params.tripId,
    );
    const tripNumber = safeFilenamePart(document.snapshot.tripNumber, req.params.tripId);
    sendPdf(res, buffer, `programme-confirmation-${tripNumber}-v${document.version}.pdf`);
  } catch (err) {
    next(err);
  }
}

/** GET /legs/:legId/messages — automatic message log for the leg, newest first. */
export async function listMessages(req: Request, res: Response, next: NextFunction) {
  try {
    const messages = await legMessageService.listLegMessages(req.user!.tenantId, req.params.legId);
    sendSuccess(res, messages, 'Leg messages retrieved');
  } catch (err) {
    next(err);
  }
}

/** POST /messages/:logId/resend — send a logged message again and record the attempt. */
export async function resendMessage(req: Request, res: Response, next: NextFunction) {
  try {
    const message = await legMessageService.resendLegMessage(
      req.user!.tenantId,
      req.params.logId,
      req.user!.userId,
    );
    sendSuccess(res, message, 'Message resent');
  } catch (err) {
    next(err);
  }
}

/** GET /legs/:legId/documents — every version of the leg's work order, newest first. */
export async function listLegDocuments(req: Request, res: Response, next: NextFunction) {
  try {
    const documents = await legDocumentService.listDocumentVersions(req.user!.tenantId, {
      scopeKey: legDocumentService.workOrderScopeKey(req.params.legId),
    });
    sendSuccess(res, documents, 'Leg documents retrieved');
  } catch (err) {
    next(err);
  }
}

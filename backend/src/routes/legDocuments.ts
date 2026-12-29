import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';
import * as controller from '../controllers/legDocumentController';

/**
 * D23 — work orders, programme confirmations, automatic leg messages and the
 * per-leg message log. Mounted by the app at `/api/v1/leg-documents`.
 */
const router = Router();

const READ = CAP.operationsRead;
const WRITE = CAP.operationsWrite;

// ─── Recipient-scoped PDF links used by automatic messages (D23) ───
router.get(
  '/driver/legs/:legId/work-order/pdf',
  authenticate,
  requireRole(...CAP.driverSelfService),
  controller.downloadDriverWorkOrderPdf,
);
router.get(
  '/agent/trips/:tripId/programme-confirmation/pdf',
  authenticate,
  requireRole(...CAP.agentSelfService),
  controller.downloadAgentProgrammeConfirmationPdf,
);

// ─── Work order (driver-facing, per leg) ───
router.get('/legs/:legId/work-order', authenticate, requireRole(...READ), controller.getWorkOrder);
router.get('/legs/:legId/work-order/pdf', authenticate, requireRole(...READ), controller.downloadWorkOrderPdf);
router.get('/legs/:legId/documents', authenticate, requireRole(...READ), controller.listLegDocuments);

// ─── Programme confirmation (agent-facing, per trip) ───
router.get(
  '/trips/:tripId/programme-confirmation',
  authenticate,
  requireRole(...READ),
  controller.getProgrammeConfirmation,
);
router.get(
  '/trips/:tripId/programme-confirmation/pdf',
  authenticate,
  requireRole(...READ),
  controller.downloadProgrammeConfirmationPdf,
);

// ─── Automatic message log (per leg) ───
router.get('/legs/:legId/messages', authenticate, requireRole(...READ), controller.listMessages);
router.post('/messages/:logId/resend', authenticate, requireRole(...WRITE), controller.resendMessage);

export default router;

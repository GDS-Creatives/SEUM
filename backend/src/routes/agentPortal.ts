import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';
import * as controller from '../controllers/agentPortalController';

const router = Router();

router.use(authenticate, requireRole(...CAP.agentSelfService));

router.get('/me', controller.getMe);
router.get('/me/trips', controller.listTrips);
router.get('/me/trips/:id/confirmation/pdf', controller.downloadTripConfirmationPdf);
router.get('/me/trips/:id', controller.getTrip);
router.get('/me/bookings', controller.listBookings);
router.get('/me/bookings/:id', controller.getBooking);
router.get('/me/legs/:legId/manifest', controller.getLegManifest);
router.get('/me/legs/:legId/manifest/pdf', controller.downloadLegManifestPdf);
router.get('/me/invoices', controller.listInvoices);
router.get('/me/invoices/:id', controller.getInvoice);
router.get('/me/invoices/:id/pdf', controller.downloadInvoicePdf);
router.get('/me/payments', controller.listPayments);
router.get('/me/requests', controller.listRequests);
router.post('/me/requests', controller.createRequest);
router.post('/me/requests/:id/cancel', controller.cancelRequest);

export default router;

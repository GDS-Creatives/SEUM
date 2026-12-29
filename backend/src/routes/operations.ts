import { Router } from 'express';
import multer from 'multer';
import * as routeController from '../controllers/routeController';
import * as tripController from '../controllers/tripController';
import * as tripLegController from '../controllers/tripLegController';
import * as invoiceController from '../controllers/invoiceController';
import * as seasonController from '../controllers/seasonController';
import * as rateCardController from '../controllers/rateCardController';
import * as creditNoteController from '../controllers/creditNoteController';
import * as recurringTripController from '../controllers/recurringTripController';
import * as driverAssignmentController from '../controllers/driverAssignmentController';
import * as monitoringController from '../controllers/monitoringController';
import * as reportController from '../controllers/reportController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const OPS_READ = CAP.operationsRead;
const OPS_WRITE = CAP.operationsWrite;

const router = Router();

// ─── Routes ───
router.post('/routes', authenticate, requireRole(...OPS_WRITE), routeController.createRoute);
router.get('/routes', authenticate, requireRole(...OPS_READ), routeController.listRoutes);
router.get('/routes/:id', authenticate, requireRole(...OPS_READ), routeController.getRoute);
router.patch('/routes/:id', authenticate, requireRole(...OPS_WRITE), routeController.updateRoute);
router.delete('/routes/:id', authenticate, requireRole(...OPS_WRITE), routeController.deleteRoute);
router.post('/routes/:id/stops', authenticate, requireRole(...OPS_WRITE), routeController.addStop);
router.delete('/routes/:id/stops/:stopId', authenticate, requireRole(...OPS_WRITE), routeController.removeStop);

// ─── Trip Calendar (must precede /trips/:id) ───
router.get('/trips/calendar', authenticate, requireRole(...OPS_READ), tripController.getTripCalendar);

// ─── Daily Dispatch (leg-level) ───
router.get('/dispatch', authenticate, requireRole(...OPS_READ), tripLegController.listDispatch);
router.get('/dispatch-plan', authenticate, requireRole(...OPS_READ), tripLegController.getDispatchPlan);
router.post('/dispatch-plan/approve', authenticate, requireRole(...OPS_WRITE), tripLegController.approveDispatchPlan);
router.get('/trip-legs/:id', authenticate, requireRole(...OPS_READ), tripLegController.getLeg);
router.patch('/trip-legs/:id', authenticate, requireRole(...OPS_WRITE), tripLegController.updateLeg);
router.patch('/trip-legs/:id/status', authenticate, requireRole(...OPS_WRITE), tripLegController.updateLegStatus);
router.get('/trip-legs/:id/vehicle-manifest', authenticate, requireRole(...OPS_READ), tripLegController.getVehicleManifest);
router.put('/trip-legs/:id/vehicle-manifest', authenticate, requireRole(...OPS_WRITE), tripLegController.saveVehiclePassengerAllocations);
router.get('/trip-legs/:id/assignments', authenticate, requireRole(...OPS_READ), tripLegController.listAssignments);
router.post('/trip-legs/:id/assignments', authenticate, requireRole(...OPS_WRITE), tripLegController.addAssignment);
router.post('/trip-legs/:id/assign-slots', authenticate, requireRole(...OPS_WRITE), tripLegController.assignLegSlots);
router.post('/trips/:id/assign-legs-bulk', authenticate, requireRole(...OPS_WRITE), tripLegController.assignTripLegsBulk);
router.get('/buses/availability', authenticate, requireRole(...OPS_READ), tripLegController.busAvailability);
router.patch('/trip-legs/:id/assignments/:assignmentId', authenticate, requireRole(...OPS_WRITE), tripLegController.updateAssignment);
// Optional changeReason in body or query (required for approved rows).
router.delete('/trip-legs/:id/assignments/:assignmentId', authenticate, requireRole(...OPS_WRITE), tripLegController.removeAssignment);

// ─── D8: Partner (rented) companies, vehicles, drivers and leg costs ───
router.get('/partners', authenticate, requireRole(...OPS_READ), tripLegController.listPartnerCompanies);
router.post('/partners', authenticate, requireRole(...OPS_WRITE), tripLegController.createPartnerCompany);
router.get('/partners/:id', authenticate, requireRole(...OPS_READ), tripLegController.getPartnerCompany);
router.patch('/partners/:id', authenticate, requireRole(...OPS_WRITE), tripLegController.updatePartnerCompany);
router.delete('/partners/:id', authenticate, requireRole(...OPS_WRITE), tripLegController.deletePartnerCompany);
router.post('/partners/:id/vehicles', authenticate, requireRole(...OPS_WRITE), tripLegController.createPartnerVehicle);
router.patch('/partners/vehicles/:vehicleId', authenticate, requireRole(...OPS_WRITE), tripLegController.updatePartnerVehicle);
router.delete('/partners/vehicles/:vehicleId', authenticate, requireRole(...OPS_WRITE), tripLegController.deletePartnerVehicle);
router.post('/partners/:id/drivers', authenticate, requireRole(...OPS_WRITE), tripLegController.createPartnerDriver);
router.patch('/partners/drivers/:driverId', authenticate, requireRole(...OPS_WRITE), tripLegController.updatePartnerDriver);
router.delete('/partners/drivers/:driverId', authenticate, requireRole(...OPS_WRITE), tripLegController.deletePartnerDriver);
router.post('/trip-legs/:id/partner-assignments', authenticate, requireRole(...OPS_WRITE), tripLegController.addPartnerAssignment);
router.patch('/trip-legs/:id/partner-assignments/:assignmentId', authenticate, requireRole(...OPS_WRITE), tripLegController.updatePartnerAssignment);
router.get('/drivers/availability', authenticate, requireRole(...OPS_READ), tripLegController.driverAvailability);
router.get('/drivers/calendar', authenticate, requireRole(...OPS_READ), tripLegController.driverCalendar);
router.get('/drivers/:id/driving-rest', authenticate, requireRole(...OPS_READ), tripLegController.driverDrivingRestCompliance);

// ─── D17: assignment approvals (propose / approve / reject / withdraw) ───
router.get('/assignments/approvals', authenticate, requireRole(...CAP.assignmentApprove), tripLegController.listPendingApprovals);
router.post('/assignments/:id/approve', authenticate, requireRole(...CAP.assignmentApprove), tripLegController.approveAssignment);
router.post('/assignments/:id/reject', authenticate, requireRole(...CAP.assignmentApprove), tripLegController.rejectAssignment);
router.post('/assignments/:id/withdraw', authenticate, requireRole(...CAP.assignmentPropose), tripLegController.withdrawAssignment);

// ─── D18: assignment history + change requests ───
router.get('/legs/:legId/history', authenticate, requireRole(...OPS_READ), tripLegController.getLegHistory);
router.post('/legs/:legId/change-requests', authenticate, requireRole(...OPS_WRITE), tripLegController.createLegChangeRequest);
router.get('/legs/:legId/change-requests', authenticate, requireRole(...OPS_READ), tripLegController.listLegChangeRequests);
router.get('/change-requests', authenticate, requireRole(...OPS_READ), tripLegController.listChangeRequests);
router.post('/change-requests/:id/accept', authenticate, requireRole(...OPS_WRITE), tripLegController.acceptChangeRequest);
router.post('/change-requests/:id/reject', authenticate, requireRole(...OPS_WRITE), tripLegController.rejectChangeRequest);

// ─── D21: driver turn order ───
router.get('/legs/:legId/driver-turn-order', authenticate, requireRole(...OPS_READ), tripLegController.getDriverTurnOrder);
router.get('/legs/:legId/driver-turn-skips', authenticate, requireRole(...OPS_READ), tripLegController.listDriverTurnSkips);
router.post('/driver-turn-skips', authenticate, requireRole(...OPS_WRITE), tripLegController.recordDriverTurnSkip);

// ─── Driver PWA endpoints ───
const driverReceiptUpload = multer({ dest: 'uploads/', limits: { fileSize: 10 * 1024 * 1024 } });
router.get('/drivers/me/legs', authenticate, requireRole(...CAP.driverSelfService), tripLegController.getDriverLegs);
router.patch('/drivers/legs/:id/status', authenticate, requireRole(...CAP.driverSelfService), tripLegController.updateDriverLegStatus);
router.post('/drivers/legs/:legId/received', authenticate, requireRole(...CAP.driverSelfService), tripLegController.markDriverLegReceived);
router.post('/drivers/expenses', authenticate, requireRole(...CAP.driverSelfService), tripLegController.createDriverExpense);
router.post('/drivers/expenses/:id/receipt', authenticate, requireRole(...CAP.driverSelfService), driverReceiptUpload.single('receipt'), tripLegController.uploadDriverExpenseReceipt);


// ─── Trip Excel Import (must precede /trips/:id) ───
const tripImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    // Accept but controller will validate extension; multer filter permissive
    cb(null, true);
  },
});

router.get('/trips/import/template', authenticate, requireRole(...OPS_READ), tripController.downloadTripTemplate);
router.post('/trips/import', authenticate, requireRole(...OPS_WRITE), tripImportUpload.single('file'), tripController.importTrips);

// ─── Trips ───
router.get('/trips/suggest-vehicles', authenticate, requireRole(...OPS_READ), tripLegController.suggestVehicles);
router.post('/trips', authenticate, requireRole(...OPS_WRITE), tripController.createTrip);
router.get('/trips', authenticate, requireRole(...OPS_READ), tripController.listTrips);
router.get('/trips/:id', authenticate, requireRole(...OPS_READ), tripController.getTrip);
router.patch('/trips/:id', authenticate, requireRole(...OPS_WRITE), tripController.updateTrip);
router.delete('/trips/:id', authenticate, requireRole(...OPS_WRITE), tripController.removeTrip);

// ─── Trip Status Transitions ───
router.post('/trips/:id/start', authenticate, requireRole(...OPS_WRITE), tripController.startTrip);
router.post('/trips/:id/complete', authenticate, requireRole(...OPS_WRITE), tripController.completeTrip);
router.post('/trips/:id/delay', authenticate, requireRole(...OPS_WRITE), tripController.delayTrip);
router.post('/trips/:id/cancel', authenticate, requireRole(...OPS_WRITE), tripController.cancelTrip);

// ─── Trip Closing ───
router.post('/trips/:id/close', authenticate, requireRole(...OPS_WRITE), tripController.closeTrip);
router.post('/trips/:id/reopen', authenticate, requireRole(...CAP.financeWrite), tripController.reopenTrip);

// ─── Program Status Transitions ───
router.post('/trips/:id/program-status', authenticate, requireRole(...OPS_WRITE), tripLegController.setProgramStatus);
router.patch('/trip-legs/:id/flight', authenticate, requireRole(...OPS_WRITE), tripLegController.updateLegFlight);
router.get('/trips/:id/price', authenticate, requireRole(...OPS_READ), tripLegController.calculateTripPrice);
router.post('/trips/price-preview', authenticate, requireRole(...OPS_READ), tripLegController.previewTripPrice);
router.post('/trips/:id/price', authenticate, requireRole(...OPS_WRITE), tripLegController.setTripPrice);

// ─── Quotation PDF ───
router.get('/trips/:id/quotation-pdf', authenticate, requireRole(...OPS_READ), invoiceController.downloadQuotationPdf);

// ─── Seasons ───
// C2: companies read seasons for rate cards; only the Super Admin writes them.
router.get('/seasons', authenticate, requireRole(...OPS_READ), seasonController.listSeasons);
router.post('/seasons', authenticate, requireRole(...CAP.platformAdmin), seasonController.createSeason);
router.get('/seasons/:id', authenticate, requireRole(...OPS_READ), seasonController.getSeason);
router.patch('/seasons/:id', authenticate, requireRole(...CAP.platformAdmin), seasonController.updateSeason);
router.delete('/seasons/:id', authenticate, requireRole(...CAP.platformAdmin), seasonController.deleteSeason);

// ─── Rate Cards ───
router.get('/rate-cards', authenticate, requireRole(...OPS_READ), rateCardController.listRateCards);
router.post('/rate-cards', authenticate, requireRole(...OPS_WRITE), rateCardController.createRateCard);
// Fixed paths must precede /:id; otherwise "find" is treated as a UUID and
// PostgreSQL returns a 500 invalid-uuid error instead of performing the lookup.
router.get('/rate-cards/find', authenticate, requireRole(...OPS_READ), rateCardController.findRateCard);
router.get('/rate-cards/:id', authenticate, requireRole(...OPS_READ), rateCardController.getRateCard);
router.patch('/rate-cards/:id', authenticate, requireRole(...OPS_WRITE), rateCardController.updateRateCard);
router.delete('/rate-cards/:id', authenticate, requireRole(...OPS_WRITE), rateCardController.deleteRateCard);

// ─── Credit Notes ───
router.get('/credit-notes', authenticate, requireRole(...OPS_READ), creditNoteController.listCreditNotes);
router.post('/credit-notes', authenticate, requireRole(...OPS_WRITE), creditNoteController.createCreditNote);
router.get('/credit-notes/:id', authenticate, requireRole(...OPS_READ), creditNoteController.getCreditNote);
router.patch('/credit-notes/:id', authenticate, requireRole(...OPS_WRITE), creditNoteController.updateCreditNote);
router.delete('/credit-notes/:id', authenticate, requireRole(...OPS_WRITE), creditNoteController.deleteCreditNote);

// ─── Trip Passengers ───
router.post('/trips/:id/passengers', authenticate, requireRole(...OPS_WRITE), tripController.addPassenger);
router.delete('/trips/:id/passengers/:passengerId', authenticate, requireRole(...OPS_WRITE), tripController.removePassenger);

// ─── Driver Assignment ───
router.post('/trips/:id/assign-driver', authenticate, requireRole(...OPS_WRITE), driverAssignmentController.assignDriver);
router.get('/drivers/available', authenticate, requireRole(...OPS_READ), driverAssignmentController.getAvailableDrivers);
router.post('/trips/:id/driver-confirm', authenticate, requireRole(...CAP.driverSelfService), driverAssignmentController.driverConfirmTrip);
router.get('/drivers/schedule', authenticate, requireRole(...CAP.driverSelfService), driverAssignmentController.getDriverSchedule);

// ─── Recurring Trip Patterns ───
router.post('/recurring-trips', authenticate, requireRole(...OPS_WRITE), recurringTripController.createPattern);
router.get('/recurring-trips', authenticate, requireRole(...OPS_READ), recurringTripController.listPatterns);
router.post('/recurring-trips/auto-generate', authenticate, requireRole(...OPS_WRITE), recurringTripController.autoGenerate);
router.get('/recurring-trips/:id', authenticate, requireRole(...OPS_READ), recurringTripController.getPattern);
router.patch('/recurring-trips/:id', authenticate, requireRole(...OPS_WRITE), recurringTripController.updatePattern);
router.delete('/recurring-trips/:id', authenticate, requireRole(...OPS_WRITE), recurringTripController.deletePattern);
router.post('/recurring-trips/:id/generate', authenticate, requireRole(...OPS_WRITE), recurringTripController.generateTrips);
router.get('/recurring-trips/:id/calendar', authenticate, requireRole(...OPS_READ), recurringTripController.getPatternCalendar);

// ─── Trip Reports ───
router.get('/reports/trip', authenticate, requireRole(...OPS_READ), reportController.getTripReport);
router.get('/reports/trip/summary', authenticate, requireRole(...OPS_READ), reportController.getTripSummaryData);
router.get('/reports/drivers', authenticate, requireRole(...OPS_READ), reportController.getDriverReport);
router.get('/reports/routes', authenticate, requireRole(...OPS_READ), reportController.getRouteReport);
router.get('/reports/buses', authenticate, requireRole(...OPS_READ), reportController.getBusUtilizationReport);
router.get('/reports/unbilled', authenticate, requireRole(...OPS_READ), reportController.getUnbilledTrips);
router.get('/reports/export', authenticate, requireRole(...OPS_READ), reportController.exportTripReport);

// ─── Trip Monitoring (Pre-GPS) ───
router.get('/monitoring/dashboard', authenticate, requireRole(...OPS_READ), monitoringController.getDashboard);
router.get('/monitoring/delays', authenticate, requireRole(...OPS_READ), monitoringController.getDelayedTrips);
router.post('/monitoring/trips/:id/override', authenticate, requireRole(...OPS_WRITE), monitoringController.manualOverride);
router.post('/monitoring/trips/:id/external-update', authenticate, requireRole(...OPS_WRITE), monitoringController.externalUpdate);
router.get('/monitoring/trips/:id/timeline', authenticate, requireRole(...OPS_READ), monitoringController.getTimelineComparison);
router.get('/monitoring/trips/:id/logs', authenticate, requireRole(...OPS_READ), monitoringController.getStatusLogs);

export default router;

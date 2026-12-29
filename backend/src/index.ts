import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import http from 'http';
import { config } from './config';
import { errorHandler } from './middleware/errorHandler';
import { logger } from './utils/logger';
import { initSocketIO } from './realtime/socket';
import authRoutes from './routes/auth';
import tenantRoutes from './routes/tenants';
import auditRoutes from './routes/audit';
import settingsRoutes from './routes/settings';
import userRoutes from './routes/users';
import fleetRoutes from './routes/fleet';
import notificationRoutes from './routes/notifications';
import operationsRoutes from './routes/operations';
import subscriptionPlanRoutes from './routes/subscriptionPlans';
import driverRoutes from './routes/drivers';
import driverAttendanceRoutes from './routes/driverAttendance';
import driverLeaveRoutes from './routes/driverLeaves';
import driverViolationRoutes from './routes/driverViolations';
import driverScoreRoutes from './routes/driverScores';
import driverPayrollRoutes from './routes/driverPayroll';
import accountRoutes from './routes/accounts';
import journalEntryRoutes from './routes/journalEntries';
import invoiceRoutes from './routes/invoices';
import expenseRoutes from './routes/expenses';
import tripProfitabilityRoutes from './routes/tripProfitability';
import financialReportRoutes from './routes/financialReports';
import payrollRoutes from './routes/payroll';
import bankReconciliationRoutes from './routes/bankReconciliation';
import employeeRoutes from './routes/employees';
import employeeAttendanceRoutes from './routes/employeeAttendance';
import employeePayrollRoutes from './routes/employeePayroll';
import employeeLeaveRoutes from './routes/employeeLeaves';
import employeeContractRoutes from './routes/employeeContracts';
import maintenanceRoutes from './routes/maintenance';
import breakdownRoutes from './routes/breakdowns';
import partRoutes from './routes/parts';
import costRoutes from './routes/costs';
import workshopRoutes from './routes/workshops';
import customerRoutes from './routes/customers';
import bookingRoutes from './routes/bookings';
import vehicleHoldsRoutes from './routes/vehicleHolds';
import agentRoutes from './routes/agents';
import agentPortalRoutes from './routes/agentPortal';
import agentRequestRoutes from './routes/agentRequests';
import communicationRoutes from './routes/communications';
import gpsRoutes from './routes/gps';
import vehicleRoutes from './routes/vehicle';
import dispatchBoardRoutes from './routes/dispatchBoard';
import tripTemplateRoutes from './routes/tripTemplates';
import tripPlanningRoutes from './routes/tripPlanning';
import legDocumentRoutes from './routes/legDocuments';
import liveOperationsRoutes from './routes/liveOperations';
import vehicleCheckRoutes from './routes/vehicleChecks';
import uploadRoutes from './routes/uploads';
import { runReminderJob } from './services/customerCommunicationService';
import { listTenants } from './services/authService';
import { createDriverDocumentExpiryNotifications } from './services/notificationService';
import { runUnassignedLegAlertJob } from './services/unassignedLegAlertService';
import { runDriverReceiptAlertJob } from './services/driverReceiptAlertService';
import { scheduleRecurringTripsCron } from './jobs/recurringTripsCron';

const app = express();

app.use(helmet());
app.use(cors({ origin: config.cors.origin, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/uploads', uploadRoutes);

app.use((req, _res, next) => {
  logger.debug({ method: req.method, url: req.url }, 'incoming request');
  next();
});

app.get('/api/v1/health', (_req, res) => {
  res.json({ success: true, message: 'SEUM API is running', data: { timestamp: new Date().toISOString() } });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/tenants', tenantRoutes);
app.use('/api/v1/audit-logs', auditRoutes);
app.use('/api/v1/settings', settingsRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/fleet', fleetRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/operations', operationsRoutes);
app.use('/api/v1/subscription-plans', subscriptionPlanRoutes);
app.use('/api/v1/drivers/attendance', driverAttendanceRoutes);
app.use('/api/v1/drivers/leaves', driverLeaveRoutes);
app.use('/api/v1/drivers/violations', driverViolationRoutes);
app.use('/api/v1/drivers/scores', driverScoreRoutes);
app.use('/api/v1/drivers/payroll', driverPayrollRoutes);
app.use('/api/v1/drivers', driverRoutes);
app.use('/api/v1/accounts', accountRoutes);
app.use('/api/v1/accounting/journal-entries', journalEntryRoutes);
app.use('/api/v1/accounting/invoices', invoiceRoutes);
app.use('/api/v1/accounting/expenses', expenseRoutes);
app.use('/api/v1/accounting/trip-profitability', tripProfitabilityRoutes);
app.use('/api/v1/accounting/reports', financialReportRoutes);
app.use('/api/v1/accounting/payroll', payrollRoutes);
app.use('/api/v1/accounting/banking', bankReconciliationRoutes);
app.use('/api/v1/hr/employees', employeeRoutes);
app.use('/api/v1/hr/employee-attendance', employeeAttendanceRoutes);
app.use('/api/v1/hr/payroll', employeePayrollRoutes);
app.use('/api/v1/hr/employee-leaves', employeeLeaveRoutes);
app.use('/api/v1/hr', employeeContractRoutes);
app.use('/api/v1/maintenance', maintenanceRoutes);
app.use('/api/v1/maintenance/breakdowns', breakdownRoutes);
app.use('/api/v1/maintenance/parts', partRoutes);
app.use('/api/v1/maintenance/costs', costRoutes);
app.use('/api/v1/maintenance/workshops', workshopRoutes);
app.use('/api/v1/bookings/customers', customerRoutes);
app.use('/api/v1/bookings', bookingRoutes);
app.use('/api/v1/vehicle-holds', vehicleHoldsRoutes);
app.use('/api/v1/agents', agentRoutes);
app.use('/api/v1/agent', agentPortalRoutes);
app.use('/api/v1/agent-requests', agentRequestRoutes);
app.use('/api/v1/communications', communicationRoutes);
app.use('/api/gps', gpsRoutes);
app.use('/api/v1/gps', gpsRoutes);
app.use('/api/v1/vehicle', vehicleRoutes);
app.use('/api/v1/live-operations', liveOperationsRoutes);
app.use('/api/v1/dispatch-board', dispatchBoardRoutes);
app.use('/api/v1/trip-templates', tripTemplateRoutes);
app.use('/api/v1/trip-planning', tripPlanningRoutes);
app.use('/api/v1/leg-documents', legDocumentRoutes);
app.use('/api/v1/vehicle-checks', vehicleCheckRoutes);

app.use(errorHandler);

// Only listen directly when NOT on Vercel serverless
if (!process.env.VERCEL) {
  const httpServer = http.createServer(app);

  // Realtime layer (Phase 9.1) is optional-safe: the API must boot even when
  // Socket.IO fails to initialize.
  try {
    initSocketIO(httpServer);
  } catch (err) {
    logger.warn({ err }, 'Realtime init failed; continuing without Socket.IO');
  }

  httpServer.listen(config.port, () => {
    logger.info({ port: config.port }, `SEUM API running on http://localhost:${config.port}`);
  });

  // Hourly trip reminder job (24h-before-departure customer emails)
  const REMINDER_INTERVAL_MS = 60 * 60 * 1000;
  runReminderJob().catch((err) => logger.error({ err }, 'Initial reminder job failed'));
  setInterval(() => {
    runReminderJob().catch((err) => logger.error({ err }, 'Reminder job failed'));
  }, REMINDER_INTERVAL_MS);
  logger.info('Trip reminder job scheduled (hourly)');

  // Daily driver document expiry notifications (HR + dispatch)
  const EXPIRY_INTERVAL_MS = 60 * 60 * 1000; // hourly check
  (async () => {
    try {
      const tenants = await listTenants();
      for (const t of tenants) {
        await createDriverDocumentExpiryNotifications(t.id).catch((err) =>
          logger.error({ err, tenantId: t.id }, 'Driver document expiry job failed')
        );
      }
    } catch (err) {
      logger.error({ err }, 'Driver document expiry job setup failed');
    }
  })();
  setInterval(async () => {
    try {
      const tenants = await listTenants();
      for (const t of tenants) {
        await createDriverDocumentExpiryNotifications(t.id).catch((err) =>
          logger.error({ err, tenantId: t.id }, 'Driver document expiry job failed')
        );
      }
    } catch (err) {
      logger.error({ err }, 'Driver document expiry job interval failed');
    }
  }, EXPIRY_INTERVAL_MS);
  logger.info('Driver document expiry job scheduled (hourly)');

  // Unassigned leg alerts (legs approaching or past pickup with no driver)
  const UNASSIGNED_ALERT_INTERVAL_MS = 15 * 60 * 1000;
  runUnassignedLegAlertJob().catch((err) => logger.error({ err }, 'Initial unassigned leg alert job failed'));
  setInterval(() => {
    runUnassignedLegAlertJob().catch((err) => logger.error({ err }, 'Unassigned leg alert job failed'));
  }, UNASSIGNED_ALERT_INTERVAL_MS);
  logger.info('Unassigned leg alert job scheduled (every 15 minutes)');

  // D27: driver leg receipt reminders + office escalation
  const DRIVER_RECEIPT_INTERVAL_MS = 15 * 60 * 1000;
  runDriverReceiptAlertJob().catch((err) => logger.error({ err }, 'Initial driver receipt alert job failed'));
  setInterval(() => {
    runDriverReceiptAlertJob().catch((err) => logger.error({ err }, 'Driver receipt alert job failed'));
  }, DRIVER_RECEIPT_INTERVAL_MS);
  logger.info('Driver receipt alert job scheduled (every 15 minutes)');

  // Daily recurring trips auto-generation (next 14 days). Respects RECURRING_TRIPS_AUTO_GENERATE env.
  scheduleRecurringTripsCron();
}

export default app;

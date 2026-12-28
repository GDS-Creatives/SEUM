import { Router } from 'express';
import multer from 'multer';
import * as vehicleCheckController from '../controllers/vehicleCheckController';
import { CAPABILITIES as CAP } from '../auth/roles';
import { authenticate, requireRole } from '../middleware/auth';

const upload = multer({ dest: 'uploads/', limits: { fileSize: 10 * 1024 * 1024 } });

const router = Router();

// Driver self-service (also open to staff): checklist, today's bus, photo upload, submit.
router.get(
  '/checklist',
  authenticate,
  requireRole(...CAP.driverSelfService),
  vehicleCheckController.getChecklist,
);
router.get(
  '/my-bus',
  authenticate,
  requireRole(...CAP.driverSelfService),
  vehicleCheckController.getMyVehicleCheck,
);
router.post(
  '/photo',
  authenticate,
  requireRole(...CAP.driverSelfService),
  upload.single('photo'),
  vehicleCheckController.uploadPhoto,
);
router.post(
  '/',
  authenticate,
  requireRole(...CAP.driverSelfService),
  vehicleCheckController.submitVehicleCheck,
);

// Workshop / management: recent checks and clearing a failed check.
router.post(
  '/:id/clear',
  authenticate,
  requireRole(...CAP.maintenanceWrite),
  vehicleCheckController.clearVehicleCheck,
);
router.get(
  '/',
  authenticate,
  requireRole(...CAP.maintenanceWrite, ...CAP.operationsRead),
  vehicleCheckController.listVehicleChecks,
);

export default router;

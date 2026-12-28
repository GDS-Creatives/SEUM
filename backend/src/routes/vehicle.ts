import { Router } from 'express';
import * as vehicleController from '../controllers/vehicleController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

// D24: company admins create a vehicle screen account tied to one bus.
router.post(
  '/accounts',
  authenticate,
  requireRole(...CAP.userAdmin),
  vehicleController.createAccount,
);

// D24: the passenger screen polls its current / next leg.
router.get(
  '/current',
  authenticate,
  requireRole(...CAP.vehicleScreen),
  vehicleController.getCurrent,
);

// D26: bus screen or driver phone posts its GPS position.
router.post(
  '/position',
  authenticate,
  requireRole(...CAP.vehicleScreen, ...CAP.driverSelfService),
  vehicleController.savePosition,
);

// D26: latest position per bus (with age) for the Live Trips map.
router.get(
  '/positions',
  authenticate,
  requireRole(...CAP.trackingRead, ...CAP.vehicleScreen),
  vehicleController.listPositions,
);

export default router;

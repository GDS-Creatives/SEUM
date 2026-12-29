import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import * as bookingController from '../controllers/bookingController';
import { CAPABILITIES as CAP } from '../auth/roles';

// D13/B33 — vehicle holds live at /api/v1/vehicle-holds (the frontend calls
// this path directly). The same handlers remain available under the legacy
// /api/v1/bookings/vehicle-holds alias in routes/bookings.ts.
const router = Router();

const BOOKING_WRITE = CAP.bookingsWrite;
const BOOKING_READ = CAP.bookingsRead;

router.post('/', authenticate, requireRole(...BOOKING_WRITE), bookingController.createVehicleHolds);
router.get('/', authenticate, requireRole(...BOOKING_READ), bookingController.listVehicleHolds);
router.post('/:id/extend', authenticate, requireRole(...BOOKING_WRITE), bookingController.extendVehicleHold);
router.post('/:id/release', authenticate, requireRole(...BOOKING_WRITE), bookingController.releaseVehicleHold);

export default router;

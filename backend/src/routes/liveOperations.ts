import { Router } from 'express';
import * as liveOperationsController from '../controllers/liveOperationsController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

// D25: live operations screen by leg (mounted at /api/v1/live-operations).
router.get('/', authenticate, requireRole(...CAP.operationsRead), liveOperationsController.getLiveOperations);
router.post('/close-legs', authenticate, requireRole(...CAP.operationsWrite), liveOperationsController.closeOldLegs);

export default router;

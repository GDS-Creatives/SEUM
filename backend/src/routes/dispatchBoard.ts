import { Router } from 'express';
import * as dispatchBoardController from '../controllers/dispatchBoardController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

// D19/D22: timeline board + day counters (mounted at /api/v1/dispatch-board).
router.get('/', authenticate, requireRole(...CAP.operationsRead), dispatchBoardController.getDispatchBoard);

export default router;

import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';
import * as controller from '../controllers/agentRequestController';

const router = Router();

router.use(authenticate);

// Office side of the D9 agent portal requests (agents never reach these gates).
router.get('/', requireRole(...CAP.bookingsRead), controller.listRequests);
router.post('/:id/approve', requireRole(...CAP.bookingsApprove), controller.approveRequest);
router.post('/:id/reject', requireRole(...CAP.bookingsApprove), controller.rejectRequest);

export default router;

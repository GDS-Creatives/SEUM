import { Router } from 'express';
import * as settingsController from '../controllers/settingsController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

router.get('/company', authenticate, requireRole(...CAP.operationsRead), settingsController.getCompanySettings);
router.put('/company', authenticate, requireRole(...CAP.userAdmin), settingsController.updateCompanySettings);

export default router;

import { Router } from 'express';
import * as tripTemplateController from '../controllers/tripTemplateController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const OPS_READ = CAP.operationsRead;
const OPS_WRITE = CAP.operationsWrite;

const router = Router();

router.get('/', authenticate, requireRole(...OPS_READ), tripTemplateController.listTemplates);
router.post('/', authenticate, requireRole(...OPS_WRITE), tripTemplateController.createTemplate);
router.post('/from-trip/:tripId', authenticate, requireRole(...OPS_WRITE), tripTemplateController.saveTripAsTemplate);
router.get('/:id', authenticate, requireRole(...OPS_READ), tripTemplateController.getTemplate);
router.post('/:id/build', authenticate, requireRole(...OPS_WRITE), tripTemplateController.buildFromTemplate);
router.delete('/:id', authenticate, requireRole(...OPS_WRITE), tripTemplateController.deleteTemplate);

export default router;

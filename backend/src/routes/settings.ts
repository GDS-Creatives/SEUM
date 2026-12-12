import { Router } from 'express';
import * as settingsController from '../controllers/settingsController';
import * as travelTimeController from '../controllers/travelTimeController';
import * as allowanceRuleController from '../controllers/allowanceRuleController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

router.get('/company', authenticate, requireRole(...CAP.operationsRead), settingsController.getCompanySettings);
router.put('/company', authenticate, requireRole(...CAP.userAdmin), settingsController.updateCompanySettings);
router.get('/locations', authenticate, requireRole(...CAP.operationsRead), travelTimeController.listLocations);
router.get('/travel-times/lookup', authenticate, requireRole(...CAP.operationsRead), travelTimeController.lookup);
router.get('/travel-times', authenticate, requireRole(...CAP.operationsRead), travelTimeController.list);
router.post('/travel-times', authenticate, requireRole(...CAP.companyDashboard), travelTimeController.create);
router.patch('/travel-times/:id', authenticate, requireRole(...CAP.companyDashboard), travelTimeController.update);
router.delete('/travel-times/:id', authenticate, requireRole(...CAP.companyDashboard), travelTimeController.remove);
router.get('/allowance-rules', authenticate, requireRole(...CAP.operationsRead), allowanceRuleController.list);
router.post('/allowance-rules', authenticate, requireRole(...CAP.companyDashboard), allowanceRuleController.create);
router.patch('/allowance-rules/:id', authenticate, requireRole(...CAP.companyDashboard), allowanceRuleController.update);
router.delete('/allowance-rules/:id', authenticate, requireRole(...CAP.companyDashboard), allowanceRuleController.remove);

export default router;

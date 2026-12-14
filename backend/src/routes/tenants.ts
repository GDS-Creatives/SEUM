import { Router } from 'express';
import * as tenantController from '../controllers/tenantController';
import * as seasonController from '../controllers/seasonController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

router.post('/', authenticate, requireRole(...CAP.platformAdmin), tenantController.createTenant);
router.get('/', authenticate, requireRole(...CAP.platformAdmin), tenantController.listTenants);
router.get('/:id', authenticate, requireRole(...CAP.platformAdmin), tenantController.getTenant);
router.patch('/:id', authenticate, requireRole(...CAP.platformAdmin), tenantController.updateTenant);
router.delete('/:id', authenticate, requireRole(...CAP.platformAdmin), tenantController.deleteTenant);
router.delete('/:id/permanent', authenticate, requireRole(...CAP.platformAdmin), tenantController.hardDeleteTenant);

// C2 — Super Admin manages seasons per company; companies only read them.
router.get('/:id/seasons', authenticate, requireRole(...CAP.platformAdmin), seasonController.listTenantSeasons);
router.post('/:id/seasons', authenticate, requireRole(...CAP.platformAdmin), seasonController.createTenantSeason);
router.patch('/:id/seasons/:seasonId', authenticate, requireRole(...CAP.platformAdmin), seasonController.updateTenantSeason);
router.delete('/:id/seasons/:seasonId', authenticate, requireRole(...CAP.platformAdmin), seasonController.deleteTenantSeason);

export default router;

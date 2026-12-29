import { Router } from 'express';
import multer from 'multer';
import * as tripPlanningController from '../controllers/tripPlanningController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const OPS_READ = CAP.operationsRead;
const OPS_WRITE = CAP.operationsWrite;

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.get('/duplicate-check', authenticate, requireRole(...OPS_READ), tripPlanningController.duplicateCheck);
router.get('/trips/:id/confirm-check', authenticate, requireRole(...OPS_READ), tripPlanningController.confirmCheck);
router.post(
  '/import-programme',
  authenticate,
  requireRole(...OPS_WRITE),
  upload.single('file'),
  tripPlanningController.importProgramme,
);

export default router;

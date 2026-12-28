import { Router } from 'express';
import multer from 'multer';
import * as driverController from '../controllers/driverController';
import * as tripLegController from '../controllers/tripLegController';
import { CAPABILITIES as CAP } from '../auth/roles';
import { authenticate, requireRole } from '../middleware/auth';

const upload = multer({ dest: 'uploads/', limits: { fileSize: 10 * 1024 * 1024 } });

const router = Router();

// D27: driver confirms receipt of an assigned leg (also exposed under /operations/drivers/legs/:legId/received).
router.get('/me/legs', authenticate, requireRole(...CAP.driverSelfService), tripLegController.getDriverLegs);
router.post('/legs/:legId/received', authenticate, requireRole(...CAP.driverSelfService), tripLegController.markDriverLegReceived);
router.post('/', authenticate, requireRole(...CAP.driverProfileWrite), driverController.createDriver);
router.get('/', authenticate, requireRole(...CAP.driverProfileRead), driverController.listDrivers);
router.get('/:id', authenticate, requireRole(...CAP.driverProfileRead), driverController.getDriver);
router.patch('/:id', authenticate, requireRole(...CAP.driverProfileWrite), driverController.updateDriver);
router.delete('/:id', authenticate, requireRole(...CAP.driverProfileWrite), driverController.deleteDriver);

router.post('/:id/photo', authenticate, requireRole(...CAP.driverProfileWrite), upload.single('photo'), driverController.uploadPhoto);

router.post('/:id/documents', authenticate, requireRole(...CAP.driverProfileWrite), upload.single('file'), driverController.createDocument);
router.get('/:id/documents', authenticate, requireRole(...CAP.driverProfileRead), driverController.listDocuments);
router.delete('/:id/documents/:docId', authenticate, requireRole(...CAP.driverProfileWrite), driverController.deleteDocument);

router.get('/expiring/licenses', authenticate, requireRole(...CAP.driverProfileRead), driverController.getExpiringLicenses);
router.get('/expiring/medical', authenticate, requireRole(...CAP.driverProfileRead), driverController.getExpiringMedical);
router.get('/:id/sheet', authenticate, requireRole(...CAP.driverProfileRead, ...CAP.driverSelfService), driverController.getDriverSheet);

export default router;

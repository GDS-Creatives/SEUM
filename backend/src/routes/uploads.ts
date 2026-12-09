import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { downloadUpload } from '../controllers/uploadController';

const router = Router();

router.get('/:filename', authenticate, downloadUpload);

export default router;

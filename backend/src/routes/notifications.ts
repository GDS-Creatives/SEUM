import { Router } from 'express';
import * as notificationController from '../controllers/notificationController';
import { authenticate, requireRole } from '../middleware/auth';
import { CAPABILITIES as CAP } from '../auth/roles';

const router = Router();

router.get('/', authenticate, notificationController.listNotifications);
// Creating arbitrary notifications (now rendered as clickable internal links)
// is an admin action, not something every logged-in user may do.
router.post('/', authenticate, requireRole(...CAP.userAdmin), notificationController.createNotificationHandler);
router.get('/count', authenticate, notificationController.getUnreadCount);
router.get('/preferences', authenticate, notificationController.getUserPreferences);
router.put('/preferences', authenticate, notificationController.saveUserPreferences);
router.patch('/:id/read', authenticate, notificationController.markAsRead);
router.patch('/read-all', authenticate, notificationController.markAllAsRead);
router.delete('/:id', authenticate, notificationController.dismissNotification);

export default router;
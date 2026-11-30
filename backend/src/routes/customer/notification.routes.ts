import { Router } from 'express';
import {
  getMyNotifications,
  readAllMyNotifications,
  readMyNotification,
} from '../../controllers/notification.controller.js';
import { authenticate, requireCustomer } from '../../middleware/auth.middleware.js';

export const customerNotificationRouter = Router();
customerNotificationRouter.use(authenticate, requireCustomer);
customerNotificationRouter.get('/', getMyNotifications);
customerNotificationRouter.patch('/read-all', readAllMyNotifications);
customerNotificationRouter.patch('/:id/read', readMyNotification);

import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/admin.middleware.js';
import { adminAuthRouter } from '../../modules/auth/admin/auth.routes.js';
import { adminCategoryRouter } from '../../modules/catalog/admin/category.routes.js';
import { adminServiceRouter } from '../../modules/catalog/admin/service.routes.js';
import { adminReportRouter } from '../../modules/report/report.routes.js';
import { adminNotificationRouter } from '../../modules/notifications/admin/notification.routes.js';

export const adminRouter = Router();
adminRouter.use('/auth', adminAuthRouter);
adminRouter.use(authenticate, requireAdmin);
adminRouter.use('/categories', adminCategoryRouter);
adminRouter.use('/services', adminServiceRouter);
adminRouter.use('/reports', adminReportRouter);
adminRouter.use('/notifications', adminNotificationRouter);

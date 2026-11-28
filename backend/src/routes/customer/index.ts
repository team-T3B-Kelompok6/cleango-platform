import { Router } from 'express';
import { customerAuthRouter } from '../../modules/auth/customer/auth.routes.js';
import { customerCategoryRouter } from '../../modules/catalog/customer/category.routes.js';
import { customerServiceRouter } from '../../modules/catalog/customer/service.routes.js';
import { customerAddressRouter } from '../../modules/customer/address.routes.js';
import { customerProfileRouter } from '../../modules/customer/profile.routes.js';
import { customerFaqRouter } from '../../modules/faq/customer/faq.routes.js';
import { customerChatbotRouter } from '../../modules/chatbot/chatbot.routes.js';
import { customerBookingRouter } from '../../modules/booking/booking.routes.js';
import { customerBannerRouter } from '../../modules/catalog/customer/banner.routes.js';
// Removed - banners now live on promos (banner_url)
import { customerPromoRouter } from '../../modules/promo/customer/promo.routes.js';
import { customerNotificationRouter } from './notification.routes.js';
import { customerPushDeviceRouter } from '../../modules/notifications/push-device.routes.js';

export const customerRouter = Router();
customerRouter.use('/auth', customerAuthRouter);
customerRouter.use('/categories', customerCategoryRouter);
customerRouter.use('/services', customerServiceRouter);
customerRouter.use('/profile', customerProfileRouter);
customerRouter.use('/addresses', customerAddressRouter);
customerRouter.use('/faqs', customerFaqRouter);
customerRouter.use('/chat', customerChatbotRouter);
customerRouter.use('/bookings', customerBookingRouter);
customerRouter.use('/banners', customerBannerRouter);
// Removed - banners now live on promos (banner_url)
customerRouter.use('/promos', customerPromoRouter);
customerRouter.use('/notifications/devices', customerPushDeviceRouter);
customerRouter.use('/notifications', customerNotificationRouter);

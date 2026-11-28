import { Router } from 'express';
import { login, logout, me, register, socialLogin } from './auth.controller.js';
import {
  forgotPassword,
  resetPassword,
  resetPasswordLink,
} from './password-reset.controller.js';
import {
  authenticate,
  requireCustomer,
} from '../../../middleware/auth.middleware.js';
import { createPasswordResetLimit } from '../../../middleware/password-reset-limit.middleware.js';

export const customerAuthRouter = Router();
customerAuthRouter.post('/register', register);
customerAuthRouter.post('/login', login);
customerAuthRouter.post('/social-login', socialLogin);
customerAuthRouter.get('/me', authenticate, requireCustomer, me);
customerAuthRouter.post('/logout', authenticate, requireCustomer, logout);
customerAuthRouter.post(
  '/forgot-password',
  createPasswordResetLimit(10),
  forgotPassword,
);
const resetLimit = createPasswordResetLimit(30);
customerAuthRouter.post('/reset-password', resetLimit, resetPassword);
customerAuthRouter.post('/reset-password-link', resetLimit, resetPasswordLink);

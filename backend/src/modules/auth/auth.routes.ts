import { Router } from 'express';
import { platformLogin } from './admin/auth.controller.js';

export const authRouter = Router();

authRouter.post('/login', platformLogin);

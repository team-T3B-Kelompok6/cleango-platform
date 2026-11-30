import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/admin.middleware.js';
import { createCuti, deleteCuti, getCuti, getCutis, updateCuti } from './cuti.controller.js';

export const cutiRouter = Router();
cutiRouter.use(authenticate, requireAdmin);
cutiRouter.get('/', getCutis);
cutiRouter.get('/:id', getCuti);
cutiRouter.post('/', createCuti);
cutiRouter.patch('/:id', updateCuti);
cutiRouter.delete('/:id', deleteCuti);

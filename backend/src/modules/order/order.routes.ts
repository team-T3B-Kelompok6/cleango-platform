import { Router } from 'express';
import {
  createOrder,
  deleteOrder,
  getOrder,
  getOrders,
  updateOrder,
} from './order.controller.js';
import {
  getOrderWorkResult,
  getOrderWorkResultPhoto,
} from './order-result.controller.js';

export const orderRouter = Router();
orderRouter.get('/', getOrders);
orderRouter.get('/:id/work-result', getOrderWorkResult);
orderRouter.get('/:id/work-result/photos/:photoId', getOrderWorkResultPhoto);
orderRouter.get('/:id', getOrder);
orderRouter.post('/', createOrder);
orderRouter.patch('/:id', updateOrder);
orderRouter.delete('/:id', deleteOrder);

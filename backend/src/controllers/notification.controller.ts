import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/AppError.js';
import { sendData, sendMessage } from '../lib/response.js';
import {
  getCustomerInbox,
  readAllCustomerNotifications,
  readCustomerNotification,
} from '../services/notification.service.js';

function customerId(request: Request): number {
  if (!request.user) throw new AppError(401, 'Authentication diperlukan', 'AUTH_REQUIRED');
  return request.user.id;
}

export async function getMyNotifications(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const inbox = await getCustomerInbox(userId);
    sendData(response, inbox.items, {
      status: 200,
      meta: { unread: inbox.unreadCount, unreadByCategory: inbox.unreadByCategory },
    });
  } catch (error) {
    next(error);
  }
}

export async function readMyNotification(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const id = Number(request.params.id);
    await readCustomerNotification(userId, id);
    sendMessage(response, 'Notifikasi ditandai sudah dibaca.');
  } catch (error) {
    next(error);
  }
}

export async function readAllMyNotifications(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const updated = await readAllCustomerNotifications(userId);
    sendData(response, { updated }, { status: 200 });
  } catch (error) {
    next(error);
  }
}

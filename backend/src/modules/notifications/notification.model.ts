import type { PoolConnection } from 'mysql2/promise';
import { bindExistingDatabase } from '../../db/bind-existing.js';
import type { Promo } from '../promo/promo.model.js';
import type { BookingStatus } from '../order/order-status.js';
import type { CustomerNotificationEvent, Notification } from '../../types/notification.js';

export type { CustomerNotificationEvent, Notification, NotificationType } from '../../types/notification.js';

export async function listNotifications(userId: number): Promise<Notification[]> {
  const repository = await import('../../repositories/notification.repository.js');
  return repository.listNotifications(userId);
}

export async function countUnreadNotifications(userId: number): Promise<number> {
  const repository = await import('../../repositories/notification.repository.js');
  return repository.countUnreadNotifications(userId);
}

export async function markNotificationRead(userId: number, id: number): Promise<boolean> {
  const repository = await import('../../repositories/notification.repository.js');
  return repository.markNotificationRead(userId, id);
}

export async function markAllNotificationsRead(userId: number): Promise<number> {
  const repository = await import('../../repositories/notification.repository.js');
  return repository.markAllNotificationsRead(userId);
}

async function globalDatabase() {
  const { database } = await import('../../config/database.js');
  return database;
}

/** Call only while holding the booking lock, after a real state transition. */
export async function insertCustomerNotification(
  connection: PoolConnection,
  event: Omit<CustomerNotificationEvent, 'notificationId'>,
): Promise<CustomerNotificationEvent> {
  const { createCustomerNotification } = await import('../../services/notification.service.js');
  return createCustomerNotification(bindExistingDatabase(connection), event);
}

export async function insertPaymentAcceptedNotification(
  connection: PoolConnection, userId: number, bookingId: number, code: string,
  cancelledBooking = false,
): Promise<CustomerNotificationEvent> {
  const { createPaymentAcceptedNotification } = await import('../../services/notification.service.js');
  return createPaymentAcceptedNotification(
    bindExistingDatabase(connection), userId, bookingId, code, cancelledBooking,
  );
}

export async function insertOrderStatusNotification(
  connection: PoolConnection, userId: number, bookingId: number,
  code: string, status: BookingStatus,
): Promise<CustomerNotificationEvent> {
  const { createOrderStatusNotification } = await import('../../services/notification.service.js');
  return createOrderStatusNotification(
    bindExistingDatabase(connection), userId, bookingId, code, status,
  );
}

export async function upsertPromoNotifications(promo: Promo): Promise<number> {
  const { broadcastPromoNotifications } = await import('../../services/notification.service.js');
  return broadcastPromoNotifications(await globalDatabase(), Number(promo.id));
}

export async function purgeOldNotifications(): Promise<number> {
  const { purgeOldNotifications: purgeNotificationBatches } = await import('../../services/notification.service.js');
  return purgeNotificationBatches(await globalDatabase());
}

export async function insertBookingNotification(
  connection: PoolConnection,
  userId: number,
  bookingId: number,
  bookingCode: string,
  scheduledLabel: string,
): Promise<void> {
  const { createBookingCreatedNotification } = await import('../../services/notification.service.js');
  await createBookingCreatedNotification(
    bindExistingDatabase(connection), userId, bookingId, bookingCode, scheduledLabel,
  );
}

export async function insertBookingCancelledNotification(
  connection: PoolConnection,
  userId: number,
  bookingId: number,
  bookingCode: string,
): Promise<CustomerNotificationEvent> {
  const { createBookingCancelledNotification } = await import('../../services/notification.service.js');
  return createBookingCancelledNotification(
    bindExistingDatabase(connection), userId, bookingId, bookingCode,
  );
}

export async function insertBookingRescheduledNotification(
  connection: PoolConnection,
  userId: number,
  bookingId: number,
  bookingCode: string,
  previous: string,
  next: string,
): Promise<CustomerNotificationEvent> {
  const { createBookingRescheduledNotification } = await import('../../services/notification.service.js');
  return createBookingRescheduledNotification(
    bindExistingDatabase(connection), userId, bookingId, bookingCode, previous, next,
  );
}

export async function insertPaymentExpiredNotification(
  connection: PoolConnection,
  userId: number,
  bookingId: number,
  bookingCode: string,
): Promise<CustomerNotificationEvent> {
  const { createPaymentExpiredNotification } = await import('../../services/notification.service.js');
  return createPaymentExpiredNotification(
    bindExistingDatabase(connection), userId, bookingId, bookingCode,
  );
}

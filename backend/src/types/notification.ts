import type { database } from '../config/database.js';

export interface CustomerNotificationEvent {
  notificationId: string;
  userId: number;
  bookingId: number;
  type: 'order' | 'payment' | 'promo';
  title: string;
  message: string;
  /** Identitas stabil untuk deduplikasi/collapse di perangkat. */
  eventId?: string;
}

export type NotificationType = 'order' | 'payment' | 'promo' | 'risk_alert' | 'system';

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  bookingId: string | null;
}

export interface NotificationInbox {
  items: Notification[];
  unreadCount: number;
  unreadByCategory: { orders: number; promo: number };
}

// Nilai kolom yang sudah disiapkan service untuk INSERT.
export interface NotificationInsert {
  userId: number;
  bookingId: number | null;
  promoId?: number | null;
  type: NotificationType;
  title: string;
  message: string;
}

export interface PromoNotificationInsert {
  promoId: number;
  title: string;
  message: string;
}

export type NotificationDb = typeof database;
export type NotificationExecutor = Pick<
  NotificationDb,
  'select' | 'insert' | 'update' | 'delete'
>;

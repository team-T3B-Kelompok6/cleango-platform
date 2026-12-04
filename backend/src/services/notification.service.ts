import { AppError } from '../lib/AppError.js';
import {
  countUnreadByCategory,
  findRefundDeadlineForNotification,
  insertNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  purgeOldNotificationsBatch,
  upsertPromoNotifications as upsertPromoNotificationRows,
} from '../repositories/notification.repository.js';
import { createPromoRepository } from '../repositories/promo.repository.js';
import { findPromo } from './promo.service.js';
import type { BookingStatus } from '../modules/order/order-status.js';
import { statusLabel } from '../modules/order/order-status.js';
import type { Promo } from '../types/promo.js';
import type {
  CustomerNotificationEvent,
  NotificationDb,
  NotificationExecutor,
  NotificationInbox,
} from '../types/notification.js';

/** Mengambil daftar notifikasi dan hitung unread untuk satu pelanggan. Urutan await lama dipertahankan. */
export async function getCustomerInbox(userId: number): Promise<NotificationInbox> {
  const items = await listNotifications(userId);
  const unreadByCategory = await countUnreadByCategory(userId);
  return { items, unreadCount: unreadByCategory.orders + unreadByCategory.promo, unreadByCategory };
}

/** Tandai notifikasi dibaca. Validasi ID, milik pengguna, dan not found di sini. Bebas Express. */
export async function readCustomerNotification(userId: number, id: number): Promise<void> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, 'ID notifikasi tidak valid', 'VALIDATION_ERROR');
  }
  const read = await markNotificationRead(userId, id);
  if (!read) {
    throw new AppError(404, 'Notifikasi tidak ditemukan.');
  }
}

/** Tandai semua notifikasi pelanggan dibaca; mengembalikan jumlah baris berubah. */
export async function readAllCustomerNotifications(userId: number): Promise<number> {
  return markAllNotificationsRead(userId);
}

export async function createCustomerNotification(
  db: NotificationExecutor,
  event: Omit<CustomerNotificationEvent, 'notificationId'>,
): Promise<CustomerNotificationEvent> {
  const notificationId = await insertNotification(db, {
    userId: event.userId,
    bookingId: event.bookingId,
    type: event.type,
    title: event.title,
    message: event.message,
  });
  return { ...event, notificationId: String(notificationId) };
}

async function refundReminder(db: NotificationExecutor, userId: number, bookingId: number) {
  const deadline = await findRefundDeadlineForNotification(db, userId, bookingId);
  if (!deadline || deadline.getTime() <= Date.now()) return '';
  const time = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short',
  }).format(deadline);
  return ` Jika perlu refund, ajukan lewat Detail Pesanan sebelum ${time} WIB.`;
}

export async function createPaymentAcceptedNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  code: string,
  cancelledBooking = false,
): Promise<CustomerNotificationEvent> {
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'payment',
    title: 'Pembayaran diterima',
    message: `Pembayaran untuk pesanan ${code} sudah diterima.` +
      (cancelledBooking ? await refundReminder(db, userId, bookingId) : ''),
  });
}

export async function createOrderStatusNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  code: string,
  status: BookingStatus,
): Promise<CustomerNotificationEvent> {
  const label = statusLabel(status);
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'order',
    title: `Status pesanan: ${label}`,
    message: `Pesanan ${code}: ${label}.` +
      (status === 'cancelled' ? await refundReminder(db, userId, bookingId) : ''),
  });
}

export function createBookingCreatedNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  bookingCode: string,
  scheduledLabel: string,
): Promise<CustomerNotificationEvent> {
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'order',
    title: 'Pesanan Dikonfirmasi',
    message: `Pesanan ${bookingCode} untuk ${scheduledLabel} telah dibuat dan menunggu penugasan cleaner.`,
  });
}

export async function createBookingCancelledNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  bookingCode: string,
): Promise<CustomerNotificationEvent> {
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'order',
    title: 'Pesanan dibatalkan',
    message: `Pesanan ${bookingCode} telah dibatalkan.` +
      await refundReminder(db, userId, bookingId),
  });
}

export function createBookingRescheduledNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  bookingCode: string,
  previous: string,
  next: string,
): Promise<CustomerNotificationEvent> {
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'order',
    title: 'Jadwal pesanan diubah',
    message: `Pesanan ${bookingCode} dipindahkan dari ${previous} ke ${next}.`,
  });
}

export function createPaymentExpiredNotification(
  db: NotificationExecutor,
  userId: number,
  bookingId: number,
  bookingCode: string,
): Promise<CustomerNotificationEvent> {
  return createCustomerNotification(db, {
    userId,
    bookingId,
    type: 'payment',
    title: 'Pembayaran kedaluwarsa',
    message: `Batas pembayaran pesanan ${bookingCode} telah berakhir.`,
  });
}

function rupiah(value: number): string {
  return `Rp${Number(value).toLocaleString('id-ID')}`;
}

function promoMessage(promo: Promo): string {
  const discount =
    promo.discountType === 'percentage'
      ? `${promo.discountValue}%${
          promo.maxDiscount === null ? '' : ` (maks. ${rupiah(promo.maxDiscount)})`
        }`
      : rupiah(promo.discountValue);
  const minimum =
    promo.minPurchase > 0 ? ` Min. transaksi ${rupiah(promo.minPurchase)}.` : '';
  return `Kode ${promo.code}: diskon ${discount}. Berlaku ${promo.startsOn} sampai ${promo.endsOn}.${minimum}`;
}

export async function broadcastPromoNotifications(
  db: NotificationDb,
  promoId: number,
): Promise<number> {
  const notification = await db.transaction(async (tx) => {
    const promos = createPromoRepository(tx);
    if (!(await promos.claimNotification(promoId))) return null;
    const promo = await findPromo(promoId, tx);
    if (!promo) throw new Error('Promo yang diklaim tidak ditemukan.');
    const title = `Promo baru: ${promo.name}`;
    const message = promoMessage(promo);
    const total = await upsertPromoNotificationRows(tx, { promoId, title, message });
    return { title, message, total };
  });
  if (!notification) return 0;

  const { title, message, total } = notification;
  // Hanya pemenang klaim yang memulai push setelah inbox tersimpan.
  void import('../lib/firebase-push.js')
    .then(({ notifyPromoBroadcast }) =>
      notifyPromoBroadcast({
        title,
        message,
        eventId: `promo-${promoId}`,
      }),
    )
    .catch(() => {});
  return total;
}

export async function announceScheduledPromos(db: NotificationDb): Promise<void> {
  for (const id of await createPromoRepository(db).dueNotificationIds()) {
    try {
      await broadcastPromoNotifications(db, id);
    } catch (error) {
      console.error('Notifikasi promo terjadwal gagal untuk ID', id, error);
    }
  }
}

// Batch 1000 berurutan; berhenti saat batch terakhir kurang dari 1000.
export async function purgeOldNotifications(db: NotificationExecutor): Promise<number> {
  let deleted = 0;
  for (;;) {
    const batch = await purgeOldNotificationsBatch(db);
    deleted += batch;
    if (batch < 1000) return deleted;
  }
}

import { beforeEach, describe, expect, it, vi } from 'vitest';

const repository = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  countUnreadNotifications: vi.fn(),
  findRefundDeadlineForNotification: vi.fn(),
  markNotificationRead: vi.fn(),
  insertNotification: vi.fn(),
  purgeOldNotificationsBatch: vi.fn(),
  upsertPromoNotifications: vi.fn(),
}));
vi.mock('../src/repositories/notification.repository.js', () => repository);

import {
  createBookingCancelledNotification,
  createBookingRescheduledNotification,
  createOrderStatusNotification,
  createPaymentAcceptedNotification,
  createPaymentExpiredNotification,
} from '../src/services/notification.service.js';

const db = {} as never;

beforeEach(() => {
  repository.insertNotification.mockReset().mockResolvedValue(55);
  repository.findRefundDeadlineForNotification.mockReset().mockResolvedValue(null);
});

describe('event notifikasi tambahan', () => {
  it('includes the refund deadline for cancellation and omits it for completion', async () => {
    repository.findRefundDeadlineForNotification.mockResolvedValue(new Date(Date.now() + 3600000));
    const completed = await createOrderStatusNotification(db, 7, 9, 'CG-000009', 'completed');
    expect(completed.message).not.toContain('refund');
    expect(repository.findRefundDeadlineForNotification).not.toHaveBeenCalled();
    const event = await createOrderStatusNotification(db, 7, 9, 'CG-000009', 'cancelled');
    expect(repository.findRefundDeadlineForNotification).toHaveBeenCalledWith(db, 7, 9);
    expect(event.message).toContain('Jika perlu refund, ajukan lewat Detail Pesanan');
    expect(event.message).toContain('WIB');
    expect(repository.insertNotification).toHaveBeenCalledWith(db, expect.objectContaining({ message: event.message }));
  });

  it('includes an open deadline on late payment confirmation and suppresses an expired one', async () => {
    repository.findRefundDeadlineForNotification.mockResolvedValue(new Date(Date.now() + 3600000));
    const paid = await createPaymentAcceptedNotification(db, 7, 9, 'CG-000009', true);
    expect(paid.message).toContain('Jika perlu refund');
    repository.findRefundDeadlineForNotification.mockResolvedValue(new Date(Date.now() - 3600000));
    const cancelled = await createBookingCancelledNotification(db, 7, 9, 'CG-000009');
    expect(cancelled.message).not.toContain('refund');
  });
  it('pembatalan memakai tipe order dan pesan kode booking', async () => {
    const event = await createBookingCancelledNotification(db, 7, 9, 'CG-000009');
    expect(event).toMatchObject({
      notificationId: '55',
      userId: 7,
      bookingId: 9,
      type: 'order',
      title: 'Pesanan dibatalkan',
      message: 'Pesanan CG-000009 telah dibatalkan.',
    });
    expect(repository.insertNotification).toHaveBeenCalledTimes(1);
  });

  it('reschedule menyebut jadwal lama dan baru', async () => {
    const event = await createBookingRescheduledNotification(
      db, 7, 9, 'CG-000009', '2026-11-24 09:00', '2026-11-25 11:00',
    );
    expect(event.type).toBe('order');
    expect(event.title).toBe('Jadwal pesanan diubah');
    expect(event.message).toContain('2026-11-24 09:00');
    expect(event.message).toContain('2026-11-25 11:00');
  });

  it('pembayaran kedaluwarsa memakai tipe payment', async () => {
    const event = await createPaymentExpiredNotification(db, 7, 9, 'CG-000009');
    expect(event.type).toBe('payment');
    expect(event.title).toBe('Pembayaran kedaluwarsa');
    expect(event.message).toContain('CG-000009');
  });

  it('insert tetap satu kali per event', async () => {
    await createBookingCancelledNotification(db, 7, 9, 'CG-000009');
    expect(repository.insertNotification).toHaveBeenCalledTimes(1);
  });
});

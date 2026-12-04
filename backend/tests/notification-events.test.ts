import { beforeEach, describe, expect, it, vi } from 'vitest';

const repository = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  countUnreadNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  insertNotification: vi.fn(),
  purgeOldNotificationsBatch: vi.fn(),
  upsertPromoNotifications: vi.fn(),
}));
vi.mock('../src/repositories/notification.repository.js', () => repository);

import {
  createBookingCancelledNotification,
  createBookingRescheduledNotification,
  createPaymentExpiredNotification,
} from '../src/services/notification.service.js';

const db = {} as never;

beforeEach(() => {
  repository.insertNotification.mockReset().mockResolvedValue(55);
});

describe('event notifikasi tambahan', () => {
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

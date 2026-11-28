import { beforeEach, describe, expect, it, vi } from 'vitest';

const notificationRepository = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  countUnreadByCategory: vi.fn(),
  markNotificationRead: vi.fn(),
}));
vi.mock('../src/repositories/notification.repository.js', () => notificationRepository);

import { getCustomerInbox, readCustomerNotification } from '../src/services/notification.service.js';

beforeEach(() => {
  notificationRepository.listNotifications.mockReset();
  notificationRepository.countUnreadByCategory.mockReset();
  notificationRepository.markNotificationRead.mockReset();
});

describe('getCustomerInbox', () => {
  it('mengembalikan items dan unreadCount untuk user yang benar', async () => {
    const items = [{ id: '1', type: 'order', title: 'x', message: 'y', isRead: false, createdAt: '2026-01-01T00:00:00.000Z', bookingId: null }];
    notificationRepository.listNotifications.mockResolvedValue(items);
    notificationRepository.countUnreadByCategory.mockResolvedValue({ orders: 1, promo: 1 });

    const result = await getCustomerInbox(7);

    expect(result).toEqual({ items, unreadCount: 2, unreadByCategory: { orders: 1, promo: 1 } });
    expect(notificationRepository.listNotifications).toHaveBeenCalledWith(7);
    expect(notificationRepository.countUnreadByCategory).toHaveBeenCalledWith(7);
  });

  it('tidak hitung unread jika list gagal', async () => {
    notificationRepository.listNotifications.mockRejectedValue(new Error('db down'));

    await expect(getCustomerInbox(7)).rejects.toThrow('db down');
    expect(notificationRepository.countUnreadByCategory).not.toHaveBeenCalled();
  });
});

describe('readCustomerNotification', () => {
  it.each([0, -1, 1.5, NaN, Infinity])('400 VALIDATION_ERROR untuk id %p, repository tidak dipanggil', async (id) => {
    await expect(readCustomerNotification(7, id)).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'ID notifikasi tidak valid',
    });
    expect(notificationRepository.markNotificationRead).not.toHaveBeenCalled();
  });

  it('404 jika notifikasi bukan milik user / tidak ditemukan', async () => {
    notificationRepository.markNotificationRead.mockResolvedValue(false);

    await expect(readCustomerNotification(7, 99)).rejects.toMatchObject({
      statusCode: 404,
      message: 'Notifikasi tidak ditemukan.',
    });
    expect(notificationRepository.markNotificationRead).toHaveBeenCalledWith(7, 99);
  });

  it('berhasil tandai dibaca untuk pemilik', async () => {
    notificationRepository.markNotificationRead.mockResolvedValue(true);

    await expect(readCustomerNotification(7, 3)).resolves.toBeUndefined();
    expect(notificationRepository.markNotificationRead).toHaveBeenCalledWith(7, 3);
  });
});

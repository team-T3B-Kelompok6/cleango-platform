import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/modules/auth/user.model.js', async (original) => ({
  ...(await original<typeof import('../src/modules/auth/user.model.js')>()),
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));

const notificationService = vi.hoisted(() => ({
  getCustomerInbox: vi.fn(),
  readCustomerNotification: vi.fn(),
  readAllCustomerNotifications: vi.fn(),
}));
vi.mock('../src/services/notification.service.js', () => notificationService);

import { AppError } from '../src/lib/AppError.js';
import { createApp } from '../src/app.js';
import { createAccessToken } from '../src/lib/jwt.js';

const app = createApp();
const customerToken = createAccessToken({ id: 10, email: 'c@e.com', role: 'customer' } as never);
const adminToken = createAccessToken({ id: 1, email: 'a@e.com', role: 'admin' } as never);

const inboxItem = {
  id: '1',
  type: 'order',
  title: 'Pesanan Dikonfirmasi',
  message: 'Pesanan dibuat.',
  isRead: false,
  createdAt: '2026-10-20T00:00:00.000Z',
  bookingId: '9',
};

beforeEach(() => {
  notificationService.getCustomerInbox.mockReset();
  notificationService.readCustomerNotification.mockReset();
  notificationService.readAllCustomerNotifications.mockReset();
  notificationService.readAllCustomerNotifications.mockResolvedValue(3);
  notificationService.getCustomerInbox.mockResolvedValue({
    items: [inboxItem],
    unreadCount: 1,
    unreadByCategory: { orders: 1, promo: 0 },
  });
  notificationService.readCustomerNotification.mockResolvedValue(undefined);
});

describe('GET /api/customer/notifications', () => {
  it('requires auth (401)', async () => {
    const response = await request(app).get('/api/customer/notifications');
    expect(response.status).toBe(401);
  });

  it('rejects admin (403)', async () => {
    const response = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(response.status).toBe(403);
  });

  it('returns unread total and categories without adding fields to inbox items', async () => {
    const response = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({ data: [inboxItem], meta: { unread: 1, unreadByCategory: { orders: 1, promo: 0 } } });
    expect(Object.keys(response.body).sort()).toEqual(['data', 'meta']);
    expect(notificationService.getCustomerInbox).toHaveBeenCalledWith(10);
  });

  it('forwards generic error as { message } only, no detail leak', async () => {
    notificationService.getCustomerInbox.mockRejectedValue(new Error('db down'));
    const response = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(500);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({ message: 'Terjadi kesalahan pada server' });
    expect(JSON.stringify(response.body)).not.toContain('db down');
  });
});

describe('PATCH /api/customer/notifications/:id/read', () => {
  it('requires auth (401)', async () => {
    const response = await request(app).patch('/api/customer/notifications/1/read');
    expect(response.status).toBe(401);
    expect(notificationService.readCustomerNotification).not.toHaveBeenCalled();
  });

  it('rejects admin (403)', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/1/read')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(response.status).toBe(403);
    expect(notificationService.readCustomerNotification).not.toHaveBeenCalled();
  });

  it('marks a notification read with exact message-only body', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/1/read')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({ message: 'Notifikasi ditandai sudah dibaca.' });
    expect(Object.keys(response.body)).toEqual(['message']);
    expect(notificationService.readCustomerNotification).toHaveBeenCalledWith(10, 1);
  });

  it('404 AppError with code APP_ERROR when not found', async () => {
    notificationService.readCustomerNotification.mockRejectedValue(
      new AppError(404, 'Notifikasi tidak ditemukan.'),
    );
    const response = await request(app)
      .patch('/api/customer/notifications/99/read')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      message: 'Notifikasi tidak ditemukan.',
      code: 'APP_ERROR',
    });
  });

  it('400 invalid id with code VALIDATION_ERROR', async () => {
    notificationService.readCustomerNotification.mockRejectedValue(
      new AppError(400, 'ID notifikasi tidak valid', 'VALIDATION_ERROR'),
    );
    const response = await request(app)
      .patch('/api/customer/notifications/bukan-id/read')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      message: 'ID notifikasi tidak valid',
      code: 'VALIDATION_ERROR',
    });
    expect(notificationService.readCustomerNotification).toHaveBeenCalledWith(10, NaN);
  });
});

describe('PATCH /api/customer/notifications/read-all', () => {
  it('menandai semua notifikasi pelanggan dan mengembalikan jumlah', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/read-all')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { updated: 3 } });
    expect(notificationService.readAllCustomerNotifications).toHaveBeenCalledWith(10);
  });

  it('menolak admin (403) tanpa menyentuh service', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/read-all')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(403);
    expect(notificationService.readAllCustomerNotifications).not.toHaveBeenCalled();
  });
});

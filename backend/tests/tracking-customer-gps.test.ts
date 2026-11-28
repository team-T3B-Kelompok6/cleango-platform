import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { Express } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const find = vi.hoisted(() => vi.fn());

vi.mock('../src/modules/auth/user.model.js', async (original) => ({
  ...(await original<typeof import('../src/modules/auth/user.model.js')>()),
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));
vi.mock(
  '../src/modules/cleaner-task/cleaner-task.model.js',
  async (original) => ({
    ...(await original<
      typeof import('../src/modules/cleaner-task/cleaner-task.model.js')
    >()),
    findCustomerTask: find,
  }),
);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NOW = Date.parse('2026-11-23T02:00:00Z');
const DESTINATION = { latitude: -7.94, longitude: 112.62 };
describe('customer device GPS tracking', () => {
  let app: Express;
  const row = {
    bookingId: 9,
    customerId: 10,
    departedAt: new Date(NOW - 30_000),
    arrivedAt: null,
    startedAt: null,
    completedAt: null,
    orderStatus: 'en_route',
    linkStatus: 'active',
    linkExpiresAt: new Date(NOW + 86_400_000),
    latitude: null,
    longitude: null,
    locationUpdatedAt: null,
    destinationLatitude: DESTINATION.latitude,
    destinationLongitude: DESTINATION.longitude,
  };
  const token = () =>
    jwt.sign(
      { id: 10, email: 'sim@example.test', role: 'customer' },
      process.env.JWT_SECRET ?? 'cleango-development-only',
    );

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('CLEANGO_TRAVEL_SIMULATION_ENABLED', 'true');
    vi.stubEnv('JWT_SECRET', 'cleango-development-only');
    find.mockReset().mockResolvedValue(row);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const { createApp } = await import('../src/app.js');
    app = createApp();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('waits for device GPS in development even with the old demo flag', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set('Authorization', `Bearer ${token()}`);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      routeStatus: 'waiting', cleaner: null, path: [], etaSeconds: null,
    });
    expect(response.body.data).not.toHaveProperty('travelSimulation');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('production default tidak menyertakan simulasi dan tetap memakai GPS', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'production-test-secret');
    vi.stubEnv(
      'PASSWORD_RESET_WEB_URL',
      'https://app.example.test/reset-password',
    );
    find.mockReset().mockResolvedValue({
      ...row,
      latitude: -7.97,
      longitude: 112.61,
      locationUpdatedAt: NOW - 10_000,
      departedAt: new Date(NOW - 30_000),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          code: 'Ok',
          routes: [
            {
              distance: 1200,
              duration: 121,
              geometry: {
                coordinates: [
                  [112.61, -7.97],
                  [112.62, -7.94],
                ],
              },
            },
          ],
        }),
      ),
    );
    const { createApp } = await import('../src/app.js');
    app = createApp();
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set(
        'Authorization',
        `Bearer ${jwt.sign(
          { id: 10, email: 'sim@example.test', role: 'customer' },
          'production-test-secret',
        )}`,
      );
    expect(response.status).toBe(200);
    expect(response.body.data.travelSimulation).toBeUndefined();
    expect(response.body.data.cleaner).toEqual({
      latitude: -7.97,
      longitude: 112.61,
    });
    expect(response.body.data.source).toBe('osrm');
  });

  it('404 untuk pesanan di luar sesi pemilik dan tidak memanggil OSRM', async () => {
    find.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set('Authorization', `Bearer ${token()}`);
    expect(response.status).toBe(404);
    expect(response.body.data).toBeUndefined();
    expect(find).toHaveBeenCalledWith(10, 9);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menolak tautan pelacakan yang sudah kedaluwarsa', async () => {
    find.mockResolvedValue({ ...row, linkExpiresAt: new Date(NOW - 1_000) });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set('Authorization', `Bearer ${token()}`);
    expect(response.status).toBe(409);
    expect(response.body.data).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menghentikan pelacakan pada pesanan cancelled', async () => {
    find.mockResolvedValue({ ...row, orderStatus: 'cancelled' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set('Authorization', `Bearer ${token()}`);
    expect(response.status).toBe(409);
    expect(response.body.data).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('production menampilkan metadata tiba tanpa rute ETA atau simulasi', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'production-test-secret');
    vi.stubEnv(
      'PASSWORD_RESET_WEB_URL',
      'https://app.example.test/reset-password',
    );
    find.mockReset().mockResolvedValue({
      ...row,
      departedAt: new Date(NOW - 30_000),
      arrivedAt: new Date(NOW - 1_000),
      startedAt: NOW - 1_000,
      orderStatus: 'in_progress',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { createApp } = await import('../src/app.js');
    app = createApp();
    const response = await request(app)
      .get('/api/customer/bookings/9/tracking')
      .set(
        'Authorization',
        `Bearer ${jwt.sign(
          { id: 10, email: 'sim@example.test', role: 'customer' },
          'production-test-secret',
        )}`,
      );
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      routeStatus: 'arrived',
      cleaner: null,
      path: [],
      etaSeconds: null,
      etaMinutes: null,
      source: null,
    });
    expect(response.body.data.travelSimulation).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

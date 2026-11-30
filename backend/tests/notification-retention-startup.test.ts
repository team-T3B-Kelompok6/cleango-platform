import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

const hoisted = vi.hoisted(() => ({
  purge: vi.fn(),
  getEnv: vi.fn(),
  createApp: vi.fn(),
  listen: vi.fn(),
  callback: null as ((err?: Error) => void) | null,
  server: null as EventEmitter | null,
}));

vi.mock('../src/modules/notifications/notification.model.js', () => ({
  purgeOldNotifications: hoisted.purge,
}));
vi.mock('../src/config/env.js', () => ({
  getEnv: hoisted.getEnv,
}));
vi.mock('../src/modules/cleaner-task/cleaner-auto-assignment.js', () => ({
  startAutoAssignment: () => () => {},
}));
vi.mock('../src/modules/notifications/promo-notification-scheduler.js', () => ({
  startPromoNotificationScheduler: () => () => {},
}));
vi.mock('../src/app.js', () => ({
  createApp: hoisted.createApp,
}));

import { purgeOldNotifications } from '../src/modules/notifications/notification.model.js';

const PORT = 3101;

const ORIGINAL_FLAG = process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;
const ORIGINAL_EXIT_CODE = process.exitCode;

beforeEach(() => {
  hoisted.purge.mockReset();
  hoisted.getEnv.mockReset();
  hoisted.createApp.mockReset();
  hoisted.listen.mockReset();
  hoisted.callback = null;
  hoisted.server = new EventEmitter();

  hoisted.getEnv.mockReturnValue({ PORT });
  hoisted.createApp.mockReturnValue({ listen: hoisted.listen });
  hoisted.listen.mockImplementation((_port: number, cb?: (err?: Error) => void) => {
    hoisted.callback = cb ?? null;
    return hoisted.server;
  });

  delete process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;
  vi.useFakeTimers();
  vi.resetModules();
});

afterEach(() => {
  hoisted.listen.mockReset();
  vi.clearAllTimers();
  vi.useRealTimers();
  if (ORIGINAL_FLAG === undefined) {
    delete process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;
  } else {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = ORIGINAL_FLAG;
  }
  process.exitCode = ORIGINAL_EXIT_CODE;
});

describe('server.ts startup retention', () => {
  it('flag CLEANGO_NOTIFICATION_RETENTION_ENABLED hilang: purge tidak dipanggil saat startup', async () => {
    await import('../server.ts');

    expect(hoisted.getEnv).toHaveBeenCalledTimes(1);
    expect(hoisted.createApp).toHaveBeenCalledTimes(1);
    expect(hoisted.listen).toHaveBeenCalledWith(PORT, expect.any(Function));

    if (typeof hoisted.callback === 'function') {
      hoisted.callback();
    }
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.purge).not.toHaveBeenCalled();
  });

  it('flag true: purge dipanggil sekali saat listen callback dijalankan', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    hoisted.purge.mockResolvedValue(0);

    await import('../server.ts');

    if (typeof hoisted.callback === 'function') {
      hoisted.callback();
    }
    await Promise.resolve();

    expect(hoisted.purge).toHaveBeenCalledTimes(1);
  });

  it('close membersihkan state dan mencegah purge baru', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    hoisted.purge.mockResolvedValue(0);

    await import('../server.ts');
    if (typeof hoisted.callback === 'function') {
      hoisted.callback();
    }
    await Promise.resolve();

    hoisted.server?.emit('close');
    await Promise.resolve();

    expect(hoisted.purge).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(hoisted.purge).toHaveBeenCalledTimes(1);
  });

  it('listen error dengan flag true: exitCode 1, purge tidak dipanggil, tidak ada timer', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    hoisted.purge.mockResolvedValue(0);

    await import('../server.ts');
    if (typeof hoisted.callback === 'function') {
      hoisted.callback(new Error('port already in use'));
    }
    await Promise.resolve();

    expect(process.exitCode).toBe(1);
    expect(hoisted.purge).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

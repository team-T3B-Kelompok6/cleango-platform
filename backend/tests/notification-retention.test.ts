import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const purgeMock = vi.hoisted(() => vi.fn());

vi.mock('../src/modules/notifications/notification.model.js', () => ({
  purgeOldNotifications: purgeMock,
}));

import { startRetention, stopRetention } from '../src/modules/notifications/notification-retention.js';

const INTERVAL_MS = 24 * 60 * 60 * 1000; // 86400000

const ORIGINAL_FLAG = process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;

beforeEach(() => {
  purgeMock.mockReset();
  vi.useFakeTimers();
  delete process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;
});

afterEach(() => {
  stopRetention();
  vi.clearAllTimers();
  vi.useRealTimers();
  if (ORIGINAL_FLAG === undefined) {
    delete process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED;
  } else {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = ORIGINAL_FLAG;
  }
});

describe('notification-retention', () => {
  it('flag hilang: tidak ada purge dan tidak ada timer', async () => {
    startRetention();
    expect(purgeMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(purgeMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['false', 'TRUE', '1', ''])('flag "%s" bukan "true" persis: tidak ada purge dan tidak ada timer', async (value) => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = value;
    startRetention();
    expect(purgeMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(purgeMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('flag true: purge segera saat startRetention', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    purgeMock.mockResolvedValue(0);
    startRetention();
    expect(purgeMock).toHaveBeenCalledTimes(1);
  });

  it('interval 24h (86400000 ms): purge diulang setelah interval', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    purgeMock.mockResolvedValue(0);
    startRetention();
    expect(purgeMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(purgeMock).toHaveBeenCalledTimes(2);
  });

  it('tidak overlap: interval saat purge sebelumnya masih pending diabaikan', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    let resolvePurge = () => {};
    purgeMock.mockReturnValue(new Promise<void>((resolve) => { resolvePurge = resolve; }));
    startRetention();
    expect(purgeMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(purgeMock).toHaveBeenCalledTimes(1);
    resolvePurge();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(purgeMock).toHaveBeenCalledTimes(2);
  });

  it('error recovery: purge gagal, interval berikutnya tetap berjalan, tidak ada unhandled rejection', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    purgeMock.mockRejectedValue(new Error('db down'));
    const rejectionHandler = vi.fn();
    process.on('unhandledRejection', rejectionHandler);
    startRetention();
    expect(purgeMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await Promise.resolve();
    expect(rejectionHandler).not.toHaveBeenCalled();
    expect(purgeMock).toHaveBeenCalledTimes(2);
    process.off('unhandledRejection', rejectionHandler);
  });

  it('stopRetention: menghapus timer dan mencegah run baru', async () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    purgeMock.mockResolvedValue(0);
    startRetention();
    stopRetention();
    expect(purgeMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2);
    expect(purgeMock).toHaveBeenCalledTimes(1);
  });

  it('stopRetention idempoten', () => {
    process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED = 'true';
    startRetention();
    expect(() => stopRetention()).not.toThrow();
    expect(() => stopRetention()).not.toThrow();
  });
});

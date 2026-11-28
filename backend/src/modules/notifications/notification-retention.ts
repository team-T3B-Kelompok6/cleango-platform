import { purgeOldNotifications } from './notification.model.js';

const INTERVAL_MS = 24 * 60 * 60 * 1000; // 86400000

let timer: NodeJS.Timeout | null = null;
let active = false;
let running = false;

async function runOnce(): Promise<void> {
  if (!active || running) {
    return;
  }
  running = true;
  try {
    await purgeOldNotifications();
  } catch (error) {
    console.error('Retensi notifikasi gagal:', error);
  } finally {
    running = false;
  }
}

export function startRetention(): void {
  if (active) {
    return;
  }
  if (process.env.CLEANGO_NOTIFICATION_RETENTION_ENABLED !== 'true') {
    return;
  }
  active = true;
  void runOnce();
  timer = setInterval(() => {
    void runOnce();
  }, INTERVAL_MS);
  if (timer.unref) {
    timer.unref();
  }
}

export function stopRetention(): void {
  active = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

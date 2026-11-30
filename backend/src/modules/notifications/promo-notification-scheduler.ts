import { database } from '../../config/database.js';
import { announceScheduledPromos } from '../../services/notification.service.js';

const INTERVAL_MS = 30_000;

export function startPromoNotificationScheduler(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await announceScheduledPromos(database);
    } catch (error) {
      console.error('Pemeriksaan jadwal promo gagal:', error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

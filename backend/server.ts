import { createApp } from './src/app.js';
import { getEnv } from './src/config/env.js';
import { recordWhatsAppOtpDiagnostic } from './src/lib/whatsapp-otp-diagnostic.js';
import { startRetention, stopRetention } from './src/modules/notifications/notification-retention.js';
import { startPromoNotificationScheduler } from './src/modules/notifications/promo-notification-scheduler.js';

import { startAutoAssignment } from './src/modules/cleaner-task/cleaner-auto-assignment.js';

let stopAutoAssignment: (() => void) | undefined;
let stopPromoNotifications: (() => void) | undefined;
const env = getEnv();
const app = createApp();

const server = app.listen(env.PORT, (err?: Error) => {
  if (err) {
    console.error('Gagal memulai CleanGo API:', err);
    stopRetention();
    process.exitCode = 1;
    return;
  }
  console.log(`CleanGo API berjalan di http://127.0.0.1:${env.PORT}`);
  void recordWhatsAppOtpDiagnostic(env, 'startup');
  startRetention();
  stopPromoNotifications = startPromoNotificationScheduler();
  stopAutoAssignment = startAutoAssignment();
});

server.on('close', () => {
  stopPromoNotifications?.();
  stopAutoAssignment?.();
  stopRetention();
});

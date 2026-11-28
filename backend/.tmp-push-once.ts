import 'dotenv/config';
import { notifyCustomerNotification } from './src/lib/firebase-push.js';
await notifyCustomerNotification({
  notificationId: '0',
  userId: 718,
  bookingId: 0,
  type: 'promo',
  title: 'Tes push CleanGo',
  message: 'Jika notifikasi ini terlihat di luar aplikasi, jalur push sudah aktif.',
  eventId: 'push-test-20261123',
});

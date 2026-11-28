import type { database } from '../config/database.js';

// Kontrak baris receipt admin. Kebijakan batch/validasi milik service.
export interface AdminNotificationReceiptRecord {
  adminId: number;
  bookingId: number;
  readAt: Date;
}

// Kontrak executor minimal untuk repository dan transport uji.
export type AdminNotificationDb = typeof database;
export type AdminNotificationExecutor = Pick<
  AdminNotificationDb,
  'select' | 'insert'
>;

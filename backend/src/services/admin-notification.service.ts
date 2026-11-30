import { database } from '../config/database.js';
import { AppError } from '../lib/AppError.js';
import { createAdminNotificationRepository } from '../repositories/admin-notification.repository.js';

const MAX_BATCH = 8;
const repository = createAdminNotificationRepository(database);

function invalidBookingIds(): AppError {
  return new AppError(400, 'ID booking tidak valid', 'INVALID_BOOKING_IDS');
}

export async function markAdminNotificationsRead(
  adminId: number,
  bookingIds: number[],
): Promise<number> {
  if (!Array.isArray(bookingIds)) throw invalidBookingIds();
  // Seluruh elemen divalidasi sebelum potong batch: elemen invalid ke-9 tetap ditolak.
  for (const id of bookingIds) {
    if (!Number.isSafeInteger(id) || id <= 0) throw invalidBookingIds();
  }
  const ids = bookingIds.slice(0, MAX_BATCH);
  if (!ids.length) return 0;
  return repository.insertReceipts(adminId, ids);
}

export async function listAdminReadReceipts(adminId: number): Promise<number[]> {
  const receipts = await repository.listReceipts(adminId);
  return receipts.map((receipt) => receipt.bookingId);
}

import { database } from '../config/database.js';
import { findLastCancellationBefore } from '../repositories/order-cancellation.repository.js';

export const ADMIN_CANCELLATION_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AdminOrderVisibilityRow {
  id: number;
  databaseStatus: string;
}

export function cancellationCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - ADMIN_CANCELLATION_WINDOW_DAYS * DAY_MS);
}

// Pesanan cancelled hanya disembunyikan bila pembatalan terakhir sudah lewat
// window 7 hari. Tanpa riwayat pembatalan, pesanan tetap tampil; jangan
// mengarang waktu dari updated_at.
export async function filterAdminOrderRows<T extends AdminOrderVisibilityRow>(
  rows: readonly T[],
  now: Date = new Date(),
): Promise<T[]> {
  const cancelledIds = [
    ...new Set(rows.filter((row) => row.databaseStatus === 'cancelled')
      .map((row) => Number(row.id))),
  ];
  if (cancelledIds.length === 0) return [...rows];
  const expired = await findLastCancellationBefore(
    database,
    cancelledIds,
    cancellationCutoff(now),
  );
  const hidden = new Set(expired.map((row) => row.bookingId));
  return rows.filter((row) => !hidden.has(Number(row.id)));
}

import { eq, sql } from 'drizzle-orm';
import { adminNotificationReceipts } from '../models/admin-notification-receipts.js';
import type {
  AdminNotificationExecutor,
  AdminNotificationReceiptRecord,
} from '../types/admin-notification.js';

export type { AdminNotificationExecutor };

export function createAdminNotificationRepository(
  executor: AdminNotificationExecutor,
) {
  return {
    // read_at default DB dipakai untuk baris baru; duplikat mempertahankan nilai lama,
    // bukan NOW() sehingga waktu baca pertama tidak di-refresh.
    async insertReceipts(adminId: number, bookingIds: number[]): Promise<number> {
      const [result] = await executor
        .insert(adminNotificationReceipts)
        .values(bookingIds.map((bookingId) => ({ adminId, bookingId })))
        .onDuplicateKeyUpdate({ set: { readAt: sql`${adminNotificationReceipts.readAt}` } });
      return Number(result.affectedRows ?? 0);
    },

    async listReceipts(adminId: number): Promise<AdminNotificationReceiptRecord[]> {
      return executor
        .select({
          adminId: adminNotificationReceipts.adminId,
          bookingId: adminNotificationReceipts.bookingId,
          readAt: adminNotificationReceipts.readAt,
        })
        .from(adminNotificationReceipts)
        .where(eq(adminNotificationReceipts.adminId, adminId));
    },
  };
}

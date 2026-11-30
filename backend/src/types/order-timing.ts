/**
 * Metadata waktu pesanan untuk pengurutan terbaru.
 * Semua nilai berupa ISO-8601 UTC atau null bila kolom DB kosong.
 */
export interface OrderTiming {
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  activityAt: string | null;
}

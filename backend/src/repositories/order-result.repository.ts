import { and, asc, eq } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleanerTaskPhotos } from '../models/cleaner-task-photos.js';
import { cleanerTaskStages } from '../models/cleaner-task-stages.js';
import { cleaners } from '../models/cleaners.js';

export type OrderResultExecutor = typeof database;

export type WorkResultMimeType = 'image/png' | 'image/jpeg';

export interface AssignmentReportRow {
  assignmentId: number | string;
  staffName: string | null;
  summary: string | null;
  completedAt: Date | string | null;
  photoId: string | null;
  photoType: string | null;
}

export interface StoredPhoto {
  storagePath: string;
  mimeType: WorkResultMimeType;
}

export interface OrderResultRepository {
  bookingExists(orderId: number): Promise<boolean>;
  listAssignmentReports(orderId: number): Promise<AssignmentReportRow[]>;
  findPhoto(orderId: number, photoId: string): Promise<StoredPhoto | null>;
}

const PHOTO_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg']);

export function isWorkResultMimeType(
  value: string,
): value is WorkResultMimeType {
  return PHOTO_TYPES.has(value);
}

// Hanya kolom pelaporan yang diproyeksikan. Token tautan, expiry, dan
// storage_path tidak pernah keluar dari repository.
export function createOrderResultRepository(
  executor: OrderResultExecutor,
): OrderResultRepository {
  return {
    async bookingExists(orderId) {
      const rows = await executor
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.id, orderId))
        .limit(1);
      return rows.length > 0;
    },

    async listAssignmentReports(orderId) {
      return executor
        .select({
          assignmentId: cleanerAssignments.id,
          staffName: cleaners.name,
          summary: cleanerTaskStages.summary,
          completedAt: cleanerTaskStages.completedAt,
          photoId: cleanerTaskPhotos.id,
          photoType: cleanerTaskPhotos.mimeType,
        })
        .from(cleanerAssignments)
        .innerJoin(cleaners, eq(cleaners.id, cleanerAssignments.cleanerId))
        .leftJoin(
          cleanerTaskStages,
          eq(cleanerTaskStages.assignmentId, cleanerAssignments.id),
        )
        .leftJoin(
          cleanerTaskPhotos,
          eq(cleanerTaskPhotos.assignmentId, cleanerAssignments.id),
        )
        .where(eq(cleanerAssignments.bookingId, orderId))
        .orderBy(asc(cleanerAssignments.id), asc(cleanerTaskPhotos.createdAt));
    },

    async findPhoto(orderId, photoId) {
      const rows = await executor
        .select({
          storagePath: cleanerTaskPhotos.storagePath,
          mimeType: cleanerTaskPhotos.mimeType,
        })
        .from(cleanerTaskPhotos)
        .innerJoin(
          cleanerAssignments,
          eq(cleanerAssignments.id, cleanerTaskPhotos.assignmentId),
        )
        .where(
          and(
            eq(cleanerTaskPhotos.id, photoId),
            eq(cleanerAssignments.bookingId, orderId),
          ),
        )
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return { storagePath: row.storagePath, mimeType: row.mimeType };
    },
  };
}

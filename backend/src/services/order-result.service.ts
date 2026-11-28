import { AppError } from '../lib/AppError.js';
import { database } from '../config/database.js';
import {
  createOrderResultRepository,
  isWorkResultMimeType,
} from '../repositories/order-result.repository.js';
import type {
  AssignmentReportRow,
  OrderResultRepository,
  StoredPhoto,
  WorkResultMimeType,
} from '../repositories/order-result.repository.js';

export interface PublicPhotoRef {
  id: string;
  type: WorkResultMimeType;
}

export interface PublicWorkItem {
  assignmentId: number;
  staffName: string;
  summary: string | null;
  completedAt: string | null;
  photos: PublicPhotoRef[];
}

export interface PublicWorkResult {
  items: PublicWorkItem[];
}

// mysql2 mengembalikan datetime sebagai Date (timezone Z) atau string;
// keduanya dipetakan ke ISO UTC agar konsumen mendapatkan kontrak yang sama.
function toIsoUtc(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toPublicWorkResult(rows: AssignmentReportRow[]): PublicWorkResult {
  const items = new Map<number, PublicWorkItem>();

  for (const row of rows) {
    const assignmentId = Number(row.assignmentId);
    if (!Number.isInteger(assignmentId)) continue;

    let item = items.get(assignmentId);
    if (!item) {
      item = {
        assignmentId,
        staffName: row.staffName ?? '',
        summary: row.summary ?? null,
        completedAt: toIsoUtc(row.completedAt),
        photos: [],
      };
      items.set(assignmentId, item);
    }

    if (
      row.photoId !== null &&
      row.photoType !== null &&
      isWorkResultMimeType(row.photoType)
    ) {
      item.photos.push({ id: String(row.photoId), type: row.photoType });
    }
  }

  return { items: [...items.values()] };
}

export function createOrderResultService(repository: OrderResultRepository) {
  return {
    async getWorkResult(orderId: number): Promise<PublicWorkResult> {
      if (!(await repository.bookingExists(orderId))) {
        throw new AppError(404, 'Pesanan tidak ditemukan.');
      }
      return toPublicWorkResult(
        await repository.listAssignmentReports(orderId),
      );
    },

    // Relasi foto dibatasi orderId + photoId di repository, sehingga foto
    // pesanan lain maupun tautan petugas kedaluwarsa/revoked tidak berpengaruh.
    async getPhoto(orderId: number, photoId: string): Promise<StoredPhoto> {
      const photo = await repository.findPhoto(orderId, photoId);
      if (!photo) throw new AppError(404, 'Foto tidak ditemukan.');
      return photo;
    },
  };
}

export const orderResultService = createOrderResultService(
  createOrderResultRepository(database),
);

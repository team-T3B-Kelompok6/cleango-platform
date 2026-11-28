import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import {
  createReviewRepository,
  type BookingReviewState,
  type ReviewExecutor,
} from '../repositories/review.repository.js';
import type {
  BookingReview,
  ReviewCreateResult,
  ReviewFailure,
  ReviewInput,
  ReviewPhotoAddResult,
  ReviewPhotoDeleteResult,
  ReviewUpdateResult,
} from '../types/review.js';

// Buat ulasan: 7 hari sejak booking selesai.
export const REVIEW_WINDOW_DAYS = 7;
// Edit teks/foto: 24 jam sejak ulasan dibuat, bukan sejak booking selesai.
export const REVIEW_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_REVIEW_PHOTOS = 3;

// Helper jendela canonical; write legacy memakai ini, bukan salinan sendiri.
function usableAnchor(value: Date | null): value is Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return false;
  // Tanggal di masa depan tidak boleh membuka akses create/edit.
  return value.getTime() <= Date.now();
}

export function withinWindow(completedAt: Date | null): boolean {
  if (!usableAnchor(completedAt)) return false;
  return Date.now() <= completedAt.getTime() + REVIEW_WINDOW_DAYS * 86_400_000;
}

export function withinEditWindow(createdAt: Date | null): boolean {
  if (!usableAnchor(createdAt)) return false;
  return Date.now() <= createdAt.getTime() + REVIEW_EDIT_WINDOW_MS;
}

type ReviewTx = Parameters<Parameters<typeof database.transaction>[0]>[0];

// TX dibungkus repository; semua write ulasan lewat scope ini.
function transactionScope(tx: ReviewTx) {
  const executor: ReviewExecutor = {
    select: tx.select.bind(tx),
    insert: tx.insert.bind(tx),
    update: tx.update.bind(tx),
    delete: tx.delete.bind(tx),
  };
  return createReviewRepository(executor);
}

const unitOfWork = createDrizzleUnitOfWork(database, transactionScope);
const readRepository = createReviewRepository(database);

function guard(
  state: BookingReviewState,
  requireExisting: boolean,
): ReviewFailure | 'MISSING' | null {
  if (state.status !== 'completed') return 'NOT_COMPLETED';
  if (requireExisting && state.reviewId === null) return 'MISSING';
  // Create: jendela 7 hari dari completedAt. Edit: jendela 24 jam dari createdAt.
  const inWindow = requireExisting
    ? withinEditWindow(state.createdAt)
    : withinWindow(state.completedAt);
  if (!inWindow) return 'WINDOW_CLOSED';
  if (!requireExisting && state.reviewId !== null) return 'DUPLICATE';
  return null;
}

// mysql2 menandai duplikat lewat ER_DUP_ENTRY; Drizzle membungkusnya di cause.
function isDuplicateEntry(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'ER_DUP_ENTRY') return true;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) return false;
  return (cause as { code?: unknown }).code === 'ER_DUP_ENTRY';
}

type ReviewWriteResult =
  | ReviewCreateResult
  | ReviewUpdateResult
  | ReviewPhotoAddResult
  | ReviewPhotoDeleteResult;

// Penolakan guard tetap membatalkan transaksi seperti legacy; result dibawa error bertipe.
class ReviewRollback<T> extends Error {
  constructor(readonly result: T) {
    super('review write dibatalkan');
    this.name = 'ReviewRollback';
  }
}

function rollback<T>(result: T): never {
  throw new ReviewRollback(result);
}

function isReviewRollback<T>(error: unknown): error is ReviewRollback<T> {
  return error instanceof ReviewRollback;
}

export async function findBookingReview(
  customerId: number,
  bookingId: number,
): Promise<BookingReview | null> {
  const record = await readRepository.findBookingReview(customerId, bookingId);
  if (!record) return null;
  return {
    id: record.id,
    rating: record.rating,
    comment: record.comment,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
    editable: withinEditWindow(record.createdAt),
    photos: record.photos,
  };
}

export async function createBookingReview(
  customerId: number,
  bookingId: number,
  input: ReviewInput,
): Promise<ReviewCreateResult> {
  try {
    return await unitOfWork.run(async (repository) => {
      const state = await repository.loadBookingStateForUpdate(customerId, bookingId);
      if (!state) rollback({ ok: false, reason: 'NOT_FOUND' });
      const issue = guard(state, false);
      if (issue) {
        rollback({ ok: false, reason: issue === 'MISSING' ? 'NOT_FOUND' : issue });
      }
      const id = await repository.insertReview(
        bookingId,
        customerId,
        state.serviceId,
        input.rating,
        input.comment,
      );
      return { ok: true, id };
    });
  } catch (error) {
    if (isReviewRollback<ReviewCreateResult>(error)) return error.result;
    if (isDuplicateEntry(error)) return { ok: false, reason: 'DUPLICATE' };
    throw error;
  }
}

export async function updateBookingReview(
  customerId: number,
  bookingId: number,
  input: ReviewInput,
): Promise<ReviewUpdateResult> {
  try {
    return await unitOfWork.run(async (repository) => {
      const state = await repository.loadBookingStateForUpdate(customerId, bookingId);
      if (!state) rollback({ ok: false, reason: 'NOT_FOUND' });
      const issue = guard(state, true);
      if (issue) rollback({ ok: false, reason: issue });
      await repository.updateReview(
        Number(state.reviewId),
        input.rating,
        input.comment,
      );
      return { ok: true };
    });
  } catch (error) {
    if (isReviewRollback<ReviewUpdateResult>(error)) return error.result;
    throw error;
  }
}

export async function addBookingReviewPhoto(
  customerId: number,
  bookingId: number,
  photoUrl: string,
): Promise<ReviewPhotoAddResult> {
  try {
    return await unitOfWork.run(async (repository) => {
      const state = await repository.loadBookingStateForUpdate(customerId, bookingId);
      if (!state) rollback({ ok: false, reason: 'NOT_FOUND' });
      const issue = guard(state, true);
      if (issue) rollback({ ok: false, reason: issue });
      const reviewId = Number(state.reviewId);
      const total = await repository.countPhotos(reviewId);
      if (total >= MAX_REVIEW_PHOTOS) {
        rollback({ ok: false, reason: 'LIMIT_REACHED' });
      }
      const id = await repository.insertPhoto(reviewId, photoUrl, total);
      return {
        ok: true,
        photo: { id: String(id), url: photoUrl, sortOrder: total },
      };
    });
  } catch (error) {
    if (isReviewRollback<ReviewPhotoAddResult>(error)) return error.result;
    throw error;
  }
}

export async function deleteBookingReviewPhoto(
  customerId: number,
  bookingId: number,
  photoId: number,
): Promise<ReviewPhotoDeleteResult> {
  try {
    return await unitOfWork.run(async (repository) => {
      const state = await repository.loadBookingStateForUpdate(customerId, bookingId);
      if (!state) rollback({ ok: false, reason: 'NOT_FOUND' });
      const issue = guard(state, true);
      if (issue) rollback({ ok: false, reason: issue });
      const photo = await repository.findPhoto(Number(state.reviewId), photoId);
      if (!photo) rollback({ ok: false, reason: 'PHOTO_MISSING' });
      await repository.deletePhoto(photoId);
      return { ok: true, url: photo.url };
    });
  } catch (error) {
    if (isReviewRollback<ReviewPhotoDeleteResult>(error)) return error.result;
    throw error;
  }
}

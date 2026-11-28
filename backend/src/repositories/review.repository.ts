import { and, asc, count, eq } from 'drizzle-orm';
import { databaseInstant } from '../db/database-instant.js';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { reviewPhotos } from '../models/review-photos.js';
import { reviews } from '../models/reviews.js';
import type { BookingReviewPhoto } from '../types/review.js';

type ReviewDb = typeof database;
export type ReviewExecutor = Pick<ReviewDb, 'select' | 'insert' | 'update' | 'delete'>;

// Repository mengembalikan data mentah; aturan jendela waktu diputuskan service.
export interface BookingReviewRecord {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  photos: BookingReviewPhoto[];
}

// Data pendukung keputusan bisnis: service menghitung status, jendela, duplikasi.
export interface BookingReviewState {
  bookingId: number;
  serviceId: number;
  status: string;
  completedAt: Date | null;
  reviewId: number | null;
  rating: number | null;
  comment: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

type BookingReviewRow = {
  bookingId: number;
  status: string;
  completedAt: Date | null;
  reviewId: number;
  rating: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type BookingReviewStateRow = {
  bookingId: number;
  serviceId: number;
  status: string;
  completedAt: Date | null;
  reviewId: number | null;
  rating: number | null;
  comment: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

async function listReviewPhotos(
  executor: ReviewExecutor,
  reviewId: number,
): Promise<BookingReviewPhoto[]> {
  const rows = await executor
    .select({
      id: reviewPhotos.id,
      photoUrl: reviewPhotos.photoUrl,
      sortOrder: reviewPhotos.sortOrder,
    })
    .from(reviewPhotos)
    .where(eq(reviewPhotos.reviewId, reviewId))
    .orderBy(asc(reviewPhotos.sortOrder), asc(reviewPhotos.id));
  return rows.map((row) => ({
    id: String(row.id),
    url: row.photoUrl,
    sortOrder: Number(row.sortOrder),
  }));
}

export function createReviewRepository(executor: ReviewExecutor) {
  return {
    async findBookingReview(
      customerId: number,
      bookingId: number,
    ): Promise<BookingReviewRecord | null> {
      const rows = await executor
        .select({
          bookingId: bookings.id,
          status: bookings.status,
          completedAt: databaseInstant(bookings.completedAt),
          reviewId: reviews.id,
          rating: reviews.rating,
          comment: reviews.comment,
          createdAt: databaseInstant(reviews.createdAt),
          updatedAt: databaseInstant(reviews.updatedAt),
        })
        .from(bookings)
        .innerJoin(reviews, eq(reviews.bookingId, bookings.id))
        .where(
          and(
            eq(bookings.id, bookingId),
            eq(bookings.customerId, customerId),
            eq(bookings.status, 'completed'),
          ),
        )
        .limit(1);
      const row = rows[0] as BookingReviewRow | undefined;
      if (!row) return null;
      const reviewId = Number(row.reviewId);
      return {
        id: String(reviewId),
        rating: Number(row.rating ?? 0),
        comment: row.comment,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        completedAt: row.completedAt,
        photos: await listReviewPhotos(executor, reviewId),
      };
    },

    // Kunci baris booking + ulasan seperti SELECT ... FOR UPDATE lama.
    async loadBookingStateForUpdate(
      customerId: number,
      bookingId: number,
    ): Promise<BookingReviewState | null> {
      const rows = await executor
        .select({
          bookingId: bookings.id,
          serviceId: bookings.serviceId,
          status: bookings.status,
          completedAt: databaseInstant(bookings.completedAt),
          reviewId: reviews.id,
          rating: reviews.rating,
          comment: reviews.comment,
          createdAt: databaseInstant(reviews.createdAt),
          updatedAt: databaseInstant(reviews.updatedAt),
        })
        .from(bookings)
        .leftJoin(reviews, eq(reviews.bookingId, bookings.id))
        .where(
          and(eq(bookings.id, bookingId), eq(bookings.customerId, customerId)),
        )
        .for('update')
        .limit(1);
      const row = rows[0] as BookingReviewStateRow | undefined;
      if (!row) return null;
      return {
        bookingId: Number(row.bookingId),
        serviceId: Number(row.serviceId),
        status: row.status,
        completedAt: row.completedAt,
        reviewId: row.reviewId === null ? null : Number(row.reviewId),
        rating: row.rating === null ? null : Number(row.rating),
        comment: row.comment,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    },

    async insertReview(
      bookingId: number,
      customerId: number,
      serviceId: number,
      rating: number,
      comment: string | null,
    ): Promise<number> {
      const [result] = await executor.insert(reviews).values({
        bookingId,
        customerId,
        serviceId,
        rating,
        comment,
      });
      return Number(result.insertId);
    },

    async updateReview(
      reviewId: number,
      rating: number,
      comment: string | null,
    ): Promise<void> {
      await executor
        .update(reviews)
        .set({ rating, comment })
        .where(eq(reviews.id, reviewId));
    },

    async countPhotos(reviewId: number): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(reviewPhotos)
        .where(eq(reviewPhotos.reviewId, reviewId));
      return Number(rows[0]?.total ?? 0);
    },

    async insertPhoto(
      reviewId: number,
      photoUrl: string,
      sortOrder: number,
    ): Promise<number> {
      const [result] = await executor
        .insert(reviewPhotos)
        .values({ reviewId, photoUrl, sortOrder });
      return Number(result.insertId);
    },

    async findPhoto(
      reviewId: number,
      photoId: number,
    ): Promise<BookingReviewPhoto | null> {
      const rows = await executor
        .select({
          id: reviewPhotos.id,
          url: reviewPhotos.photoUrl,
          sortOrder: reviewPhotos.sortOrder,
        })
        .from(reviewPhotos)
        .where(
          and(eq(reviewPhotos.id, photoId), eq(reviewPhotos.reviewId, reviewId)),
        )
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return {
        id: String(row.id),
        url: row.url,
        sortOrder: Number(row.sortOrder),
      };
    },

    async deletePhoto(photoId: number): Promise<void> {
      await executor.delete(reviewPhotos).where(eq(reviewPhotos.id, photoId));
    },
  };
}

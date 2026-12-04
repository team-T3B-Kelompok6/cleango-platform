import { and, asc, desc, eq, inArray, isNotNull, isNull, like, ne, notExists, notInArray, notLike, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import type { database } from '../config/database.js';
import { addresses } from '../models/addresses.js';
import { services } from '../models/services.js';
import { bookings } from '../models/bookings.js';
import { bookingStatusHistory } from '../models/booking-status-history.js';
import { users } from '../models/users.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleaners } from '../models/cleaners.js';
import { cleanerTaskStages } from '../models/cleaner-task-stages.js';
import { payments } from '../models/payments.js';
import { paymentSessions } from '../models/payment-sessions.js';
import { promos } from '../models/promos.js';
import { reviews } from '../models/reviews.js';
import { reviewPhotos } from '../models/review-photos.js';
import type { CustomerBookingFacts, CustomerBookingListFacts } from '../types/booking-read.js';
import type { OwnedBookingAddress, ServiceBookingFacts } from '../types/booking-read.js';

export const bookingRefundDeadline = sql<Date | null>`CASE
  WHEN ${payments.status} = 'paid' AND ${bookings.status} = 'cancelled'
  THEN 172800000 + (
    SELECT UNIX_TIMESTAMP(MAX(${bookingStatusHistory.createdAt})) * 1000
    FROM ${bookingStatusHistory}
    WHERE ${bookingStatusHistory.bookingId} = ${bookings.id}
      AND ${bookingStatusHistory.status} = ${bookings.status}
  )
END`.mapWith((epoch: number | string) => new Date(Number(epoch)));

export class BookingReadRepository {
  constructor(private readonly executor: typeof database) {}

  private customerSelection() {
    const legacy = alias(paymentSessions, 'legacy');
    const completed = alias(bookings, 'completed');
    const assigned = alias(cleanerAssignments, 'assigned');
    const checkout = this.executor.select({ url: paymentSessions.checkoutUrl }).from(paymentSessions)
      .where(and(eq(paymentSessions.bookingId, bookings.id),
        eq(paymentSessions.referenceId, payments.gatewayReference), like(paymentSessions.referenceId, 'mid-%'),
        eq(paymentSessions.status, 'active'), isNotNull(paymentSessions.sessionId),
        eq(paymentSessions.amount, bookings.totalAmount), eq(payments.status, 'pending'), ne(payments.method, 'cash'),
        notInArray(bookings.status, ['cancelled', 'completed']),
        notExists(this.executor.select({ id: legacy.id }).from(legacy).where(and(
          eq(legacy.bookingId, bookings.id), notLike(legacy.referenceId, 'mid-%'),
          inArray(legacy.status, ['active', 'creating', 'unknown', 'completed']),
        )))))
      .orderBy(desc(paymentSessions.id)).limit(1);
    const photoIds = this.executor.select({ value: sql<string | null>`GROUP_CONCAT(${reviewPhotos.id} ORDER BY ${reviewPhotos.sortOrder} SEPARATOR ',')` })
      .from(reviewPhotos).where(eq(reviewPhotos.reviewId, reviews.id));
    const photos = this.executor.select({ value: sql<string | null>`GROUP_CONCAT(${reviewPhotos.photoUrl} ORDER BY ${reviewPhotos.sortOrder} SEPARATOR ',')` })
      .from(reviewPhotos).where(eq(reviewPhotos.reviewId, reviews.id));
    const completedCount = this.executor.select({ value: sql<number>`COUNT(DISTINCT ${completed.id})` })
      .from(completed).innerJoin(assigned, eq(assigned.bookingId, completed.id))
      .where(and(eq(assigned.cleanerId, cleaners.id), eq(completed.status, 'completed')));
    return {
      id: bookings.id, code: bookings.bookingCode,
      date: sql<string>`DATE_FORMAT(${bookings.scheduledDate}, '%Y-%m-%d')`,
      time: sql<string>`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`,
      service: services.name,
      serviceImage: services.imageUrl,
      serviceDurationMinutes: sql<number>`COALESCE(${bookings.serviceDurationMinutes}, ${services.durationMinutes})`,
      servicePrice: sql<number>`${bookings.servicePrice}`, platformFee: sql<number>`${bookings.platformFee}`,
      discountAmount: sql<number>`${bookings.discountAmount}`, totalAmount: sql<number>`${bookings.totalAmount}`,
      paymentStatus: payments.status, paymentMethod: payments.method,
      checkoutUrl: sql<string | null>`(${checkout})`, status: bookings.status,
      holdUntil: sql<Date | null>`${bookings.holdUntil} - INTERVAL TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) SECOND`.mapWith(bookings.holdUntil),
      assignmentId: cleanerAssignments.id,
      holdValid: sql<number>`(${bookings.holdUntil} IS NULL OR ${bookings.holdUntil} > NOW())`,
      notes: sql<string>`COALESCE(${bookings.customerNotes}, '')`,
      hasReview: sql<number>`${reviews.id} IS NOT NULL`, reviewRating: reviews.rating, reviewComment: reviews.comment,
      reviewEditable: sql<number>`(CASE WHEN ${reviews.id} IS NOT NULL
        THEN (${reviews.createdAt} IS NOT NULL AND ${reviews.createdAt} >= DATE_SUB(NOW(), INTERVAL 24 HOUR) AND ${reviews.createdAt} <= NOW())
        ELSE (${bookings.status} = 'completed') END)`,
      reviewPhotoIds: sql<string | null>`(${photoIds})`, reviewPhotos: sql<string | null>`(${photos})`,
      addressLabel: addresses.label, landmark: addresses.landmark,
      recipientName: sql<string>`COALESCE(NULLIF(${addresses.recipientName}, ''), ${users.name})`,
      recipientPhone: sql<string | null>`COALESCE(NULLIF(${addresses.recipientPhone}, ''), ${users.phone})`,
      cleanerName: cleaners.name,
      cleanerPhotoUrl: cleaners.photoUrl,
      cleanerPhone: sql<string | null>`CASE WHEN ${bookings.status} IN ('assigned','departed','en_route','in_progress') THEN ${cleaners.phone} ELSE NULL END`,
      cleanerCompletedBookings: sql<number | null>`CASE WHEN ${cleaners.id} IS NULL THEN NULL ELSE (${completedCount}) END`,
      address: sql<string>`TRIM(CONCAT_WS(', ', NULLIF(TRIM(${addresses.streetAddress}), ''),
        CASE WHEN ${addresses.city} IS NULL OR TRIM(${addresses.city}) = ''
          OR ${addresses.streetAddress} LIKE CONCAT('%', TRIM(${addresses.city}), '%') THEN NULL ELSE TRIM(${addresses.city}) END,
        CASE WHEN ${addresses.province} IS NULL OR TRIM(${addresses.province}) = ''
          OR ${addresses.streetAddress} LIKE CONCAT('%', TRIM(${addresses.province}), '%') THEN NULL ELSE TRIM(${addresses.province}) END))`,
      refundDeadlineAt: bookingRefundDeadline,
    };
  }

  async findCustomerBooking(customerId: number, id: number): Promise<(CustomerBookingFacts & { promoCode: string | null }) | null> {
    const [row] = await this.executor.select({ ...this.customerSelection(), promoCode: promos.code })
      .from(bookings).innerJoin(services, eq(services.id, bookings.serviceId))
      .innerJoin(addresses, eq(addresses.id, bookings.addressId)).innerJoin(users, eq(users.id, bookings.customerId))
      .leftJoin(cleanerAssignments, eq(cleanerAssignments.bookingId, bookings.id))
      .leftJoin(cleaners, eq(cleaners.id, cleanerAssignments.cleanerId))
      .leftJoin(promos, eq(promos.id, bookings.promoId)).leftJoin(payments, eq(payments.bookingId, bookings.id))
      .leftJoin(reviews, eq(reviews.bookingId, bookings.id))
      .where(and(eq(bookings.id, id), eq(bookings.customerId, customerId))).limit(1);
    return row ?? null;
  }

  async listCustomerBookings(customerId: number): Promise<CustomerBookingListFacts[]> {
    return this.executor.select({ ...this.customerSelection(),
      startedAt: sql<number | null>`UNIX_TIMESTAMP(${cleanerTaskStages.startedAt}) * 1000`,
      latitude: sql<number | null>`${addresses.latitude}`, longitude: sql<number | null>`${addresses.longitude}`,
      reviewDeadlineAt: sql<Date | null>`CASE WHEN ${bookings.status} = 'completed'
        AND ${reviews.id} IS NOT NULL AND ${reviews.createdAt} <= NOW()
        THEN UNIX_TIMESTAMP(${reviews.createdAt}) * 1000 + 86400000 END`
        .mapWith((epoch: number | string) => new Date(Number(epoch))),
    }).from(bookings).innerJoin(services, eq(services.id, bookings.serviceId))
      .innerJoin(addresses, eq(addresses.id, bookings.addressId)).innerJoin(users, eq(users.id, bookings.customerId))
      .leftJoin(cleanerAssignments, eq(cleanerAssignments.bookingId, bookings.id))
      .leftJoin(cleaners, eq(cleaners.id, cleanerAssignments.cleanerId))
      .leftJoin(cleanerTaskStages, eq(cleanerTaskStages.assignmentId, cleanerAssignments.id))
      .leftJoin(payments, eq(payments.bookingId, bookings.id)).leftJoin(reviews, eq(reviews.bookingId, bookings.id))
      .where(and(eq(bookings.customerId, customerId), or(ne(bookings.status, 'awaiting_payment'),
        isNull(bookings.holdUntil), sql`${bookings.holdUntil} > NOW()`)))
      .orderBy(desc(bookings.scheduledDate), desc(bookings.scheduledStartTime), desc(bookings.id));
  }

  async isServiceActive(serviceId: number): Promise<boolean> {
    const [row] = await this.executor.select({ active: services.isActive })
      .from(services).where(eq(services.id, serviceId)).limit(1);
    return row ? Boolean(row.active) : false;
  }

  async findBookableService(serviceId: number): Promise<ServiceBookingFacts | null> {
    const [row] = await this.executor.select({
      id: services.id, name: services.name, price: services.price, active: services.isActive,
    }).from(services).where(eq(services.id, serviceId)).limit(1);
    return row ? { id: Number(row.id), name: String(row.name), price: Number(row.price), active: Boolean(row.active) } : null;
  }

  async findOwnedAddress(customerId: number, addressId: number): Promise<OwnedBookingAddress | null> {
    const [row] = await this.executor.select({ id: addresses.id, label: addresses.label })
      .from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, customerId), isNull(addresses.archivedAt))).limit(1);
    return row ? { id: Number(row.id), label: String(row.label) } : null;
  }

  async findPrimaryAddressId(customerId: number): Promise<number | null> {
    const [row] = await this.executor.select({ id: addresses.id }).from(addresses)
      .where(and(eq(addresses.userId, customerId), isNull(addresses.archivedAt))).orderBy(desc(addresses.isPrimary), asc(addresses.id)).limit(1);
    return row ? Number(row.id) : null;
  }

  async findActiveServiceIdById(serviceId: number): Promise<number | null> {
    const [row] = await this.executor.select({ id: services.id }).from(services)
      .where(and(eq(services.id, serviceId), eq(services.isActive, true))).limit(1);
    return row ? Number(row.id) : null;
  }

  async findActiveServiceIdBySlug(slug: string): Promise<number | null> {
    const [row] = await this.executor.select({ id: services.id }).from(services)
      .where(and(eq(services.slug, slug), eq(services.isActive, true))).limit(1);
    return row ? Number(row.id) : null;
  }
}

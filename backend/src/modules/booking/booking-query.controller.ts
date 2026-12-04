import type { Request, Response, NextFunction } from 'express';
import { customerId, numericId } from './booking-input.js';
import { AppError } from '../../lib/AppError.js';
import {
  validateBookingDate,
  resolveBookableServiceId,
  listAvailability,
  findCustomerBooking,
  expireExpiredAwaitingBookings,
  listCustomerBookings,
} from './booking.model.js';
import { refreshBookingPayment } from '../payment/payment.model.js';
import { statusLabel } from '../order/order-status.js';
import { estimateWorkCompletion } from '../../lib/work-estimate.js';

export async function getAvailability(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const date =
      typeof request.query.date === 'string' ? request.query.date.trim() : '';
    if (!date)
      throw new AppError(
        400,
        'Periksa kembali data yang dikirim.',
        'VALIDATION_ERROR',
        {
          date: 'Tanggal wajib diisi.',
        },
      );
    const issue = validateBookingDate(date);
    if (issue)
      throw new AppError(400, issue.message, issue.code, {
        date: issue.message,
      });

    let serviceId: number | null = null;
    if (request.query.service !== undefined && request.query.service !== '') {
      serviceId = await resolveBookableServiceId(String(request.query.service));
      if (!serviceId) throw new AppError(404, 'Layanan tidak ditemukan.');
    }

    response.set('Cache-Control', 'no-store');
    response.status(200).json({
      data: await listAvailability(date, serviceId, userId),
    });
  } catch (error) {
    next(error);
  }
}

export async function getCustomerBooking(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const bookingId = numericId(request.params.id, 'ID pesanan');
    let booking = await findCustomerBooking(userId, bookingId);
    if (!booking) throw new AppError(404, 'Pesanan tidak ditemukan.');
    if (
      !['paid', 'refunded'].includes(booking.paymentStatus ?? '') &&
      booking.paymentMethod &&
      booking.paymentMethod !== 'cash'
    ) {
      await refreshBookingPayment(userId, bookingId);
      booking = await findCustomerBooking(userId, bookingId);
      if (!booking) throw new AppError(404, 'Pesanan tidak ditemukan.');
    }
    response.set('Cache-Control', 'no-store');
    response.status(200).json({ data: booking });
  } catch (error) {
    next(error);
  }
}

// Mirrors the admin order status labels used across the apps.
function apiStatus(status: string): string {
  return statusLabel(status);
}

export async function listMyBookings(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await expireExpiredAwaitingBookings();
    const rows = await listCustomerBookings(customerId(request));
    response.status(200).json({
      data: rows.map((row) => ({
        id: String(row.id),
        code: row.code,
        date: row.date,
        time: row.time,
        service: row.service,
        serviceImage: row.serviceImage ?? null,
        serviceDurationMinutes: Number(row.serviceDurationMinutes) || null,
        startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null,
        estimatedCompletedAt:
          row.databaseStatus === 'in_progress'
            ? estimateWorkCompletion(
                row.startedAt,
                Number(row.serviceDurationMinutes),
              )
            : null,
        servicePrice: Number(row.servicePrice),
        platformFee: Number(row.platformFee),
        discountAmount: Number(row.discountAmount),
        totalAmount: Number(row.totalAmount),
        status: apiStatus(row.databaseStatus),
        holdUntil: row.holdUntil ? new Date(row.holdUntil).toISOString() : null,
        canCancel: Boolean(row.canCancel),
        canReschedule: Boolean(row.canReschedule),
        paymentStatus: row.paymentStatus ?? null,
        paymentMethod: row.paymentMethod ?? null,
        refundDeadlineAt: row.refundDeadlineAt ?? null,
        checkoutUrl: row.checkoutUrl ?? null,
        recipientName: row.recipientName ?? null,
        recipientPhone: row.recipientPhone ?? null,
        landmark: row.landmark ?? '',
        cleanerName: row.cleanerName ?? null,
        cleanerPhotoUrl: row.cleanerPhotoUrl ?? null,
        cleanerPhone: row.cleanerPhone ?? null,
        cleanerCompletedBookings:
          row.cleanerCompletedBookings == null
            ? null
            : Number(row.cleanerCompletedBookings),
        hasReview: Boolean(row.hasReview),
        reviewEditable: Boolean(row.reviewEditable),
        reviewDeadlineAt: row.reviewDeadlineAt ?? null,
        reviewRating:
          row.reviewRating === null ? null : Number(row.reviewRating),
        reviewComment: row.reviewComment ?? null,
        reviewPhotos: (() => {
          const ids = row.reviewPhotoIds
            ? String(row.reviewPhotoIds).split(',').filter(Boolean)
            : [];
          const urls = row.reviewPhotos
            ? String(row.reviewPhotos).split(',').filter(Boolean)
            : [];
          return urls.map((url, index) => ({
            id: ids[index] ?? '',
            url,
          }));
        })(),
        notes: row.notes,
        addressLabel: row.addressLabel,
        address: row.address,
        latitude: row.latitude === null ? null : Number(row.latitude),
        longitude: row.longitude === null ? null : Number(row.longitude),
      })),
    });
  } catch (error) {
    next(error);
  }
}

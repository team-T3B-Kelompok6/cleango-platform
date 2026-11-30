import type { Request, Response, NextFunction } from 'express';
import { customerId, numericId, textValue } from './booking-input.js';
import {
  validateBookingDate,
  isValidSlot,
  isSlotLeadTimePassed,
  resolveBookableServiceId,
  findBookableService,
  findOwnedAddress,
  findPrimaryAddressId,
  createBooking,
  findCustomerBooking,
  BookingConflictError,
} from './booking.model.js';
import { AppError } from '../../lib/AppError.js';
import { assertBookingPhone } from '../../services/customer-phone.service.js';
import type { BookingSlot } from './booking.model.js';
import { findPromoByCode, countPromoUsageByCustomer } from '../promo/promo.model.js';
import { promoIssue, calculateDiscount } from '../promo/customer/promo.controller.js';

export async function createCustomerBooking(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = customerId(request);
    const body = request.body as Record<string, unknown>;

    await assertBookingPhone(userId);

    const date = typeof body.date === 'string' ? body.date.trim() : '';
    const time = body.time;

    const issue = validateBookingDate(date);
    if (issue)
      throw new AppError(400, issue.message, issue.code, {
        date: issue.message,
      });
    if (!isValidSlot(time))
      throw new AppError(
        400,
        'Jam pengerjaan tidak valid.',
        'VALIDATION_ERROR',
        {
          time: 'Pilih salah satu slot yang tersedia.',
        },
      );
    const slot = time as BookingSlot;
    if (isSlotLeadTimePassed(date, slot))
      throw new AppError(400, 'Waktu pemesanan sudah lewat.', 'SLOT_CLOSED', {
        time: 'Pilih slot lain.',
      });

    const serviceId = await resolveBookableServiceId(
      String(body.serviceId ?? ''),
    );
    if (!serviceId)
      throw new AppError(404, 'Layanan tidak ditemukan.', 'VALIDATION_ERROR', {
        serviceId: 'Layanan tidak tersedia.',
      });
    const service = await findBookableService(serviceId);
    if (!service) throw new AppError(404, 'Layanan tidak ditemukan.');
    if (!service.active)
      throw new AppError(
        400,
        'Layanan sedang tidak tersedia.',
        'SERVICE_INACTIVE',
        {
          serviceId: 'Layanan sedang tidak tersedia.',
        },
      );

    let addressId: number | null = null;
    if (
      body.addressId !== undefined &&
      body.addressId !== null &&
      body.addressId !== ''
    ) {
      addressId = numericId(body.addressId, 'ID alamat');
      if (!(await findOwnedAddress(userId, addressId)))
        throw new AppError(404, 'Alamat tidak ditemukan.');
    } else {
      addressId = await findPrimaryAddressId(userId);
      if (!addressId)
        throw new AppError(
          400,
          'Tambahkan alamat terlebih dahulu.',
          'ADDRESS_REQUIRED',
          {
            addressId: 'Alamat wajib dipilih.',
          },
        );
    }

    const notes = textValue(body, 'notes', 2000);

    const promoCode =
      typeof body.promoCode === 'string'
        ? body.promoCode.trim().toUpperCase()
        : '';
    let promo: {
      id: number;
      discountAmount: number;
      perCustomerLimit: number;
    } | null = null;
    if (promoCode) {
      if (promoCode.length > 50)
        throw new AppError(
          400,
          'Periksa kembali data yang dikirim.',
          'VALIDATION_ERROR',
          {
            promoCode: 'Kode promo terlalu panjang.',
          },
        );
      const found = await findPromoByCode(promoCode);
      if (!found) throw new AppError(404, 'Kode promo tidak ditemukan.');
      const usageCount = await countPromoUsageByCustomer(Number(found.id), userId);
      const promoError = promoIssue(found, service.price, serviceId, usageCount);
      if (promoError)
        throw new AppError(400, promoError, 'PROMO_REJECTED', {
          promoCode: promoError,
        });
      promo = {
        id: Number(found.id),
        discountAmount: calculateDiscount(found, service.price),
        perCustomerLimit: found.perCustomerLimit,
      };
    }

    try {
      const created = await createBooking({
        customerId: userId,
        serviceId,
        addressId,
        date,
        time: slot,
        notes,
        promo,
      });
      const data = await findCustomerBooking(userId, created.id);
      response.status(created.reused ? 200 : 201).json({ message: 'Pesanan sedang menunggu pembayaran.', data });
    } catch (error) {
      if (error instanceof BookingConflictError) {
        if (error.reason === 'BUSY')
          throw new AppError(
            409,
            'Slot sedang dipesan pelanggan lain. Coba lagi.',
            'BOOKING_BUSY',
            { time: 'Coba lagi sebentar lagi.' },
          );
        if (error.reason === 'SLOT_FULL')
          throw new AppError(409, 'Slot sudah penuh.', 'SLOT_FULL', {
            time: 'Pilih slot lain.',
          });
        if (error.reason === 'PROMO_LIMIT')
          throw new AppError(
            400,
            'Batas pemakaian promo untuk akun ini sudah tercapai.',
            'PROMO_REJECTED',
            { promoCode: 'Promo ini sudah Anda pakai sesuai batas.' },
          );
        if (error.reason === 'PROMO_UNAVAILABLE')
          throw new AppError(
            400,
            'Kode promo sudah tidak berlaku.',
            'PROMO_REJECTED',
            { promoCode: 'Hapus kode ini dan coba lagi.' },
          );
        throw new AppError(
          409,
          'Anda sudah memesan layanan pada slot ini.',
          'DUPLICATE_BOOKING',
          { time: 'Pilih slot lain atau periksa Pesanan Anda.' },
        );
      }
      if (error instanceof Error && error.message === 'SERVICE_NOT_BOOKABLE')
        throw new AppError(
          400,
          'Layanan sedang tidak tersedia.',
          'SERVICE_INACTIVE',
        );
      if (error instanceof Error && error.message === 'ADDRESS_NOT_OWNED')
        throw new AppError(404, 'Alamat tidak ditemukan.');
      throw error;
    }
  } catch (error) {
    next(error);
  }
}

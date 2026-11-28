import { eq } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { payments } from '../models/payments.js';
import { promos } from '../models/promos.js';

export function createOrderDetailRepository(executor: typeof database) {
  return {
    async findPricing(orderId: number) {
      const [row] = await executor
        .select({
          servicePrice: bookings.servicePrice,
          platformFee: bookings.platformFee,
          discountAmount: bookings.discountAmount,
          totalAmount: bookings.totalAmount,
          promoId: bookings.promoId,
          promoCode: promos.code,
          paymentMethod: payments.method,
          paymentStatus: payments.status,
          paidAt: payments.paidAt,
        })
        .from(bookings)
        .leftJoin(promos, eq(promos.id, bookings.promoId))
        .leftJoin(payments, eq(payments.bookingId, bookings.id))
        .where(eq(bookings.id, orderId))
        .limit(1);
      return row ?? null;
    },
  };
}

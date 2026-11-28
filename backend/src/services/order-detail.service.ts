import { database } from '../config/database.js';
import { createOrderDetailRepository } from '../repositories/order-detail.repository.js';

export function createOrderDetailService(
  repository: ReturnType<typeof createOrderDetailRepository>,
) {
  return {
    async findPricing(orderId: number) {
      const row = await repository.findPricing(orderId);
      if (!row) return null;
      return {
        servicePrice: Number(row.servicePrice),
        platformFee: Number(row.platformFee),
        discountAmount: Number(row.discountAmount),
        price: Number(row.totalAmount),
        promoId: row.promoId,
        // Legacy bookings store a promo FK, not an immutable code snapshot.
        // Read the attached code; never infer a code or discount from prices.
        promoCode: row.promoCode,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        paidAt: row.paidAt?.toISOString() ?? null,
      };
    },
  };
}

export const orderDetailService = createOrderDetailService(
  createOrderDetailRepository(database),
);

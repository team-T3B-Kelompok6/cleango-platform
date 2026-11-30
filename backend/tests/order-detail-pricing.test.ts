import { describe, expect, it, vi } from 'vitest';
import { createOrderDetailService } from '../src/services/order-detail.service.js';

const snapshot = {
  servicePrice: '75000.00',
  platformFee: '5000.00',
  discountAmount: '0.00',
  totalAmount: '80000.00',
  promoId: null,
  promoCode: null,
  paymentMethod: 'cash' as const,
  paymentStatus: 'paid' as const,
  paidAt: new Date('2026-11-24T03:00:00Z'),
};

describe('order detail pricing snapshot', () => {
  it('keeps zero discount, platform fee and no-promo state explicit', async () => {
    const repository = { findPricing: vi.fn().mockResolvedValue(snapshot) };
    const actual = await createOrderDetailService(repository).findPricing(1935);
    expect(repository.findPricing).toHaveBeenCalledWith(1935);
    expect(actual).toEqual({
      servicePrice: 75000,
      platformFee: 5000,
      discountAmount: 0,
      price: 80000,
      promoId: null,
      promoCode: null,
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      paidAt: '2026-11-24T03:00:00.000Z',
    });
  });
  it('returns attached promo code and stored discount without repricing', async () => {
    const repository = {
      findPricing: vi
        .fn()
        .mockResolvedValue({
          ...snapshot,
          promoId: 77,
          promoCode: 'SINTETIS10',
          discountAmount: '10000.00',
          totalAmount: '70000.00',
          paidAt: null,
        }),
    };
    const result = await createOrderDetailService(repository).findPricing(7);
    expect(result).toMatchObject({
      promoId: 77,
      promoCode: 'SINTETIS10',
      discountAmount: 10000,
      price: 70000,
      paidAt: null,
    });
  });
  it('does not invent a code when a historic promo reference is unavailable', async () => {
    const repository = {
      findPricing: vi
        .fn()
        .mockResolvedValue({
          ...snapshot,
          promoId: null,
          discountAmount: '10000.00',
        }),
    };
    expect(
      await createOrderDetailService(repository).findPricing(7),
    ).toMatchObject({ promoCode: null, discountAmount: 10000 });
  });
  it('returns null for an unknown booking', async () => {
    expect(
      await createOrderDetailService({
        findPricing: vi.fn().mockResolvedValue(null),
      }).findPricing(0),
    ).toBeNull();
  });
});

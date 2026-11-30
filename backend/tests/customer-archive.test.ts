import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  transaction: vi.fn(),
  lockCustomer: vi.fn(),
  hasUnfinishedOrders: vi.fn(),
  archiveCustomer: vi.fn(),
  releaseArchivedLogin: vi.fn(),
  listCancelledPaymentBookings: vi.fn(),
  refreshBookingPayment: vi.fn(),
  query: vi.fn(),
}));

vi.mock('../src/config/database.js', () => ({
  database: { transaction: mock.transaction },
}));
vi.mock('../src/repositories/customer.repository.js', () => ({
  createCustomerRepository: () => mock,
}));
vi.mock('../src/modules/payment/payment.model.js', () => ({
  refreshBookingPayment: mock.refreshBookingPayment,
}));
vi.mock('../src/lib/db.js', () => ({ pool: { query: mock.query } }));
vi.mock('../src/services/order-timing.service.js', () => ({
  enrichOrdersWithTiming: async (orders: unknown) => orders,
}));
vi.mock('../src/services/order-detail.service.js', () => ({
  orderDetailService: { findPricing: vi.fn() },
}));

import { deleteCustomerById } from '../src/services/customer.service.js';
import { findOrder, listOrders } from '../src/modules/order/order-read.js';

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  mock.transaction.mockImplementation(async (work) => work({}));
  mock.lockCustomer.mockResolvedValue(true);
  mock.hasUnfinishedOrders.mockResolvedValue(false);
  mock.listCancelledPaymentBookings.mockResolvedValue([]);
  mock.refreshBookingPayment.mockResolvedValue(undefined);
  mock.query.mockResolvedValue([[]]);
});

describe('customer archive', () => {
  it('archives eligible customers in a transaction', async () => {
    await expect(deleteCustomerById(12)).resolves.toBe(true);
    expect(mock.transaction).toHaveBeenCalledOnce();
    expect(mock.lockCustomer).toHaveBeenCalledWith(12);
    expect(mock.hasUnfinishedOrders).toHaveBeenCalledWith(12);
    expect(mock.archiveCustomer).toHaveBeenCalledWith(12);
    expect(mock.releaseArchivedLogin).toHaveBeenCalledWith(12);
  });

  it('keeps customers with unfinished orders or payments', async () => {
    mock.hasUnfinishedOrders.mockResolvedValue(true);
    await expect(deleteCustomerById(12)).rejects.toMatchObject({
      statusCode: 409,
      code: 'CUSTOMER_HAS_UNFINISHED_ORDERS',
    });
    expect(mock.archiveCustomer).not.toHaveBeenCalled();
  });

  it('checks Midtrans for a canceled order before rechecking archive eligibility', async () => {
    mock.hasUnfinishedOrders.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mock.listCancelledPaymentBookings.mockResolvedValue([2036]);
    await expect(deleteCustomerById(12)).resolves.toBe(true);
    expect(mock.refreshBookingPayment).toHaveBeenCalledWith(12, 2036);
    expect(mock.archiveCustomer).toHaveBeenCalledOnce();
    expect(mock.transaction).toHaveBeenCalledTimes(2);
  });

  it('keeps the customer when a gateway error leaves the payment unresolved', async () => {
    mock.hasUnfinishedOrders.mockResolvedValue(true);
    mock.listCancelledPaymentBookings.mockResolvedValue([2036]);
    mock.refreshBookingPayment.mockRejectedValue(new Error('provider unavailable'));
    await expect(deleteCustomerById(12)).rejects.toMatchObject({ statusCode: 409 });
    expect(mock.archiveCustomer).not.toHaveBeenCalled();
  });

  it('treats an already archived, missing or non-customer account as unavailable', async () => {
    mock.lockCustomer.mockResolvedValue(false);
    await expect(deleteCustomerById(12)).resolves.toBe(false);
    expect(mock.hasUnfinishedOrders).not.toHaveBeenCalled();
    expect(mock.archiveCustomer).not.toHaveBeenCalled();
  });

  it('filters operational orders and retains archived customers for reports', async () => {
    await listOrders();
    expect(mock.query.mock.lastCall?.[0]).toContain('AND u.archived_at IS NULL');
    await listOrders(true);
    expect(mock.query.mock.lastCall?.[0]).not.toContain('AND u.archived_at IS NULL');
    vi.stubEnv('CLEANGO_REPORT_AFTER_BOOKING_ID', '2500');
    await listOrders(true);
    expect(mock.query.mock.lastCall?.[0]).toContain('AND b.id > ?');
    expect(mock.query.mock.lastCall?.[1]).toEqual([2500]);
    await listOrders();
    expect(mock.query.mock.lastCall?.[0]).not.toContain('AND b.id > ?');
    vi.unstubAllEnvs();
    await findOrder(12);
    expect(mock.query.mock.lastCall?.[0]).toContain('AND u.archived_at IS NULL');
  });
});

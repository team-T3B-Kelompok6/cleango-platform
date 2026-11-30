import {
  and,
  asc,
  count,
  desc,
  eq,
  isNull,
  like,
  ne,
  notInArray,
  inArray,
  or,
  sql,
} from 'drizzle-orm';
import type { database } from '../config/database.js';
import { addresses } from '../models/addresses.js';
import { bookings } from '../models/bookings.js';
import { paymentSessions } from '../models/payment-sessions.js';
import { customerPushDevices } from '../models/customer-push-devices.js';
import { passwordResetOtps } from '../models/password-reset-otps.js';
import { payments } from '../models/payments.js';
import { users } from '../models/users.js';
import type { AddressInput } from '../types/address.js';
import type { CustomerRecord } from '../types/customer.js';

// Hanya operasi query Drizzle; database dan TX punya bentuk yang sama.
type CustomerDb = typeof database;
export type CustomerExecutor = Pick<CustomerDb, 'select' | 'insert' | 'update' | 'delete'>;

const visibleCustomer = and(eq(users.role, 'customer'), isNull(users.archivedAt));

const CUSTOMER_COLUMNS = {
  id: users.id,
  name: users.name,
  email: users.email,
  phone: users.phone,
  isActive: users.isActive,
  createdAt: users.createdAt,
  address: addresses.streetAddress,
  city: addresses.city,
} as const;

type CustomerRow = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  createdAt: Date;
  address: string | null;
  city: string | null;
  orderCount: number;
  totalSpent: number;
};

// Statistik booking lama: status bukan awaiting_payment dan pembayaran
// kosong/cash/paid. Satu subquery agregat beralias di-join ke users,
// sehingga list/find tetap satu snapshot tanpa query kedua.
function customerStats(executor: CustomerExecutor) {
  return executor
    .select({
      customerId: bookings.customerId,
      orderCount: count().as('order_count'),
      totalSpent: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)`.as('total_spent'),
    })
    .from(bookings)
    .leftJoin(payments, eq(payments.bookingId, bookings.id))
    .where(
      and(
        ne(bookings.status, 'awaiting_payment'),
        or(isNull(payments.id), eq(payments.method, 'cash'), eq(payments.status, 'paid')),
      ),
    )
    .groupBy(bookings.customerId)
    .as('customer_stats');
}

// SELECT customer + statistik dalam satu query. Pemanggil menambahkan
// where/order/limit tanpa roundtrip agregat terpisah.
function customerRows(executor: CustomerExecutor) {
  const stats = customerStats(executor);
  return executor
    .select({
      ...CUSTOMER_COLUMNS,
      orderCount: sql<number>`COALESCE(${stats.orderCount}, 0)`,
      totalSpent: sql<number>`COALESCE(${stats.totalSpent}, 0)`,
    })
    .from(users)
    .leftJoin(addresses, and(eq(addresses.userId, users.id), eq(addresses.isPrimary, true), isNull(addresses.archivedAt)))
    .leftJoin(stats, eq(stats.customerId, users.id));
}

function toRecord(row: CustomerRow): CustomerRecord {
  return {
    ...row,
    orderCount: Number(row.orderCount ?? 0),
    totalSpent: Number(row.totalSpent ?? 0),
  };
}

export function createCustomerRepository(executor: CustomerExecutor) {
  return {
    async listCustomers(): Promise<CustomerRecord[]> {
      const rows = await customerRows(executor)
        .where(visibleCustomer)
        .orderBy(desc(users.createdAt), desc(users.id));
      return (rows as CustomerRow[]).map(toRecord);
    },

    async findCustomer(id: number): Promise<CustomerRecord | null> {
      const rows = await customerRows(executor)
        .where(and(visibleCustomer, eq(users.id, id)))
        .limit(1);
      const row = (rows as CustomerRow[])[0];
      return row ? toRecord(row) : null;
    },

    async updateCustomerFields(
      id: number,
      input: { name?: string; phone?: string; email?: string; active?: boolean },
    ): Promise<void> {
      // Hanya field yang ada di-update; phone kosong disimpan sebagai null
      // seperti perilaku lama (`input.phone || null`).
      const fields: {
        name?: string;
        phone?: string | null;
        email?: string;
        isActive?: boolean;
      } = {};
      if (input.name !== undefined) fields.name = input.name;
      if (input.phone !== undefined) fields.phone = input.phone ? input.phone : null;
      if (input.email !== undefined) fields.email = input.email;
      if (input.active !== undefined) fields.isActive = input.active;
      if (Object.keys(fields).length === 0) return;
      await executor
        .update(users)
        .set(fields)
        .where(and(eq(users.id, id), visibleCustomer));
    },

    async lockCustomer(id: number): Promise<boolean> {
      const [row] = await executor.select({ id: users.id }).from(users)
        .where(and(eq(users.id, id), visibleCustomer)).limit(1).for('update');
      return Boolean(row);
    },

    async hasUnfinishedOrders(id: number): Promise<boolean> {
      const [row] = await executor.select({ id: bookings.id }).from(bookings)
        .leftJoin(payments, eq(payments.bookingId, bookings.id))
        .leftJoin(paymentSessions, eq(paymentSessions.bookingId, bookings.id))
        .where(and(eq(bookings.customerId, id), or(
          notInArray(bookings.status, ['completed', 'cancelled']),
          and(
            eq(payments.status, 'pending'),
            or(ne(payments.method, 'cash'), ne(bookings.status, 'cancelled')),
          ),
          inArray(paymentSessions.status, ['creating', 'active', 'unknown']),
        )))
        .limit(1).for('update');
      return Boolean(row);
    },

    async listCancelledPaymentBookings(id: number): Promise<number[]> {
      const rows = await executor.select({ id: bookings.id }).from(bookings)
        .innerJoin(payments, eq(payments.bookingId, bookings.id))
        .innerJoin(paymentSessions, and(
          eq(paymentSessions.bookingId, bookings.id),
          eq(paymentSessions.referenceId, payments.gatewayReference),
        ))
        .where(and(
          eq(bookings.customerId, id),
          eq(bookings.status, 'cancelled'),
          ne(payments.method, 'cash'),
          inArray(payments.status, ['pending', 'failed', 'expired']),
          inArray(paymentSessions.status, ['creating', 'active', 'unknown']),
          like(paymentSessions.referenceId, 'mid-%'),
        ))
        .orderBy(asc(bookings.id));
      return rows.map((row) => row.id);
    },

    async archiveCustomer(id: number): Promise<void> {
      await executor.update(users)
        .set({ archivedAt: sql`UTC_TIMESTAMP()`, isActive: false })
        .where(and(eq(users.id, id), visibleCustomer));
    },

    async releaseArchivedLogin(id: number): Promise<void> {
      // Call inside a transaction. Keep the user ID for historical booking references.
      const [archived] = await executor.select({ id: users.id }).from(users)
        .where(and(eq(users.id, id), eq(users.role, 'customer'), sql`${users.archivedAt} IS NOT NULL`))
        .limit(1).for('update');
      if (!archived) return;

      await executor.update(users).set({
        email: sql`CONCAT('deleted-', ${users.id}, '-', UUID(), '@cleango.invalid')`,
        phone: null,
        passwordHash: '!archived',
        authProvider: 'local',
      }).where(and(eq(users.id, id), ne(users.passwordHash, '!archived')));
      await executor.delete(passwordResetOtps).where(eq(passwordResetOtps.userId, id));
      await executor.delete(customerPushDevices).where(eq(customerPushDevices.userId, id));
    },

    // Alamat utama untuk dashboard admin: is_primary dulu, lalu id terlama.
    async findPrimaryAddressForUpdate(customerId: number): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: addresses.id })
        .from(addresses)
        .where(and(eq(addresses.userId, customerId), isNull(addresses.archivedAt)))
        .orderBy(desc(addresses.isPrimary), asc(addresses.id))
        .limit(1);
      const row = rows[0];
      return row ? { id: Number(row.id) } : null;
    },

    async updateStreetAddress(addressId: number, value: string): Promise<void> {
      await executor
        .update(addresses)
        .set({ streetAddress: value })
        .where(eq(addresses.id, addressId));
    },

    async findUserContact(customerId: number): Promise<{ name: string; phone: string | null } | null> {
      const rows = await executor
        .select({ name: users.name, phone: users.phone })
        .from(users)
        .where(eq(users.id, customerId))
        .limit(1);
      const row = rows[0];
      return row ? { name: row.name, phone: row.phone } : null;
    },

    async insertAddress(userId: number, input: AddressInput): Promise<void> {
      await executor.insert(addresses).values({
        userId,
        label: input.label,
        recipientName: input.recipientName,
        recipientPhone: input.recipientPhone,
        streetAddress: input.streetAddress,
        city: input.city,
        province: input.province,
        postalCode: input.postalCode,
        landmark: input.landmark,
        latitude: input.latitude === null ? null : String(input.latitude),
        longitude: input.longitude === null ? null : String(input.longitude),
        isPrimary: input.isPrimary,
      });
    },
  };
}

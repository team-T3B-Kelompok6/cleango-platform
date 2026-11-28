import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core';
import { bookings } from '../models/bookings.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { payments } from '../models/payments.js';
import { promos } from '../models/promos.js';
import { promoUsages } from '../models/promo-usages.js';
import type {
  PromoBanner,
  PromoExecutor,
  PromoPatch,
  PromoRecord,
  PromoUsageFacts,
  PromoWrite,
} from '../types/promo.js';

export type { PromoExecutor } from '../types/promo.js';

// Proyeksi kolom DB; service menyiapkan nilai dan mengubah record ke DTO.
const PROMO_COLUMNS = {
  id: promos.id,
  name: promos.name,
  code: promos.code,
  discountType: promos.discountType,
  discountValue: promos.discountValue,
  maximumDiscount: promos.maximumDiscount,
  minimumOrder: promos.minimumOrder,
  quota: promos.quota,
  usedCount: promos.usedCount,
  startsAt: promos.startsAt,
  endsAt: promos.endsAt,
  isActive: promos.isActive,
  scope: promos.scope,
  serviceIds: promos.serviceIds,
  perCustomerLimit: promos.perCustomerLimit,
  stackable: promos.stackable,
  bannerUrl: promos.bannerUrl,
} as const;

// Satu booking hanya dihitung sekali walau punya pembayaran atau tugas bersih.
// The outer single-table selection otherwise strips column qualifiers inside
// this correlated SQL expression too. Keep nested joins unambiguous.
function qualified(column: AnyMySqlColumn) {
  return sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`;
}

const BOOKING_ONCE = sql<number>`count(distinct ${qualified(bookings.id)})`;

// QRIS lunas: booking punya pembayaran non-tunai berstatus paid, booking belum
// batal atau dijadwalkan ulang. Tunai baru dipakai setelah admin berhasil
// menugaskan, jadi baris usage masih reserved menahan jatah sementara.
function paidBookingUsage(kind: 'nonCash' | 'cash') {
  return sql<number>`(select ${BOOKING_ONCE} from ${bookings}
    join ${payments} on ${qualified(payments.bookingId)} = ${qualified(bookings.id)}
    where ${qualified(bookings.promoId)} = ${qualified(promos.id)}
      and ${qualified(bookings.status)} not in ('cancelled', 'rescheduled')
      and exists (select 1 from ${promoUsages}
        where ${qualified(promoUsages.bookingId)} = ${qualified(bookings.id)}
          and ${qualified(promoUsages.promoId)} = ${qualified(promos.id)}
          and ${qualified(promoUsages.status)} in ('reserved', 'redeemed'))
      ${
        kind === 'nonCash'
          ? sql`and ${qualified(payments.method)} <> 'cash' and ${qualified(payments.status)} = 'paid'`
          : sql`and ${qualified(payments.method)} = 'cash'
            and exists (select 1 from ${cleanerAssignments}
              where ${qualified(cleanerAssignments.bookingId)} = ${qualified(bookings.id)} and ${qualified(cleanerAssignments.linkStatus)} <> 'revoked')`
      })`;
}

const FACTS_COLUMNS = {
  ...PROMO_COLUMNS,
  nonCashPaidUsageCount: paidBookingUsage('nonCash').as(
    'non_cash_paid_usage_count',
  ),
  cashAssignedUsageCount: paidBookingUsage('cash').as(
    'cash_assigned_usage_count',
  ),
};

export function createPromoRepository(executor: PromoExecutor) {
  return {
    async releaseBookingUsage(bookingId: number, promoId: number) {
      const held = and(
        eq(promoUsages.promoId, promoId),
        eq(promoUsages.bookingId, bookingId),
        inArray(promoUsages.status, ['reserved', 'redeemed']),
      );
      // Caller holds the booking row. Keep the promo lock order used by checkout.
      const usage = executor.select({ id: promoUsages.id }).from(promoUsages).where(held);
      await executor.update(promos)
        .set({ usedCount: sql`GREATEST(0, ${promos.usedCount} - 1)` })
        .where(and(eq(promos.id, promoId), sql`exists (${usage})`));
      await executor.update(promoUsages).set({ status: 'released' }).where(held);
    },

    async listPromos(): Promise<PromoUsageFacts[]> {
      return executor
        .select(FACTS_COLUMNS)
        .from(promos)
        .orderBy(desc(promos.createdAt));
    },

    async listBanners(): Promise<PromoBanner[]> {
      const rows = await executor
        .select({ id: promos.id, imageUrl: promos.bannerUrl })
        .from(promos)
        .where(
          and(
            eq(promos.isActive, true),
            isNotNull(promos.bannerUrl),
            sql`${promos.startsAt} <= now()`,
            sql`${promos.endsAt} > now()`,
          ),
        )
        .orderBy(desc(promos.createdAt));
      return rows.map((row) => ({
        id: String(row.id),
        imageUrl: String(row.imageUrl),
      }));
    },

    async listActivePromos(customerId: number): Promise<PromoUsageFacts[]> {
      // Scalar operand: builder select dikurung Drizzle, tanpa alias subquery.
      const perCustomer = executor
        .select({ total: count() })
        .from(promoUsages)
        .where(
          and(
            eq(promoUsages.promoId, promos.id),
            eq(promoUsages.userId, customerId),
            inArray(promoUsages.status, ['reserved', 'redeemed']),
          ),
        );

      // Kuota global tetap memakai penahanan promos.usedCount; fakta booking
      // hanya melengkapi record agar validasi kuota aktif tidak oversubscribe.
      return executor
        .select(FACTS_COLUMNS)
        .from(promos)
        .where(
          and(
            eq(promos.isActive, true),
            sql`${promos.startsAt} <= now()`,
            sql`${promos.endsAt} > now()`,
            or(isNull(promos.quota), lt(promos.usedCount, promos.quota)),
            lt(perCustomer, promos.perCustomerLimit),
          ),
        )
        .orderBy(asc(promos.endsAt), asc(promos.id));
    },

    // Hanya reserved/redeemed yang menghabiskan kuota per pelanggan; released
    // dibatalkan lewat release/cash dan tidak boleh menolak precheck.
    async countPromoUsageByCustomer(
      promoId: number,
      customerId: number,
    ): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(promoUsages)
        .where(
          and(
            eq(promoUsages.promoId, promoId),
            eq(promoUsages.userId, customerId),
            inArray(promoUsages.status, ['reserved', 'redeemed']),
          ),
        );
      return rows[0]?.total ?? 0;
    },

    async findById(id: number): Promise<PromoUsageFacts | null> {
      const rows = await executor
        .select(FACTS_COLUMNS)
        .from(promos)
        .where(eq(promos.id, id))
        .limit(1);
      return rows[0] ?? null;
    },

    async findByCode(code: string): Promise<PromoUsageFacts | null> {
      const rows = await executor
        .select(FACTS_COLUMNS)
        .from(promos)
        .where(eq(promos.code, code))
        .limit(1);
      return rows[0] ?? null;
    },

    async insert(values: PromoWrite): Promise<number> {
      const [result] = await executor.insert(promos).values(values);
      return Number(result.insertId);
    },

    async updateFields(id: number, patch: PromoPatch): Promise<void> {
      await executor.update(promos).set(patch).where(eq(promos.id, id));
    },

    async deleteById(id: number): Promise<boolean> {
      const [result] = await executor.delete(promos).where(eq(promos.id, id));
      return (result?.affectedRows ?? 0) > 0;
    },
  };
}

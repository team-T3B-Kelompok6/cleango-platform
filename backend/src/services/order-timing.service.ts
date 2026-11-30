import { readOrderTimingRecords } from '../repositories/order-timing.repository.js';
import type { OrderTiming } from '../types/order-timing.js';

type WithId = { id: string };

function isPositiveId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function toIso(value: Date | null): string | null {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  return value.toISOString();
}

function latestIso(values: readonly (string | null)[]): string | null {
  let latest: string | null = null;
  for (const value of values) {
    if (value !== null && (latest === null || value > latest)) latest = value;
  }
  return latest;
}

/**
 * Lengkapi pesanan dengan waktu aktivitas faktual dari DB.
 * Pesanan tanpa metadata dibiarkan null; timestamp tidak pernah dibuat.
 */
export async function enrichOrdersWithTiming<T extends WithId>(
  orders: readonly T[],
): Promise<Array<T & OrderTiming>> {
  const ids = [
    ...new Set(orders.map((order) => Number(order.id)).filter(isPositiveId)),
  ];
  const recordsById = new Map(
    (await readOrderTimingRecords(ids)).map((record) => [
      record.bookingId,
      record,
    ]),
  );

  return orders.map((order) => {
    const record = recordsById.get(Number(order.id));
    if (!record) {
      return {
        ...order,
        createdAt: null,
        updatedAt: null,
        completedAt: null,
        activityAt: null,
      };
    }

    const createdAt = toIso(record.createdAt);
    const updatedAt = toIso(record.updatedAt);
    const completedAt = toIso(record.completedAt);

    return {
      ...order,
      createdAt,
      updatedAt,
      completedAt,
      activityAt: latestIso([
        createdAt,
        updatedAt,
        completedAt,
        toIso(record.lastStatusAt),
      ]),
    };
  });
}

import {
  BOOKING_SLOTS,
  type AvailabilityListView,
  type BookingAvailabilityRepositoryPort,
  type BookingAvailabilityService,
  type BookingInterval,
  type BookingSlot,
  type CapacityBoard,
  type DateIssue,
  type SlotAvailability,
} from '../types/booking-availability.js';

export const BOOKING_MAX_DAYS_AHEAD = 30;
export const BOOKING_MIN_LEAD_MINUTES = 60;
export { BOOKING_SLOTS };
export type { BookingSlot, DateIssue, SlotAvailability };

const DEFAULT_DURATION = 60;
const EXPIRY_REASON = 'Batas waktu pembayaran habis.';

function jakartaToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

function jakartaNowMinutes(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function isValidSlot(value: unknown): value is BookingSlot {
  return typeof value === 'string' && (BOOKING_SLOTS as readonly string[]).includes(value);
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d! + days));
  return date.toISOString().slice(0, 10);
}

export function validateBookingDate(isoDate: string): DateIssue | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate))
    return { code: 'INVALID_DATE', message: 'Tanggal tidak valid.' };
  const [y, m, d] = isoDate.split('-').map(Number);
  const parsed = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m! - 1 ||
    parsed.getUTCDate() !== d
  )
    return { code: 'INVALID_DATE', message: 'Tanggal tidak valid.' };

  const today = jakartaToday();
  if (isoDate < today)
    return { code: 'PAST_DATE', message: 'Tanggal sudah lewat.' };
  if (isoDate > addDays(today, BOOKING_MAX_DAYS_AHEAD))
    return {
      code: 'TOO_FAR',
      message: `Tanggal maksimal ${BOOKING_MAX_DAYS_AHEAD} hari ke depan.`,
    };
  return null;
}

export function slotStartMinutes(slot: BookingSlot): number {
  const [h, m] = slot.split(':').map(Number);
  return h! * 60 + m!;
}

// A same-day slot is closed once the lead time has passed.
export function isSlotLeadTimePassed(isoDate: string, slot: BookingSlot): boolean {
  if (isoDate !== jakartaToday()) return false;
  return jakartaNowMinutes() + BOOKING_MIN_LEAD_MINUTES > slotStartMinutes(slot);
}

// Deadlock / lock-wait are expected under concurrent submissions; they map to
// the same "try a different slot" conflict answer instead of a 500.
// Drizzle wraps driver errors in `cause`; telusur terbatas agar cycle aman.
export function isLockConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6; depth += 1) {
    if (current === null || typeof current !== 'object' || seen.has(current)) return false;
    seen.add(current);
    const carrier = current as { errno?: unknown; cause?: unknown };
    if (carrier.errno === 1213 || carrier.errno === 1205) return true;
    current = carrier.cause;
  }
  return false;
}

function createSlotUsage(): Record<BookingSlot, number> {
  return Object.fromEntries(BOOKING_SLOTS.map((slot) => [slot, 0])) as Record<BookingSlot, number>;
}

function peakUsage(
  intervals: BookingInterval[],
  duration: number,
): Record<(typeof BOOKING_SLOTS)[number], number> {
  return Object.fromEntries(
    BOOKING_SLOTS.map((time) => {
      const start = slotStartMinutes(time);
      const end = start + duration;
      const events: [number, number][] = [];
      for (const booking of intervals) {
        const busyStart = booking.start;
        const busyEnd = busyStart + booking.duration;
        if (busyStart < end && busyEnd > start)
          events.push([Math.max(start, busyStart), 1], [Math.min(end, busyEnd), -1]);
      }
      // Half-open intervals: finishing exactly at another start is not an overlap.
      events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let current = 0;
      let peak = 0;
      for (const [, delta] of events) peak = Math.max(peak, (current += delta));
      return [time, peak];
    }),
  ) as Record<(typeof BOOKING_SLOTS)[number], number>;
}

export function createBookingAvailabilityService(
  repository: BookingAvailabilityRepositoryPort,
): BookingAvailabilityService {
  const capacityBoard = async (
    date: string,
    duration: number,
    excludeId = 0,
  ): Promise<CapacityBoard> => {
    const capacity = await repository.countActiveCleaners();
    const windowEndMinutes = slotStartMinutes('16:00') + duration;
    const intervals = await repository.overlappingBookingIntervals(date, windowEndMinutes, excludeId);
    return { usage: peakUsage(intervals, duration), capacity };
  };

  return {
    async slotUsage(isoDate) {
      const rows = await repository.slotUsageRows(isoDate);
      const usage = createSlotUsage();
      for (const row of rows) {
        if (row.slot in usage) usage[row.slot as BookingSlot] = row.total;
      }
      return usage;
    },

    async expireExpiredAwaitingBookings(): Promise<number> {
      const expired = await repository.selectExpiredHoldIds();
      if (expired.length === 0) return 0;
      const ids = expired.map((row) => row.id);
      await repository.cancelExpiredBookings(ids, EXPIRY_REASON);
      await repository.expirePendingPayments(ids);
      await repository.releaseReservedPromoUsages(ids);
      for (const row of expired) {
        if (row.promoId) await repository.decrementPromoUsedCount(row.promoId);
      }
      return ids.length;
    },

    capacityBoard(date, duration, excludeId = 0) {
      return capacityBoard(date, duration, excludeId);
    },

    async listAvailability(
      isoDate,
      serviceId?,
      customerId?,
    ): Promise<AvailabilityListView> {
      let serviceActive: boolean | null = null;
      let duration = DEFAULT_DURATION;
      if (serviceId) {
        const service = await repository.findService(serviceId);
        serviceActive = service === null ? false : Boolean(service.isActive);
        duration = service === null ? DEFAULT_DURATION : Number(service.durationMinutes ?? DEFAULT_DURATION);
      }

      const { usage, capacity } = await capacityBoard(isoDate, duration);

      const duplicates = new Set<string>();
      if (customerId && serviceId) {
        const slots = await repository.duplicateSlots(customerId, serviceId, isoDate);
        for (const slot of slots) duplicates.add(slot);
      }

      const slots: SlotAvailability[] = BOOKING_SLOTS.map((time) => {
        if (serviceId && serviceActive === false)
          return { time, available: false, reason: 'Layanan sedang tidak tersedia.' };
        if (isSlotLeadTimePassed(isoDate, time))
          return { time, available: false, reason: 'Waktu pemesanan sudah lewat.' };
        if (duplicates.has(time))
          return { time, available: false, reason: 'Anda sudah memesan layanan pada slot ini.' };
        if (usage[time] >= capacity)
          return { time, available: false, reason: 'Slot sudah penuh.' };
        return { time, available: true };
      });

      return { date: isoDate, slots, serviceActive };
    },
  };
}

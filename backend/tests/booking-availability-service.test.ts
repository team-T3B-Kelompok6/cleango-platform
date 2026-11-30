import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addDays,
  createBookingAvailabilityService,
  isLockConflict,
  isSlotLeadTimePassed,
  isValidSlot,
  validateBookingDate,
} from '../src/services/booking-availability.service.js';
import {
  BOOKING_SLOTS,
  type BookingAvailabilityRepositoryPort,
  type BookingInterval,
  type BookingSlot,
  type ExpiredHold,
  type SlotUsageRow,
} from '../src/types/booking-availability.js';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
const futureDate = addDays(today, 1);

type PortOptions = {
  service?: { isActive: boolean; durationMinutes: number } | null;
  capacity?: number;
  intervals?: BookingInterval[];
  duplicates?: string[];
  expired?: ExpiredHold[];
  usageRows?: SlotUsageRow[];
};

function makePort(options: PortOptions = {}) {
  const calls: string[] = [];
  const cancelIds: number[][] = [];
  const cancelReasons: string[] = [];
  const decrementIds: number[] = [];
  const port: BookingAvailabilityRepositoryPort = {
    slotUsageRows: vi.fn(async () => options.usageRows ?? []),
    findService: vi.fn(async () =>
      options.service === undefined
        ? { isActive: true, durationMinutes: 60 }
        : options.service,
    ),
    countActiveCleaners: vi.fn(async () => {
      calls.push('capacity');
      return options.capacity ?? 2;
    }),
    overlappingBookingIntervals: vi.fn(async () => {
      calls.push('intervals');
      return options.intervals ?? [];
    }),
    duplicateSlots: vi.fn(async () => {
      calls.push('duplicates');
      return options.duplicates ?? [];
    }),
    selectExpiredHoldIds: vi.fn(async () => {
      calls.push('select');
      return options.expired ?? [];
    }),
    cancelExpiredBookings: vi.fn(async (ids, reason) => {
      calls.push('cancel');
      cancelIds.push(ids);
      cancelReasons.push(reason);
    }),
    expirePendingPayments: vi.fn(async () => {
      calls.push('payments');
    }),
    releaseReservedPromoUsages: vi.fn(async () => {
      calls.push('promoUsages');
    }),
    decrementPromoUsedCount: vi.fn(async (promoId) => {
      calls.push('decrement');
      decrementIds.push(promoId);
    }),
  };
  return { port, calls, cancelIds, cancelReasons, decrementIds };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('aturan tanggal dan slot murni', () => {
  it('membedakan tanggal tidak valid, sudah lewat, dan batas 30 hari', () => {
    expect(validateBookingDate('2026-02-30')).toMatchObject({ code: 'INVALID_DATE' });
    expect(validateBookingDate('2026-13-01')).toMatchObject({ code: 'INVALID_DATE' });
    expect(validateBookingDate('2026-1-1')).toMatchObject({ code: 'INVALID_DATE' });
    expect(validateBookingDate(addDays(today, -1))).toMatchObject({ code: 'PAST_DATE' });
    expect(validateBookingDate(addDays(today, 30))).toBeNull();
    expect(validateBookingDate(addDays(today, 31))).toMatchObject({ code: 'TOO_FAR' });
  });

  it('addDays menyeberangi bulan dan tahun tanpa pergeseran zona', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('memberi batas lead time Jakarta secara strict dan hanya untuk hari ini', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T03:00:00Z'));
    expect(isSlotLeadTimePassed('2026-01-15', '10:00')).toBe(true);
    expect(isSlotLeadTimePassed('2026-01-15', '11:00')).toBe(false);
    expect(isSlotLeadTimePassed('2026-01-16', '08:00')).toBe(false);
  });

  it('hanya menerima slot terdaftar', () => {
    expect(isValidSlot('08:00')).toBe(true);
    expect(isValidSlot('10:30')).toBe(false);
    expect(isValidSlot(8)).toBe(false);
  });
});

describe('slotUsage', () => {
  it('memetakan baris slot dan mengabaikan slot di luar daftar', async () => {
    const { port } = makePort({
      usageRows: [
        { slot: '07:00', total: 4 },
        { slot: '08:00', total: 2 },
      ],
    });
    const service = createBookingAvailabilityService(port);

    const usage = await service.slotUsage(futureDate);

    expect(usage['08:00']).toBe(2);
    expect(usage['09:00']).toBe(0);
    expect(Object.keys(usage)).toHaveLength(BOOKING_SLOTS.length);
    expect('07:00' in usage).toBe(false);
  });
});

describe('listAvailability', () => {
  it('tidak mencari layanan atau duplikat saat serviceId dan customerId falsy', async () => {
    const { port } = makePort({ capacity: 2 });
    const service = createBookingAvailabilityService(port);

    const view = await service.listAvailability(futureDate, 0, 0);

    expect(port.findService).not.toHaveBeenCalled();
    expect(port.duplicateSlots).not.toHaveBeenCalled();
    expect(view.serviceActive).toBeNull();
    expect(view.slots.every((slot) => slot.available)).toBe(true);
  });

  it('layanan hilang tetap false dan menutup semua slot', async () => {
    const { port } = makePort({ service: null, capacity: 2 });
    const service = createBookingAvailabilityService(port);

    const view = await service.listAvailability(futureDate, 7);

    expect(view.serviceActive).toBe(false);
    expect(view.slots.every((slot) => slot.reason === 'Layanan sedang tidak tersedia.')).toBe(true);
  });

  it('memakai durasi layanan dan memilih alasan sesuai precedence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T02:00:00Z'));
    const { port } = makePort({
      service: { isActive: true, durationMinutes: 120 },
      capacity: 0,
      intervals: [{ start: 600, duration: 120 }],
      duplicates: ['10:00'],
    });
    const service = createBookingAvailabilityService(port);

    const view = await service.listAvailability('2026-01-15', 2, 10);

    const byTime = new Map(view.slots.map((slot) => [slot.time, slot]));
    expect(byTime.get('09:00')).toMatchObject({ available: false, reason: 'Waktu pemesanan sudah lewat.' });
    expect(byTime.get('10:00')).toMatchObject({ available: false, reason: 'Anda sudah memesan layanan pada slot ini.' });
    expect(byTime.get('11:00')).toMatchObject({ available: false, reason: 'Slot sudah penuh.' });
    expect(port.overlappingBookingIntervals).toHaveBeenCalledWith('2026-01-15', 1080, 0);
  });

  it('gagal tertutup saat kapasitas nol', async () => {
    const { port } = makePort({ capacity: 0 });
    const service = createBookingAvailabilityService(port);

    const view = await service.listAvailability(futureDate, 2);

    expect(view.slots.every((slot) => slot.reason === 'Slot sudah penuh.')).toBe(true);
  });

  it('menandai duplikat pelanggan hanya untuk layanan yang sama', async () => {
    const { port } = makePort({ capacity: 5, duplicates: ['10:00'] });
    const service = createBookingAvailabilityService(port);

    const view = await service.listAvailability(futureDate, 2, 10);

    expect(view.slots.find((slot) => slot.time === '10:00')).toMatchObject({
      available: false,
      reason: 'Anda sudah memesan layanan pada slot ini.',
    });
    expect(view.slots.find((slot) => slot.time === '11:00')?.available).toBe(true);
  });

  it('menghitung peak overlap, bukan total booking yang beririsan', async () => {
    const service = createBookingAvailabilityService(
      makePort({
        capacity: 2,
        intervals: [
          { start: 600, duration: 30 },
          { start: 630, duration: 30 },
        ],
      }).port,
    );

    const view = await service.listAvailability(futureDate, 2);
    expect(view.slots.find((slot) => slot.time === '10:00')?.available).toBe(true);
  });

  it('menolak peak overlap dan mengizinkan ujung interval yang bersentuhan', async () => {
    const overlapping = createBookingAvailabilityService(
      makePort({
        capacity: 2,
        intervals: [
          { start: 600, duration: 60 },
          { start: 630, duration: 60 },
        ],
      }).port,
    );
    const adjacent = createBookingAvailabilityService(
      makePort({
        capacity: 2,
        intervals: [
          { start: 600, duration: 60 },
          { start: 660, duration: 60 },
        ],
      }).port,
    );

    const overlapView = await overlapping.listAvailability(futureDate, 2);
    const adjacentView = await adjacent.listAvailability(futureDate, 2);

    expect(overlapView.slots.find((slot) => slot.time === '10:00')?.available).toBe(false);
    expect(adjacentView.slots.find((slot) => slot.time === '10:00')?.available).toBe(true);
  });

  it('memasukkan interval lintas hari hanya pada slot yang benar', async () => {
    const service = createBookingAvailabilityService(
      makePort({
        capacity: 1,
        intervals: [{ start: -60, duration: 600 }],
      }).port,
    );

    const view = await service.listAvailability(futureDate, 2);
    const byTime = new Map(view.slots.map((slot) => [slot.time, slot]));

    expect(byTime.get('08:00')).toMatchObject({ available: false, reason: 'Slot sudah penuh.' });
    expect(byTime.get('09:00')?.available).toBe(true);
  });
});

describe('expireExpiredAwaitingBookings', () => {
  it('menjalankan leaf query berurutan, meneruskan alasan, dan menurunkan promo sekali per baris terpilih', async () => {
    const { port, calls, cancelIds, cancelReasons, decrementIds } = makePort({
      expired: [
        { id: 101, promoId: 5 },
        { id: 102, promoId: 5 },
      ],
    });
    const service = createBookingAvailabilityService(port);

    await expect(service.expireExpiredAwaitingBookings()).resolves.toBe(2);

    expect(calls).toEqual(['select', 'cancel', 'payments', 'promoUsages', 'decrement', 'decrement']);
    expect(cancelIds).toEqual([[101, 102]]);
    expect(cancelReasons).toEqual(['Batas waktu pembayaran habis.']);
    expect(decrementIds).toEqual([5, 5]);
  });

  it('tidak menulis apa pun saat tidak ada hold lewat', async () => {
    const { port, calls } = makePort({ expired: [] });
    const service = createBookingAvailabilityService(port);

    await expect(service.expireExpiredAwaitingBookings()).resolves.toBe(0);
    expect(calls).toEqual(['select']);
  });

  it('melewati decrement saat promo null atau 0', async () => {
    const { port, decrementIds } = makePort({
      expired: [
        { id: 1, promoId: null },
        { id: 2, promoId: 0 },
      ],
    });
    const service = createBookingAvailabilityService(port);

    await expect(service.expireExpiredAwaitingBookings()).resolves.toBe(2);
    expect(decrementIds).toEqual([]);
  });

  it('menurunkan ID positif berulang satu kali per baris dengan urutan yang sama', async () => {
    const { port, decrementIds } = makePort({
      expired: [
        { id: 1, promoId: 7 },
        { id: 2, promoId: null },
        { id: 3, promoId: 7 },
      ],
    });
    const service = createBookingAvailabilityService(port);

    await expect(service.expireExpiredAwaitingBookings()).resolves.toBe(3);
    expect(decrementIds).toEqual([7, 7]);
  });
});

describe('isLockConflict', () => {
  it('memetakan errno 1213 dan 1205 langsung atau lewat cause', () => {
    expect(isLockConflict({ errno: 1213 })).toBe(true);
    expect(isLockConflict({ errno: 1205 })).toBe(true);
    expect(isLockConflict({ cause: { errno: 1213 } })).toBe(true);
    expect(isLockConflict({ cause: { cause: { cause: { errno: 1205 } } } })).toBe(true);
  });

  it('tidak memetakan errno lain, tipe lain, atau cycle', () => {
    const cycle: { cause?: unknown } = {};
    cycle.cause = cycle;

    expect(isLockConflict({ errno: 1214 })).toBe(false);
    expect(isLockConflict({ errno: '1213' })).toBe(false);
    expect(isLockConflict({ message: 'deadlock' })).toBe(false);
    expect(isLockConflict(cycle)).toBe(false);
    expect(isLockConflict(null)).toBe(false);
  });
});

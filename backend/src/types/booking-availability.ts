import type { LeasedDatabase, LeasedTransaction } from './connection-lease.js';

export type BookingAvailabilityExecutor = LeasedDatabase | LeasedTransaction;

// Hourly slots so customers have more choice; matches the mobile selector.
export const BOOKING_SLOTS = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
] as const;

export type BookingSlot = (typeof BOOKING_SLOTS)[number];

export interface SlotAvailability {
  time: BookingSlot;
  available: boolean;
  reason?: string;
}

export interface DateIssue {
  code: 'INVALID_DATE' | 'PAST_DATE' | 'TOO_FAR';
  message: string;
}

export interface BookingServiceAvailability {
  isActive: boolean;
  durationMinutes: number;
}

export interface BookingInterval {
  start: number;
  duration: number;
}

export interface ExpiredHold {
  id: number;
  promoId: number | null;
}

export interface SlotUsageRow {
  slot: string;
  total: number;
}

export interface BookingAvailabilityRepositoryPort {
  slotUsageRows(isoDate: string): Promise<SlotUsageRow[]>;
  findService(serviceId: number): Promise<BookingServiceAvailability | null>;
  countActiveCleaners(): Promise<number>;
  overlappingBookingIntervals(
    date: string,
    windowEndMinutes: number,
    excludeId: number,
  ): Promise<BookingInterval[]>;
  duplicateSlots(
    customerId: number,
    serviceId: number,
    isoDate: string,
  ): Promise<string[]>;
  selectExpiredHoldIds(): Promise<ExpiredHold[]>;
  cancelExpiredBookings(ids: number[], reason: string): Promise<void>;
  expirePendingPayments(ids: number[]): Promise<void>;
  releaseReservedPromoUsages(ids: number[]): Promise<void>;
  decrementPromoUsedCount(promoId: number): Promise<void>;
}

export interface CapacityBoard {
  usage: Record<BookingSlot, number>;
  capacity: number;
}

export interface AvailabilityListView {
  date: string;
  slots: SlotAvailability[];
  serviceActive: boolean | null;
}

export interface BookingAvailabilityService {
  slotUsage(isoDate: string): Promise<Record<BookingSlot, number>>;
  expireExpiredAwaitingBookings(): Promise<number>;
  capacityBoard(
    date: string,
    duration: number,
    excludeId?: number,
  ): Promise<CapacityBoard>;
  listAvailability(
    isoDate: string,
    serviceId?: number | null,
    customerId?: number,
  ): Promise<AvailabilityListView>;
}

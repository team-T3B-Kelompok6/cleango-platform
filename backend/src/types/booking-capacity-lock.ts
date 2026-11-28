export const BOOKING_CAPACITY_LOCK_NAME = 'cleango_booking_capacity';

export const BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS = 5;

export type BookingCapacityLockResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'LOCK_UNAVAILABLE' };

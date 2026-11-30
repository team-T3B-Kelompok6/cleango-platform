/** Existing bookings at the last report reset do not count as new activity. */
export function reportAfterBookingId(): number {
  const value = process.env.CLEANGO_REPORT_AFTER_BOOKING_ID?.trim() || '0';
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id)) {
    throw new Error('CLEANGO_REPORT_AFTER_BOOKING_ID harus berupa ID pesanan nonnegatif.');
  }
  return id;
}

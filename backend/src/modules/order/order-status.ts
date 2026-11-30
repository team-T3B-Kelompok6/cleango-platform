export type BookingStatus =
  | 'awaiting_payment'
  | 'confirmed'
  | 'assigned'
  | 'departed'
  | 'en_route'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'rescheduled';

// Forward order of the service flow. Callers separately enforce payment
// eligibility before assignment or work; cash need not be settled in advance.
const RANK: Record<BookingStatus, number> = {
  awaiting_payment: 0,
  confirmed: 1,
  assigned: 2,
  departed: 3,
  en_route: 4,
  in_progress: 5,
  completed: 6,
  cancelled: 6,
  rescheduled: 6,
};

const TERMINAL: BookingStatus[] = ['completed', 'cancelled'];

/** A repeated status is a no-op; a finished order never reopens. */
export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  if (from === to) return true;
  if (TERMINAL.includes(from)) return false;
  if (to === 'cancelled') return true;
  // Cancellation/reschedule policy (BE-B01) is not approved yet, so an order
  // cannot be parked in `rescheduled` directly.
  if (from === 'rescheduled') return to === 'confirmed';
  if (to === 'rescheduled' || to === 'awaiting_payment') return false;
  return RANK[to] > RANK[from];
}

export class OrderStatusTransitionError extends Error {
  constructor(
    public readonly from: BookingStatus,
    public readonly to: BookingStatus,
  ) {
    super(`ORDER_STATUS_BACKWARDS:${from}->${to}`);
  }
}

/** One label set for customer, admin and cleaner screens. */
export function statusLabel(status: string): string {
  switch (status) {
    case 'awaiting_payment':
      return 'Menunggu Pembayaran';
    case 'in_progress':
      return 'Sedang Dikerjakan';
    case 'completed':
      return 'Selesai';
    case 'cancelled':
      return 'Batal';
    case 'departed':
    case 'en_route':
      return 'Menuju Lokasi';
    case 'assigned':
      return 'Menunggu Lokasi';
    case 'rescheduled':
      return 'Dijadwalkan Ulang';
    default:
      return 'Menunggu Assign';
  }
}

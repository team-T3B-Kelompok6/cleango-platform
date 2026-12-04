import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/AppError.js';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  assign: vi.fn(),
  send: vi.fn(),
}));

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  return { database: drizzle({ client: { query: mocks.query } as never }) };
});
vi.mock('../src/modules/cleaner-task/cleaner-assignment.js', () => ({
  assignCleaner: mocks.assign,
  AssignmentConflictError: class extends Error {},
}));
vi.mock('../src/modules/cleaner-task/cleaner-assignment-whatsapp.js', () => ({
  sendAutomaticAssignmentLink: mocks.send,
}));

import { assignPendingBookings } from '../src/modules/cleaner-task/cleaner-auto-assignment.js';

describe('automatic cleaner assignment', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.assign.mockReset().mockResolvedValue(undefined);
    mocks.send.mockReset().mockResolvedValue('provider_accepted');
  });

  it('selects the next eligible cleaner if the first shift changes during assignment', async () => {
    mocks.query.mockResolvedValueOnce([[[101]], []]).mockResolvedValueOnce([[[3, '081000000001'], [7, '081000000002']], []]);
    mocks.assign.mockRejectedValueOnce(new AppError(409, 'Shift changed.', 'STAFF_SHIFT_MISMATCH'));
    expect(await assignPendingBookings(80)).toBe(0);
    expect(mocks.assign).toHaveBeenNthCalledWith(1, expect.objectContaining({
      bookingId: 101, cleanerId: 3, adminId: null,
    }));
    expect(mocks.assign).toHaveBeenNthCalledWith(2, expect.objectContaining({
      bookingId: 101, cleanerId: 7, adminId: null,
    }));
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      '081000000002', mocks.assign.mock.calls[1]![0].token,
    );
    const [bookingQuery] = mocks.query.mock.calls[0]!;
    const [candidateQuery] = mocks.query.mock.calls[1]!;
    expect(bookingQuery.sql).toContain('NOT EXISTS (SELECT 1 FROM cleaner_assignments');
    expect(bookingQuery.sql).toContain('> UTC_TIMESTAMP() + INTERVAL 7 HOUR');
    expect(bookingQuery.sql).toContain('`bookings`.`scheduled_date` = DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)');
    expect(bookingQuery.sql).toContain('<= DATE_ADD(UTC_TIMESTAMP() + INTERVAL 7 HOUR, INTERVAL 30 MINUTE)');
    expect(candidateQuery.sql).toContain('load_shift.is_daily = true OR load_shift.schedule_date');
    expect(candidateQuery.sql).toContain('load_shift.start_time <= booked.scheduled_start_time');
  });

  it('leaves the booking in the queue when nobody covers its shift', async () => {
    mocks.query.mockResolvedValueOnce([[[102]], []]).mockResolvedValueOnce([[], []]);
    await assignPendingBookings(0);
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('moves past an already assigned booking without replacing the cleaner', async () => {
    mocks.query.mockResolvedValueOnce([[[103]], []]).mockResolvedValueOnce([[[3], [7]], []]);
    mocks.assign.mockRejectedValueOnce(new AppError(409, 'Booking changed.', 'AUTO_ASSIGN_NOT_READY'));
    await assignPendingBookings(0);
    expect(mocks.assign).toHaveBeenCalledTimes(1);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insertSchedule, updateScheduleById } from '../src/modules/schedule/schedule.model.js';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan, transaksi dan lock dapat diamati.
const harness = vi.hoisted(() => {
  type CleanerRow = { id: number; name: string };
  type ShiftRow = {
    id: number;
    cleanerId: number;
    date: string;
    start: string;
    end: string;
    status: string;
  };
  type Statement = { sql: string; params: unknown[] };

  const statements: Statement[] = [];
  const state = {
    statements,
    begins: 0,
    commits: 0,
    rollbacks: 0,
    nextId: 1,
    cleaners: [] as CleanerRow[],
    shifts: [] as ShiftRow[],
  };

  function shiftRow(shift: ShiftRow): unknown[] {
    return [shift.cleanerId, shift.date, shift.start, shift.end, shift.status];
  }

  function scheduleRow(shift: ShiftRow): unknown[] {
    const cleaner = state.cleaners.find((item) => item.id === shift.cleanerId);
    return [
      shift.id,
      shift.cleanerId,
      cleaner?.name ?? '',
      shift.date,
      shift.start,
      shift.end,
      shift.status,
    ];
  }

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    const text = sql.replace(/`/g, '').toLowerCase();

    if (text.startsWith('begin')) {
      state.begins += 1;
      return [{}, undefined];
    }
    if (text.startsWith('commit')) {
      state.commits += 1;
      return [{}, undefined];
    }
    if (text.startsWith('rollback')) {
      state.rollbacks += 1;
      return [{}, undefined];
    }

    if (text.includes('from cleaners')) {
      if (text.includes('name = ?')) {
        const row = state.cleaners.find((item) => item.name === String(params[0]));
        return [row ? [[row.id]] : [], undefined];
      }
      const id = Number(params[0]);
      const row = state.cleaners.find((item) => item.id === id);
      return [row ? [row.id] : [], undefined];
    }

    if (text.includes('from staff_shifts')) {
      if (text.includes('inner join cleaners')) {
        const id = Number(params[0]);
        const shift = state.shifts.find((item) => item.id === id);
        return [shift ? [scheduleRow(shift)] : [], undefined];
      }
      if (text.includes('cleaner_id = ?') && text.includes('schedule_date = ?')) {
        const cleanerId = Number(params[0]);
        const targetDate = String(params[1]);
        const newEnd = String(params[2]);
        const newStart = String(params[3]);
        const excludeId = text.includes("id <> ?") ? Number(params[5]) : undefined;
        const found = state.shifts.find((shift) =>
          shift.cleanerId === cleanerId &&
          shift.date === targetDate &&
          shift.status !== 'Nonaktif' &&
          (excludeId === undefined || shift.id !== excludeId) &&
          shift.start < newEnd &&
          shift.end > newStart,
        );
        return [found ? [[found.id]] : [], undefined];
      }
      const id = Number(params[0]);
      const shift = state.shifts.find((item) => item.id === id);
        return [shift ? [shiftRow(shift)] : [], undefined];
    }

    if (text.startsWith('insert into staff_shifts')) {
      const id = state.nextId++;
      state.shifts.push({
        id,
        cleanerId: Number(params[0]),
        date: String(params[1]),
        start: String(params[2]),
        end: String(params[3]),
        status: String(params[4]),
      });
      return [{ insertId: id, affectedRows: 1 }, undefined];
    }

    if (text.startsWith('update staff_shifts')) {
      const id = Number(params[params.length - 1]);
      const shift = state.shifts.find((item) => item.id === id);
      if (shift) {
        const setPart = text.match(/set (.*) where/)?.[1] ?? '';
        let index = 0;
        for (const field of setPart.split(',').map((part) => part.trim())) {
          if (field === 'schedule_date = ?') shift.date = String(params[index++]);
          else if (field === 'start_time = ?') shift.start = String(params[index++]);
          else if (field === 'end_time = ?') shift.end = String(params[index++]);
          else if (field === 'status = ?') shift.status = String(params[index++]);
          else if (field === 'cleaner_id = ?') shift.cleanerId = Number(params[index++]);
          else index++;
        }
      }
      return [{ affectedRows: shift ? 1 : 0 }, undefined];
    }

    if (text.startsWith('delete from staff_shifts')) {
      const id = Number(params[0]);
      const index = state.shifts.findIndex((item) => item.id === id);
      if (index >= 0) state.shifts.splice(index, 1);
      return [{ affectedRows: index >= 0 ? 1 : 0 }, undefined];
    }

    return [{}, undefined];
  }

  function sqlOf(query: { sql: string } | string): string {
    return typeof query === 'string' ? query : query.sql;
  }

  const connection = {
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
    release() {},
    end() {},
  };

  const pool = {
    async getConnection() {
      return connection;
    },
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
    end() {},
  };

  return { state, pool };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

const staffName = 'Petugas Uji';
const date = '2099-01-15';

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.begins = 0;
  harness.state.commits = 0;
  harness.state.rollbacks = 0;
  harness.state.nextId = 1;
  harness.state.cleaners = [{ id: 1, name: staffName }];
  harness.state.shifts = [];
});

describe('schedule conflict handling', () => {
  it('allows touching intervals', async () => {
    const first = await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' });
    const second = await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '10.00–12.00 WIB' });
    expect(second.id).toBeTruthy();
    expect(first.id).not.toBe(second.id);
  });

  it('rejects overlapping intervals', async () => {
    await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' });
    await expect(
      insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '09.00–11.00 WIB' }),
    ).rejects.toThrow('SHIFT_CONFLICT');
  });

  it('allows editing a shift to its own interval', async () => {
    const first = await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' });
    const edited = await updateScheduleById(Number(first.id), { time: '08.00–10.00 WIB' });
    expect(edited?.id).toBe(first.id);
  });

  it('excludes inactive shifts from conflicts and handles reactivation', async () => {
    await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' });
    const inactive = await insertSchedule({ date, staff: staffName, status: 'Nonaktif', time: '09.00–11.00 WIB' });
    await expect(updateScheduleById(Number(inactive.id), { status: 'Terjadwal' }))
      .rejects.toThrow('SHIFT_CONFLICT');
  });

  it('locks cleaner before shift rows', async () => {
    await insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' });
    const lockOrder = harness.state.statements
      .map((statement) => statement.sql)
      .filter((sql) => sql.toLowerCase().includes('for update'));
    expect(lockOrder.length).toBeGreaterThan(0);
    expect(lockOrder[0]).toContain('cleaners');
    expect(lockOrder.some((sql) => sql.includes('staff_shifts'))).toBe(true);
  });
});

import { asc, countDistinct, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleaners } from '../models/cleaners.js';
import { staffShifts } from '../models/staff-shifts.js';
import type {
  StaffInsertFields,
  StaffRecord,
  StaffWriteFields,
} from '../types/staff.js';

type StaffDb = typeof database;
export type StaffExecutor = Pick<
  StaffDb,
  'select' | 'insert' | 'update' | 'delete'
>;

const trainers = alias(cleaners, 'trainers');

// Proyeksi internal: status database dan skills JSON.
// Pemetaan ke DTO publik (status API, array skills) ada di service.
const STAFF_COLUMNS = {
  id: cleaners.id,
  name: cleaners.name,
  phone: cleaners.phone,
  area: cleaners.area,
  photoUrl: cleaners.photoUrl,
  trainerId: cleaners.trainerId,
  trainerName: trainers.name,
  trainerSkills: trainers.skills,
  skills: cleaners.skills,
  databaseStatus: cleaners.status,
  active: cleaners.isActive,
} as const;

// Derived aggregate: satu baris per petugas dengan booking completed.
function completedCounts(executor: StaffExecutor) {
  return executor
    .select({
      cleanerId: cleanerAssignments.cleanerId,
      total: countDistinct(bookings.id).as('total'),
    })
    .from(cleanerAssignments)
    .innerJoin(bookings, eq(bookings.id, cleanerAssignments.bookingId))
    .where(eq(bookings.status, 'completed'))
    .groupBy(cleanerAssignments.cleanerId)
    .as('completed_counts');
}

function staffSelect(executor: StaffExecutor) {
  const completed = completedCounts(executor);
  return executor
    .select({
      ...STAFF_COLUMNS,
      completedBookings: sql<number>`COALESCE(${completed.total}, 0)`.mapWith(
        Number,
      ),
      hasUpcomingShift: sql<number>`EXISTS (
        SELECT 1 FROM ${staffShifts}
        WHERE ${staffShifts.cleanerId} = ${cleaners.id}
          AND ${staffShifts.status} <> 'Nonaktif'
          AND (${staffShifts.isDaily} = TRUE OR
               ${staffShifts.scheduleDate} >= DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))
      )`.mapWith(Number),
    })
    .from(cleaners)
    .leftJoin(trainers, eq(cleaners.trainerId, trainers.id))
    .leftJoin(completed, eq(cleaners.id, completed.cleanerId));
}

export function createStaffRepository(executor: StaffExecutor) {
  return {
    async list(): Promise<StaffRecord[]> {
      // Urutan penambahan: createdAt lalu id sebagai penentu rentang sama.
      const rows = await staffSelect(executor).orderBy(
        asc(cleaners.createdAt),
        asc(cleaners.id),
      );
      return rows as StaffRecord[];
    },

    async findById(id: number): Promise<StaffRecord | null> {
      const rows = await staffSelect(executor)
        .where(eq(cleaners.id, id))
        .limit(1);
      const row = rows[0] as StaffRecord | undefined;
      return row ?? null;
    },

    async insert(fields: StaffInsertFields): Promise<number> {
      const [result] = await executor.insert(cleaners).values({
        name: fields.name,
        phone: fields.phone,
        area: fields.area,
        photoUrl: fields.photoUrl,
        trainerId: fields.trainerId,
        skills: fields.skills,
        status: fields.status,
        isActive: fields.isActive,
      });
      return Number(result.insertId);
    },

    async updateById(id: number, fields: StaffWriteFields): Promise<boolean> {
      const values: StaffWriteFields = {};
      if (fields.name !== undefined) values.name = fields.name;
      if (fields.phone !== undefined) values.phone = fields.phone;
      if (fields.area !== undefined) values.area = fields.area;
      if (fields.photoUrl !== undefined) values.photoUrl = fields.photoUrl;
      if (fields.trainerId !== undefined) values.trainerId = fields.trainerId;
      if (fields.skills !== undefined) values.skills = fields.skills;
      if (fields.status !== undefined) values.status = fields.status;
      if (fields.isActive !== undefined) values.isActive = fields.isActive;

      // Selalu UPDATE: payload ada, atau self-assignment name = name bila kosong.
      // FOUND_ROWS mysql2 membuat baris yang cocok terhitung; affectedRows menentukan matched.
      const [result] = await executor
        .update(cleaners)
        .set(
          Object.keys(values).length > 0
            ? values
            : { name: sql`${cleaners.name}` },
        )
        .where(eq(cleaners.id, id));
      return result.affectedRows > 0;
    },

    async deleteById(id: number): Promise<boolean> {
      const [result] = await executor
        .delete(cleaners)
        .where(eq(cleaners.id, id));
      return result.affectedRows > 0;
    },
  };
}

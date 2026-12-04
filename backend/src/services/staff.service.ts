import { database } from '../config/database.js';
import { eq } from 'drizzle-orm';
import { AppError } from '../lib/AppError.js';
import { createStaffRepository } from '../repositories/staff.repository.js';
import { findServices } from './catalog-service.service.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import type {
  Staff,
  StaffDatabaseStatus,
  StaffInput,
  StaffRecord,
  StaffStatus,
  StaffWriteFields,
} from '../types/staff.js';

const repository = createStaffRepository(database);

function apiStatus(row: StaffRecord): StaffStatus {
  if (!row.active) return 'Nonaktif';
  if (row.databaseStatus === 'available') return 'Tersedia';
  if (row.databaseStatus === 'busy') return 'Bertugas';
  return 'Masa Training';
}

function databaseStatus(status: StaffStatus): {
  status: StaffDatabaseStatus;
  active: boolean;
} {
  if (status === 'Tersedia') return { status: 'available', active: true };
  if (status === 'Bertugas') return { status: 'busy', active: true };
  if (status === 'Masa Training') return { status: 'offline', active: true };
  return { status: 'offline', active: false };
}

function parseSkills(value: string | null, available: Set<string>): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => available.has(item))
      : [];
  } catch {
    return [];
  }
}

async function availableSkillNames(): Promise<Set<string>> {
  const services = await findServices({
    search: null,
    categoryId: null,
    activeOnly: false,
  });
  return new Set(services.map((service) => service.name.trim()));
}

function mapStaff(row: StaffRecord, available: Set<string>): Staff {
  const status = apiStatus(row);
  return {
    id: String(row.id),
    name: row.name,
    phone: row.phone,
    area: row.area,
    photoUrl: row.photoUrl ?? null,
    trainerId: row.trainerId == null ? null : String(row.trainerId),
    trainerName: row.trainerName ?? null,
    mentorMaterials: parseSkills(row.trainerSkills, available),
    skills: status === 'Masa Training' ? [] : parseSkills(row.skills, available),
    status,
    completedBookings: Number(row.completedBookings ?? 0),
    hasUpcomingShift: row.hasUpcomingShift === 1,
  };
}

function writeFields(input: Partial<StaffInput>): StaffWriteFields {
  const fields: StaffWriteFields = {};
  if (input.name !== undefined) fields.name = input.name;
  if (input.phone !== undefined) fields.phone = input.phone;
  if (input.area !== undefined) fields.area = input.area;
  if (input.photoUrl !== undefined) fields.photoUrl = input.photoUrl;
  if (input.trainerId !== undefined) fields.trainerId = input.trainerId;
  if (input.status === 'Masa Training') fields.skills = '[]';
  else if (input.skills !== undefined) fields.skills = JSON.stringify(input.skills);
  if (input.status !== undefined) {
    const mapped = databaseStatus(input.status);
    fields.status = mapped.status;
    fields.isActive = mapped.active;
  }
  return fields;
}

export async function listStaff(): Promise<Staff[]> {
  const [rows, available] = await Promise.all([
    repository.list(),
    availableSkillNames(),
  ]);
  return rows.map((row) => mapStaff(row, available));
}

export async function findStaff(id: number): Promise<Staff | null> {
  const row = await repository.findById(id);
  return row ? mapStaff(row, await availableSkillNames()) : null;
}

export async function insertStaff(input: StaffInput): Promise<Staff> {
  const mapped = databaseStatus(input.status);
  const id = await repository.insert({
    name: input.name,
    phone: input.phone,
    area: input.area,
    photoUrl: input.photoUrl ?? null,
    trainerId: input.trainerId ?? null,
    skills: JSON.stringify(input.status === 'Masa Training' ? [] : input.skills ?? []),
    status: mapped.status,
    isActive: mapped.active,
  });
  const staff = await findStaff(id);
  if (!staff) throw new Error('Petugas gagal dibaca setelah dibuat');
  return staff;
}

export async function updateStaffById(
  id: number,
  input: Partial<StaffInput>,
): Promise<Staff | null> {
  const fields = writeFields(input);
  const updated = await repository.updateById(id, fields);
  if (!updated) return null;
  return findStaff(id);
}

export async function deleteStaffById(id: number): Promise<boolean> {
  const existingAssignments = await database
    .select()
    .from(cleanerAssignments)
    .where(eq(cleanerAssignments.cleanerId, id))
    .limit(1);
  if (existingAssignments.length > 0)
    throw new AppError(
      409,
      'Petugas masih memiliki penugasan. Pindahkan penugasan terlebih dahulu.',
      'STAFF_HAS_ASSIGNMENTS',
    );
  return repository.deleteById(id);
}

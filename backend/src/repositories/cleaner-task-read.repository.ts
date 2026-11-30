import { and, desc, eq, sql } from 'drizzle-orm';
import { databaseInstant } from '../db/database-instant.js';
import type { database } from '../config/database.js';
import { addresses } from '../models/addresses.js';
import { bookings } from '../models/bookings.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleanerTaskStages } from '../models/cleaner-task-stages.js';
import { cleaners } from '../models/cleaners.js';
import { services } from '../models/services.js';
import { users } from '../models/users.js';
import type { LinkStatus } from '../types/cleaner-task-read.js';

type TaskReadDb = typeof database;
export type TaskReadExecutor = Pick<TaskReadDb, 'select'>;

// Baris mentah hasil join: Drizzle mengembalikan Date untuk kolom datetime,
// decimal sebagai string, dan ekspresi SQL sesuai anotasi generiknya.
// Normalisasi ke tipe domain dilakukan service.
export interface TaskReadRecord {
  assignmentId: number;
  bookingId: number;
  customerId: number;
  cleanerId: number;
  linkStatus: LinkStatus;
  linkExpiresAt: Date;
  linkTokenEnc: string | null;
  departedAt: Date | null;
  arrivedAt: Date | null;
  startedAt: number | null;
  completedAt: Date | null;
  updatedAt: Date;
  orderStatus: string;
  customerName: string;
  customerPhone: string | null;
  address: string | null;
  serviceName: string;
  serviceDurationMinutes: number;
  staffName: string;
  orderDate: string;
  orderTime: string;
  notes: string;
  locationSharingStartedAt: Date | null;
  latitude: string | null;
  longitude: string | null;
  locationUpdatedAt: number | null;
  destinationLatitude: string | null;
  destinationLongitude: string | null;
  summary: string | null;
  reportChecked: number | null;
}

// Ekspresi tampilan alamat yang sama dengan addressSql('a'): kota/provinsi
// hanya ditambahkan bila teks jalan belum memuatnya.
const addressDisplay = sql<string | null>`TRIM(CONCAT_WS(', ',
  NULLIF(TRIM(${addresses.streetAddress}), ''),
  CASE
    WHEN ${addresses.city} IS NULL OR TRIM(${addresses.city}) = ''
      OR ${addresses.streetAddress} LIKE CONCAT('%', TRIM(${addresses.city}), '%')
    THEN NULL
    ELSE TRIM(${addresses.city})
  END,
  CASE
    WHEN ${addresses.province} IS NULL OR TRIM(${addresses.province}) = ''
      OR ${addresses.streetAddress} LIKE CONCAT('%', TRIM(${addresses.province}), '%')
    THEN NULL
    ELSE TRIM(${addresses.province})
  END
))`;

function taskSelection(executor: TaskReadExecutor) {
  return executor
    .select({
      assignmentId: cleanerAssignments.id,
      bookingId: bookings.id,
      customerId: bookings.customerId,
      cleanerId: cleanerAssignments.cleanerId,
      linkStatus: cleanerAssignments.linkStatus,
      linkExpiresAt: cleanerAssignments.linkExpiresAt,
      linkTokenEnc: cleanerAssignments.linkTokenEnc,
      departedAt: databaseInstant(cleanerTaskStages.departedAt),
      arrivedAt: databaseInstant(cleanerTaskStages.arrivedAt),
      startedAt:
        sql<number | null>`UNIX_TIMESTAMP(${cleanerTaskStages.startedAt}) * 1000`,
      completedAt: databaseInstant(cleanerTaskStages.completedAt),
      updatedAt: databaseInstant(cleanerAssignments.updatedAt),
      orderStatus: bookings.status,
      customerName:
        sql<string>`COALESCE(NULLIF(TRIM(${addresses.recipientName}), ''), ${users.name})`,
      customerPhone:
        sql<string | null>`COALESCE(NULLIF(TRIM(${addresses.recipientPhone}), ''), ${users.phone})`,
      address: addressDisplay,
      serviceName: services.name,
      serviceDurationMinutes:
        sql<number>`COALESCE(${bookings.serviceDurationMinutes}, ${services.durationMinutes})`,
      staffName: cleaners.name,
      orderDate: sql<string>`DATE_FORMAT(${bookings.scheduledDate}, '%Y-%m-%d')`,
      orderTime: sql<string>`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`,
      notes: sql<string>`COALESCE(${bookings.customerNotes}, '')`,
      locationSharingStartedAt: cleanerAssignments.locationSharingStartedAt,
      latitude: cleanerTaskStages.latitude,
      longitude: cleanerTaskStages.longitude,
      // GPS is written as a UTC DATETIME by mysql2. Do not reinterpret it
      // through the session time zone (UNIX_TIMESTAMP does).
      locationUpdatedAt:
        sql<number | null>`TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', ${cleanerTaskStages.locationUpdatedAt}) DIV 1000`,
      destinationLatitude: addresses.latitude,
      destinationLongitude: addresses.longitude,
      summary: cleanerTaskStages.summary,
      reportChecked:
        sql<number | null>`CAST(${cleanerTaskStages.reportChecked} AS SIGNED)`,
    })
    .from(cleanerAssignments)
    .innerJoin(bookings, eq(bookings.id, cleanerAssignments.bookingId))
    .innerJoin(users, eq(users.id, bookings.customerId))
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(cleaners, eq(cleaners.id, cleanerAssignments.cleanerId))
    .leftJoin(addresses, eq(addresses.id, bookings.addressId))
    .leftJoin(
      cleanerTaskStages,
      eq(cleanerTaskStages.assignmentId, cleanerAssignments.id),
    );
}

export class CleanerTaskReadRepository {
  constructor(private readonly executor: TaskReadExecutor) {}

  async findAssignmentByTokenHash(
    hash: string,
  ): Promise<TaskReadRecord | null> {
    const [row] = await taskSelection(this.executor)
      .where(eq(cleanerAssignments.linkTokenHash, hash))
      .limit(1);
    return row ?? null;
  }

  // Nama historis: tidak memfilter link_status; 200 penugasan terbaru.
  async listActiveAssignments(): Promise<TaskReadRecord[]> {
    return taskSelection(this.executor)
      .orderBy(desc(cleanerAssignments.assignedAt))
      .limit(200);
  }

  async findCustomerTask(
    customerId: number,
    bookingId: number | string,
  ): Promise<TaskReadRecord | null> {
    const [row] = await taskSelection(this.executor)
      .where(
        and(
          eq(bookings.customerId, customerId),
          typeof bookingId === 'number'
            ? eq(bookings.id, bookingId)
            : eq(bookings.bookingCode, bookingId),
        ),
      )
      .limit(1);
    return row ?? null;
  }
}

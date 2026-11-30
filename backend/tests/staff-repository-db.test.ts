import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type Repo = typeof import('../src/repositories/staff.repository.js');
type Service = typeof import('../src/services/staff.service.js');
type DatabaseModule = typeof import('../src/config/database.js');
type CleanersModel = typeof import('../src/models/cleaners.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type AssignmentsModel = typeof import('../src/models/cleaner-assignments.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type ServicesModel = typeof import('../src/models/services.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');

const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

const stamp = Date.now();
const uniq = (tag: string): string =>
  `${tag}-${stamp}-${randomBytes(3).toString('hex')}`;
const phone = (index: number): string => `0812${stamp}${index}`;

suite('staff repository QA (RUN_DB_TESTS=1)', () => {
  let repo: ReturnType<Repo['createStaffRepository']>;
  let service: Service;
  let db: DatabaseModule['db'];
  let closeDatabase: (() => Promise<void>) | null = null;
  let cleaners: CleanersModel['cleaners'];
  let bookings: BookingsModel['bookings'];
  let cleanerAssignments: AssignmentsModel['cleanerAssignments'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let services: ServicesModel['services'];
  let serviceCategories: CategoriesModel['serviceCategories'];
  let qaVerified = false;

  const skillNames = [uniq('qa-carpentry'), uniq('qa-ac-repair')];
  const staffIds: number[] = [];
  const bookingIds: number[] = [];
  const assignmentIds: number[] = [];
  const userIds: number[] = [];
  const addressIds: number[] = [];
  const serviceIds: number[] = [];
  const categoryIds: number[] = [];

  function trackStaff(id: number): void {
    staffIds.push(id);
  }

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;

    // Instance QA dibuktikan sebelum DML; data uji hanya milik suite ini.
    await assertQaInstance(db.$client);
    qaVerified = true;

    repo = (
      await import('../src/repositories/staff.repository.js')
    ).createStaffRepository(db);
    service = await import('../src/services/staff.service.js');

    cleaners = (await import('../src/models/cleaners.js')).cleaners;
    bookings = (await import('../src/models/bookings.js')).bookings;
    cleanerAssignments = (
      await import('../src/models/cleaner-assignments.js')
    ).cleanerAssignments;
    users = (await import('../src/models/users.js')).users;
    addresses = (await import('../src/models/addresses.js')).addresses;
    services = (await import('../src/models/services.js')).services;
    serviceCategories = (
      await import('../src/models/service-categories.js')
    ).serviceCategories;

    const [category] = await db.insert(serviceCategories).values({
      name: uniq('qa-skills-category'),
      resource: 'services',
    });
    const categoryId = Number(category!.insertId);
    categoryIds.push(categoryId);
    for (const name of skillNames) {
      const [row] = await db.insert(services).values({
        categoryId,
        name,
        slug: name,
        price: '100000',
        durationMinutes: 60,
        isActive: true,
      });
      serviceIds.push(Number(row!.insertId));
    }
  });

  afterAll(async () => {
    try {
      if (!qaVerified || !db) return;
      if (assignmentIds.length > 0) {
        await db
          .delete(cleanerAssignments)
          .where(inArray(cleanerAssignments.id, assignmentIds));
      }
      if (bookingIds.length > 0) {
        await db.delete(bookings).where(inArray(bookings.id, bookingIds));
      }
      if (staffIds.length > 0) {
        await db
          .update(cleaners)
          .set({ trainerId: null })
          .where(inArray(cleaners.id, staffIds));
        await db.delete(cleaners).where(inArray(cleaners.id, staffIds));
      }
      if (serviceIds.length > 0) {
        await db.delete(services).where(inArray(services.id, serviceIds));
      }
      if (categoryIds.length > 0) {
        await db
          .delete(serviceCategories)
          .where(inArray(serviceCategories.id, categoryIds));
      }
      if (addressIds.length > 0) {
        await db.delete(addresses).where(inArray(addresses.id, addressIds));
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('menyimpan empat status berbeda lalu memetakan ke status API', async () => {
    const base = `QA Staff ${stamp}`;
    const tersedia = await service.insertStaff({
      name: `${base} A`,
      phone: phone(1),
      area: 'Malang',
      status: 'Tersedia',
      skills: [skillNames[0]!],
    });
    trackStaff(Number(tersedia.id));

    const bertugas = await service.insertStaff({
      name: `${base} B`,
      phone: phone(2),
      area: 'Malang',
      status: 'Bertugas',
    });
    trackStaff(Number(bertugas.id));

    const training = await service.insertStaff({
      name: `${base} C`,
      phone: phone(3),
      area: 'Malang',
      status: 'Masa Training',
      trainerId: Number(tersedia.id),
    });
    trackStaff(Number(training.id));

    const nonaktif = await service.insertStaff({
      name: `${base} D`,
      phone: phone(4),
      area: 'Malang',
      status: 'Nonaktif',
    });
    trackStaff(Number(nonaktif.id));

    expect(tersedia.status).toBe('Tersedia');
    expect(tersedia.skills).toEqual([skillNames[0]!]);
    expect(tersedia.photoUrl).toBeNull();

    expect(bertugas.status).toBe('Bertugas');
    expect(training.status).toBe('Masa Training');
    expect(training.trainerId).toBe(tersedia.id);
    expect(training.trainerName).toBe(tersedia.name);
    expect(training.mentorMaterials).toEqual([skillNames[0]!]);
    expect(nonaktif.status).toBe('Nonaktif');
  });

  it('list urut nama; seed lain ikut hadir tanpa merusak urutan fixture', async () => {
    const rows = await service.listStaff();
    const ours = rows
      .filter((row) => staffIds.includes(Number(row.id)))
      .map((row) => row.name);
    expect(ours).toEqual([...ours].sort());
    expect(new Set(ours).size).toBe(staffIds.length);
  });

  it('record internal memakai status database dan skills JSON mentah', async () => {
    const id = staffIds[0]!;
    const record = await repo.findById(id);
    expect(record?.databaseStatus).toBe('available');
    expect(record?.active).toBe(true);
    expect(record?.skills).toBe(JSON.stringify([skillNames[0]!]));

    const nonaktif = await repo.findById(staffIds[3]!);
    expect(nonaktif?.databaseStatus).toBe('offline');
    expect(nonaktif?.active).toBe(false);
  });

  it('update parsial mengubah hanya field yang dikirim', async () => {
    const id = staffIds[0]!;
    const before = await repo.findById(id);
    const updated = await service.updateStaffById(id, {
      name: `QA Staff ${stamp} A2`,
      area: 'Pasar Baru',
      photoUrl: '/uploads/qa-a.png',
      skills: [skillNames[1]!, skillNames[0]!],
    });
    expect(updated?.name).toBe(`QA Staff ${stamp} A2`);
    expect(updated?.area).toBe('Pasar Baru');
    expect(updated?.photoUrl).toBe('/uploads/qa-a.png');
    expect(updated?.skills).toEqual([skillNames[1]!, skillNames[0]!]);
    expect(updated?.phone).toBe(before?.phone);
    expect(updated?.status).toBe('Tersedia');

    const record = await repo.findById(id);
    expect(record?.skills).toBe(JSON.stringify([skillNames[1]!, skillNames[0]!]));
    expect(record?.trainerId).toBeNull();
  });

  it('hides an archived service in both the staff list and detail', async () => {
    await db.update(services)
      .set({ archivedAt: sql`UTC_TIMESTAMP()`, isActive: false })
      .where(eq(services.id, serviceIds[1]!));
    const id = staffIds[0]!;
    expect((await service.findStaff(id))?.skills).toEqual([skillNames[0]]);
    expect((await service.listStaff()).find((row) => row.id === String(id))?.skills)
      .toEqual([skillNames[0]]);
  });

  it('photoUrl null eksplisit tersimpan sebagai null', async () => {
    const id = staffIds[0]!;
    const updated = await service.updateStaffById(id, { photoUrl: null });
    expect(updated?.photoUrl).toBeNull();
    expect((await repo.findById(id))?.photoUrl).toBeNull();
  });

  it('mentor bisa diubah ke petugas fixture lain', async () => {
    const traineeId = staffIds[2]!;
    const mentorId = staffIds[1]!;
    const mentor = await service.findStaff(mentorId);
    const updated = await service.updateStaffById(traineeId, {
      trainerId: mentorId,
    });
    expect(updated?.trainerId).toBe(String(mentorId));
    expect(updated?.trainerName).toBe(mentor?.name);
    expect(updated?.status).toBe('Masa Training');
  });

  it('update nilai sama tetap mengembalikan baris (FOUND_ROWS)', async () => {
    const id = staffIds[0]!;
    const current = await service.findStaff(id);
    if (!current) throw new Error('fixture staf hilang');
    const updated = await service.updateStaffById(id, { name: current.name });
    expect(updated?.id).toBe(String(id));
    expect(updated?.phone).toBe(current.phone);

    expect(await repo.updateById(id, {})).toBe(true);
    const empty = await service.updateStaffById(id, {});
    expect(empty?.id).toBe(String(id));
    expect(empty?.name).toBe(current.name);
    expect(empty?.phone).toBe(current.phone);
    expect(empty?.status).toBe(current.status);
  });

  it('not found: find null, update null, delete false', async () => {
    const missing = 999_999_999;
    expect(await repo.findById(missing)).toBeNull();
    expect(await repo.updateById(missing, { name: 'Tidak Ada' })).toBe(false);
    expect(await repo.updateById(missing, {})).toBe(false);
    expect(await repo.deleteById(missing)).toBe(false);
    expect(await service.findStaff(missing)).toBeNull();
    expect(
      await service.updateStaffById(missing, { name: 'Tidak Ada' }),
    ).toBeNull();
    expect(await service.updateStaffById(missing, {})).toBeNull();
    expect(await service.deleteStaffById(missing)).toBe(false);
  });

  it('completedBookings menghitung booking completed saja', async () => {
    const [customer] = await db.insert(users).values({
      name: uniq('qa-staff-user'),
      email: `${uniq('qa-staff-user')}@test.local`,
      passwordHash: 'x',
      role: 'customer',
    });
    const customerId = Number(customer!.insertId);
    userIds.push(customerId);

    // Admin seed QA dipakai ulang hanya sebagai assignedBy; tidak dibuat/diubah.
    const [admin] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.email, 'admin@cleango.id'))
      .limit(1);
    if (!admin || admin.role !== 'admin') {
      throw new Error('admin seed QA admin@cleango.id tidak ditemukan');
    }
    const adminId = Number(admin.id);

    const [address] = await db.insert(addresses).values({
      userId: customerId,
      label: 'Uji',
      recipientName: 'Uji',
      recipientPhone: '081200000000',
      streetAddress: 'Jl. Uji 1',
      isPrimary: true,
    });
    addressIds.push(Number(address!.insertId));

    const [category] = await db.insert(serviceCategories).values({
      name: uniq('qa-staff-category'),
      resource: 'services',
    });
    categoryIds.push(Number(category!.insertId));

    const [serviceRow] = await db.insert(services).values({
      categoryId: Number(category!.insertId),
      name: uniq('qa-staff-service'),
      slug: uniq('qa-staff-service').replace(/[^a-z0-9-]/gi, '-'),
      description: 'uji',
      price: '100000',
      durationMinutes: 60,
      isActive: true,
    });
    serviceIds.push(Number(serviceRow!.insertId));

    const addressId = addressIds[0]!;
    const serviceId = Number(serviceRow!.insertId);
    const cleanerId = staffIds[0]!;

    async function addBooking(
      status: 'completed' | 'confirmed',
    ): Promise<number> {
      const [booking] = await db.insert(bookings).values({
        bookingCode: randomUUID().replaceAll('-', ''),
        customerId,
        serviceId,
        addressId,
        scheduledDate: sql`'2026-12-10'`,
        scheduledStartTime: '09:00:00',
        servicePrice: '100000',
        serviceDurationMinutes: 60,
        totalAmount: '100000',
        status,
      });
      const bookingId = Number(booking!.insertId);
      bookingIds.push(bookingId);

      const [assignment] = await db.insert(cleanerAssignments).values({
        bookingId,
        cleanerId,
        assignedBy: adminId,
        linkTokenHash: randomBytes(32).toString('hex'),
        assignedAt: sql`CURRENT_TIMESTAMP`,
        linkExpiresAt: sql`TIMESTAMPADD(HOUR, 1, CURRENT_TIMESTAMP)`,
      });
      const assignmentId = Number(assignment!.insertId);

      // Guard expiry tetap bermakna: sumber waktu SQL sama untuk kedua kolom.
      const [expiryGuard] = await db
        .select({
          assignedAt: cleanerAssignments.assignedAt,
          linkExpiresAt: cleanerAssignments.linkExpiresAt,
        })
        .from(cleanerAssignments)
        .where(eq(cleanerAssignments.id, assignmentId))
        .limit(1);
      if (
        !expiryGuard ||
        !(
          expiryGuard.linkExpiresAt.getTime() >
          expiryGuard.assignedAt.getTime()
        )
      ) {
        throw new Error('fixture penugasan melanggar chk_assignments_expiry');
      }

      assignmentIds.push(assignmentId);
      return bookingId;
    }

    await addBooking('completed');
    expect((await repo.findById(cleanerId))?.completedBookings).toBe(1);

    await addBooking('confirmed');
    expect((await repo.findById(cleanerId))?.completedBookings).toBe(1);

    await addBooking('completed');
    expect((await repo.findById(cleanerId))?.completedBookings).toBe(2);

    const staff = await service.findStaff(cleanerId);
    expect(staff?.completedBookings).toBe(2);
  });

  it('delete menghapus baris sendiri lalu idempotent false', async () => {
    const created = await service.insertStaff({
      name: uniq('qa-staff-delete'),
      phone: phone(9),
      area: 'Malang',
      status: 'Tersedia',
    });
    const id = Number(created.id);
    trackStaff(id);

    expect(await service.deleteStaffById(id)).toBe(true);
    expect(await repo.findById(id)).toBeNull();
    expect(await service.deleteStaffById(id)).toBe(false);
  });
});

import { createHash, randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressSql } from '../src/lib/address-display.js';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';
import type { TaskRow } from '../src/types/cleaner-task-read.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ServicesModel = typeof import('../src/models/services.js');
type CleanersModel = typeof import('../src/models/cleaners.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type AssignmentsModel = typeof import('../src/models/cleaner-assignments.js');
type StagesModel = typeof import('../src/models/cleaner-task-stages.js');
type RepositoryModule =
  typeof import('../src/repositories/cleaner-task-read.repository.js');
type ServiceModule = typeof import('../src/services/cleaner-task-read.service.js');

// Salinan SQL legacy sebelum migrasi; hanya dipakai tes paritas.
const LEGACY_TASK_SELECT = `SELECT ca.id AS assignmentId, b.id AS bookingId, b.customer_id AS customerId,
  ca.cleaner_id AS cleanerId, ca.link_status AS linkStatus, ca.link_expires_at AS linkExpiresAt,
  ca.link_token_enc AS linkTokenEnc,
  ca.updated_at AS updatedAt,
  b.status AS orderStatus,
  COALESCE(NULLIF(TRIM(a.recipient_name), ''), u.name) AS customerName,
  COALESCE(NULLIF(TRIM(a.recipient_phone), ''), u.phone) AS customerPhone,
  ${addressSql('a')} AS address,
  s.name AS serviceName,
  COALESCE(b.service_duration_minutes, s.duration_minutes) AS serviceDurationMinutes,
  cl.name AS staffName, DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS orderDate,
  TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS orderTime,
  COALESCE(b.customer_notes, '') AS notes,
  ca.location_sharing_started_at AS locationSharingStartedAt,
  bs.departed_at AS departedAt, bs.arrived_at AS arrivedAt,
  UNIX_TIMESTAMP(bs.started_at) * 1000 AS startedAt, bs.completed_at AS completedAt,
  bs.summary, bs.report_checked AS reportChecked,
  bs.latitude, bs.longitude,
  TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', bs.location_updated_at) DIV 1000 AS locationUpdatedAt,
  a.latitude AS destinationLatitude, a.longitude AS destinationLongitude
  FROM cleaner_assignments ca
  INNER JOIN bookings b ON b.id = ca.booking_id
  INNER JOIN users u ON u.id = b.customer_id
  INNER JOIN services s ON s.id = b.service_id
  INNER JOIN cleaners cl ON cl.id = ca.cleaner_id
  LEFT JOIN addresses a ON a.id = b.address_id
  LEFT JOIN cleaner_task_stages bs ON bs.assignment_id = ca.id
  WHERE ca.link_token_hash = ?
  LIMIT 1`;

const LEGACY_LIST_SQL = `${LEGACY_TASK_SELECT.replace(
  'WHERE ca.link_token_hash = ?',
  '',
).replace('LIMIT 1', '')} ORDER BY ca.assigned_at DESC LIMIT 200`;

const LEGACY_CUSTOMER_SQL = LEGACY_TASK_SELECT.replace(
  'WHERE ca.link_token_hash = ?',
  'WHERE b.customer_id = ? AND b.id = ?',
);

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function num(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

// Bentuk ternormalisasi: Date menjadi ISO, decimal/epoch dipaksa number.
function projection(row: Record<string, unknown>) {
  return {
    assignmentId: num(row.assignmentId),
    bookingId: num(row.bookingId),
    customerId: num(row.customerId),
    cleanerId: num(row.cleanerId),
    linkStatus: row.linkStatus,
    linkExpiresAt: iso(row.linkExpiresAt),
    linkTokenEnc: row.linkTokenEnc ?? null,
    departedAt: iso(row.departedAt),
    arrivedAt: iso(row.arrivedAt),
    startedAt: num(row.startedAt),
    completedAt: iso(row.completedAt),
    updatedAt: iso(row.updatedAt),
    orderStatus: row.orderStatus,
    customerName: row.customerName,
    customerPhone: row.customerPhone ?? null,
    address: row.address ?? null,
    serviceName: row.serviceName,
    serviceDurationMinutes: num(row.serviceDurationMinutes),
    staffName: row.staffName,
    orderDate: row.orderDate,
    orderTime: row.orderTime,
    notes: row.notes,
    locationSharingStartedAt: iso(row.locationSharingStartedAt),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    locationUpdatedAt: num(row.locationUpdatedAt),
    destinationLatitude: num(row.destinationLatitude),
    destinationLongitude: num(row.destinationLongitude),
    summary: row.summary ?? null,
    reportChecked: num(row.reportChecked),
  };
}

function asRecord(row: TaskRow | RowDataPacket): Record<string, unknown> {
  return row as unknown as Record<string, unknown>;
}

function assertResult(
  result: { id: number } | undefined,
): asserts result is { id: number } {
  if (!result) throw new Error('insert fixture QA gagal');
}

const unique = randomUUID().replaceAll('-', '').slice(0, 12);
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

suite('cleaner task read repository parity on QA33307', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let categories: CategoriesModel['serviceCategories'];
  let services: ServicesModel['services'];
  let cleaners: CleanersModel['cleaners'];
  let bookings: BookingsModel['bookings'];
  let assignments: AssignmentsModel['cleanerAssignments'];
  let stages: StagesModel['cleanerTaskStages'];
  let repo: InstanceType<RepositoryModule['CleanerTaskReadRepository']>;
  let api: ServiceModule;
  let repositoryClass: RepositoryModule['CleanerTaskReadRepository'];
  let closeDatabase: DatabaseModule['closeDatabase'] | null = null;
  let qaVerified = false;

  const userIds: number[] = [];
  const addressIds: number[] = [];
  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const cleanerIds: number[] = [];
  const bookingIds: number[] = [];
  const assignmentIds: number[] = [];

  let customerId = 0;
  let otherId = 0;
  let addressPresent = 0;
  let addressBlank = 0;

  const tokens = {
    work: `qa-task-work-${unique}`,
    epoch: `qa-task-epoch-${unique}`,
    route: `qa-task-route-${unique}`,
    done: `qa-task-done-${unique}`,
  };

  let workId = 0;
  let epochId = 0;
  let routeId = 0;
  let doneId = 0;
  let customerPhone = '';
  let phoneSeq = 0;

  function nextPhone(): string {
    return `08${Date.now()}${String(phoneSeq++).padStart(4, '0')}`;
  }

  async function insertUser(name: string): Promise<number> {
    const [result] = await database.insert(users).values({
      name,
      email: `cleaner-task-${unique}-${userIds.length}@example.invalid`,
      phone: nextPhone(),
      passwordHash: 'hash-qa',
      role: 'customer',
      isActive: true,
    }).$returningId();
    assertResult(result);
    userIds.push(result.id);
    return result.id;
  }

  async function insertAddress(input: {
    label: string;
    recipientName: string;
    recipientPhone: string;
    streetAddress: string;
    latitude: string | null;
    longitude: string | null;
  }): Promise<number> {
    const [result] = await database.insert(addresses).values({
      userId: customerId,
      ...input,
    }).$returningId();
    assertResult(result);
    addressIds.push(result.id);
    return result.id;
  }

  async function insertBooking(input: {
    status: 'assigned' | 'en_route' | 'in_progress' | 'completed';
    addressId: number;
    date: string;
    time: string;
    durationMinutes: number;
    notes: string | null;
  }): Promise<number> {
    const [result] = await database.insert(bookings).values({
      bookingCode: randomUUID().replaceAll('-', ''),
      customerId,
      serviceId: serviceIds[0] ?? 0,
      addressId: input.addressId,
      scheduledDate: sql`${input.date}`,
      scheduledStartTime: input.time,
      customerNotes: input.notes,
      servicePrice: '100000',
      serviceDurationMinutes: input.durationMinutes,
      platformFee: '0',
      discountAmount: '0',
      totalAmount: '100000',
      status: input.status,
    }).$returningId();
    assertResult(result);
    bookingIds.push(result.id);
    return result.id;
  }

  async function insertAssignment(
    bookingId: number,
    token: string,
    order: number,
    linkStatus: 'active' | 'expired' | 'revoked' | 'completed',
    linkTokenEnc: string | null,
  ): Promise<number> {
    const [result] = await database.insert(assignments).values({
      bookingId,
      cleanerId: cleanerIds[0] ?? 0,
      assignedBy: customerId,
      assignedAt: new Date(`2099-01-0${order}T00:00:00.000Z`),
      linkTokenHash: hashToken(token),
      linkTokenEnc,
      linkExpiresAt: new Date(`2099-01-0${order + 1}T00:00:00.000Z`),
      linkStatus,
    }).$returningId();
    assertResult(result);
    assignmentIds.push(result.id);
    return result.id;
  }

  beforeAll(async () => {
    readQaConfig();
    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const servicesModule = await import('../src/models/services.js');
    const cleanersModule = await import('../src/models/cleaners.js');
    const bookingsModule = await import('../src/models/bookings.js');
    const assignmentsModule = await import('../src/models/cleaner-assignments.js');
    const stagesModule = await import('../src/models/cleaner-task-stages.js');
    const repositoryModule = await import(
      '../src/repositories/cleaner-task-read.repository.js'
    );
    const serviceModule = await import('../src/services/cleaner-task-read.service.js');

    database = databaseModule.database;
    users = usersModule.users;
    addresses = addressesModule.addresses;
    categories = categoriesModule.serviceCategories;
    services = servicesModule.services;
    cleaners = cleanersModule.cleaners;
    bookings = bookingsModule.bookings;
    assignments = assignmentsModule.cleanerAssignments;
    stages = stagesModule.cleanerTaskStages;
    repositoryClass = repositoryModule.CleanerTaskReadRepository;
    repo = new repositoryClass(database);
    api = serviceModule;
    closeDatabase = databaseModule.closeDatabase;

    await assertQaInstance(database.$client);
    qaVerified = true;

    customerId = await insertUser(`Cleaner QA Customer ${unique}`);
    otherId = await insertUser(`Cleaner QA Other ${unique}`);
    customerPhone = String(
      (await database
        .select({ phone: users.phone })
        .from(users)
        .where(inArray(users.id, [customerId]))
        .limit(1))[0]?.phone ?? '',
    );

    const [category] = await database.insert(categories).values({
      name: `cleaner-task-${unique}`,
      resource: 'services',
    }).$returningId();
    assertResult(category);
    categoryIds.push(category.id);

    const [service] = await database.insert(services).values({
      categoryId: category.id,
      name: `Cleaner Task Service ${unique}`,
      slug: `cleaner-task-${unique}`,
      price: '100000',
      durationMinutes: 90,
      isActive: true,
    }).$returningId();
    assertResult(service);
    serviceIds.push(service.id);

    const [cleaner] = await database.insert(cleaners).values({
      name: `Cleaner Task Staff ${unique}`,
      phone: nextPhone(),
      area: 'Malang',
      status: 'available',
      isActive: true,
    }).$returningId();
    assertResult(cleaner);
    cleanerIds.push(cleaner.id);

    addressPresent = await insertAddress({
      label: 'QA Present',
      recipientName: '  Timothy QA  ',
      recipientPhone: ' 081234567890 ',
      streetAddress: 'Jalan Uji Cleaner 1',
      latitude: '1.2345678',
      longitude: '110.9876543',
    });
    addressBlank = await insertAddress({
      label: 'QA Blank',
      recipientName: '',
      recipientPhone: '',
      streetAddress: 'Jalan Uji Cleaner 2, Malang',
      latitude: null,
      longitude: null,
    });

    workId = await insertBooking({
      status: 'in_progress',
      addressId: addressPresent,
      date: '2026-12-12',
      time: '09:00:00',
      durationMinutes: 45,
      notes: 'Catatan QA',
    });
    epochId = await insertBooking({
      status: 'assigned',
      addressId: addressBlank,
      date: '2026-12-13',
      time: '10:30:00',
      durationMinutes: 0,
      notes: null,
    });
    routeId = await insertBooking({
      status: 'en_route',
      addressId: addressPresent,
      date: '2026-12-14',
      time: '11:15:00',
      durationMinutes: 30,
      notes: null,
    });
    doneId = await insertBooking({
      status: 'completed',
      addressId: addressPresent,
      date: '2026-12-15',
      time: '13:45:00',
      durationMinutes: 60,
      notes: null,
    });

    await insertAssignment(workId, tokens.work, 1, 'active', 'enc-qa-token');
    await insertAssignment(epochId, tokens.epoch, 2, 'revoked', null);
    await insertAssignment(routeId, tokens.route, 3, 'expired', null);
    await insertAssignment(doneId, tokens.done, 4, 'completed', null);

    await database.insert(stages).values({
      assignmentId: assignmentIds[0] ?? 0,
      departedAt: null,
      arrivedAt: new Date('2026-01-02T03:00:00.000Z'),
      startedAt: new Date('2026-01-02T03:04:05.000Z'),
      completedAt: null,
      summary: null,
      reportChecked: null,
      latitude: '1.2345678',
      longitude: '110.9876543',
      locationUpdatedAt: new Date('2026-01-02T03:05:06.000Z'),
    });
    await database.insert(stages).values({
      assignmentId: assignmentIds[1] ?? 0,
      departedAt: null,
      arrivedAt: null,
      startedAt: sql`FROM_UNIXTIME(0)`,
      completedAt: null,
      summary: null,
      reportChecked: null,
      latitude: null,
      longitude: null,
      locationUpdatedAt: null,
    });
    await database.insert(stages).values({
      assignmentId: assignmentIds[3] ?? 0,
      departedAt: null,
      arrivedAt: null,
      startedAt: null,
      completedAt: new Date('2026-01-05T08:00:00.000Z'),
      summary: 'Laporan QA selesai',
      reportChecked: true,
      latitude: null,
      longitude: null,
      locationUpdatedAt: null,
    });
  });

  afterAll(async () => {
    try {
      if (qaVerified) {
        if (assignmentIds.length > 0) {
          await database.delete(stages).where(inArray(stages.assignmentId, assignmentIds));
          await database.delete(assignments).where(inArray(assignments.id, assignmentIds));
        }
        if (bookingIds.length > 0) {
          await database.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (addressIds.length > 0) {
          await database.delete(addresses).where(inArray(addresses.id, addressIds));
        }
        if (serviceIds.length > 0) {
          await database.delete(services).where(inArray(services.id, serviceIds));
        }
        if (categoryIds.length > 0) {
          await database.delete(categories).where(inArray(categories.id, categoryIds));
        }
        if (cleanerIds.length > 0) {
          await database.delete(cleaners).where(inArray(cleaners.id, cleanerIds));
        }
        if (userIds.length > 0) {
          await database.delete(users).where(inArray(users.id, userIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('findAssignmentByTokenHash paritas dengan SQL legacy untuk setiap token', async () => {
    const cases = [
      { token: tokens.work, bookingId: workId },
      { token: tokens.epoch, bookingId: epochId },
      { token: tokens.route, bookingId: routeId },
      { token: tokens.done, bookingId: doneId },
    ];
    for (const item of cases) {
      const hash = hashToken(item.token);
      const serviceRow = await api.findAssignmentByTokenHash(hash);
      expect(serviceRow).not.toBeNull();
      const [legacyRows] = await database.$client.query<RowDataPacket[]>(
        LEGACY_TASK_SELECT,
        [hash],
      );
      expect(legacyRows[0]).toBeDefined();
      expect(projection(asRecord(serviceRow as TaskRow))).toEqual(
        projection(legacyRows[0] as unknown as Record<string, unknown>),
      );
      expect(serviceRow?.bookingId).toBe(item.bookingId);
    }
  });

  it('mengembalikan null untuk token yang tidak ada', async () => {
    await expect(
      api.findAssignmentByTokenHash(`missing-${unique}`),
    ).resolves.toBeNull();
  });

  it('findCustomerTask memeriksa kepemilikan dan paritas dengan SQL legacy', async () => {
    const owned = await api.findCustomerTask(customerId, workId);
    expect(owned?.bookingId).toBe(workId);
    const [legacyRows] = await database.$client.query<RowDataPacket[]>(
      LEGACY_CUSTOMER_SQL,
      [customerId, workId],
    );
    expect(projection(asRecord(owned as TaskRow))).toEqual(
      projection(legacyRows[0] as unknown as Record<string, unknown>),
    );

    await expect(api.findCustomerTask(otherId, workId)).resolves.toBeNull();
    await expect(api.findCustomerTask(customerId, doneId + 9_999_999)).resolves.toBeNull();
  });

  it('memetakan null, lokasi, waktu, recipient, dan alamat', async () => {
    const work = await api.findAssignmentByTokenHash(hashToken(tokens.work));
    expect(work?.customerName).toBe('Timothy QA');
    expect(work?.customerPhone).toBe('081234567890');
    expect(work?.address).toBe('Jalan Uji Cleaner 1, Malang, Jawa Timur');
    expect(work?.serviceDurationMinutes).toBe(45);
    expect(work?.orderDate).toBe('2026-12-12');
    expect(work?.orderTime).toBe('09:00');
    expect(work?.notes).toBe('Catatan QA');
    expect(work?.linkTokenEnc).toBe('enc-qa-token');
    expect(typeof work?.startedAt).toBe('number');
    expect(work?.startedAt as number).toBeGreaterThan(0);
    expect(work?.latitude).toBe(1.2345678);
    expect(work?.longitude).toBe(110.9876543);
    expect(work?.locationUpdatedAt as number).toBeGreaterThan(0);
    expect(work?.destinationLatitude).toBe(1.2345678);
    expect(work?.destinationLongitude).toBe(110.9876543);
    expect(work?.reportChecked).toBeNull();
    expect(work?.summary).toBeNull();

    const blank = await api.findAssignmentByTokenHash(hashToken(tokens.epoch));
    expect(blank?.customerName).toBe(`Cleaner QA Customer ${unique}`);
    expect(blank?.customerPhone).toBe(customerPhone);
    expect(blank?.address).toBe('Jalan Uji Cleaner 2, Malang, Jawa Timur');
    expect(blank?.serviceDurationMinutes).toBe(0);
    expect(blank?.notes).toBe('');
    expect(blank?.linkTokenEnc).toBeNull();

    const route = await api.findAssignmentByTokenHash(hashToken(tokens.route));
    expect(route?.departedAt).toBeNull();
    expect(route?.arrivedAt).toBeNull();
    expect(route?.startedAt).toBeNull();
    expect(route?.completedAt).toBeNull();
    expect(route?.locationUpdatedAt).toBeNull();
    expect(route?.latitude).toBeNull();
    expect(route?.summary).toBeNull();
    expect(route?.reportChecked).toBeNull();

    const done = await api.findAssignmentByTokenHash(hashToken(tokens.done));
    expect(done?.reportChecked).toBe(1);
    expect(done?.summary).toBe('Laporan QA selesai');
    expect(done?.startedAt).toBeNull();
    expect(done?.completedAt).not.toBeNull();
  });

  it('stageOf: prioritaskan completed, lalu started, departed/en_route, assigned', async () => {
    const work = await api.findAssignmentByTokenHash(hashToken(tokens.work));
    const epoch = await api.findAssignmentByTokenHash(hashToken(tokens.epoch));
    const route = await api.findAssignmentByTokenHash(hashToken(tokens.route));
    const done = await api.findAssignmentByTokenHash(hashToken(tokens.done));
    expect(work?.startedAt).toBeGreaterThan(0);
    expect(api.stageOf(work as TaskRow)).toBe('working');
    expect(epoch?.startedAt).toBe(0);
    expect(api.stageOf(epoch as TaskRow)).toBe('assigned');
    expect(api.stageOf(route as TaskRow)).toBe('en_route');
    expect(api.stageOf(done as TaskRow)).toBe('completed');

    const base = (await api.findAssignmentByTokenHash(hashToken(tokens.done))) as TaskRow;
    expect(
      api.stageOf({ ...base, startedAt: 123, completedAt: new Date() }),
    ).toBe('completed');
    expect(
      api.stageOf({ ...base, startedAt: 0, completedAt: null, departedAt: null, orderStatus: 'assigned' }),
    ).toBe('assigned');
    expect(
      api.stageOf({ ...base, startedAt: 123, completedAt: null, departedAt: null }),
    ).toBe('working');
    expect(
      api.stageOf({ ...base, startedAt: null, completedAt: null, departedAt: new Date(), orderStatus: 'assigned' }),
    ).toBe('en_route');
    expect(
      api.stageOf({ ...base, startedAt: null, completedAt: null, departedAt: null, orderStatus: 'en_route' }),
    ).toBe('en_route');
  });

  it('listActiveAssignments: urutan assigned_at DESC, 200 baris, tanpa filter link_status', async () => {
    const list = await api.listActiveAssignments();
    const ours = list.filter((row) => bookingIds.includes(row.bookingId));
    expect(ours.map((row) => row.bookingId)).toEqual([doneId, routeId, epochId, workId]);
    expect(ours.some((row) => row.linkStatus === 'revoked')).toBe(true);
    expect(ours.some((row) => row.linkStatus === 'expired')).toBe(true);

    const [legacyRows] = await database.$client.query<RowDataPacket[]>(LEGACY_LIST_SQL);
    const legacyOurs = legacyRows.filter((row) =>
      bookingIds.includes(Number(row.bookingId)),
    );
    expect(ours.map((row) => projection(asRecord(row)))).toEqual(
      legacyOurs.map((row) => projection(row as unknown as Record<string, unknown>)),
    );
  });

  it('repo menerima executor Drizzle yang ada dan mengembalikan baris mentah', async () => {
    const raw = await repo.findAssignmentByTokenHash(hashToken(tokens.work));
    expect(raw?.startedAt).toBeTypeOf('number');
    expect(Number(raw?.latitude)).toBe(1.2345678);
  });

  // Batas LIMIT 200 dibuktikan dengan 201 penugasan eligible milik tes ini.
  // assigned_at 2099-12-01 + i detik: masa depan legal (melewati check expiry),
  // unik per baris, dan di atas fixture suite (2099-01) agar top-200 pasti milik tes ini.
  it('listActiveAssignments membatasi tepat 200 dari 201 penugasan eligible', async () => {
    const total = 201;
    const base = Date.UTC(2099, 11, 1, 0, 0, 0);
    const tokenFor = (i: number) => `qa-limit-${unique}-${i}`;
    const codeFor = (i: number) => `qa200${unique}${String(i).padStart(3, '0')}`;

    const limitCustomerId = await insertUser(`Cleaner QA Limit Customer ${unique}`);

    const [limitCategory] = await database
      .insert(categories)
      .values({ name: `cleaner-limit-${unique}`, resource: 'services' })
      .$returningId();
    assertResult(limitCategory);
    categoryIds.push(limitCategory.id);

    const [limitService] = await database
      .insert(services)
      .values({
        categoryId: limitCategory.id,
        name: `Cleaner Limit Service ${unique}`,
        slug: `cleaner-limit-${unique}`,
        price: '100000',
        durationMinutes: 30,
        isActive: true,
      })
      .$returningId();
    assertResult(limitService);
    serviceIds.push(limitService.id);

    const [limitCleaner] = await database
      .insert(cleaners)
      .values({
        name: `Cleaner Limit Staff ${unique}`,
        phone: nextPhone(),
        area: 'Malang',
        status: 'available',
        isActive: true,
      })
      .$returningId();
    assertResult(limitCleaner);
    cleanerIds.push(limitCleaner.id);

    const [limitAddress] = await database
      .insert(addresses)
      .values({
        userId: limitCustomerId,
        label: 'QA Limit',
        recipientName: 'Limit QA',
        recipientPhone: nextPhone(),
        streetAddress: 'Jalan Uji Limit 1',
        latitude: null,
        longitude: null,
      })
      .$returningId();
    assertResult(limitAddress);
    addressIds.push(limitAddress.id);

    const codes = Array.from({ length: total }, (_, i) => codeFor(i));
    await database.insert(bookings).values(
      codes.map((bookingCode) => ({
        bookingCode,
        customerId: limitCustomerId,
        serviceId: limitService.id,
        addressId: limitAddress.id,
        scheduledDate: sql`${'2026-12-20'}`,
        scheduledStartTime: '09:00:00',
        customerNotes: null,
        servicePrice: '100000',
        serviceDurationMinutes: 30,
        platformFee: '0',
        discountAmount: '0',
        totalAmount: '100000',
        status: 'assigned' as const,
      })),
    );
    const bookingRows = await database
      .select({ id: bookings.id, code: bookings.bookingCode })
      .from(bookings)
      .where(inArray(bookings.bookingCode, codes));
    expect(bookingRows).toHaveLength(total);
    const bookingIdByCode = new Map(bookingRows.map((row) => [row.code, row.id]));
    const limitBookingIds = codes.map((code) => bookingIdByCode.get(code) ?? 0);
    expect(limitBookingIds.every((id) => id > 0)).toBe(true);
    bookingIds.push(...limitBookingIds);

    const hashes = codes.map((_, i) => hashToken(tokenFor(i)));
    await database.insert(assignments).values(
      codes.map((code, i) => ({
        bookingId: bookingIdByCode.get(code) ?? 0,
        cleanerId: limitCleaner.id,
        assignedBy: limitCustomerId,
        assignedAt: new Date(base + i * 1000),
        linkTokenHash: hashes[i] ?? '',
        linkTokenEnc: null,
        linkExpiresAt: new Date(base + i * 1000 + 86_400_000),
        linkStatus: 'active' as const,
      })),
    );
    const assignmentRows = await database
      .select({ id: assignments.id, hash: assignments.linkTokenHash })
      .from(assignments)
      .where(inArray(assignments.linkTokenHash, hashes));
    expect(assignmentRows).toHaveLength(total);
    const assignmentIdByHash = new Map(
      assignmentRows.map((row) => [row.hash, row.id]),
    );
    const limitAssignmentIds = hashes.map((hash) => assignmentIdByHash.get(hash) ?? 0);
    expect(limitAssignmentIds.every((id) => id > 0)).toBe(true);
    assignmentIds.push(...limitAssignmentIds);

    const oldestId = assignmentIdByHash.get(hashToken(tokenFor(0))) ?? 0;
    const expectedIds = Array.from({ length: 200 }, (_, k) => {
      const i = total - 1 - k; // 200 .. 1, assigned_at terbaru dulu
      return assignmentIdByHash.get(hashToken(tokenFor(i))) ?? 0;
    });

    const list = await api.listActiveAssignments();
    expect(list).toHaveLength(200);
    expect(list.map((row) => row.assignmentId)).toEqual(expectedIds);
    expect(list.some((row) => row.assignmentId === oldestId)).toBe(false);

    // SQL independen tanpa filter ID milik tes sebelum LIMIT.
    const [sqlRows] = await database.$client.query<RowDataPacket[]>(
      'SELECT id FROM cleaner_assignments ORDER BY assigned_at DESC LIMIT 200',
    );
    const sqlIds = sqlRows.map((row) => Number(row.id));
    expect(sqlIds).toHaveLength(200);
    expect(sqlIds).toEqual(expectedIds);
    expect(list.map((row) => row.assignmentId)).toEqual(sqlIds);
  });
});

import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

// Uji repository/service nyata terhadap instance MySQL QA 33307.
// Suite hanya berjalan dengan RUN_DB_TESTS=1; fixture sintetis dibuat dan
// dibersihkan hanya untuk baris milik suite ini. Instance utama 3306 tidak
// pernah dihubungi.
type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type UserRepositoryModule = typeof import('../src/repositories/user.repository.js');
type CustomerPhoneServiceModule = typeof import('../src/services/customer-phone.service.js');

function qaEmail(prefix: string): string {
  return `qa-${prefix}-${randomUUID()}@example.invalid`;
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('customer phone uniqueness database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repo: UserRepositoryModule;
  let service: CustomerPhoneServiceModule;
  let qaVerified = false;
  const userIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const repositoryModule = await import('../src/repositories/user.repository.js');
    const serviceModule = await import('../src/services/customer-phone.service.js');

    database = databaseModule.database;
    users = usersModule.users;
    closeDatabase = databaseModule.closeDatabase;
    repo = repositoryModule;
    service = serviceModule;

    await assertQaInstance(database.$client);
    qaVerified = true;
  });

  afterEach(async () => {
    // Bersihkan fixture test ini sebelum test berikutnya; indeks unik phone
    // bersifat global di instance QA.
    if (!qaVerified || userIds.length === 0) return;
    await database.delete(users).where(inArray(users.id, userIds));
    userIds.length = 0;
  });

  afterAll(async () => {
    try {
      if (qaVerified && userIds.length > 0) {
        await database.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function createCustomer(tag: string, phone: string | null) {
    const user = await repo.insertCustomer({
      name: `Pelanggan QA ${tag}`,
      email: qaEmail(tag),
      passwordHash: 'hash-qa',
      phone,
    });
    userIds.push(user.id);
    return user;
  }

  it('bentuk +62, 62, 08, 8 dan tanda baca setara di repository nyata', async () => {
    const variants = [
      '081234567890',
      '6281234567890',
      '+6281234567890',
      '+62 812-3456-7890',
      '08 12 3456 7890',
      '81234567890',
    ];
    const ids = new Set<number>();
    for (const [index, phone] of variants.entries()) {
      const user = await createCustomer(`variant-${index}`, phone);
      ids.add(user.id);
    }

    const rows = await repo.findUsersByNormalizedPhone('0812 3456 7890');

    expect(new Set(rows.map((row) => row.id))).toEqual(ids);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['id', 'phone']);
    }
  });

  it('preparePhone mengecualikan diri sendiri dan menolak nomor setara akun lain', async () => {
    const owner = await createCustomer('self-owner', '081234567890');
    const other = await createCustomer('self-other', '081299999999');

    await expect(service.preparePhone('6281234567890', owner.id)).resolves.toBe('081234567890');
    await expect(service.preparePhone('081234567890', other.id)).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
  });

  it('assertBookingPhone menerima nomor legacy milik sendiri dan menolak bentuk setara akun lain', async () => {
    const owner = await createCustomer('booking-owner', '6281234567890');

    await expect(service.assertBookingPhone(owner.id)).resolves.toBeUndefined();

    const rival = await createCustomer('booking-rival', '081234567890');
    await expect(service.assertBookingPhone(rival.id)).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
  });

  it('insertCustomer memetakan duplikat indeks unik phone menjadi 409', async () => {
    await createCustomer('dup-insert', '081234567890');

    await expect(
      service.createCustomer({
        name: 'Duplikat QA',
        email: qaEmail('dup-insert'),
        passwordHash: 'hash-qa',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PHONE_TAKEN' });
  });

  it('updateContactProfile memetakan duplikat phone menjadi 409', async () => {
    const owner = await createCustomer('dup-update-owner', '081234567890');
    const other = await createCustomer('dup-update-other', null);

    await expect(service.updateContactProfile(other.id, { phone: '081234567890' })).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
    expect(owner.phone).toBe('081234567890');
  });

  it('kutip pada nomor terikat sebagai parameter, bukan interpolasi SQL', async () => {
    const phone = "08'12-3456'789";
    const user = await createCustomer('quote', phone);

    const rows = await repo.findUsersByNormalizedPhone(phone);
    expect(rows.map((row) => row.id)).toContain(user.id);
  });
});

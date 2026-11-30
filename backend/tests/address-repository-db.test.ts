import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type AddressRepositoryModule = typeof import('../src/repositories/address.repository.js');
type AddressServiceModule = typeof import('../src/services/address.service.js');
type AddressInput = import('../src/types/address.js').AddressInput;

const ADDRESS_KEYS = [
  'id',
  'userId',
  'label',
  'recipientName',
  'recipientPhone',
  'streetAddress',
  'city',
  'province',
  'postalCode',
  'landmark',
  'latitude',
  'longitude',
  'isPrimary',
  'createdAt',
  'updatedAt',
];

function qaEmail(prefix: string): string {
  return `qa-${prefix}-${randomUUID()}@example.invalid`;
}

function addressInput(overrides: Partial<AddressInput> = {}): AddressInput {
  return {
    label: 'Rumah',
    recipientName: 'Pelanggan QA',
    recipientPhone: '081234567890',
    streetAddress: 'Jl. QA No. 1',
    city: 'Malang',
    province: 'Jawa Timur',
    postalCode: '65141',
    landmark: null,
    latitude: -7.9666,
    longitude: 112.6326,
    isPrimary: false,
    ...overrides,
  };
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('address repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repo: ReturnType<AddressRepositoryModule['createAddressRepository']>;
  let service: AddressServiceModule;
  let qaVerified = false;
  const userIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const repositoryModule = await import('../src/repositories/address.repository.js');
    const serviceModule = await import('../src/services/address.service.js');

    database = databaseModule.database;
    users = usersModule.users;
    addresses = addressesModule.addresses;
    closeDatabase = databaseModule.closeDatabase;
    repo = repositoryModule.createAddressRepository(database);
    service = serviceModule;

    // Satu koneksi yang sama membuktikan instance QA; cleanup baru sah setelah ini.
    await assertQaInstance(database.$client);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && userIds.length > 0) {
        // Urutan FK: alamat dulu, baru customer.
        await database.delete(addresses).where(inArray(addresses.userId, userIds));
        await database.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function createCustomer(tag: string): Promise<number> {
    const [result] = await database.insert(users).values({
      name: `Pelanggan QA ${tag}`,
      email: qaEmail(tag),
      passwordHash: 'hash-qa',
      phone: null,
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  it('alamat pertama otomatis utama dan input.isPrimary berubah true', async () => {
    const userId = await createCustomer('first-primary');
    const input = addressInput({ isPrimary: false });

    const created = await service.insertAddress(userId, input);

    expect(input.isPrimary).toBe(true);
    expect(created.isPrimary).toBe(true);
    expect(Object.keys(created).sort()).toEqual([...ADDRESS_KEYS].sort());
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
  });

  it('alamat utama eksplisit menggantikan yang lama', async () => {
    const userId = await createCustomer('replace-primary');
    const first = await service.insertAddress(userId, addressInput({ label: 'Pertama' }));
    const second = await service.insertAddress(
      userId,
      addressInput({ label: 'Kedua', isPrimary: true }),
    );

    expect(second.isPrimary).toBe(true);
    expect((await repo.findById(first.id, userId))?.isPrimary).toBe(false);
    expect((await repo.findById(second.id, userId))?.isPrimary).toBe(true);
  });

  it('update sebagian: string kosong dan null koordinat/postal tersimpan', async () => {
    const userId = await createCustomer('partial');
    const created = await service.insertAddress(
      userId,
      addressInput({ postalCode: '65141', landmark: 'Tugu', latitude: -7.9, longitude: 112.6 }),
    );

    const updated = await service.updateAddressById(created.id, userId, {
      postalCode: '',
      landmark: null,
      latitude: null,
      longitude: null,
    });

    expect(updated).toMatchObject({
      id: created.id,
      postalCode: '',
      landmark: null,
      latitude: null,
      longitude: null,
    });
    // Field absent mempertahankan nilai lama.
    expect(updated?.label).toBe('Rumah');
    expect(updated?.city).toBe('Malang');
  });

  it('isolasi pemilik untuk find, update, delete', async () => {
    const owner = await createCustomer('owner');
    const other = await createCustomer('other');
    const created = await service.insertAddress(owner, addressInput());

    expect(await repo.findById(created.id, other)).toBeNull();
    expect(await service.updateAddressById(created.id, other, { label: 'Dicuri' })).toBeNull();
    expect(await service.deleteAddressById(created.id, other)).toBe(false);

    expect((await repo.findById(created.id, owner))?.label).toBe('Rumah');
    expect(await service.deleteAddressById(created.id, owner)).toBe(true);
    expect(await repo.findById(created.id, owner)).toBeNull();
  });

  it('menurunkan utama mempromosikan alamat terlama', async () => {
    const userId = await createCustomer('demote');
    const first = await service.insertAddress(userId, addressInput({ label: 'Lama' }));
    const second = await service.insertAddress(
      userId,
      addressInput({ label: 'Baru', isPrimary: true }),
    );

    const updated = await service.updateAddressById(second.id, userId, { isPrimary: false });

    expect(updated?.isPrimary).toBe(false);
    expect((await repo.findById(first.id, userId))?.isPrimary).toBe(true);
    expect((await repo.findById(second.id, userId))?.isPrimary).toBe(false);
  });

  it('menghapus utama mempromosikan alamat terlama', async () => {
    const userId = await createCustomer('delete-primary');
    const first = await service.insertAddress(userId, addressInput({ label: 'Lama' }));
    const second = await service.insertAddress(
      userId,
      addressInput({ label: 'Baru', isPrimary: true }),
    );

    expect(await service.deleteAddressById(second.id, userId)).toBe(true);

    expect((await repo.findById(first.id, userId))?.isPrimary).toBe(true);
    expect(await repo.findById(second.id, userId)).toBeNull();
  });

  it('count dan urutan daftar: utama dulu, lalu createdAt, lalu id', async () => {
    const userId = await createCustomer('ordering');
    const a = await service.insertAddress(userId, addressInput({ label: 'A' }));
    const b = await service.insertAddress(userId, addressInput({ label: 'B' }));
    const c = await service.insertAddress(userId, addressInput({ label: 'C', isPrimary: true }));

    expect(await repo.countByUser(userId)).toBe(3);
    const list = await repo.listByUser(userId);
    expect(list.map((item) => item.id)).toEqual([c.id, a.id, b.id]);
  });

  it('notfound: find null, update null, delete false', async () => {
    const userId = await createCustomer('notfound');

    expect(await repo.findById(999999999, userId)).toBeNull();
    expect(await service.updateAddressById(999999999, userId, { label: 'X' })).toBeNull();
    expect(await service.deleteAddressById(999999999, userId)).toBe(false);
  });

  it('rollback nyata: label terlalu panjang membatalkan unsetPrimary', async () => {
    const userId = await createCustomer('rollback');
    const first = await service.insertAddress(userId, addressInput({ label: 'Utama' }));
    expect(first.isPrimary).toBe(true);

    await expect(
      service.insertAddress(userId, addressInput({ label: 'X'.repeat(81), isPrimary: true })),
    ).rejects.toThrow();

    // unsetPrimary di TX yang gagal tidak boleh terlihat.
    expect((await repo.findById(first.id, userId))?.isPrimary).toBe(true);
    expect(await repo.countByUser(userId)).toBe(1);
  });
});

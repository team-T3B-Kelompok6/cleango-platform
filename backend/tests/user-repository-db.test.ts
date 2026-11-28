import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type UserRepositoryModule = typeof import('../src/repositories/user.repository.js');
type SocialCustomerModule = typeof import('../src/services/social-customer.service.js');

const USER_KEYS = [
  'id',
  'name',
  'email',
  'passwordHash',
  'phone',
  'gender',
  'birthDate',
  'avatarUrl',
  'role',
  'authProvider',
  'isActive',
  'createdAt',
  'updatedAt',
];

function qaEmail(prefix: string): string {
  return `qa-${prefix}-${randomUUID()}@example.invalid`;
}

function qaPhone(): string {
  return `+6281${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('user repository database', () => {
  let repo: UserRepositoryModule;
  let findOrCreateSocialCustomer: SocialCustomerModule['findOrCreateSocialCustomer'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let cleanup: (() => Promise<void>) | undefined;
  let qaVerified = false;
  const createdIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const repoModule = await import('../src/repositories/user.repository.js');
    const socialModule = await import('../src/services/social-customer.service.js');

    const database = databaseModule.database;
    const users = usersModule.users;
    closeDatabase = databaseModule.closeDatabase;
    repo = repoModule;
    findOrCreateSocialCustomer = socialModule.findOrCreateSocialCustomer;

    // Satu koneksi yang sama membuktikan instance QA; cleanup baru sah setelah ini.
    await assertQaInstance(database.$client);
    qaVerified = true;
    cleanup = async () => {
      for (const id of createdIds) {
        await database.delete(users).where(eq(users.id, id));
      }
    };
  });

  afterAll(async () => {
    try {
      if (qaVerified && cleanup) await cleanup();
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('insert customer lalu readback dan find by email, phone, id', async () => {
    const email = qaEmail('find');
    const phone = qaPhone();
    const user = await repo.insertCustomer({
      name: 'Pelanggan QA',
      email,
      passwordHash: 'hash-qa',
      phone,
    });
    createdIds.push(user.id);

    expect(Object.keys(user).sort()).toEqual([...USER_KEYS].sort());
    expect(user).toMatchObject({ email, phone, role: 'customer', authProvider: 'local', isActive: true });
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.updatedAt).toBeInstanceOf(Date);
    expect(user).not.toHaveProperty('passwordChangedAt');
    expect(user.gender).toBeNull();
    expect(user.birthDate).toBeNull();

    expect(await repo.findUserByEmail(email)).toMatchObject({ id: user.id, email });
    expect(await repo.findUserByPhone(phone)).toMatchObject({ id: user.id, email });
    expect(await repo.findUserById(user.id)).toMatchObject({ id: user.id, email });
  });

  it('updateUserProfile: field absent dipertahankan, string kosong disimpan', async () => {
    const user = await repo.insertCustomer({
      name: 'Nama Asli',
      email: qaEmail('profile'),
      passwordHash: 'hash-qa',
      phone: '0812',
    });
    createdIds.push(user.id);

    const kosong = await repo.updateUserProfile(user.id, { phone: '' });
    expect(kosong.name).toBe('Nama Asli');
    expect(kosong.phone).toBe('');

    const absent = await repo.updateUserProfile(user.id, {
      avatarUrl: 'https://example.invalid/a.png',
    });
    expect(absent.name).toBe('Nama Asli');
    expect(absent.avatarUrl).toBe('https://example.invalid/a.png');
  });

  it('updateUserProfile menyimpan gender/birthDate, mempertahankan saat absent, dan mengosongkan dengan null', async () => {
    const user = await repo.insertCustomer({
      name: 'Pelanggan Profil',
      email: qaEmail('profile-gender'),
      passwordHash: 'hash-qa',
      phone: null,
    });
    createdIds.push(user.id);

    const filled = await repo.updateUserProfile(user.id, { gender: 'Perempuan', birthDate: '1990-05-06' });
    expect(filled.gender).toBe('Perempuan');
    expect(filled.birthDate).toBeInstanceOf(Date);

    const kept = await repo.updateUserProfile(user.id, { name: 'Nama Baru' });
    expect(kept.name).toBe('Nama Baru');
    expect(kept.gender).toBe('Perempuan');
    expect(kept.birthDate).toBeInstanceOf(Date);

    const cleared = await repo.updateUserProfile(user.id, { gender: null, birthDate: null });
    expect(cleared.gender).toBeNull();
    expect(cleared.birthDate).toBeNull();
  });

  it('updateUserProfile: input kosong total tetap UPDATE sah dan nilai lama utuh', async () => {
    const user = await repo.insertCustomer({
      name: 'Nama Tetap',
      email: qaEmail('nochange'),
      passwordHash: 'hash-qa',
      phone: null,
    });
    createdIds.push(user.id);

    const reread = await repo.updateUserProfile(user.id, {});
    expect(reread.name).toBe('Nama Tetap');
    expect(reread.email).toBe(user.email);
    expect(reread.phone).toBeNull();
    expect(reread.avatarUrl).toBeNull();
  });

  it('find notfound null; update notfound melempar error lama', async () => {
    expect(await repo.findUserById(999999999)).toBeNull();
    expect(await repo.findUserByEmail('qa-tidak-ada@example.invalid')).toBeNull();
    await expect(repo.updateUserProfile(999999999, { name: 'X' })).rejects.toThrow(
      'User tidak ditemukan',
    );
  });

  it('updateUserPassword pakai jam DB untuk revocation', async () => {
    const user = await repo.insertCustomer({
      name: 'Pelanggan Sandi',
      email: qaEmail('password'),
      passwordHash: 'hash-lama',
      phone: null,
    });
    createdIds.push(user.id);

    await repo.updateUserPassword(user.id, 'hash-baru');
    const nowSeconds = Math.floor(Date.now() / 1000);

    expect(await repo.isTokenRevoked(user.id, nowSeconds - 60)).toBe(true);
    expect(await repo.isTokenRevoked(user.id, nowSeconds + 3600)).toBe(false);

    const reread = await repo.findUserById(user.id);
    expect(reread?.passwordHash).toBe('hash-baru');
    expect(reread).not.toHaveProperty('passwordChangedAt');
  });

  it('social: email existing dikembalikan tanpa diubah, email baru insert provider', async () => {
    const existing = await repo.insertCustomer({
      name: 'Akun Lokal',
      email: qaEmail('social-existing'),
      passwordHash: 'hash-qa',
      phone: null,
    });
    createdIds.push(existing.id);

    const returned = await findOrCreateSocialCustomer({
      provider: 'google',
      email: existing.email,
      name: 'Nama Lain',
    });
    expect(returned.id).toBe(existing.id);
    expect(returned.authProvider).toBe('local');
    expect(returned.name).toBe('Akun Lokal');

    const social = await findOrCreateSocialCustomer({
      provider: 'google',
      email: qaEmail('social-baru'),
      name: 'Sosial QA',
    });
    createdIds.push(social.id);
    expect(social.authProvider).toBe('google');
    expect(social.role).toBe('customer');
  });
});

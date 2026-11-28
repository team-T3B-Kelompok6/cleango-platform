import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { count, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type PushDevicesModel = typeof import('../src/models/customer-push-devices.js');
type PushDeviceRepositoryModule = typeof import('../src/repositories/push-device.repository.js');
type PushDeviceServiceModule = typeof import('../src/services/push-device.service.js');
type StoredTokenHash = PushDevicesModel['customerPushDevices']['$inferSelect']['tokenHash'];

function qaEmail(prefix: string): string {
  return `qa-${prefix}-${randomUUID()}@example.invalid`;
}

function deviceToken(seed: string): string {
  return `qa-push-${seed}-${randomUUID()}`;
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('push device repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let pushDevices: PushDevicesModel['customerPushDevices'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repo: ReturnType<PushDeviceRepositoryModule['createPushDeviceRepository']>;
  let service: PushDeviceServiceModule;
  let qaVerified = false;
  const userIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const pushDevicesModule = await import('../src/models/customer-push-devices.js');
    const repositoryModule = await import('../src/repositories/push-device.repository.js');
    const serviceModule = await import('../src/services/push-device.service.js');

    database = databaseModule.database;
    users = usersModule.users;
    pushDevices = pushDevicesModule.customerPushDevices;
    closeDatabase = databaseModule.closeDatabase;
    repo = repositoryModule.createPushDeviceRepository(database);
    service = serviceModule;

    // Satu koneksi yang sama membuktikan instance QA; cleanup baru sah setelah ini.
    await assertQaInstance(database.$client);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && userIds.length > 0) {
        // Urutan FK: perangkat push dulu, baru customer.
        await database.delete(pushDevices).where(inArray(pushDevices.userId, userIds));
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

  async function countDevicesByHash(token: string): Promise<number> {
    const digest = createHash('sha256').update(token).digest();
    const rows = await database
      .select({ total: count() })
      .from(pushDevices)
      .where(eq(pushDevices.tokenHash, digest));
    return rows[0]?.total ?? 0;
  }

  async function ownerOfToken(token: string): Promise<number | null> {
    const digest = createHash('sha256').update(token).digest();
    const rows = await database
      .select({ userId: pushDevices.userId })
      .from(pushDevices)
      .where(eq(pushDevices.tokenHash, digest))
      .limit(1);
    return rows[0]?.userId ?? null;
  }

  it('roundtrip token_hash binary(32) nyata, bukan string UTF8', async () => {
    const userId = await createCustomer('roundtrip');
    const token = deviceToken('roundtrip');

    await service.registerPushDevice(userId, token);

    const rows = await database
      .select({
        tokenHash: pushDevices.tokenHash,
        hashLen: sql<number>`LENGTH(${pushDevices.tokenHash})`,
        token: pushDevices.token,
      })
      .from(pushDevices)
      .where(eq(pushDevices.userId, userId))
      .limit(1);
    expect(rows).toHaveLength(1);

    const storedHash: StoredTokenHash = rows[0].tokenHash;
    expect(Buffer.isBuffer(storedHash)).toBe(true);
    expect(storedHash.length).toBe(32);
    expect(Number(rows[0].hashLen)).toBe(32);
    expect(storedHash.equals(createHash('sha256').update(token).digest())).toBe(true);
    expect(rows[0].token).toBe(token);
  });

  it('upsert token yang sama tidak menduplikasi baris', async () => {
    const userId = await createCustomer('upsert');
    const token = deviceToken('upsert');

    await service.registerPushDevice(userId, token);
    await service.registerPushDevice(userId, token);

    expect(await countDevicesByHash(token)).toBe(1);
    expect(await ownerOfToken(token)).toBe(userId);
    expect(await service.listPushDevices(userId)).toEqual([token]);
  });

  it('token berpindah kepemilikan saat akun lain mendaftar token sama', async () => {
    const first = await createCustomer('move-a');
    const second = await createCustomer('move-b');
    const token = deviceToken('move');

    await service.registerPushDevice(first, token);
    await service.registerPushDevice(second, token);

    expect(await countDevicesByHash(token)).toBe(1);
    expect(await ownerOfToken(token)).toBe(second);
    expect(await service.listPushDevices(first)).toEqual([]);
    expect(await service.listPushDevices(second)).toEqual([token]);
  });

  it('penghapusan tetap dibatasi pemilik', async () => {
    const owner = await createCustomer('delete-owner');
    const other = await createCustomer('delete-other');
    const token = deviceToken('delete');

    await service.registerPushDevice(owner, token);
    await service.unregisterPushDevice(other, token);

    expect(await countDevicesByHash(token)).toBe(1);
    expect(await ownerOfToken(token)).toBe(owner);

    await service.unregisterPushDevice(owner, token);
    expect(await countDevicesByHash(token)).toBe(0);
    expect(await service.listPushDevices(owner)).toEqual([]);
  });

  it('daftar token dibatasi pemilik dan maksimal 10', async () => {
    const userId = await createCustomer('list');
    const other = await createCustomer('list-other');
    const tokens = new Set<string>();
    for (let i = 0; i < 11; i += 1) {
      const token = deviceToken(`list-${i}`);
      tokens.add(token);
      await service.registerPushDevice(userId, token);
    }
    const otherToken = deviceToken('list-other');
    await service.registerPushDevice(other, otherToken);

    const list = await service.listPushDevices(userId);
    expect(list).toHaveLength(10);
    expect(new Set(list).size).toBe(10);
    expect(list.every((token) => tokens.has(token))).toBe(true);
    expect(list).not.toContain(otherToken);
    expect(await service.listPushDevices(other)).toEqual([otherToken]);
  });

  it('urutan daftar mengikuti updated_at terbaru', async () => {
    const userId = await createCustomer('order');
    const older = deviceToken('older');
    const newer = deviceToken('newer');

    await service.registerPushDevice(userId, older);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await service.registerPushDevice(userId, newer);

    expect(await service.listPushDevices(userId)).toEqual([newer, older]);
  });

  it('list kosong untuk pemilik tanpa perangkat', async () => {
    const userId = await createCustomer('empty');

    expect(await service.listPushDevices(userId)).toEqual([]);
    expect(await repo.listTokensByUser(userId)).toEqual([]);
  });
});

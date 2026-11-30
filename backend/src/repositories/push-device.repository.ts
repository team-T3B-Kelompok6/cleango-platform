import { and, desc, eq, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { customerPushDevices } from '../models/customer-push-devices.js';
import { users } from '../models/users.js';

// Hanya operasi query Drizzle; database dan TX punya bentuk yang sama.
type PushDeviceDb = typeof database;
export type PushDeviceExecutor = Pick<PushDeviceDb, 'select' | 'insert' | 'delete'>;

export function createPushDeviceRepository(executor: PushDeviceExecutor) {
  return {
    // ON DUPLICATE KEY UPDATE lama: user_id dan token ikut diganti, updated_at selalu NOW().
    async upsertOwnedDevice(tokenHash: Buffer, userId: number, token: string): Promise<void> {
      await executor
        .insert(customerPushDevices)
        .values({ tokenHash, userId, token })
        .onDuplicateKeyUpdate({
          set: { userId, token, updatedAt: sql`NOW()` },
        });
    },

    async deleteOwnedDevice(userId: number, tokenHash: Buffer): Promise<void> {
      await executor
        .delete(customerPushDevices)
        .where(
          and(
            eq(customerPushDevices.userId, userId),
            eq(customerPushDevices.tokenHash, tokenHash),
          ),
        );
    },

    async listTokensByUser(userId: number): Promise<string[]> {
      const rows = await executor
        .select({ token: customerPushDevices.token })
        .from(customerPushDevices)
        .where(eq(customerPushDevices.userId, userId))
        .orderBy(desc(customerPushDevices.updatedAt))
        .limit(10);
      return rows.map((row) => row.token);
    },

    async listAllDevices(offset = 0, limit = 500): Promise<
      { userId: number; token: string }[]
    > {
      const rows = await executor
        .select({
          userId: customerPushDevices.userId,
          token: customerPushDevices.token,
        })
        .from(customerPushDevices)
        .innerJoin(users, eq(customerPushDevices.userId, users.id))
        .where(and(eq(users.role, 'customer'), eq(users.isActive, true)))
        .orderBy(desc(customerPushDevices.updatedAt))
        .limit(limit)
        .offset(offset);
      return rows.map((row) => ({
        userId: Number(row.userId),
        token: row.token,
      }));
    },
  };
}

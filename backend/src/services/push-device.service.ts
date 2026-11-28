import { createHash } from 'node:crypto';
import { database } from '../config/database.js';
import { createPushDeviceRepository } from '../repositories/push-device.repository.js';

const pushDeviceRepository = createPushDeviceRepository(database);

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export async function registerPushDevice(userId: number, token: string): Promise<void> {
  await pushDeviceRepository.upsertOwnedDevice(hashToken(token), userId, token);
}

export async function unregisterPushDevice(userId: number, token: string): Promise<void> {
  await pushDeviceRepository.deleteOwnedDevice(userId, hashToken(token));
}

export async function listPushDevices(userId: number): Promise<string[]> {
  return pushDeviceRepository.listTokensByUser(userId);
}

export async function listAllPushDevices(): Promise<{ userId: number; token: string }[]> {
  const pageSize = 500;
  const all: { userId: number; token: string }[] = [];
  let offset = 0;
  for (;;) {
    const page = await pushDeviceRepository.listAllDevices(offset, pageSize);
    all.push(...page);
    if (page.length < pageSize) return all;
    offset += page.length;
  }
}

import { AppError } from '../lib/AppError.js';
import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import {
  createAddressRepository,
  type AddressExecutor,
} from '../repositories/address.repository.js';
import type { Address, AddressInput } from '../types/address.js';

type AddressTx = Parameters<Parameters<typeof database.transaction>[0]>[0];

// TX dibungkus repository; semua write alamat lewat scope ini.
// Executor transaksi dibedakan dari repository: repository memakai executor tx yang sama.
function transactionScope(tx: AddressTx): ReturnType<typeof createAddressRepository> {
  const executor: AddressExecutor = {
    select: tx.select.bind(tx),
    insert: tx.insert.bind(tx),
    update: tx.update.bind(tx),
    delete: tx.delete.bind(tx),
  };
  return createAddressRepository(executor);
}

const unitOfWork = createDrizzleUnitOfWork(database, transactionScope);
const readRepository = createAddressRepository(database);

export async function insertAddress(
  userId: number,
  input: AddressInput,
): Promise<Address> {
  const id = await unitOfWork.run(async (repository) => {
    if (input.isPrimary) {
      await repository.unsetPrimary(userId);
    } else if ((await repository.countForUpdate(userId)) === 0) {
      // Efek lama: alamat pertama otomatis utama, input pemanggil ikut true.
      input.isPrimary = true;
    }
    return repository.insertAddress(userId, input);
  });

  const address = await readRepository.findById(id, userId);
  if (!address) throw new Error('Alamat gagal dibaca setelah dibuat');
  return address;
}

export async function updateAddressById(
  id: number,
  userId: number,
  input: Partial<AddressInput>,
): Promise<Address | null> {
  const existing = await readRepository.findById(id, userId);
  if (!existing) return null;

  // absent/null mempertahankan nilai lama; string kosong dan null eksplisit
  // untuk kolom opsional tetap tersimpan.
  const fields: AddressInput = {
    label: input.label ?? existing.label,
    recipientName: input.recipientName ?? existing.recipientName,
    recipientPhone: input.recipientPhone ?? existing.recipientPhone,
    streetAddress: input.streetAddress ?? existing.streetAddress,
    city: input.city ?? existing.city,
    province: input.province ?? existing.province,
    postalCode: input.postalCode === undefined ? existing.postalCode : input.postalCode,
    landmark: input.landmark === undefined ? existing.landmark : input.landmark,
    latitude: input.latitude === undefined ? existing.latitude : input.latitude,
    longitude: input.longitude === undefined ? existing.longitude : input.longitude,
    isPrimary: input.isPrimary ?? existing.isPrimary,
  };

  await unitOfWork.run(async (repository) => {
    if (fields.isPrimary) {
      await repository.unsetPrimaryExcept(userId, id);
    }
    await repository.updateAddressFields(id, userId, fields);
    if (!fields.isPrimary && (await repository.countPrimary(userId)) === 0) {
      await repository.promoteOldest(userId);
    }
  });

  return readRepository.findById(id, userId);
}

export async function deleteAddressById(id: number, userId: number): Promise<boolean> {
  return unitOfWork.run(async (repository) => {
    const existing = await repository.findById(id, userId, true);
    if (!existing) return false;
    if (await repository.hasActiveBookings(id)) {
      throw new AppError(409, 'Alamat masih digunakan oleh pesanan aktif.', 'ADDRESS_IN_USE');
    }
    await repository.archiveOwnedAddress(id, userId);
    if (existing.isPrimary) await repository.promoteOldest(userId);
    return true;
  });
}

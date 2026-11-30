// Shim kompatibilitas: implementasi pindah ke repository/service, file ini
// hanya re-export tipe/konstanta data-only dan wrapper dynamic import agar
// import lama tidak menyalakan koneksi DB lebih awal.
import type { Address, AddressInput } from '../../types/address.js';

export type { Address, AddressInput } from '../../types/address.js';
export { MAX_ADDRESSES_PER_CUSTOMER } from '../../types/address.js';

async function readRepository() {
  const [{ createAddressRepository }, { database }] = await Promise.all([
    import('../../repositories/address.repository.js'),
    import('../../config/database.js'),
  ]);
  return createAddressRepository(database);
}

export async function findAddressesByUser(userId: number): Promise<Address[]> {
  return (await readRepository()).listByUser(userId);
}

export async function findAddressById(id: number, userId: number): Promise<Address | null> {
  return (await readRepository()).findById(id, userId);
}

export async function countAddressesByUser(userId: number): Promise<number> {
  return (await readRepository()).countByUser(userId);
}

export async function insertAddress(userId: number, input: AddressInput): Promise<Address> {
  const { insertAddress: insert } = await import('../../services/address.service.js');
  return insert(userId, input);
}

export async function updateAddressById(
  id: number,
  userId: number,
  input: Partial<AddressInput>,
): Promise<Address | null> {
  const { updateAddressById: update } = await import('../../services/address.service.js');
  return update(id, userId, input);
}

export async function deleteAddressById(id: number, userId: number): Promise<boolean> {
  const { deleteAddressById: remove } = await import('../../services/address.service.js');
  return remove(id, userId);
}

import { database } from '../config/database.js';
import { createCustomerRepository } from '../repositories/customer.repository.js';
import type { CustomerRecord } from '../types/customer.js';
import type { Customer, CustomerUpdateInput } from '../types/customer.js';

const repository = createCustomerRepository(database);

// Representasi repository -> DTO publik. Semua fungsi lama tetap memakai
// bentuk ini; service memutuskan nilai turunan, repository hanya menyimpan.
function mapCustomer(row: CustomerRecord): Customer {
  return {
    id: String(row.id),
    name: row.name,
    phone: row.phone ?? '',
    email: row.email,
    address: row.address ?? '',
    joined: row.createdAt.toISOString().slice(0, 10),
    active: Boolean(row.isActive),
    orderCount: Number(row.orderCount ?? 0),
    totalSpent: Number(row.totalSpent ?? 0),
    area: row.city ?? undefined,
  };
}

// Dashboard admin mengedit satu teks "address" yang mengarah ke alamat utama.
// Nilai kosong mengosongkan teks, baris tetap ada karena bookings.address_id
// NOT NULL dan dirujuk booking.
async function syncPrimaryAddress(customerId: number, address: string): Promise<void> {
  const value = address.trim();
  const existing = await repository.findPrimaryAddressForUpdate(customerId);
  if (existing) {
    await repository.updateStreetAddress(existing.id, value);
    return;
  }
  if (!value) return;
  const contact = await repository.findUserContact(customerId);
  await repository.insertAddress(customerId, {
    label: 'Rumah',
    recipientName: contact?.name ?? 'Pelanggan',
    recipientPhone: contact?.phone ?? '08000000000',
    streetAddress: value,
    city: 'Malang',
    province: 'Jawa Timur',
    postalCode: null,
    landmark: null,
    latitude: null,
    longitude: null,
    isPrimary: true,
  });
}

export async function listCustomers(): Promise<Customer[]> {
  return (await repository.listCustomers()).map(mapCustomer);
}

export async function findCustomer(id: number): Promise<Customer | null> {
  const row = await repository.findCustomer(id);
  return row ? mapCustomer(row) : null;
}

export async function updateCustomerById(
  id: number,
  input: CustomerUpdateInput,
): Promise<Customer | null> {
  const existing = await repository.findCustomer(id);
  if (!existing) return null;
  await repository.updateCustomerFields(id, input);
  if (input.address !== undefined) await syncPrimaryAddress(id, input.address);
  const updated = await repository.findCustomer(id);
  return updated ? mapCustomer(updated) : null;
}

export async function deleteCustomerById(id: number): Promise<boolean> {
  return repository.deleteCustomer(id);
}

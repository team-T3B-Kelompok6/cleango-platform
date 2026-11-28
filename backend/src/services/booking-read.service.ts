import { database } from '../config/database.js';
import { BookingReadRepository } from '../repositories/booking-read.repository.js';
import type { CustomerBookingDetail, CustomerBookingRow } from '../types/booking-read.js';

const repository = new BookingReadRepository(database);

export async function findCustomerBooking(customerId: number, id: number): Promise<CustomerBookingDetail | null> {
  const row = await repository.findCustomerBooking(customerId, id);
  if (!row) return null;
  const { assignmentId, holdValid, ...booking } = row;
  return { ...booking,
    canCancel: assignmentId === null && ['confirmed', 'awaiting_payment'].includes(row.status),
    canReschedule: assignmentId === null && (row.status === 'confirmed' ||
      (row.status === 'awaiting_payment' && Boolean(holdValid))),
  };
}

export async function listCustomerBookings(customerId: number): Promise<CustomerBookingRow[]> {
  return (await repository.listCustomerBookings(customerId)).map(({ assignmentId, holdValid: _holdValid, status, ...row }) => {
    const eligible = Number(assignmentId === null && ['confirmed', 'awaiting_payment'].includes(status));
    return { ...row, databaseStatus: status, canCancel: eligible, canReschedule: eligible };
  });
}

export function isServiceActive(serviceId: number) {
  return repository.isServiceActive(serviceId);
}

export function findBookableService(serviceId: number) {
  return repository.findBookableService(serviceId);
}

export function findOwnedAddress(customerId: number, addressId: number) {
  return repository.findOwnedAddress(customerId, addressId);
}

export function findPrimaryAddressId(customerId: number) {
  return repository.findPrimaryAddressId(customerId);
}

/** Accept the mobile catalog slug or the backend numeric service id. */
export async function resolveBookableServiceId(identifier: string): Promise<number | null> {
  const value = identifier.trim();
  if (!value) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0
    ? repository.findActiveServiceIdById(numeric)
    : repository.findActiveServiceIdBySlug(value);
}

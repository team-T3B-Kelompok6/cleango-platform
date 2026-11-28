import { beforeEach, describe, expect, it, vi } from 'vitest';

// Repository dimock: tes ini memeriksa logika normalisasi, pengecualian diri
// sendiri, dan pemetaan error duplikat; bukan koneksi database nyata.
const repo = vi.hoisted(() => ({
  findUsersByNormalizedPhone: vi.fn(),
  findUserById: vi.fn(),
  insertCustomer: vi.fn(),
  updateUserProfile: vi.fn(),
}));

vi.mock('../src/repositories/user.repository.js', () => repo);

import { normalizePhone } from '../src/lib/contact.js';
import {
  assertBookingPhone,
  createCustomer,
  preparePhone,
  updateContactProfile,
} from '../src/services/customer-phone.service.js';

function duplicateError(message: string): Error & { code: string; errno: number } {
  const error = new Error(message) as Error & { code: string; errno: number };
  error.code = 'ER_DUP_ENTRY';
  error.errno = 1062;
  return error;
}

// Bentuk DrizzleQueryError: SQL dibungkus di error luar, error mysql2 asli
// (code/errno/sqlMessage) berada di `cause`.
function drizzleError(inner: Error & { code: string; errno: number }): Error {
  return new Error('Failed query: INSERT INTO `users`', { cause: inner });
}

beforeEach(() => {
  repo.findUsersByNormalizedPhone.mockReset();
  repo.findUserById.mockReset();
  repo.insertCustomer.mockReset();
  repo.updateUserProfile.mockReset();
});

describe('normalizePhone', () => {
  it.each([
    ['081234567890', '081234567890'],
    ['6281234567890', '081234567890'],
    ['+6281234567890', '081234567890'],
    ['0812 3456 7890', '081234567890'],
    ['+62 812-3456-7890', '081234567890'],
  ])('menyamakan %s menjadi %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});

describe('preparePhone', () => {
  it('menolak nomor di bawah 9 digit', async () => {
    await expect(preparePhone('0812')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('menolak nomor milik akun lain walau format tersimpan berbeda', async () => {
    repo.findUsersByNormalizedPhone.mockResolvedValue([{ id: 2, phone: '6281234567890' }]);

    await expect(preparePhone('0812 3456 7890')).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
    expect(repo.findUsersByNormalizedPhone).toHaveBeenCalledWith('081234567890');
  });

  it('mengizinkan nomor milik diri sendiri', async () => {
    repo.findUsersByNormalizedPhone.mockResolvedValue([{ id: 1, phone: '6281234567890' }]);

    await expect(preparePhone('081234567890', 1)).resolves.toBe('081234567890');
  });
});

describe('race duplikat', () => {
  it('insert race pada indeks unik menjadi 409 ramah', async () => {
    repo.insertCustomer.mockRejectedValue(
      duplicateError("Duplicate entry '081234567890' for key 'uq_users_phone'"),
    );

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PHONE_TAKEN' });
  });

  it('error DB lain tidak dianggap duplikat', async () => {
    const failure = Object.assign(new Error('foreign key'), {
      code: 'ER_NO_REFERENCED_ROW_2',
    });
    repo.insertCustomer.mockRejectedValue(failure);

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toBe(failure);
  });

  it('update race phone menjadi 409 ramah', async () => {
    repo.updateUserProfile.mockRejectedValue(
      duplicateError("Duplicate entry '081234567890' for key 'uq_users_phone'"),
    );

    await expect(updateContactProfile(1, { phone: '081234567890' })).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
  });

  it('email berisi kata phone pada key email tetap EMAIL_TAKEN', async () => {
    repo.insertCustomer.mockRejectedValue(
      duplicateError("Duplicate entry 'phone@example.test' for key 'uq_users_email'"),
    );

    await expect(
      createCustomer({
        name: 'A',
        email: 'phone@example.test',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'EMAIL_TAKEN' });
  });

  it('nilai email pada key phone tetap PHONE_TAKEN', async () => {
    repo.insertCustomer.mockRejectedValue(
      duplicateError("Duplicate entry 'email@example.test' for key 'uq_users_phone'"),
    );

    await expect(
      createCustomer({
        name: 'A',
        email: 'email@example.test',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PHONE_TAKEN' });
  });

  it('constraint tak dikenal menjadi 409 generik', async () => {
    repo.insertCustomer.mockRejectedValue(
      duplicateError("Duplicate entry 'x' for key 'uq_orders_ref'"),
    );

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('insert race Drizzle (error.cause) pada indeks unik phone menjadi 409', async () => {
    const inner = duplicateError("Duplicate entry '081234567890' for key 'uq_users_phone'");
    repo.insertCustomer.mockRejectedValue(drizzleError(inner));

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PHONE_TAKEN' });
  });

  it('update race Drizzle (error.cause) pada indeks unik phone menjadi 409', async () => {
    const inner = duplicateError("Duplicate entry '081234567890' for key 'uq_users_phone'");
    repo.updateUserProfile.mockRejectedValue(drizzleError(inner));

    await expect(updateContactProfile(1, { phone: '081234567890' })).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
  });

  it('cause berlapis pada indeks unik phone tetap 409', async () => {
    const inner = duplicateError("Duplicate entry '081234567890' for key 'uq_users_phone'");
    const mid = new Error('mid', { cause: inner });
    repo.insertCustomer.mockRejectedValue(new Error('outer', { cause: mid }));

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PHONE_TAKEN' });
  });

  it('email berisi kata phone pada key email Drizzle tetap EMAIL_TAKEN', async () => {
    const inner = duplicateError("Duplicate entry 'phone@example.test' for key 'uq_users_email'");
    repo.insertCustomer.mockRejectedValue(drizzleError(inner));

    await expect(
      createCustomer({
        name: 'A',
        email: 'phone@example.test',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'EMAIL_TAKEN' });
  });

  it('error DB lain di dalam cause Drizzle dilempar apa adanya', async () => {
    const inner = Object.assign(new Error('foreign key'), {
      code: 'ER_NO_REFERENCED_ROW_2',
      errno: 1452,
    });
    const failure = drizzleError(inner);
    repo.insertCustomer.mockRejectedValue(failure);

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toBe(failure);
  });

  it('cause siklik berhenti dan melempar error asli', async () => {
    const cyclic = new Error('cyclic') as Error & { cause: unknown };
    cyclic.cause = cyclic;
    repo.insertCustomer.mockRejectedValue(cyclic);

    await expect(
      createCustomer({
        name: 'A',
        email: 'a@example.invalid',
        passwordHash: 'x',
        phone: '081234567890',
      }),
    ).rejects.toBe(cyclic);
  });
});

describe('assertBookingPhone', () => {
  it('menolak akun sosial tanpa nomor dengan PHONE_REQUIRED', async () => {
    repo.findUserById.mockResolvedValue({ id: 1, role: 'customer', phone: null });

    await expect(assertBookingPhone(1)).rejects.toMatchObject({
      statusCode: 400,
      code: 'PHONE_REQUIRED',
    });
  });

  it('menolak nomor kosong', async () => {
    repo.findUserById.mockResolvedValue({ id: 1, role: 'customer', phone: '' });

    await expect(assertBookingPhone(1)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('menerima nomor legacy yang tersimpan', async () => {
    repo.findUserById.mockResolvedValue({ id: 1, role: 'customer', phone: '6281234567890' });
    repo.findUsersByNormalizedPhone.mockResolvedValue([{ id: 1, phone: '6281234567890' }]);

    await expect(assertBookingPhone(1)).resolves.toBeUndefined();
    expect(repo.findUsersByNormalizedPhone).toHaveBeenCalledWith('081234567890');
  });

  it('menolak nomor legacy yang bentrok dengan akun lain', async () => {
    repo.findUserById.mockResolvedValue({ id: 1, role: 'customer', phone: '+62 812-3456-7890' });
    repo.findUsersByNormalizedPhone.mockResolvedValue([{ id: 2, phone: '081234567890' }]);

    await expect(assertBookingPhone(1)).rejects.toMatchObject({
      statusCode: 409,
      code: 'PHONE_TAKEN',
    });
  });
});

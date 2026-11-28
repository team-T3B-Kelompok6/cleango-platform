import bcrypt from 'bcrypt';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../lib/AppError.js';
import {
  removeStoredFile,
  saveImage,
  storedPathFromUrl,
} from '../../lib/image-storage.js';
import {
  preparePhone,
  updateContactProfile,
} from '../../services/customer-phone.service.js';
import {
  findUserByEmail,
  findUserById,
  updateUserPassword,
} from '../../repositories/user.repository.js';

function customerId(request: Request): number {
  if (!request.user) throw new AppError(401, 'Authentication diperlukan', 'AUTH_REQUIRED');
  return request.user.id;
}

function profileData(user: {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  gender?: 'Laki-laki' | 'Perempuan' | null;
  birthDate?: string | Date | null;
  avatarUrl: string | null;
  role: string;
  authProvider?: 'local' | 'google' | 'facebook';
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    gender: user.gender ?? null,
    birthDate: user.birthDate ?? null,
    avatarUrl: user.avatarUrl,
    role: user.role,
    authProvider: user.authProvider ?? 'local',
  };
}

export async function getProfile(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const user = await findUserById(customerId(request));
    if (!user || user.role !== 'customer') throw new AppError(404, 'Customer tidak ditemukan');
    response.status(200).json({ data: profileData(user) });
  } catch (error) { next(error); }
}

export async function updateProfile(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const id = customerId(request);
    const user = await findUserById(id);
    if (!user || user.role !== 'customer') throw new AppError(404, 'Customer tidak ditemukan');

    const body = request.body as Record<string, unknown>;
    if (body.role !== undefined) throw new AppError(400, 'Role tidak boleh diubah');

    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    const email = body.email !== undefined ? String(body.email).trim().toLowerCase() : undefined;
    const phoneInput = body.phone !== undefined ? String(body.phone) : undefined;

    if (name !== undefined && !name) throw new AppError(400, 'Nama wajib diisi');
    if (email !== undefined && !/^\S+@\S+\.\S+$/.test(email)) throw new AppError(400, 'Email tidak valid');

    let phone: string | undefined;
    if (phoneInput !== undefined) phone = await preparePhone(phoneInput, id);

    let gender: 'Laki-laki' | 'Perempuan' | null | undefined;
    if (body.gender !== undefined) {
      if (body.gender === null || body.gender === '') gender = null;
      else if (body.gender === 'Laki-laki' || body.gender === 'Perempuan') gender = body.gender;
      else throw new AppError(400, 'Jenis kelamin tidak valid');
    }
    let birthDate: string | null | undefined;
    if (body.birthDate !== undefined) {
      const raw = String(body.birthDate).trim();
      if (!raw) birthDate = null;
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw)))
        throw new AppError(400, 'Tanggal lahir tidak valid');
      else birthDate = raw;
    }

    if (email !== undefined && email !== user.email) {
      const existing = await findUserByEmail(email);
      if (existing && existing.id !== id) throw new AppError(400, 'Email sudah terdaftar');
    }

    const changes: {
      name?: string;
      email?: string;
      phone?: string;
      gender?: 'Laki-laki' | 'Perempuan' | null;
      birthDate?: string | null;
      avatarUrl?: string;
    } = {};
    if (name !== undefined) changes.name = name;
    if (email !== undefined) changes.email = email;
    if (phone !== undefined) changes.phone = phone;
    if (gender !== undefined) changes.gender = gender;
    if (birthDate !== undefined) changes.birthDate = birthDate;
    const updated = await updateContactProfile(id, changes);
    response.status(200).json({ message: 'Profil berhasil diperbarui', data: profileData(updated) });
  } catch (error) { next(error); }
}

export async function updateProfilePhoto(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  let saved: Awaited<ReturnType<typeof saveImage>> | null = null;
  try {
    const id = customerId(request);
    const user = await findUserById(id);
    if (!user || user.role !== 'customer')
      throw new AppError(404, 'Customer tidak ditemukan');

    saved = await saveImage(
      request.body,
      request.header('content-type') ?? '',
      'avatars',
    );
    const updated = await updateContactProfile(id, { avatarUrl: saved.url });
    if (user.avatarUrl) {
      const oldPath = storedPathFromUrl(user.avatarUrl);
      if (oldPath) await removeStoredFile(oldPath);
    }
    response.status(201).json({
      message: 'Foto profil berhasil diperbarui.',
      data: profileData(updated),
    });
  } catch (error) {
    if (saved) await removeStoredFile(saved.storagePath);
    next(error);
  }
}

export async function changePassword(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const id = customerId(request);
    const user = await findUserById(id);
    if (!user || user.role !== 'customer') throw new AppError(404, 'Customer tidak ditemukan');

    const body = request.body as Record<string, unknown>;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword) throw new AppError(400, 'Password lama wajib diisi');
    if (newPassword.length < 8) throw new AppError(400, 'Password baru minimal 8 karakter');
    if (newPassword.length > 32) throw new AppError(400, 'Password baru maksimal 32 karakter');

    if (!await bcrypt.compare(currentPassword, user.passwordHash)) {
      throw new AppError(401, 'Password lama salah');
    }

    await updateUserPassword(id, await bcrypt.hash(newPassword, 12));
    response.status(200).json({ message: 'Password berhasil diperbarui' });
  } catch (error) { next(error); }
}

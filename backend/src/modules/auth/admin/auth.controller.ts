import bcrypt from 'bcrypt';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../../lib/AppError.js';
import { pool } from '../../../lib/db.js';
import { ACCESS_TOKEN_EXPIRES_IN_SECONDS, createAccessToken } from '../../../lib/jwt.js';
import { writeAudit } from '../../audit/audit.model.js';
import { findUserByEmail, findUserById, type User } from '../user.model.js';

function publicUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role };
}

// Audit failure must not prevent an administrator from entering or leaving a session.
async function recordAuth(
  request: Request,
  user: { id: number; email: string },
  action: 'login' | 'logout',
): Promise<void> {
  try {
    await writeAudit(pool, {
      adminId: user.id,
      action,
      entityType: 'auth',
      entityId: user.id,
      summary: `${action === 'login' ? 'Login' : 'Logout'} admin ${user.email}`,
      ipAddress: request.ip ?? null,
    });
  } catch {
    console.warn(`Audit ${action} admin gagal.`);
  }
}

async function verifyAdminCredentials(email: string, password: string): Promise<User> {
  const user = await findUserByEmail(email.trim().toLowerCase());
  if (
    !user
    || user.role !== 'admin'
    || !user.isActive
    || !await bcrypt.compare(password, user.passwordHash)
  ) {
    throw new AppError(401, 'Email atau password admin salah');
  }
  return user;
}

export async function login(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    if (typeof body.email !== 'string' || typeof body.password !== 'string') {
      throw new AppError(400, 'Email dan password wajib diisi');
    }
    const user = await verifyAdminCredentials(body.email, body.password);
    await recordAuth(request, user, 'login');
    response.status(200).json({
      message: 'Login admin berhasil',
      data: { user: publicUser(user), token: createAccessToken(user) },
    });
  } catch (error) { next(error); }
}

export async function platformLogin(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    if (typeof body.username !== 'string' || typeof body.password !== 'string') {
      throw new AppError(400, 'Email dan password wajib diisi');
    }
    const user = await verifyAdminCredentials(body.username, body.password);
    await recordAuth(request, user, 'login');
    response.status(200).json({
      accessToken: createAccessToken(user),
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    });
  } catch (error) { next(error); }
}

export async function logout(request: Request, response: Response, next: NextFunction): Promise<void> {
  const user = request.user;
  if (!user) {
    next(new AppError(401, 'Authentication diperlukan'));
    return;
  }
  await recordAuth(request, user, 'logout');
  response.status(200).json({ message: 'Logout admin berhasil' });
}

export async function me(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    if (!request.user) throw new AppError(401, 'Authentication diperlukan');
    const user = await findUserById(request.user.id);
    if (!user || user.role !== 'admin') throw new AppError(404, 'Admin tidak ditemukan');
    response.status(200).json({ data: publicUser(user) });
  } catch (error) { next(error); }
}

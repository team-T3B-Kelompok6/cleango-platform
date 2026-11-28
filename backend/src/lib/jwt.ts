import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';
import type { User, UserRole } from '../modules/auth/user.model.js';

export interface TokenPayload {
  id: number;
  email: string;
  role: UserRole;
  /** Issued-at (epoch seconds) from the JWT, used to revoke old tokens. */
  issuedAt?: number;
}

export const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;

export function createAccessToken(user: User): string {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role } satisfies TokenPayload,
    getEnv().JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS },
  );
}

export function verifyAccessToken(token: string): TokenPayload {
  const payload = jwt.verify(token, getEnv().JWT_SECRET);
  if (
    typeof payload === 'string'
    || typeof payload.id !== 'number'
    || typeof payload.email !== 'string'
    || (payload.role !== 'customer' && payload.role !== 'admin')
  ) {
    throw new Error('Payload token tidak valid');
  }
  const result: TokenPayload = {
    id: payload.id,
    email: payload.email,
    role: payload.role,
  };
  if (typeof payload.iat === 'number') result.issuedAt = payload.iat;
  return result;
}

export interface ResetTokenPayload {
  id: number;
  purpose: 'password_reset';
}

export function createResetToken(userId: number): string {
  return jwt.sign(
    { id: userId, purpose: 'password_reset' } satisfies ResetTokenPayload,
    getEnv().JWT_SECRET,
    { expiresIn: 15 * 60 },
  );
}

export function verifyResetToken(token: string): ResetTokenPayload {
  const payload = jwt.verify(token, getEnv().JWT_SECRET);
  if (
    typeof payload === 'string'
    || typeof payload.id !== 'number'
    || (payload as { purpose?: unknown }).purpose !== 'password_reset'
  ) {
    throw new Error('Payload token reset tidak valid');
  }
  return { id: payload.id, purpose: 'password_reset' };
}

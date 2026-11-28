import { createHmac, randomBytes } from 'node:crypto';
import { getEnv } from '../config/env.js';

export function validPasswordResetToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
export function hashPasswordResetToken(token: string): string {
  return createHmac('sha256', getEnv().OTP_SECRET)
    .update('password-reset-email-link\0' + token)
    .digest('hex');
}
export function createPasswordResetToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashPasswordResetToken(token) };
}

export function validOTP(value: unknown): value is string {
  return typeof value === 'string' && /^\d{6}$/.test(value);
}
export function hashOTP(otp: string): string {
  return createHmac('sha256', getEnv().OTP_SECRET)
    .update('password-reset-otp\0' + otp)
    .digest('hex');
}
export function createOTP() {
  let otp = '';
  for (let i = 0; i < 6; i++) otp += String(Math.floor(Math.random() * 10));
  return { otp, hash: hashOTP(otp) };
}

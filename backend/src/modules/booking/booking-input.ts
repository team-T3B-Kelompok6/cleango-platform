import type { Request } from 'express';
import { AppError } from '../../lib/AppError.js';

export function customerId(request: Request): number {
  if (!request.user)
    throw new AppError(401, 'Authentication diperlukan', 'AUTH_REQUIRED');
  return request.user.id;
}

export function numericId(value: unknown, label: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0)
    throw new AppError(400, `${label} tidak valid`, 'VALIDATION_ERROR');
  return id;
}

export function textValue(
  body: Record<string, unknown>,
  key: string,
  max: number,
): string {
  if (body[key] === undefined || body[key] === null) return '';
  if (typeof body[key] !== 'string')
    throw new AppError(
      400,
      'Periksa kembali data yang dikirim.',
      'VALIDATION_ERROR',
      {
        [key]: 'Harus berupa teks.',
      },
    );
  const value = (body[key] as string).trim();
  if (value.length > max)
    throw new AppError(
      400,
      'Periksa kembali data yang dikirim.',
      'VALIDATION_ERROR',
      {
        [key]: `Maksimal ${max} karakter.`,
      },
    );
  return value;
}

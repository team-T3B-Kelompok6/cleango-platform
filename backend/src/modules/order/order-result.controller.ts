import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../lib/AppError.js';
import { positiveId } from '../../utils/resource-validation.js';
import { orderResultService } from '../../services/order-result.service.js';

const PHOTO_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function photoParam(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' || !PHOTO_ID_PATTERN.test(raw)) {
    throw new AppError(404, 'Foto tidak ditemukan.');
  }
  return raw;
}

// storagePath hanya untuk pembacaan internal; tidak pernah dikirim ke klien.
async function resolveStoragePath(storagePath: string): Promise<string> {
  const normalized = storagePath.trim();
  if (!normalized || normalized.split(/[\\/]/).includes('..')) {
    throw new AppError(404, 'Foto tidak ditemukan.');
  }
  const root = await realpath(
    process.env.CLEANER_UPLOAD_DIR || 'uploads/cleaner',
  );
  const target = await realpath(path.resolve(normalized));
  const relative = path.relative(root, target);
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  )
    throw new AppError(404, 'Foto tidak ditemukan.');
  return target;
}

export async function getOrderWorkResult(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const orderId = positiveId(request.params.id, 'ID pesanan');
    response
      .status(200)
      .json({ data: await orderResultService.getWorkResult(orderId) });
  } catch (error) {
    next(error);
  }
}

export async function getOrderWorkResultPhoto(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const orderId = positiveId(request.params.id, 'ID pesanan');
    const photoId = photoParam(request.params.photoId);
    const photo = await orderResultService.getPhoto(orderId, photoId);

    let bytes: Buffer;
    try {
      bytes = await readFile(await resolveStoragePath(photo.storagePath));
    } catch {
      // Detail filesystem tidak dibocorkan; file hilang diperlakukan seperti
      // foto yang tidak ditemukan.
      throw new AppError(404, 'Foto tidak ditemukan.');
    }

    response.set('Content-Type', photo.mimeType);
    response.set('Cache-Control', 'private, no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    response.status(200).send(bytes);
  } catch (error) {
    next(error);
  }
}

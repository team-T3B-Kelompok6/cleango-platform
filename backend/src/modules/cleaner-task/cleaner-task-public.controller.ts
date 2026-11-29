import path from 'node:path';
import type { TaskRow, TaskStage } from './cleaner-task.model.js';
import {
  stageOf,
  findAssignmentByTokenHash,
  hashToken,
  assertUsable,
  listPhotos,
  claimEventKey,
  touchLocationSharing,
  saveLocation,
  syncBookingStatus,
  saveStage,
  deletePhoto,
  insertPhoto,
  findPhoto,
} from './cleaner-task.model.js';
import { estimateWorkCompletion } from '../../lib/work-estimate.js';
import { statusLabel } from '../order/order-status.js';
import { AppError } from '../../lib/AppError.js';
import type { Request, Response, NextFunction } from 'express';
import { unlink, mkdir, writeFile, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const UPLOAD_DIR = process.env.CLEANER_UPLOAD_DIR || 'uploads/cleaner';

const MAX_BYTES = 2_000_000;

const ALLOWED: Record<string, 'image/png' | 'image/jpeg'> = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
};

export function linkDelivery(linkStatus: string, expiresAt: Date) {
  const expired = new Date(expiresAt).getTime() <= Date.now();
  const status = expired ? 'expired' : linkStatus;
  if (status === 'revoked')
    return {
      status: 'manual_ready' as const,
      mode: 'manual' as const,
      attempts: 0,
      message: 'Tautan dicabut, minta link baru.',
    };
  if (status === 'expired')
    return {
      status: 'failed' as const,
      mode: 'manual' as const,
      attempts: 1,
      message: 'Tautan kedaluwarsa, minta link baru.',
    };
  return {
    status: 'manual_ready' as const,
    mode: 'manual' as const,
    attempts: 1,
    draftUrl: undefined,
  };
}

export function publicTask(
  row: TaskRow,
  photos: { id: string; mimeType: string }[],
) {
  const stage = stageOf(row);
  const report = row.summary
    ? { summary: row.summary, checked: row.reportChecked === 1 }
    : undefined;
  const location =
    typeof row.latitude === 'number' &&
    Number.isFinite(row.latitude) &&
    Math.abs(row.latitude) <= 90 &&
    typeof row.longitude === 'number' &&
    Number.isFinite(row.longitude) &&
    Math.abs(row.longitude) <= 180 &&
    row.locationUpdatedAt != null &&
    Number.isFinite(new Date(row.locationUpdatedAt).getTime())
      ? {
          latitude: row.latitude,
          longitude: row.longitude,
          updatedAt: new Date(row.locationUpdatedAt).toISOString(),
        }
      : undefined;
  return {
    id: String(row.assignmentId),
    orderId: String(row.bookingId),
    staffId: String(row.cleanerId),
    staffName: row.staffName,
    customer: row.customerName,
    customerPhone: row.customerPhone ?? '',
    address: row.address ?? '',
    date: row.orderDate,
    time: row.orderTime,
    service: row.serviceName,
    serviceDurationMinutes: row.serviceDurationMinutes,
    estimatedCompletedAt:
      stage === 'working'
        ? estimateWorkCompletion(row.startedAt, row.serviceDurationMinutes)
        : null,
    notes: row.notes ?? '',
    orderStatus: statusLabel(row.orderStatus),
    stage,
    demo: false,
    departedAt: isoOrUndefined(row.departedAt),
    arrivedAt: isoOrUndefined(row.arrivedAt),
    startedAt: isoOrUndefined(row.startedAt),
    completedAt: isoOrUndefined(row.completedAt),
    updatedAt: new Date(row.updatedAt).toISOString(),
    expiresAt: new Date(row.linkExpiresAt).toISOString(),
    report,
    photos: photos.map((photo) => ({ id: photo.id, type: photo.mimeType })),
    linkDelivery: linkDelivery(row.linkStatus, row.linkExpiresAt),
    reportDelivery: {
      status: (row.completedAt ? 'manual_ready' : 'not_sent') as
        'manual_ready' | 'not_sent',
      mode: 'manual' as const,
      attempts: row.completedAt ? 1 : 0,
    },
    location,
  };
}

export function isoOrUndefined(value: Date | number | null): string | undefined {
  return value ? new Date(value).toISOString() : undefined;
}

async function taskByToken(token: string): Promise<TaskRow> {
  const row = await findAssignmentByTokenHash(hashToken(token));
  if (!row)
    throw new AppError(404, 'Link tugas tidak tersedia.', 'TASK_NOT_FOUND');
  assertUsable(row);
  return row;
}

export async function getCleanerTask(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = bearerToken(request);
    const row = await taskByToken(token);
    const photos = await listPhotos(row.assignmentId);
    response.status(200).json({ data: publicTask(row, photos) });
  } catch (error) {
    next(error);
  }
}

export async function postCleanerEvent(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const key = request.header('idempotency-key');
    if (!key || !/^[a-zA-Z0-9_-]{8,100}$/.test(key))
      throw new AppError(
        400,
        'ID tindakan tidak valid. Muat ulang halaman.',
        'VALIDATION_ERROR',
      );

    const token = bearerToken(request);
    const row = await taskByToken(token);
    if (
      !request.body ||
      typeof request.body !== 'object' ||
      Array.isArray(request.body)
    )
      throw new AppError(
        400,
        'Data tindakan harus berupa objek.',
        'VALIDATION_ERROR',
      );
    const body = request.body as Record<string, unknown>;
    const kind = typeof body.kind === 'string' ? body.kind : '';
    const mutatingKinds = [
      'location',
      'depart',
      'arrive',
      'complete',
      'remove_photo',
    ];
    if (kind !== 'retry_report') {
      if (!mutatingKinds.includes(kind))
        throw new AppError(400, 'Tindakan tidak dikenal.', 'VALIDATION_ERROR');
      const firstAttempt = await claimEventKey(row.assignmentId, key, kind);
      if (!firstAttempt) {
        const fresh = await findAssignmentByTokenHash(hashToken(token));
        if (!fresh)
          throw new AppError(
            404,
            'Link tugas tidak tersedia.',
            'TASK_NOT_FOUND',
          );
        const photos = await listPhotos(fresh.assignmentId);
        response.status(200).json({ data: publicTask(fresh, photos) });
        return;
      }
    }
    const current = stageOf(row);

    if (kind === 'location') {
      const latitude = body.latitude;
      const longitude = body.longitude;
      const capturedAt = body.capturedAt;
      if (
        typeof capturedAt !== 'number' ||
        !Number.isFinite(capturedAt) ||
        capturedAt > Date.now() ||
        Date.now() - capturedAt > 30000
      )
        throw new AppError(
          400,
          'Waktu pengambilan GPS tidak valid atau sudah usang.',
          'VALIDATION_ERROR',
        );
      if (
        current !== 'en_route' ||
        row.linkStatus !== 'active' ||
        !['en_route', 'departed'].includes(row.orderStatus)
      )
        throw new AppError(
          409,
          'GPS hanya tersedia saat cleaner sedang menuju lokasi.',
          'INVALID_TASK_STAGE',
        );
      if (
        typeof latitude !== 'number' ||
        !Number.isFinite(latitude) ||
        Math.abs(latitude) > 90 ||
        typeof longitude !== 'number' ||
        !Number.isFinite(longitude) ||
        Math.abs(longitude) > 180
      )
        throw new AppError(400, 'Lokasi tidak valid.', 'VALIDATION_ERROR');
      await saveLocation(
        row.assignmentId,
        latitude,
        longitude,
        new Date(capturedAt),
      );
      await touchLocationSharing(row.assignmentId);
    } else if (kind === 'depart') {
      await advance(row, current, 'en_route');
    } else if (kind === 'arrive') {
      if (current === 'assigned') await advance(row, current, 'en_route');
      if (current === 'assigned' || current === 'en_route')
        await advance(row, 'en_route', 'working');
    } else if (kind === 'complete') {
      const summary =
        typeof body.summary === 'string' ? body.summary.trim() : '';
      if (!summary)
        throw new AppError(
          400,
          'Laporan kerja wajib diisi.',
          'VALIDATION_ERROR',
        );
      if (current !== 'working' && current !== 'completed')
        throw new AppError(
          409,
          'Mulai pekerjaan sebelum mengonfirmasi selesai.',
          'INVALID_TASK_STAGE',
        );
      if (current !== 'completed') {
        await syncBookingStatus(row.bookingId, 'completed', {
          type: 'cleaner',
          cleanerId: row.cleanerId,
        });
        await saveStage(
          row.assignmentId,
          'completed',
          summary,
          body.checked === true,
        );
      }
    } else if (kind === 'remove_photo') {
      const photoId = typeof body.photoId === 'string' ? body.photoId : '';
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(photoId))
        throw new AppError(400, 'Foto tidak valid.', 'VALIDATION_ERROR');
      const removed = await deletePhoto(row.assignmentId, photoId);
      if (removed) await unlink(removed.storagePath).catch(() => undefined);
    } else if (kind === 'retry_report') {
      const refreshed = await findAssignmentByTokenHash(hashToken(token));
      if (!refreshed || !refreshed.completedAt)
        throw new AppError(400, 'Laporan belum tersedia.', 'VALIDATION_ERROR');
    } else {
      throw new AppError(400, 'Tindakan tidak dikenal.', 'VALIDATION_ERROR');
    }

    const updated = await findAssignmentByTokenHash(hashToken(token));
    if (!updated)
      throw new AppError(404, 'Link tugas tidak tersedia.', 'TASK_NOT_FOUND');
    const photos = await listPhotos(updated.assignmentId);
    response.status(200).json({ data: publicTask(updated, photos) });
  } catch (error) {
    next(error);
  }
}

async function advance(
  row: TaskRow,
  from: TaskStage,
  to: TaskStage,
): Promise<void> {
  const order: TaskStage[] = ['assigned', 'en_route', 'working', 'completed'];
  if (order.indexOf(to) <= order.indexOf(from)) return;
  await syncBookingStatus(row.bookingId, to, {
    type: 'cleaner',
    cleanerId: row.cleanerId,
  });
  await saveStage(row.assignmentId, to);
}

export async function postCleanerPhoto(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = bearerToken(request);
    const row = await taskByToken(token);
    const bytes = request.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0)
      throw new AppError(400, 'Pilih foto bukti kerja.', 'VALIDATION_ERROR');
    if (bytes.length > MAX_BYTES)
      throw new AppError(400, 'Ukuran foto melebihi 2 MB.', 'VALIDATION_ERROR');
    const mimeType = ALLOWED[request.header('content-type') ?? ''];
    if (!mimeType)
      throw new AppError(
        400,
        'Format foto harus PNG atau JPEG.',
        'VALIDATION_ERROR',
      );

    await mkdir(UPLOAD_DIR, { recursive: true });
    const id = randomUUID();
    const storagePath = path.join(UPLOAD_DIR, id);
    await writeFile(storagePath, bytes);
    await insertPhoto(row.assignmentId, mimeType, storagePath);

    const updated = await findAssignmentByTokenHash(hashToken(token));
    if (!updated)
      throw new AppError(404, 'Link tugas tidak tersedia.', 'TASK_NOT_FOUND');
    const photos = await listPhotos(updated.assignmentId);
    response.status(200).json({ data: publicTask(updated, photos) });
  } catch (error) {
    next(error);
  }
}

export async function getCleanerPhoto(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = bearerToken(request);
    const row = await taskByToken(token);
    const photo = await findPhoto(String(request.params.id ?? ''));
    if (!photo || photo.assignmentId !== row.assignmentId)
      throw new AppError(404, 'Foto tidak tersedia.', 'PHOTO_NOT_FOUND');
    const bytes = await readFile(photo.storagePath);
    response.status(200).type(photo.mimeType).send(bytes);
  } catch (error) {
    next(error);
  }
}

function bearerToken(request: Request): string {
  const header = request.header('authorization');
  const match = header?.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1])
    throw new AppError(401, 'Link tugas tidak berlaku.', 'TASK_TOKEN_REQUIRED');
  return match[1].trim();
}

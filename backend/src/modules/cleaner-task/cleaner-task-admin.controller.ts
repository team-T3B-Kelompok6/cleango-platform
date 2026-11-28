import type { Request, Response, NextFunction } from 'express';
import {
  listActiveAssignments,
  stageOf,
  ensureLinkPath,
  rotateLink,
  revokeAssignment,
  createLinkToken,
  linkExpiresAt,
  assignCleaner,
  syncBookingStatus,
  AssignmentConflictError,
} from './cleaner-task.model.js';
import { estimateWorkCompletion } from '../../lib/work-estimate.js';
import { statusLabel } from '../order/order-status.js';
import { publicTask, isoOrUndefined, linkDelivery } from './cleaner-task-public.controller.js';
import { positiveId } from '../../utils/resource-validation.js';
import { AppError } from '../../lib/AppError.js';
import { pool } from '../../lib/db.js';
import type { RowDataPacket } from 'mysql2';

export async function getAdminTaskBoard(
  _request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rows = await listActiveAssignments();
    const items = await Promise.all(
      rows.map(async (row) => ({
        orderId: String(row.bookingId),
        customer: row.customerName,
        staffName: row.staffName,
        staffId: String(row.cleanerId),
        service: row.serviceName,
        serviceDurationMinutes: row.serviceDurationMinutes,
        estimatedCompletedAt:
          stageOf(row) === 'working'
            ? estimateWorkCompletion(row.startedAt, row.serviceDurationMinutes)
            : null,
        address: row.address ?? '',
        date: row.orderDate,
        time: row.orderTime,
        orderStatus: statusLabel(row.orderStatus),
        publicPath: await ensureLinkPath(row),
        task: publicTask(row, []),
        destinationLocation:
          row.destinationLatitude !== null && row.destinationLongitude !== null
            ? {
                latitude: row.destinationLatitude,
                longitude: row.destinationLongitude,
              }
            : undefined,
        demo: false,
        startedAt: isoOrUndefined(row.startedAt),
        completedAt: isoOrUndefined(row.completedAt),
        linkDelivery: linkDelivery(row.linkStatus, row.linkExpiresAt),
      })),
    );
    response.status(200).json({
      data: { items, demoEnabled: false, publicOrigin: '' },
    });
  } catch (error) {
    next(error);
  }
}

export async function resendAdminLink(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const orderId = positiveId(body.orderId, 'ID pesanan');
    const rows = await listActiveAssignments();
    const row = rows.find((item) => item.bookingId === orderId);
    if (!row)
      throw new AppError(
        404,
        'Penugasan tidak ditemukan.',
        'ASSIGNMENT_NOT_FOUND',
      );
    if (row.orderStatus === 'awaiting_payment') {
      throw new AppError(
        409,
        'Pesanan belum dikonfirmasi pembayarannya.',
        'PAYMENT_REQUIRED',
      );
    }
    const { token, expiresAt } = await rotateLink(row.assignmentId);
    response.status(200).json({
      data: {
        token,
        expiresAt: new Date(expiresAt).toISOString(),
        orderId: String(orderId),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function revokeOrderLink(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const orderId = positiveId(request.params.id, 'ID pesanan');
    const rows = await listActiveAssignments();
    const row = rows.find((item) => item.bookingId === orderId);
    if (!row)
      throw new AppError(
        404,
        'Penugasan tidak ditemukan.',
        'ASSIGNMENT_NOT_FOUND',
      );
    await revokeAssignment(row.assignmentId);
    response.status(200).json({ message: 'Tautan tugas dicabut.' });
  } catch (error) {
    next(error);
  }
}

export async function dispatchAssignment(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const bookingId = positiveId(request.params.id, 'ID pesanan');
    const body = request.body as Record<string, unknown>;
    const staffName =
      typeof body.staffName === 'string' ? body.staffName.trim() : '';
    if (!staffName)
      throw new AppError(400, 'Petugas wajib diisi.', 'VALIDATION_ERROR');

    const token = createLinkToken();
    const [cleaners] = await pool.query<RowDataPacket[]>(
      'SELECT id, name FROM cleaners WHERE name = ? LIMIT 1',
      [staffName],
    );
    if (!cleaners[0])
      throw new AppError(400, 'Petugas tidak ditemukan.', 'VALIDATION_ERROR');

    const adminId = request.user?.id;
    if (!adminId)
      throw new AppError(401, 'Authentication diperlukan', 'AUTH_REQUIRED');
    const expiresAt = linkExpiresAt();
    await assignCleaner({
      bookingId,
      cleanerId: Number(cleaners[0].id),
      adminId,
      token,
      expiresAt,
    });
    await syncBookingStatus(bookingId, 'assigned', {
      type: 'admin',
      userId: adminId,
    });
    response.status(200).json({
      message: 'Petugas ditugaskan.',
      data: {
        orderId: String(bookingId),
        staffName,
        token,
        expiresAt: new Date(expiresAt).toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof AssignmentConflictError)
      next(
        new AppError(
          409,
          'Petugas sudah memiliki tugas lain pada jam tersebut.',
          'ASSIGNMENT_CONFLICT',
          { bookingCode: error.bookingCode, time: error.startTime },
        ),
      );
    else next(error);
  }
}

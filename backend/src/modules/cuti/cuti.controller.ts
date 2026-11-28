import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../lib/AppError.js';
import {
  deleteCutiById,
  findCuti,
  insertCuti,
  listCutis,
  updateCutiById,
} from './cuti.model.js';
import { positiveId, requiredText } from '../../utils/resource-validation.js';

export async function getCutis(
  _request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    response.status(200).json({ data: await listCutis() });
  } catch (error) {
    next(error);
  }
}

export async function getCuti(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const data = await findCuti(positiveId(request.params.id, 'ID cuti'));
    if (!data) throw new AppError(404, 'Cuti tidak ditemukan.');
    response.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function createCuti(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const staff = requiredText(body, 'staff', 'Petugas', 120, false);
    const startDate = requiredText(body, 'startDate', 'Tanggal mulai', 10, false);
    const endDate = requiredText(body, 'endDate', 'Tanggal selesai', 10, false);
    const status = requiredText(body, 'status', 'Status', 40, false);
    const data = await insertCuti(
      { staff: staff!, startDate: startDate!, endDate: endDate!, status: status! },
      actorId(request),
    );
    response.status(201).json({ message: 'Cuti berhasil dibuat.', data });
  } catch (error) {
    next(mapError(error));
  }
}

export async function updateCuti(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const input: { staff?: string; startDate?: string; endDate?: string; status?: string } = {};
    const staff = requiredText(body, 'staff', 'Petugas', 120, true);
    if (staff !== undefined) input.staff = staff;
    const startDate = requiredText(body, 'startDate', 'Tanggal mulai', 10, true);
    if (startDate !== undefined) input.startDate = startDate;
    const endDate = requiredText(body, 'endDate', 'Tanggal selesai', 10, true);
    if (endDate !== undefined) input.endDate = endDate;
    const status = requiredText(body, 'status', 'Status', 40, true);
    if (status !== undefined) input.status = status;
    const data = await updateCutiById(positiveId(request.params.id, 'ID cuti'), input, actorId(request));
    if (!data) throw new AppError(404, 'Cuti tidak ditemukan.');
    response.status(200).json({ message: 'Cuti berhasil diperbarui.', data });
  } catch (error) {
    next(mapError(error));
  }
}

export async function deleteCuti(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!(await deleteCutiById(positiveId(request.params.id, 'ID cuti'), actorId(request)))) {
      throw new AppError(404, 'Cuti tidak ditemukan.');
    }
    response.status(200).json({ message: 'Cuti berhasil dihapus.' });
  } catch (error) {
    next(error);
  }
}

function actorId(request: Request): number | null {
  const raw = (request as { user?: { id?: unknown } }).user?.id;
  return raw == null || Number.isNaN(Number(raw)) ? null : Number(raw);
}

function mapError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  if (error.message === 'INVALID_DATE') return new AppError(400, 'Rentang tanggal cuti tidak valid.', 'VALIDATION_ERROR');
  if (error.message === 'STAFF_NOT_FOUND') return new AppError(400, 'Petugas tidak ditemukan.', 'VALIDATION_ERROR');
  if (error.message === 'CUTI_OVERLAP') return new AppError(409, 'Petugas sudah memiliki cuti pada rentang tanggal tersebut.', 'CUTI_CONFLICT');
  if (error.message === 'ACTIVE_BOOKING') return new AppError(409, 'Petugas memiliki pesanan aktif pada rentang cuti.', 'CUTI_ACTIVE_BOOKING');
  return error;
}

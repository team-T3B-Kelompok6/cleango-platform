import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../lib/AppError.js';

interface CausedError {
  code?: string;
  message?: string;
  sqlMessage?: string;
  cause?: unknown;
}

const LEGACY_DATABASE_CODES = new Set([
  'ER_DUP_ENTRY',
  'ER_NO_REFERENCED_ROW_2',
  'ER_ROW_IS_REFERENCED_2',
]);

const MAX_CAUSE_DEPTH = 8;

function findLegacyDatabaseError(error: unknown): CausedError | null {
  const seen = new WeakSet<object>();
  let current: unknown = error;

  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (current === null || typeof current !== 'object') break;
    if (seen.has(current as object)) break;
    seen.add(current as object);

    const carrier = current as CausedError;
    if (carrier.code !== undefined && LEGACY_DATABASE_CODES.has(carrier.code)) {
      return carrier;
    }
    current = carrier.cause;
  }

  return null;
}

function logError(error: unknown): void {
  // Metadata aman saja: tanpa message/cause/query/parameter.
  const carrier: CausedError & { name?: string } =
    error !== null && typeof error === 'object'
      ? (error as CausedError & { name?: string })
      : {};
  console.error(
    'unhandled error',
    JSON.stringify({
      name: carrier.name,
      code: carrier.code,
      legacyCode: findLegacyDatabaseError(error)?.code ?? null,
    }),
  );
}

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ message: 'Endpoint tidak ditemukan' });
};

export const globalErrorHandler: ErrorRequestHandler = (
  error,
  _request,
  response,
  _next,
) => {
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      message: error.message,
      code: error.code,
      ...(error.errors ? { errors: error.errors } : {}),
    });
    return;
  }

  const bodyError = error as { type?: string; status?: number };
  if (bodyError.type === 'entity.too.large') {
    response.status(413).json({ message: 'Ukuran data melebihi batas' });
    return;
  }
  if (bodyError.type === 'entity.parse.failed' || error instanceof SyntaxError) {
    response.status(400).json({ message: 'Permintaan tidak valid' });
    return;
  }

  const databaseError = findLegacyDatabaseError(error);
  const legacyCode = databaseError?.code;
  if (legacyCode === 'ER_DUP_ENTRY') {
    const message = databaseError?.sqlMessage ?? databaseError?.message ?? '';
    const key = /for key '([^']+)'\s*$/i.exec(message)?.[1]?.split('.').pop();
    if (key === 'uq_cleaners_phone') {
      response.status(409).json({
        message: 'Nomor WhatsApp sudah digunakan oleh petugas lain.',
        code: 'STAFF_PHONE_TAKEN',
        errors: { phone: 'Nomor WhatsApp sudah digunakan oleh petugas lain.' },
      });
      return;
    }
    response
      .status(400)
      .json({ message: 'Data dengan nilai tersebut sudah tersedia' });
    return;
  }
  if (legacyCode === 'ER_NO_REFERENCED_ROW_2') {
    response.status(400).json({ message: 'Data referensi tidak ditemukan' });
    return;
  }
  if (legacyCode === 'ER_ROW_IS_REFERENCED_2') {
    response
      .status(409)
      .json({ message: 'Data masih digunakan dan tidak dapat dihapus' });
    return;
  }

  logError(error);
  response.status(500).json({ message: 'Terjadi kesalahan pada server' });
};

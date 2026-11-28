import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../../lib/db.js';
import { encryptLinkToken, decryptLinkToken } from '../../lib/link-token.js';
import type { ResultSetHeader } from 'mysql2';
import type { TaskRow } from './cleaner-task-read.js';
import { AppError } from '../../lib/AppError.js';

const LINK_VALID_DAYS = 7;

export const linkExpiresAt = (): Date => {
  const date = new Date();
  date.setDate(date.getDate() + LINK_VALID_DAYS);
  return date;
};

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function rotateLink(
  assignmentId: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = createLinkToken();
  const expiresAt = linkExpiresAt();
  await pool.execute(
    `UPDATE cleaner_assignments
     SET link_token_hash = ?, link_token_enc = ?, link_expires_at = ?, link_status = 'active'
     WHERE id = ?`,
    [hashToken(token), encryptLinkToken(token), expiresAt, assignmentId],
  );
  return { token, expiresAt };
}

export async function revokeAssignment(assignmentId: number): Promise<boolean> {
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE cleaner_assignments SET link_status = 'revoked' WHERE id = ?`,
    [assignmentId],
  );
  return result.affectedRows > 0;
}

export function assertUsable(row: TaskRow): void {
  if (row.orderStatus === 'awaiting_payment') {
    throw new AppError(
      409,
      'Pesanan belum dikonfirmasi pembayarannya.',
      'PAYMENT_REQUIRED',
    );
  }
  if (row.linkStatus === 'revoked')
    throw new AppError(
      410,
      'Link tugas sudah tidak berlaku. Minta link baru kepada admin.',
    );
  if (
    row.linkStatus === 'expired' ||
    new Date(row.linkExpiresAt).getTime() <= Date.now()
  )
    throw new AppError(
      410,
      'Link tugas sudah kedaluwarsa. Minta link baru kepada admin.',
    );
}

// shortcut: only the work interval is compared; travel time is not modelled yet.
export async function ensureLinkPath(row: {
  assignmentId: number;
  linkTokenEnc: string | null;
}): Promise<string | undefined> {
  const existing = decryptLinkToken(row.linkTokenEnc);
  if (existing) return `/tugas/${existing}`;
  // Links issued before encrypted storage only keep a hash; rotate once to
  // make the admin monitor usable again.
  const rotated = await rotateLink(row.assignmentId);
  row.linkTokenEnc = encryptLinkToken(rotated.token);
  return `/tugas/${rotated.token}`;
}

export function linkPathFor(row: {
  linkTokenEnc: string | null;
}): string | undefined {
  const token = decryptLinkToken(row.linkTokenEnc);
  return token ? `/tugas/${token}` : undefined;
}

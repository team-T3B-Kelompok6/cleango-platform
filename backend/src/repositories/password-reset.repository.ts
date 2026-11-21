import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { pool } from '../lib/db.js';
import type { OtpChannel } from '../lib/otp.js';

export interface PasswordResetOtpRow {
  id: number;
  userId: number;
  channel: OtpChannel;
  destination: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  createdAt: Date;
}

interface OtpRecord {
  id: number;
  user_id: number;
  channel: OtpChannel;
  destination: string;
  code_hash: string;
  expires_at: Date;
  attempts: number;
  consumed_at: Date | null;
  created_at: Date;
}

function mapRow(row: OtpRecord): PasswordResetOtpRow {
  return {
    id: row.id,
    userId: row.user_id,
    channel: row.channel,
    destination: row.destination,
    codeHash: row.code_hash,
    expiresAt: row.expires_at,
    attempts: row.attempts,
    consumedAt: row.consumed_at,
    createdAt: row.created_at,
  };
}

export async function createPasswordResetOtp(input: {
  userId: number;
  channel: OtpChannel;
  destination: string;
  codeHash: string;
  expiresAt: string;
}): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO password_reset_otps
       (user_id, channel, destination, code_hash, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
    [input.userId, input.channel, input.destination, input.codeHash, input.expiresAt],
  );
  return Number((result as { insertId: number }).insertId);
}

export async function findRecentPasswordResetOtp(
  userId: number,
  withinSeconds: number,
): Promise<PasswordResetOtpRow | null> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id, user_id, channel, destination, code_hash, expires_at, attempts, consumed_at, created_at
       FROM password_reset_otps
      WHERE user_id = ? AND consumed_at IS NULL
        AND expires_at > UTC_TIMESTAMP()
        AND created_at > DATE_SUB(NOW(), INTERVAL ? SECOND)
      ORDER BY id DESC
      LIMIT 1`,
    [userId, withinSeconds],
  );
  return rows[0] ? mapRow(rows[0] as unknown as OtpRecord) : null;
}

export async function findActivePasswordResetOtp(
  userId: number,
): Promise<PasswordResetOtpRow | null> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id, user_id, channel, destination, code_hash, expires_at, attempts, consumed_at, created_at
       FROM password_reset_otps
      WHERE user_id = ? AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP()
      ORDER BY id DESC
      LIMIT 1`,
    [userId],
  );
  return rows[0] ? mapRow(rows[0] as unknown as OtpRecord) : null;
}

export async function incrementPasswordResetAttempts(id: number): Promise<void> {
  await pool.execute(
    'UPDATE password_reset_otps SET attempts = attempts + 1 WHERE id = ?',
    [id],
  );
}

export async function consumePasswordResetOtp(id: number): Promise<void> {
  await pool.execute(
    'UPDATE password_reset_otps SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
    [id],
  );
}

export async function revokePasswordResetOtps(userId: number): Promise<void> {
  await pool.execute(
    `UPDATE password_reset_otps
        SET consumed_at = UTC_TIMESTAMP()
      WHERE user_id = ? AND consumed_at IS NULL`,
    [userId],
  );
}

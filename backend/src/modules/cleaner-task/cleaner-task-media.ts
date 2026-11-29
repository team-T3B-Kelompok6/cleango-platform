import { pool } from '../../lib/db.js';
import type { RowDataPacket } from 'mysql2';
import { randomUUID } from 'node:crypto';

export async function touchLocationSharing(
  assignmentId: number,
): Promise<void> {
  await pool.execute(
    `UPDATE cleaner_assignments
     SET location_sharing_started_at = COALESCE(location_sharing_started_at, NOW())
     WHERE id = ?`,
    [assignmentId],
  );
}

export async function saveLocation(
  assignmentId: number,
  latitude: number,
  longitude: number,
  capturedAt: Date,
): Promise<void> {
  await pool.execute(
    `INSERT INTO cleaner_task_stages
       (assignment_id, latitude, longitude, location_updated_at)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       latitude = IF(location_updated_at IS NULL OR VALUES(location_updated_at) >= location_updated_at, VALUES(latitude), latitude),
       longitude = IF(location_updated_at IS NULL OR VALUES(location_updated_at) >= location_updated_at, VALUES(longitude), longitude),
       location_updated_at = IF(location_updated_at IS NULL OR VALUES(location_updated_at) >= location_updated_at, VALUES(location_updated_at), location_updated_at)`,
    [assignmentId, latitude, longitude, capturedAt],
  );
}

export interface TaskPhotoRow extends RowDataPacket {
  id: string;
  assignmentId: number;
  mimeType: 'image/png' | 'image/jpeg';
  storagePath: string;
}

export async function listPhotos(
  assignmentId: number,
): Promise<{ id: string; mimeType: string }[]> {
  const [rows] = await pool.query<TaskPhotoRow[]>(
    `SELECT id, assignment_id AS assignmentId, mime_type AS mimeType, storage_path AS storagePath
     FROM cleaner_task_photos WHERE assignment_id = ? ORDER BY created_at ASC LIMIT 3`,
    [assignmentId],
  );
  return rows;
}

export async function insertPhoto(
  assignmentId: number,
  mimeType: 'image/png' | 'image/jpeg',
  storagePath: string,
): Promise<{ id: string }> {
  const id = randomUUID();
  await pool.execute(
    'INSERT INTO cleaner_task_photos (id, assignment_id, mime_type, storage_path) VALUES (?, ?, ?, ?)',
    [id, assignmentId, mimeType, storagePath],
  );
  return { id };
}

export async function deletePhoto(
  assignmentId: number,
  photoId: string,
): Promise<TaskPhotoRow | null> {
  const [rows] = await pool.query<TaskPhotoRow[]>(
    `SELECT id, assignment_id AS assignmentId, mime_type AS mimeType, storage_path AS storagePath
     FROM cleaner_task_photos WHERE id = ? AND assignment_id = ? LIMIT 1`,
    [photoId, assignmentId],
  );
  if (!rows[0]) return null;
  await pool.execute(
    'DELETE FROM cleaner_task_photos WHERE id = ? AND assignment_id = ?',
    [photoId, assignmentId],
  );
  return rows[0];
}

export async function findPhoto(photoId: string): Promise<TaskPhotoRow | null> {
  const [rows] = await pool.query<TaskPhotoRow[]>(
    `SELECT id, assignment_id AS assignmentId, mime_type AS mimeType, storage_path AS storagePath
     FROM cleaner_task_photos WHERE id = ? LIMIT 1`,
    [photoId],
  );
  return rows[0] ?? null;
}

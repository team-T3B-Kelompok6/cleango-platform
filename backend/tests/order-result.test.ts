import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('../src/modules/auth/user.model.js', async (original) => ({
  ...(await original<typeof import('../src/modules/auth/user.model.js')>()),
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));

const repository = vi.hoisted(() => ({
  bookingExists: vi.fn(),
  listAssignmentReports: vi.fn(),
  findPhoto: vi.fn(),
}));

vi.mock('../src/repositories/order-result.repository.js', () => ({
  createOrderResultRepository: () => repository,
  isWorkResultMimeType: (value: string) =>
    value === 'image/png' || value === 'image/jpeg',
}));

import { createApp } from '../src/app.js';

const app = createApp();
const secret = process.env.JWT_SECRET ?? 'cleango-development-only';
const adminToken = jwt.sign({ id: 1, email: 'a@e.com', role: 'admin' }, secret);
const customerToken = jwt.sign(
  { id: 10, email: 'c@e.com', role: 'customer' },
  secret,
);

const PHOTO_A = '11111111-1111-1111-1111-111111111111';
const PHOTO_B = '22222222-2222-2222-2222-222222222222';

const expiredLinkRow = {
  assignmentId: 11,
  staffName: 'Budi',
  summary: 'Rumah rapi',
  completedAt: new Date('2026-01-02T03:04:05Z'),
  photoId: PHOTO_A,
  photoType: 'image/jpeg',
  linkStatus: 'expired',
  linkExpiresAt: new Date('2020-01-01T00:00:00Z'),
  linkTokenEnc: 'rahasia-harus-tidak-bocor',
};

const revokedLinkRow = {
  assignmentId: 12,
  staffName: 'Sari',
  summary: null,
  completedAt: '2026-01-03T05:06:07Z',
  photoId: PHOTO_B,
  photoType: 'image/png',
  linkStatus: 'revoked',
  linkExpiresAt: new Date('2021-01-01T00:00:00Z'),
  linkTokenHash: 'hash-rahasia',
};

let uploadDir = '';
const previousUploadDir = process.env.CLEANER_UPLOAD_DIR;

beforeAll(async () => {
  uploadDir = await mkdtemp(path.join(tmpdir(), 'cleango-order-result-'));
  process.env.CLEANER_UPLOAD_DIR = uploadDir;
});

afterAll(async () => {
  if (previousUploadDir === undefined) delete process.env.CLEANER_UPLOAD_DIR;
  else process.env.CLEANER_UPLOAD_DIR = previousUploadDir;
  if (
    path.dirname(path.resolve(uploadDir)) !== path.resolve(tmpdir()) ||
    !path.basename(uploadDir).startsWith('cleango-order-result-')
  )
    throw new Error('Unsafe fixture cleanup path');
  await rm(uploadDir, { recursive: true, force: true });
});

beforeEach(() => {
  repository.bookingExists.mockReset();
  repository.listAssignmentReports.mockReset();
  repository.findPhoto.mockReset();
  repository.bookingExists.mockResolvedValue(true);
  repository.listAssignmentReports.mockResolvedValue([]);
  repository.findPhoto.mockResolvedValue(null);
});

describe('admin order work result', () => {
  it('forbids anonymous access', async () => {
    const response = await request(app).get('/api/orders/7/work-result');
    expect(response.status).toBe(401);
  });

  it('forbids a customer token', async () => {
    const response = await request(app)
      .get('/api/orders/7/work-result')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(response.status).toBe(403);
    expect(repository.listAssignmentReports).not.toHaveBeenCalled();
  });

  it('returns grouped items and stays available for expired or revoked links', async () => {
    repository.listAssignmentReports.mockResolvedValue([
      expiredLinkRow,
      revokedLinkRow,
    ]);

    const response = await request(app)
      .get('/api/orders/7/work-result')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(repository.listAssignmentReports).toHaveBeenCalledWith(7);
    expect(response.body.data).toEqual({
      items: [
        {
          assignmentId: 11,
          staffName: 'Budi',
          summary: 'Rumah rapi',
          completedAt: '2026-01-02T03:04:05.000Z',
          photos: [{ id: PHOTO_A, type: 'image/jpeg' }],
        },
        {
          assignmentId: 12,
          staffName: 'Sari',
          summary: null,
          completedAt: '2026-01-03T05:06:07.000Z',
          photos: [{ id: PHOTO_B, type: 'image/png' }],
        },
      ],
    });

    const raw = JSON.stringify(response.body);
    expect(raw).not.toContain('storagePath');
    expect(raw).not.toContain('linkToken');
    expect(raw).not.toContain('rahasia');
    expect(raw).not.toContain('linkStatus');
  });

  it('returns an empty result for a known order without reports', async () => {
    const response = await request(app)
      .get('/api/orders/7/work-result')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ items: [] });
  });

  it('returns 404 for an unknown order', async () => {
    repository.bookingExists.mockResolvedValue(false);

    const response = await request(app)
      .get('/api/orders/99/work-result')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(404);
    expect(repository.listAssignmentReports).not.toHaveBeenCalled();
  });
});

describe('admin order work result photo', () => {
  it('forbids a customer token', async () => {
    const response = await request(app)
      .get(`/api/orders/7/work-result/photos/${PHOTO_A}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(response.status).toBe(403);
    expect(repository.findPhoto).not.toHaveBeenCalled();
  });

  it('serves the stored bytes privately with a locked content type', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const file = path.join(uploadDir, `${PHOTO_A}.jpg`);
    await writeFile(file, bytes);
    repository.findPhoto.mockResolvedValue({
      storagePath: file,
      mimeType: 'image/jpeg',
    });

    const response = await request(app)
      .get(`/api/orders/7/work-result/photos/${PHOTO_A}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(repository.findPhoto).toHaveBeenCalledWith(7, PHOTO_A);
    expect(response.headers['content-type']).toBe('image/jpeg');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(Buffer.compare(Buffer.from(response.body), bytes)).toBe(0);
  });

  it('returns 404 when the photo belongs to another order', async () => {
    const response = await request(app)
      .get(`/api/orders/7/work-result/photos/${PHOTO_A}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(404);
  });

  it('does not serve a stored path outside the cleaner upload directory', async () => {
    repository.findPhoto.mockResolvedValue({
      storagePath: import.meta.filename,
      mimeType: 'image/jpeg',
    });
    const response = await request(app)
      .get(`/api/orders/7/work-result/photos/${PHOTO_A}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(response.status).toBe(404);
    expect(response.text).not.toContain('storagePath');
  });

  it('returns 404 for an invalid photo id without querying', async () => {
    const response = await request(app)
      .get('/api/orders/7/work-result/photos/not-a-uuid')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(404);
    expect(repository.findPhoto).not.toHaveBeenCalled();
  });
});

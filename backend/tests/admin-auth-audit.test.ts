import bcrypt from 'bcrypt';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccessToken } from '../src/lib/jwt.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';

const mocks = vi.hoisted(() => ({
  findUserByEmail: vi.fn(),
  writeAudit: vi.fn(),
}));

vi.mock('../src/lib/db.js', () => ({ pool: {} }));
vi.mock('../src/modules/audit/audit.model.js', () => ({ writeAudit: mocks.writeAudit }));
vi.mock('../src/modules/auth/user.model.js', () => ({
  findUserByEmail: mocks.findUserByEmail,
  findUserById: vi.fn(),
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));

import { adminAuthRouter } from '../src/modules/auth/admin/auth.routes.js';
import type { User } from '../src/modules/auth/user.model.js';

const app = express();
app.use(express.json());
app.use('/admin/auth', adminAuthRouter);
app.use(globalErrorHandler);

const email = 'admin@example.test';
const password = 'test-only-password';
const identity = { id: 8, email, role: 'admin' } as User;

beforeEach(() => vi.clearAllMocks());

describe('admin session audit', () => {
  it('records an authenticated logout after a successful login', async () => {
    mocks.findUserByEmail.mockResolvedValue({
      ...identity,
      isActive: true,
      passwordHash: await bcrypt.hash(password, 4),
    });
    const login = await request(app).post('/admin/auth/login').send({ email, password });
    expect(login.status).toBe(200);
    const logout = await request(app).post('/admin/auth/logout')
      .set('Authorization', `Bearer ${login.body.data.token}`);
    expect(logout.status).toBe(200);
    expect(mocks.writeAudit.mock.calls.map(([, entry]) => entry.action)).toEqual(['login', 'logout']);
    expect(mocks.writeAudit).toHaveBeenLastCalledWith(
      expect.anything(), expect.objectContaining({ adminId: 8, entityType: 'auth' }),
    );
  });

  it('does not write audit records when logout has no valid admin session', async () => {
    expect((await request(app).post('/admin/auth/logout')).status).toBe(401);
    const customerToken = createAccessToken({ ...identity, role: 'customer' });
    expect((await request(app).post('/admin/auth/logout')
      .set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);
    expect(mocks.writeAudit).not.toHaveBeenCalled();
  });
});

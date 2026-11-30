import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const userRepository = vi.hoisted(() => ({
  isTokenRevoked: vi.fn().mockResolvedValue(false),
  findUserByEmail: vi.fn(),
  findUserById: vi.fn(),
  findUserByPhone: vi.fn(),
  findUsersByNormalizedPhone: vi.fn().mockResolvedValue([]),
  insertCustomer: vi.fn(),
  insertSocialCustomer: vi.fn(),
  updateUserPassword: vi.fn(),
  updateUserProfile: vi.fn(),
}));

vi.mock('../src/repositories/user.repository.js', () => userRepository);
// Controller contracts are isolated from the separate real request-budget tests.
vi.mock('../src/middleware/password-reset-limit.middleware.js', () => ({
  createPasswordResetLimit:
    () => (_request: unknown, _response: unknown, next: () => void) =>
      next(),
}));

const socialCustomer = vi.hoisted(() => ({
  findOrCreateSocialCustomer: vi.fn(),
}));

vi.mock('../src/services/social-customer.service.js', () => socialCustomer);

const passwordReset = vi.hoisted(() => ({
  createPasswordResetOtp: vi.fn(),
  findActivePasswordResetOtp: vi.fn(),
  findActivePasswordResetOtpByHash: vi.fn(),
  incrementPasswordResetAttempts: vi.fn(),
  consumePasswordResetOtp: vi.fn(),
  revokePasswordResetOtps: vi.fn(),
}));

vi.mock('../src/repositories/password-reset.repository.js', () => passwordReset);

vi.mock('../src/lib/otp.js', async (original) => ({
  ...(await original<typeof import('../src/lib/otp.js')>()),
  sendOtpMessage: vi.fn().mockResolvedValue(undefined),
  sendResetLinkEmail: vi.fn().mockResolvedValue(undefined),
}));

import { createApp } from '../src/app.js';
import { createAccessToken } from '../src/lib/jwt.js';
import { hashOtpCode, sendOtpMessage, sendResetLinkEmail } from '../src/lib/otp.js';

const app = createApp();
let customerPasswordHash: string;

beforeAll(async () => {
  customerPasswordHash = await bcrypt.hash('321321', 4);
});

beforeEach(() => {
  userRepository.findUserByEmail.mockReset();
  userRepository.findUserById.mockReset();
  userRepository.findUserByPhone.mockReset();
  userRepository.findUsersByNormalizedPhone.mockReset().mockResolvedValue([]);
  userRepository.insertCustomer.mockReset();
  userRepository.insertSocialCustomer.mockReset();
  userRepository.updateUserPassword.mockReset();
  userRepository.updateUserProfile.mockReset();
  userRepository.isTokenRevoked.mockReset();
  userRepository.isTokenRevoked.mockResolvedValue(false);
  socialCustomer.findOrCreateSocialCustomer.mockReset();
  passwordReset.createPasswordResetOtp.mockReset();
  passwordReset.findActivePasswordResetOtp.mockReset();
  passwordReset.findActivePasswordResetOtpByHash.mockReset();
  passwordReset.incrementPasswordResetAttempts.mockReset();
  passwordReset.consumePasswordResetOtp.mockReset();
  passwordReset.revokePasswordResetOtps.mockReset();
  vi.mocked(sendOtpMessage).mockReset().mockResolvedValue(undefined);
  vi.mocked(sendResetLinkEmail).mockReset().mockResolvedValue(undefined);
});

describe('customer authentication contract', () => {
  it('allows customer login by Indonesian phone number', async () => {
    userRepository.findUserByPhone.mockResolvedValue({
      id: 10,
      name: 'Pelanggan Setia',
      email: 'pelanggan@cleango.id',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await request(app).post('/api/customer/auth/login').send({
      phone: '081234567890',
      password: '321321',
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Login berhasil');
    expect(response.body.data.user.phone).toBe('081234567890');
    expect(response.body.data.token).toBeDefined();
  });

  it('treats an archived number as unregistered and does not send an OTP', async () => {
    userRepository.findUsersByNormalizedPhone.mockResolvedValue([{ id: 10 }]);
    userRepository.findUserById.mockResolvedValue({
      id: 10, role: 'customer', isActive: false, archivedAt: new Date(),
      phone: '081234567890',
    });
    const response = await request(app).post('/api/customer/auth/forgot-password').send({
      identifier: '081234567890', channel: 'whatsapp',
    });
    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Nomor telepon tidak terdaftar');
    expect(sendOtpMessage).not.toHaveBeenCalled();
  });

  it('rejects login for an archived customer with the correct password', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 10,
      role: 'customer',
      passwordHash: customerPasswordHash,
      archivedAt: new Date(),
    });
    const response = await request(app).post('/api/customer/auth/login').send({
      identifier: 'archived@example.test',
      password: '321321',
    });
    expect(response.status).toBe(401);
  });

  it('allows customer login by email', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 10,
      name: 'Pelanggan Email',
      email: 'pelanggan@cleango.id',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await request(app).post('/api/customer/auth/login').send({
      email: 'pelanggan@cleango.id',
      password: '321321',
    });

    expect(response.status).toBe(200);
    expect(response.body.data.user.email).toBe('pelanggan@cleango.id');
  });

  it('rejects admin credentials from logging into customer mobile endpoint', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 1,
      name: 'CleanGo Admin',
      email: 'admin@cleango.id',
      phone: null,
      passwordHash: customerPasswordHash,
      role: 'admin',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await request(app).post('/api/customer/auth/login').send({
      email: 'admin@cleango.id',
      password: '321321',
    });

    expect(response.status).toBe(401);
    expect(response.body.message).toBe(
      'Nomor telepon/email atau password salah',
    );
  });

  it('requires phone number for customer registration', async () => {
    const response = await request(app)
      .post('/api/customer/auth/register')
      .send({
        name: 'User Baru',
        email: 'baru@example.com',
        password: 'Password123',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Nomor telepon wajib diisi');
  });

  it('rejects passwords shorter than 8 characters on registration', async () => {
    const response = await request(app)
      .post('/api/customer/auth/register')
      .send({
        name: 'User Baru',
        phone: '081234567890',
        password: '1234567',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Password minimal 8 karakter');
  });

  it('rejects passwords longer than 32 characters on registration', async () => {
    const response = await request(app)
      .post('/api/customer/auth/register')
      .send({
        name: 'User Baru',
        phone: '081234567890',
        password: 'a'.repeat(33),
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Password maksimal 32 karakter');
  });

  it('requires a valid channel on forgot-password', async () => {
    const response = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: '081234567890',
        channel: 'sms',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Pilih kanal OTP: whatsapp atau email');
  });

  it('sends OTP via WhatsApp to a registered customer', async () => {
    userRepository.findUsersByNormalizedPhone.mockResolvedValue([{ id: 10 }]);
    userRepository.findUserById.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    passwordReset.findActivePasswordResetOtp.mockResolvedValue(null);
    passwordReset.createPasswordResetOtp.mockResolvedValue(2);

    const response = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: '081234567890',
        channel: 'whatsapp',
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Kode OTP telah dikirim');
    expect(response.body.data.channel).toBe('whatsapp');
    expect(response.body.data.destination).toBe('081****890');
    expect(response.body.data.expiresIn).toBe(600);
    expect(vi.mocked(sendOtpMessage).mock.calls[0]).toEqual([
      'whatsapp',
      '081234567890',
      expect.stringMatching(/^\d{6}$/),
    ]);
    expect(passwordReset.createPasswordResetOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 10,
        channel: 'whatsapp',
        destination: '081234567890',
        codeHash: expect.any(String),
      }),
    );
  });

  it('sends a reset link and lets the customer use it once to change their password', async () => {
    const customer = {
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    userRepository.findUserByEmail.mockResolvedValue(customer);
    userRepository.findUserById.mockResolvedValue(customer);
    passwordReset.findActivePasswordResetOtp.mockResolvedValue(null);
    passwordReset.createPasswordResetOtp.mockResolvedValue(2);

    const response = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: 'customer@example.com',
        channel: 'email',
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Tautan pemulihan telah dikirim ke email');
    expect(response.body.data.channel).toBe('email');
    expect(response.body.data.destination).toBe('c***@example.com');
    expect(vi.mocked(sendResetLinkEmail)).toHaveBeenCalledWith(
      'customer@example.com',
      expect.stringContaining('/reset-password#token='),
    );
    expect(response.body.data.resetUrl).toBeUndefined();
    const resetUrl = new URL(vi.mocked(sendResetLinkEmail).mock.calls[0]![1]);
    const token = new URLSearchParams(resetUrl.hash.slice(1)).get('token');
    const challenge = passwordReset.createPasswordResetOtp.mock.calls[0]![0];
    passwordReset.findActivePasswordResetOtpByHash.mockImplementation(async (hash) =>
      hash === challenge.codeHash ? { ...challenge, id: 2, attempts: 0 } : null,
    );
    passwordReset.consumePasswordResetOtp.mockImplementation(async () => {
      passwordReset.findActivePasswordResetOtpByHash.mockResolvedValue(null);
    });

    const newPassword = 'EmailRecovery42!';
    const reset = () => request(app).post('/api/customer/auth/reset-password-link')
      .send({ token, newPassword, confirmPassword: newPassword });
    expect((await reset()).status).toBe(200);
    expect(passwordReset.consumePasswordResetOtp).toHaveBeenCalledWith(2);
    const [updatedUser, passwordHash] = userRepository.updateUserPassword.mock.calls[0]!;
    expect(updatedUser).toBe(customer.id);
    expect(await bcrypt.compare(newPassword, passwordHash)).toBe(true);
    expect((await reset()).status).toBe(400);
    expect(userRepository.updateUserPassword).toHaveBeenCalledTimes(1);
  });

  it('does not issue OTP or leak data for unregistered email on forgot-password', async () => {
    const registered = {
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    userRepository.findUserByEmail.mockResolvedValueOnce(registered);
    const known = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: 'customer@example.com',
        channel: 'email',
      });

    userRepository.findUserByEmail.mockResolvedValueOnce(null);
    const unknown = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: 'ghost@example.com',
        channel: 'email',
      });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(404);
    expect(unknown.body.message).toBe('Email tidak terdaftar');
    expect(unknown.body.data).toBeUndefined();
    expect(passwordReset.createPasswordResetOtp).toHaveBeenCalledTimes(1);
  });

  it('does not issue an OTP when the account is inactive', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 11,
      name: 'Nonaktif',
      email: 'nonaktif@example.com',
      phone: '081234567891',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: 'nonaktif@example.com',
        channel: 'email',
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe(
      'Jika akun terdaftar, tautan pemulihan telah dikirim',
    );
    expect(passwordReset.createPasswordResetOtp).not.toHaveBeenCalled();
    expect(sendOtpMessage).not.toHaveBeenCalled();
  });

  it('does not issue OTP for unregistered WhatsApp phone number', async () => {
    userRepository.findUsersByNormalizedPhone.mockResolvedValue([]);
    const unknown = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: '089999999999',
        channel: 'whatsapp',
      });

    expect(unknown.status).toBe(404);
    expect(unknown.body.message).toBe('Nomor telepon tidak terdaftar');
    expect(passwordReset.createPasswordResetOtp).not.toHaveBeenCalled();
    expect(sendOtpMessage).not.toHaveBeenCalled();
  });

  it('throttles resend within cooldown without sending again', async () => {
    userRepository.findUsersByNormalizedPhone.mockResolvedValue([{ id: 10 }]);
    userRepository.findUserById.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    passwordReset.findActivePasswordResetOtp.mockResolvedValue({
      id: 1,
      userId: 10,
      channel: 'whatsapp',
      destination: '081234567890',
      codeHash: hashOtpCode('123456'),
      expiresAt: new Date(Date.now() + 600_000),
      attempts: 0,
      consumedAt: null,
      createdAt: new Date(),
    });

    const response = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: '081234567890',
        channel: 'whatsapp',
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe(
      'Permintaan sudah dikirim. Mohon tunggu sebelum meminta lagi.',
    );
    expect(response.body.data.expiresIn).toBe(600);
    expect(passwordReset.createPasswordResetOtp).not.toHaveBeenCalled();
    expect(sendOtpMessage).not.toHaveBeenCalled();
  });

  it('registers a fresh customer and completes WhatsApp password recovery', async () => {
    let capturedOtp = '';
    vi.mocked(sendOtpMessage).mockImplementation(async (_channel, _dest, code) => {
      capturedOtp = code;
    });

    let currentHash = '';
    const user = {
      id: 10,
      name: 'Customer Flow',
      email: 'flow@example.com',
      phone: '081234567890',
      get passwordHash() {
        return currentHash;
      },
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    userRepository.insertCustomer.mockImplementation(async ({ passwordHash }) => {
      currentHash = passwordHash;
      return user;
    });
    const registration = await request(app)
      .post('/api/customer/auth/register')
      .send({
        name: user.name,
        email: user.email,
        phone: user.phone,
        password: 'PasswordAwal123',
      });
    expect(registration.status).toBe(201);
    expect(registration.body.data.user.email).toBe(user.email);
    expect(userRepository.insertCustomer).toHaveBeenCalledOnce();

    userRepository.findUserByEmail.mockImplementation(async () => user);
    userRepository.findUsersByNormalizedPhone.mockResolvedValue([{ id: 10 }]);
    userRepository.findUserById.mockResolvedValue(user);
    userRepository.updateUserPassword.mockImplementation(async (_id, hash) => {
      currentHash = hash;
    });

    let activeOtpRecord: {
      id: number;
      userId: number;
      channel: string;
      destination: string;
      codeHash: string;
      expiresAt: Date;
      attempts: number;
      consumedAt: Date | null;
      createdAt: Date;
    } | null = null;

    passwordReset.createPasswordResetOtp.mockImplementation(async (payload) => {
      activeOtpRecord = {
        id: 77,
        userId: payload.userId,
        channel: payload.channel,
        destination: payload.destination,
        codeHash: payload.codeHash,
        expiresAt: payload.expiresAt,
        attempts: 0,
        consumedAt: null,
        createdAt: new Date(),
      };
      return 77;
    });

    passwordReset.findActivePasswordResetOtp.mockImplementation(async () =>
      activeOtpRecord && !activeOtpRecord.consumedAt ? activeOtpRecord : null,
    );
    passwordReset.consumePasswordResetOtp.mockImplementation(async () => {
      if (activeOtpRecord) activeOtpRecord.consumedAt = new Date();
    });

    // 1. Forgot password request (via whatsapp)
    const forgotRes = await request(app)
      .post('/api/customer/auth/forgot-password')
      .send({
        identifier: user.phone,
        channel: 'whatsapp',
      });
    expect(forgotRes.status).toBe(200);
    expect(capturedOtp).toMatch(/^\d{6}$/);

    // 2. Reset password with captured OTP
    const resetRes = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: user.phone,
        otp: capturedOtp,
        newPassword: 'PasswordBaru999',
      });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.message).toContain('Password berhasil diperbarui');

    const replay = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({ identifier: user.phone, otp: capturedOtp, newPassword: 'PasswordUlang123' });
    expect(replay.status).toBe(400);
    expect(userRepository.updateUserPassword).toHaveBeenCalledOnce();

    // 3. Old password login rejected
    const oldLoginRes = await request(app)
      .post('/api/customer/auth/login')
      .send({
        email: 'flow@example.com',
        password: 'PasswordAwal123',
      });
    expect(oldLoginRes.status).toBe(401);

    // 4. New password login accepted
    const newLoginRes = await request(app)
      .post('/api/customer/auth/login')
      .send({
        email: 'flow@example.com',
        password: 'PasswordBaru999',
      });
    expect(newLoginRes.status).toBe(200);
    expect(newLoginRes.body.message).toBe('Login berhasil');
    expect(newLoginRes.body.data.token).toBeDefined();
  });

  it('resets password with a valid OTP', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    passwordReset.findActivePasswordResetOtp.mockResolvedValue({
      id: 5,
      userId: 10,
      channel: 'email',
      destination: 'customer@example.com',
      codeHash: hashOtpCode('123456'),
      expiresAt: new Date(Date.now() + 600_000),
      attempts: 0,
      consumedAt: null,
      createdAt: new Date(),
    });

    const response = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: 'customer@example.com',
        otp: '123456',
        newPassword: 'PasswordBaru123',
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe(
      'Password berhasil diperbarui, silakan login dengan password baru',
    );
    expect(userRepository.updateUserPassword).toHaveBeenCalledWith(
      10,
      expect.any(String),
    );
    expect(passwordReset.consumePasswordResetOtp).toHaveBeenCalledWith(5);
  });

  it('rejects an invalid OTP and counts the attempt', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    passwordReset.findActivePasswordResetOtp.mockResolvedValue({
      id: 5,
      userId: 10,
      channel: 'email',
      destination: 'customer@example.com',
      codeHash: hashOtpCode('123456'),
      expiresAt: new Date(Date.now() + 600_000),
      attempts: 0,
      consumedAt: null,
      createdAt: new Date(),
    });

    const response = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: 'customer@example.com',
        otp: '000000',
        newPassword: 'PasswordBaru123',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      'Kode OTP tidak valid atau sudah kedaluwarsa',
    );
    expect(passwordReset.incrementPasswordResetAttempts).toHaveBeenCalledWith(5);
    expect(userRepository.updateUserPassword).not.toHaveBeenCalled();
  });

  it('rejects reset when no active OTP exists', async () => {
    userRepository.findUserByEmail.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: customerPasswordHash,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    passwordReset.findActivePasswordResetOtp.mockResolvedValue(null);

    const response = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: 'customer@example.com',
        otp: '123456',
        newPassword: 'PasswordBaru123',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      'Kode OTP tidak valid atau sudah kedaluwarsa',
    );
  });

  it('rejects passwords shorter than 8 characters on reset', async () => {
    const response = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: 'customer@example.com',
        otp: '123456',
        newPassword: '1234567',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Password baru minimal 8 karakter');
    expect(userRepository.updateUserPassword).not.toHaveBeenCalled();
  });

  it('rejects malformed OTP on reset', async () => {
    const response = await request(app)
      .post('/api/customer/auth/reset-password')
      .send({
        identifier: 'customer@example.com',
        otp: 'abc',
        newPassword: 'PasswordBaru123',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      'Kode OTP tidak valid atau sudah kedaluwarsa',
    );
  });

  it('rejects Google social login without an ID token', async () => {
    const response = await request(app)
      .post('/api/customer/auth/social-login')
      .send({
        provider: 'google',
        email: 'pelanggan@gmail.com',
        name: 'Pelanggan Google',
      });

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Google ID token wajib diisi');
    expect(socialCustomer.findOrCreateSocialCustomer).not.toHaveBeenCalled();
  });

  it('rejects invalid Google ID tokens', async () => {
    const previousClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    try {
      const response = await request(app)
        .post('/api/customer/auth/social-login')
        .send({
          provider: 'google',
          email: 'pelanggan@gmail.com',
          name: 'Pelanggan Google',
          idToken: 'not-a-valid-google-token',
        });

      expect(response.status).toBe(401);
      expect(socialCustomer.findOrCreateSocialCustomer).not.toHaveBeenCalled();
    } finally {
      if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = previousClientId;
    }
  });

  it('rejects Facebook social login without an access token', async () => {
    const response = await request(app)
      .post('/api/customer/auth/social-login')
      .send({
        provider: 'facebook',
        email: 'pelanggan@facebook.com',
        name: 'Pelanggan Facebook',
      });

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Facebook access token wajib diisi');
    expect(socialCustomer.findOrCreateSocialCustomer).not.toHaveBeenCalled();
  });

  it('rejects unsupported social provider', async () => {
    const response = await request(app)
      .post('/api/customer/auth/social-login')
      .send({
        provider: 'twitter',
        email: 'pelanggan@example.com',
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Provider harus google atau facebook');
  });

  it('rejects social login that resolves to an admin account', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('debug_token')) {
        return {
          ok: true,
          json: async () => ({
            data: { is_valid: true, app_id: 'test-fb-id' },
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          id: '123',
          name: 'Admin',
          email: 'admin@cleango.id',
        }),
      } as Response;
    });

    process.env.FACEBOOK_APP_ID = 'test-fb-id';
    process.env.FACEBOOK_APP_SECRET = 'test-fb-secret';

    try {
      socialCustomer.findOrCreateSocialCustomer.mockResolvedValue({
        id: 1,
        name: 'CleanGo Admin',
        email: 'admin@cleango.id',
        phone: null,
        passwordHash: 'x',
        role: 'admin',
        authProvider: 'google',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const response = await request(app)
        .post('/api/customer/auth/social-login')
        .send({
          provider: 'facebook',
          accessToken: 'fb-test-token',
        });

      expect(response.status).toBe(401);
      expect(response.body.message).toBe('Akun ini bukan akun customer');
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.FACEBOOK_APP_ID;
      delete process.env.FACEBOOK_APP_SECRET;
    }
  });

  it('rejects customer profile access without a token', async () => {
    const response = await request(app).get('/api/customer/auth/me');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_REQUIRED');
  });

  it('rejects malformed access tokens', async () => {
    const response = await request(app)
      .get('/api/customer/auth/me')
      .set('Authorization', 'Bearer invalid-token');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVALID_TOKEN');
  });

  it('rejects expired access tokens', async () => {
    const token = jwt.sign(
      { id: 10, email: 'customer@example.com', role: 'customer' },
      'cleango_dev_jwt_secret_change_later',
      { expiresIn: -1 },
    );
    const response = await request(app)
      .get('/api/customer/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVALID_TOKEN');
  });

  it('rejects admin token from customer profile and logout endpoints', async () => {
    const adminToken = createAccessToken({
      id: 1,
      email: 'admin@cleango.id',
      role: 'admin',
    } as any);
    const profile = await request(app)
      .get('/api/customer/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    const logout = await request(app)
      .post('/api/customer/auth/logout')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(profile.status).toBe(403);
    expect(logout.status).toBe(403);
  });

  it('logs out authenticated customers with stateless token guidance', async () => {
    const token = createAccessToken({
      id: 10,
      email: 'customer@example.com',
      role: 'customer',
    } as any);
    const response = await request(app)
      .post('/api/customer/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.message).toContain('hapus token');
  });

  it('updates customer gender and birth date', async () => {
    const token = createAccessToken({
      id: 10,
      email: 'customer@example.com',
      role: 'customer',
    } as any);
    userRepository.findUserById.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      passwordHash: 'x',
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    userRepository.updateUserProfile.mockResolvedValue({
      id: 10,
      name: 'Customer',
      email: 'customer@example.com',
      phone: '081234567890',
      gender: 'Perempuan',
      birthDate: '1990-05-15',
      avatarUrl: null,
      role: 'customer',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await request(app)
      .patch('/api/customer/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ gender: 'Perempuan', birthDate: '1990-05-15' });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Profil berhasil diperbarui');
    expect(response.body.data.gender).toBe('Perempuan');
    expect(response.body.data.birthDate).toBe('1990-05-15');
    expect(userRepository.updateUserProfile).toHaveBeenCalledWith(10, {
      gender: 'Perempuan',
      birthDate: '1990-05-15',
    });
  });
});

describe('token revocation after a password change', () => {
  const token = () =>
    createAccessToken({ id: 10, email: 'c@e.com', role: 'customer' } as never);

  it('rejects a token issued before the password change', async () => {
    userRepository.isTokenRevoked.mockResolvedValue(true);
    const response = await request(app)
      .get('/api/customer/profile')
      .set('Authorization', `Bearer ${token()}`);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('SESSION_REVOKED');
  });

  it('does not bypass revocation checks when the database is unavailable', async () => {
    userRepository.isTokenRevoked.mockRejectedValue(
      new Error('database unavailable'),
    );
    const response = await request(app)
      .get('/api/customer/profile')
      .set('Authorization', `Bearer ${token()}`);

    expect(response.status).toBe(503);
    expect(response.body.code).toBe('AUTH_UNAVAILABLE');
    expect(userRepository.findUserById).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain('database unavailable');
  });

  it('accepts a token issued after the password change', async () => {
    userRepository.findUserById.mockResolvedValue({
      id: 10,
      name: 'C',
      email: 'c@e.com',
      phone: '0812',
      role: 'customer',
      passwordHash: 'x',
      isActive: true,
    });
    const response = await request(app)
      .get('/api/customer/profile')
      .set('Authorization', `Bearer ${token()}`);

    expect(response.status).toBe(200);
  });
});

import bcrypt from 'bcrypt';
import type { NextFunction, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { AppError } from '../../../lib/AppError.js';
import {
  ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  createAccessToken,
} from '../../../lib/jwt.js';
import { getEnv } from '../../../config/env.js';
import {
  generateOtpCode,
  hashOtpCode,
  maskDestination,
  sendOtpMessage,
  verifyOtpCode,
  type OtpChannel,
} from '../../../lib/otp.js';
import {
  consumePasswordResetOtp,
  createPasswordResetOtp,
  findActivePasswordResetOtp,
  findRecentPasswordResetOtp,
  incrementPasswordResetAttempts,
  revokePasswordResetOtps,
} from '../../../repositories/password-reset.repository.js';
import {
  findOrCreateSocialCustomer,
  findUserByEmail,
  findUserById,
  findUserByPhone,
  insertCustomer,
  updateUserPassword,
  type User,
} from '../user.model.js';

function publicUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role };
}

function normalizePhone(phone: string): string {
  let cleaned = phone.replace(/[^0-9]/g, '');
  if (cleaned.startsWith('62')) {
    cleaned = '0' + cleaned.substring(2);
  } else if (!cleaned.startsWith('0')) {
    cleaned = '0' + cleaned;
  }
  return cleaned;
}

export async function register(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    if (body.role !== undefined) throw new AppError(400, 'Role tidak boleh dikirim saat registrasi');

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phoneInput = typeof body.phone === 'string' ? body.phone.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name) throw new AppError(400, 'Nama wajib diisi');
    if (!phoneInput) throw new AppError(400, 'Nomor telepon wajib diisi');
    const phone = normalizePhone(phoneInput);
    if (phone.length < 9 || phone.length > 15) {
      throw new AppError(400, 'Nomor telepon tidak valid');
    }

    // Email opsional untuk registrasi mobile, default fallback jika kosong
    let finalEmail = email;
    if (!finalEmail) {
      finalEmail = `${phone}@cleango.customer.local`;
    } else if (!/^\S+@\S+\.\S+$/.test(finalEmail)) {
      throw new AppError(400, 'Email tidak valid');
    }

    if (password.length < 8) {
      throw new AppError(400, 'Password minimal 8 karakter');
    }
    if (password.length > 32) {
      throw new AppError(400, 'Password maksimal 32 karakter');
    }

    if (await findUserByPhone(phone)) throw new AppError(400, 'Nomor telepon sudah terdaftar');
    if (await findUserByEmail(finalEmail)) throw new AppError(400, 'Email sudah terdaftar');

    const user = await insertCustomer({
      name,
      email: finalEmail,
      passwordHash: await bcrypt.hash(password, 12),
      phone,
    });

    response.status(201).json({
      message: 'Registrasi berhasil',
      data: {
        user: publicUser(user),
        token: createAccessToken(user),
        expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      },
    });
  } catch (error) { next(error); }
}

export async function login(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const identifier = String(body.phone ?? body.email ?? body.identifier ?? '').trim();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier) throw new AppError(400, 'Nomor telepon atau email wajib diisi');
    if (!password) throw new AppError(400, 'Password wajib diisi');

    let user: User | null = null;
    if (identifier.includes('@')) {
      user = await findUserByEmail(identifier.toLowerCase());
    } else {
      user = await findUserByPhone(normalizePhone(identifier));
    }

    if (!user || user.role !== 'customer' || !await bcrypt.compare(password, user.passwordHash)) {
      throw new AppError(401, 'Nomor telepon/email atau password salah');
    }

    response.status(200).json({
      message: 'Login berhasil',
      data: {
        user: publicUser(user),
        token: createAccessToken(user),
        expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      },
    });
  } catch (error) { next(error); }
}

export async function me(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    if (!request.user) throw new AppError(401, 'Authentication diperlukan');
    const user = await findUserById(request.user.id);
    if (!user || user.role !== 'customer') throw new AppError(404, 'Customer tidak ditemukan');
    response.status(200).json({ data: publicUser(user) });
  } catch (error) { next(error); }
}

export function logout(_request: Request, response: Response): void {
  response.status(200).json({ message: 'Logout berhasil, hapus token dari penyimpanan aplikasi' });
}

// ponytail: social login dummy untuk demo kampus — belum memverifikasi token OAuth asli.
// Ganti dengan verifikasi id_token Google / access_token Facebook saat kredensial tersedia.
export async function socialLogin(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const provider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
    let email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    let name = typeof body.name === 'string' ? body.name.trim() : '';
    const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';

    if (provider !== 'google' && provider !== 'facebook') {
      throw new AppError(400, 'Provider harus google atau facebook');
    }

    if (provider === 'google') {
      if (!idToken) throw new AppError(401, 'Google ID token wajib diisi');

      const audience = [
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_ANDROID_CLIENT_ID,
      ].filter((id): id is string => typeof id === 'string' && id.length > 0);

      try {
        if (audience.length === 0) {
          throw new AppError(503, 'Google OAuth belum dikonfigurasi');
        }
        const client = new OAuth2Client();
        const ticket = await client.verifyIdToken({ idToken, audience });
        const payload = ticket.getPayload();
        if (!payload) {
          throw new AppError(401, 'Token Google tidak valid');
        }
        if (!payload?.email) {
          throw new AppError(401, 'Token Google tidak berisi email valid');
        }
        email = payload.email.toLowerCase();
        name = (payload.name ?? name ?? email.split('@')[0] ?? email).trim();
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(401, 'Verifikasi Google ID token gagal');
      }
    }

    if (provider === 'facebook') {
      if (!accessToken) throw new AppError(401, 'Facebook access token wajib diisi');

      const appId = process.env.FACEBOOK_APP_ID;
      const appSecret = process.env.FACEBOOK_APP_SECRET;

      try {
        if (appId && appSecret) {
          const debugUrl = `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(appId)}|${encodeURIComponent(appSecret)}`;
          const debugRes = await fetch(debugUrl);
          if (!debugRes.ok) throw new AppError(401, 'Verifikasi token Facebook gagal');
          const debugData = (await debugRes.json()) as { data?: { is_valid?: boolean; app_id?: string } };
          if (!debugData.data?.is_valid || debugData.data?.app_id !== appId) {
            throw new AppError(401, 'Token Facebook tidak valid atau tidak cocok dengan aplikasi');
          }
        }

        const meUrl = `https://graph.facebook.com/v19.0/me?fields=id,name,email&access_token=${encodeURIComponent(accessToken)}`;
        const meRes = await fetch(meUrl);
        if (!meRes.ok) throw new AppError(401, 'Gagal mengambil data profil Facebook');
        const meData = (await meRes.json()) as { id?: string; name?: string; email?: string };
        if (!meData.id) throw new AppError(401, 'Data akun Facebook tidak valid');

        email = (meData.email ?? email ?? `${meData.id}@facebook.cleango.local`).toLowerCase();
        name = (meData.name ?? name ?? email.split('@')[0] ?? 'Pengguna Facebook').trim();
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(401, 'Verifikasi Facebook access token gagal');
      }
    }

    if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new AppError(400, 'Email tidak valid');

    const user = await findOrCreateSocialCustomer({
      provider,
      email,
      name: name || email.split('@')[0] || email,
    });

    if (user.role !== 'customer') throw new AppError(401, 'Akun ini bukan akun customer');

    response.status(200).json({
      message: 'Login berhasil',
      data: {
        user: publicUser(user),
        token: createAccessToken(user),
        expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      },
    });
  } catch (error) { next(error); }
}

function resolveCustomer(identifier: string): Promise<User | null> {
  return identifier.includes('@')
    ? findUserByEmail(identifier.toLowerCase())
    : findUserByPhone(normalizePhone(identifier));
}

export async function forgotPassword(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const identifier = String(body.identifier ?? body.phone ?? body.email ?? '').trim();
    const channel: OtpChannel | '' =
      body.channel === 'whatsapp' || body.channel === 'email' ? body.channel : '';
    if (!identifier) throw new AppError(400, 'Nomor telepon atau email wajib diisi');
    if (!channel) throw new AppError(400, 'Pilih kanal OTP: whatsapp atau email');
    const env = getEnv();
    if (
      channel === 'whatsapp' &&
      (!env.WHATSAPP_OTP_ENABLED || env.NODE_ENV === 'production')
    ) {
      throw new AppError(400, 'Kanal WhatsApp belum tersedia. Gunakan email.');
    }
    if (channel === 'whatsapp' && !env.DEMO_OTP_FIXED_CODE) {
      throw new AppError(400, 'Kanal WhatsApp belum dikonfigurasi.');
    }

    const user = await resolveCustomer(identifier);
    const destination =
      user && user.role === 'customer'
        ? channel === 'email'
          ? user.email
          : (user.phone ?? '').trim()
        : '';

    if (!user || user.role !== 'customer' || !destination) {
      response.status(200).json({
        message: 'Jika akun terdaftar, kode OTP telah dikirim',
      });
      return;
    }

    const recent = await findRecentPasswordResetOtp(user.id, env.OTP_RESEND_SECONDS);
    if (recent) {
      response.status(200).json({
        message: 'Kode OTP sudah dikirim. Mohon tunggu sebelum meminta lagi.',
        data: {
          channel,
          destination: maskDestination(channel, destination),
          expiresIn: env.OTP_TTL_SECONDS,
        },
      });
      return;
    }

    const code =
      channel === 'whatsapp' ? env.DEMO_OTP_FIXED_CODE : generateOtpCode();
    const expiresAt = new Date(Date.now() + env.OTP_TTL_SECONDS * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    let devOtp: string | undefined;
    try {
      await sendOtpMessage(channel, destination, code);
    } catch (error) {
      if (!env.OTP_DEV_MODE) {
        console.error('Gagal mengirim OTP:', error);
        throw new AppError(503, 'Gagal mengirim kode OTP. Coba lagi nanti.');
      }
      devOtp = code;
    }

    await revokePasswordResetOtps(user.id);
    await createPasswordResetOtp({
      userId: user.id,
      channel,
      destination,
      codeHash: hashOtpCode(code),
      expiresAt,
    });

    response.status(200).json({
      message: 'Kode OTP telah dikirim',
      data: {
        channel,
        destination: maskDestination(channel, destination),
        expiresIn: env.OTP_TTL_SECONDS,
        ...(devOtp ? { devOtp } : {}),
      },
    });
  } catch (error) { next(error); }
}

export async function resetPassword(request: Request, response: Response, next: NextFunction): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const identifier = String(body.identifier ?? body.phone ?? body.email ?? '').trim();
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!identifier) throw new AppError(400, 'Nomor telepon atau email wajib diisi');
    if (!/^\d{6}$/.test(otp)) throw new AppError(400, 'Kode OTP tidak valid atau sudah kedaluwarsa');
    if (newPassword.length < 8) throw new AppError(400, 'Password baru minimal 8 karakter');
    if (newPassword.length > 32) throw new AppError(400, 'Password baru maksimal 32 karakter');

    const user = await resolveCustomer(identifier);
    const env = getEnv();
    const active = user && user.role === 'customer'
      ? await findActivePasswordResetOtp(user.id)
      : null;

    if (!user || user.role !== 'customer' || !active || active.attempts >= env.OTP_MAX_ATTEMPTS) {
      throw new AppError(400, 'Kode OTP tidak valid atau sudah kedaluwarsa');
    }

    if (!verifyOtpCode(otp, active.codeHash)) {
      await incrementPasswordResetAttempts(active.id);
      throw new AppError(400, 'Kode OTP tidak valid atau sudah kedaluwarsa');
    }

    const hash = await bcrypt.hash(newPassword, 12);
    await updateUserPassword(user.id, hash);
    await consumePasswordResetOtp(active.id);

    response.status(200).json({
      message: 'Password berhasil diperbarui, silakan login dengan password baru',
    });
  } catch (error) { next(error); }
}

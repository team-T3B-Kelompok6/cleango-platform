import bcrypt from 'bcrypt';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../../lib/AppError.js';
import { getEnv } from '../../../config/env.js';
import {
  generateOtpCode,
  hashOtpCode,
  maskDestination,
  sendOtpMessage,
  sendResetLinkEmail,
  verifyOtpCode,
  type OtpChannel,
} from '../../../lib/otp.js';
import {
  consumePasswordResetOtp,
  createPasswordResetOtp,
  findActivePasswordResetOtp,
  findActivePasswordResetOtpByHash,
  incrementPasswordResetAttempts,
} from '../../../repositories/password-reset.repository.js';
import {
  findUserByEmail,
  findUserById,
  findUsersByNormalizedPhone,
  updateUserPassword,
} from '../../../repositories/user.repository.js';
import { normalizePhone } from '../../../lib/contact.js';
import {
  createPasswordResetToken,
  hashPasswordResetToken,
  validPasswordResetToken,
} from '../../../lib/password-reset-token.js';

async function resolveCustomer(identifier: string) {
  if (identifier.includes('@')) return findUserByEmail(identifier.toLowerCase());
  const matches = await findUsersByNormalizedPhone(normalizePhone(identifier));
  const match = matches.length === 1 ? matches[0] : undefined;
  return match ? findUserById(match.id) : null;
}

export async function forgotPassword(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const identifier = String(body.identifier ?? body.phone ?? body.email ?? '').trim();
    const channel: OtpChannel | '' =
      body.channel === 'whatsapp' || body.channel === 'email' ? body.channel : '';
    if (!identifier) throw new AppError(400, 'Nomor telepon atau email wajib diisi');
    if (!channel) throw new AppError(400, 'Pilih kanal OTP: whatsapp atau email');

    const user = await resolveCustomer(identifier);
    let destination = '';
    if (user && user.role === 'customer') {
      if (channel === 'email') {
        const email = (user.email ?? '').trim().toLowerCase();
        destination =
          /^\S+@\S+\.\S+$/.test(email) && !email.endsWith('@cleango.customer.local')
            ? email
            : '';
      } else {
        destination = (user.phone ?? '').trim();
      }
    }

    if (!user || user.archivedAt) {
      response.status(404).json({
        message:
          channel === 'email'
            ? 'Email tidak terdaftar'
            : 'Nomor telepon tidak terdaftar',
      });
      return;
    }

    if (user.role !== 'customer' || !user.isActive || !destination) {
      response.status(200).json({
        message:
          channel === 'email'
            ? 'Jika akun terdaftar, tautan pemulihan telah dikirim'
            : 'Jika akun terdaftar, kode OTP telah dikirim',
      });
      return;
    }

    const env = getEnv();
    const active = await findActivePasswordResetOtp(user.id);
    if (active && active.channel === channel) {
      const elapsed = Date.now() - new Date(active.createdAt).getTime();
      if (elapsed < env.OTP_RESEND_SECONDS * 1000) {
        response.status(200).json({
          message: 'Permintaan sudah dikirim. Mohon tunggu sebelum meminta lagi.',
          data: {
            channel,
            destination: maskDestination(channel, destination),
            expiresIn: env.OTP_TTL_SECONDS,
          },
        });
        return;
      }
    }

    const expiresAt = new Date(Date.now() + env.OTP_TTL_SECONDS * 1000);

    if (channel === 'email') {
      const { token, hash } = createPasswordResetToken();
      const resetUrl = `${env.FRONTEND_ORIGIN}/reset-password#token=${token}`;

      let devResetUrl: string | undefined;
      try {
        await sendResetLinkEmail(destination, resetUrl);
      } catch (error) {
        if (!env.OTP_DEV_MODE) {
          console.error('Gagal mengirim email reset kata sandi:', error);
          throw new AppError(503, 'Gagal mengirim email pemulihan. Coba lagi nanti.');
        }
        devResetUrl = resetUrl;
      }

      await createPasswordResetOtp({
        userId: user.id,
        channel: 'email',
        destination,
        codeHash: hash,
        expiresAt,
      });

      response.status(200).json({
        message: 'Tautan pemulihan telah dikirim ke email',
        data: {
          channel,
          destination: maskDestination(channel, destination),
          expiresIn: env.OTP_TTL_SECONDS,
          ...(devResetUrl ? { resetUrl: devResetUrl } : {}),
        },
      });
      return;
    }

    const code = generateOtpCode();
    let devOtp: string | undefined;
    try {
      await sendOtpMessage('whatsapp', destination, code);
    } catch (error) {
      if (!env.OTP_DEV_MODE) {
        console.error('Gagal mengirim OTP WhatsApp:', error);
        throw new AppError(503, 'Gagal mengirim kode OTP. Coba lagi nanti.');
      }
      devOtp = code;
    }

    await createPasswordResetOtp({
      userId: user.id,
      channel: 'whatsapp',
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
  } catch (error) {
    next(error);
  }
}

export async function resetPasswordLink(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = request.body as Record<string, unknown>;
    const token = body.token;
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!validPasswordResetToken(token)) {
      throw new AppError(400, 'Tautan pemulihan tidak valid atau sudah kedaluwarsa');
    }
    if (newPassword.length < 8) throw new AppError(400, 'Password baru minimal 8 karakter');
    if (newPassword.length > 32) throw new AppError(400, 'Password baru maksimal 32 karakter');

    const hash = hashPasswordResetToken(token);
    const active = await findActivePasswordResetOtpByHash(hash);
    const env = getEnv();

    if (!active || active.channel !== 'email' || active.attempts >= env.OTP_MAX_ATTEMPTS) {
      throw new AppError(400, 'Tautan pemulihan tidak valid atau sudah kedaluwarsa');
    }

    const user = await findUserById(active.userId);
    if (!user || user.role !== 'customer' || !user.isActive) {
      throw new AppError(400, 'Tautan pemulihan tidak valid atau sudah kedaluwarsa');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await updateUserPassword(user.id, passwordHash);
    await consumePasswordResetOtp(active.id);

    response.status(200).json({
      message: 'Password berhasil diperbarui, silakan login dengan password baru',
    });
  } catch (error) {
    next(error);
  }
}

export async function resetPassword(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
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
    const active =
      user && user.role === 'customer' && !user.archivedAt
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
  } catch (error) {
    next(error);
  }
}

import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { getEnv } from '../config/env.js';
import { missingInfobipConfiguration, recordWhatsAppOtpDiagnostic } from './whatsapp-otp-diagnostic.js';
import { renderPasswordResetEmail } from './password-reset-email.js';

export type OtpChannel = 'whatsapp' | 'email';

export function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashOtpCode(code: string): string {
  return createHash('sha256')
    .update(code + getEnv().OTP_SECRET)
    .digest('hex');
}

export function verifyOtpCode(code: string, expectedHash: string): boolean {
  const expected = Buffer.from(hashOtpCode(code), 'utf8');
  const actual = Buffer.from(expectedHash, 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function normalizeWhatsAppNumber(phone: string): string {
  let cleaned = phone.replace(/[^0-9]/g, '');
  if (cleaned.startsWith('0')) cleaned = '62' + cleaned.slice(1);
  return cleaned;
}

export function maskDestination(channel: OtpChannel, destination: string): string {
  if (channel === 'email') {
    const [name, domain] = destination.split('@');
    const head = (name ?? '').slice(0, 1);
    return `${head}***@${domain ?? ''}`;
  }
  const digits = destination.replace(/[^0-9]/g, '');
  if (digits.length <= 4) return '****';
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}

function emailHtml(code: string, ttlMinutes: number): string {
  return `<p>Kode verifikasi CleanGo Anda:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${code}</p><p>Kode ini berlaku ${ttlMinutes} menit dan hanya digunakan sekali. Jangan bagikan kode ini kepada siapa pun.</p>`;
}

async function sendResendEmail(destination: string, code: string): Promise<void> {
  const env = getEnv();
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error('Provider email belum dikonfigurasi');
  }
  const response = await fetch('https://api.resend.com/v1/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `${env.RESEND_FROM_NAME} <${env.RESEND_FROM_EMAIL}>`,
      to: [destination],
      subject: 'Kode Verifikasi CleanGo',
      html: emailHtml(code, Math.round(env.OTP_TTL_SECONDS / 60)),
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Resend menolak pengiriman (${response.status}) ${detail.slice(0, 200)}`);
  }
}

async function sendInfobipWhatsApp(destination: string, code: string): Promise<void> {
  const env = getEnv();
  const missing = missingInfobipConfiguration(env);
  const base = URL.canParse(env.INFOBIP_BASE_URL) ? new URL(env.INFOBIP_BASE_URL) : undefined;
  const from = env.INFOBIP_WHATSAPP_SENDER.replace(/^\+/, '');
  const validBase = base && base.protocol === 'https:' && /^(?:[a-z0-9-]+\.)?api\.infobip\.com$/i.test(base.hostname) &&
    !base.username && !base.password && !base.port && base.pathname === '/' && !base.search && !base.hash;
  if (missing.length || !validBase || !/^[1-9]\d{7,14}$/.test(from)) {
    await recordWhatsAppOtpDiagnostic(env, 'local_config');
    const issue = missing.length ? missing.join(', ') : 'validasi INFOBIP_BASE_URL atau INFOBIP_WHATSAPP_SENDER';
    throw new Error('Infobip local_config: ' + issue);
  }

  const body = JSON.stringify({
    messages: [
      {
        from,
        to: normalizeWhatsAppNumber(destination),
        content: {
          templateName: env.INFOBIP_OTP_TEMPLATE_NAME,
          language: env.INFOBIP_OTP_TEMPLATE_LANGUAGE,
          templateData: {
            body: { placeholders: [code] },
            buttons: [{ type: 'URL', parameter: code }],
          },
        },
      },
    ],
  });
  let response: Response;
  try {
    response = await fetch(new URL('/whatsapp/1/message/template', base), {
      method: 'POST',
      headers: {
        Authorization: 'App ' + env.INFOBIP_API_KEY,
        'Content-Type': 'application/json',
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    await recordWhatsAppOtpDiagnostic(env, 'network');
    throw new Error('Infobip network: pengiriman tidak mendapat respons.');
  }

  if (!response.ok) {
    await recordWhatsAppOtpDiagnostic(env, 'provider_http', { httpStatus: response.status });
    throw new Error('Infobip provider_http: HTTP ' + response.status);
  }

  type MessageStatus = { groupName?: string; id?: number };
  const receipt = await response.json().catch(() => undefined) as
    | { status?: MessageStatus; messages?: { status?: MessageStatus }[] }
    | undefined;
  const status = Array.isArray(receipt?.messages)
    ? receipt.messages.length === 1 ? receipt.messages[0]?.status : undefined
    : receipt?.status;
  const statusId = Number.isSafeInteger(status?.id) ? status?.id : undefined;
  const metadata = {
    httpStatus: response.status,
    ...(statusId === undefined ? {} : { statusId }),
  };

  if (!status?.groupName) {
    await recordWhatsAppOtpDiagnostic(env, 'provider_response', metadata);
    throw new Error('Infobip provider_response: status pesan tidak ditemukan.');
  }
  if (status.groupName !== 'PENDING' && status.groupName !== 'DELIVERED') {
    await recordWhatsAppOtpDiagnostic(env, 'provider_rejected', metadata);
    throw new Error('Infobip provider_rejected: status pesan tidak diterima' +
      (statusId === undefined ? '.' : ' (' + statusId + ').'));
  }
  await recordWhatsAppOtpDiagnostic(env, 'provider_accepted', metadata);
}

export async function sendOtpMessage(
  channel: OtpChannel,
  destination: string,
  code: string,
): Promise<void> {
  if (channel === 'email') await sendResendEmail(destination, code);
  else await sendInfobipWhatsApp(destination, code);
}

export async function sendResetLinkEmail(destination: string, resetUrl: string): Promise<void> {
  const env = getEnv();
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error('Provider email belum dikonfigurasi');
  }
  const ttlMinutes = Math.round(env.OTP_TTL_SECONDS / 60);
  const { html, text } = renderPasswordResetEmail(resetUrl, ttlMinutes);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `${env.RESEND_FROM_NAME} <${env.RESEND_FROM_EMAIL}>`,
      to: [destination],
      subject: 'Atur ulang kata sandi CleanGo',
      html,
      text,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Resend menolak pengiriman (${response.status}) ${detail.slice(0, 200)}`);
  }
}

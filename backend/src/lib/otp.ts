import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { getEnv } from '../config/env.js';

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
  return '+' + cleaned;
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

async function sendBrevoEmail(destination: string, code: string): Promise<void> {
  const env = getEnv();
  if (!env.BREVO_API_KEY || !env.BREVO_FROM_EMAIL) {
    throw new Error('Provider email belum dikonfigurasi');
  }
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: env.BREVO_FROM_NAME, email: env.BREVO_FROM_EMAIL },
      to: [{ email: destination }],
      subject: 'Kode Verifikasi CleanGo',
      htmlContent: emailHtml(code, Math.round(env.OTP_TTL_SECONDS / 60)),
      textContent: `Kode verifikasi CleanGo Anda: ${code}`,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Brevo menolak pengiriman (${response.status}) ${detail.slice(0, 200)}`);
  }
}

async function sendTwilioWhatsApp(destination: string, code: string): Promise<void> {
  const env = getEnv();
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_WHATSAPP_FROM) {
    throw new Error('Provider WhatsApp belum dikonfigurasi');
  }
  const from = normalizeWhatsAppNumber(env.TWILIO_WHATSAPP_FROM);
  const to = normalizeWhatsAppNumber(destination);
  const contentSid = env.TWILIO_CONTENT_SID;
  const body = new URLSearchParams({
    From: `whatsapp:${from}`,
    To: `whatsapp:${to}`,
    ...(contentSid
      ? {
          ContentSid: contentSid,
          ContentVariables: JSON.stringify({ 1: 'CleanGo', 2: code }),
        }
      : {
          Body: `Kode verifikasi CleanGo Anda: ${code}. Berlaku ${Math.round(env.OTP_TTL_SECONDS / 60)} menit dan hanya digunakan sekali.`,
        }),
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Twilio menolak pengiriman (${response.status}) ${detail.slice(0, 200)}`);
  }
}

export async function sendOtpMessage(
  channel: OtpChannel,
  destination: string,
  code: string,
): Promise<void> {
  if (channel === 'email') await sendBrevoEmail(destination, code);
  else await sendTwilioWhatsApp(destination, code);
}

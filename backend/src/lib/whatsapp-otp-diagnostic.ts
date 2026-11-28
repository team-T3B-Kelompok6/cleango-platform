import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getEnv } from '../config/env.js';

type Env = ReturnType<typeof getEnv>;

const required = [
  'INFOBIP_BASE_URL',
  'INFOBIP_API_KEY',
  'INFOBIP_WHATSAPP_SENDER',
  'INFOBIP_OTP_TEMPLATE_NAME',
  'INFOBIP_OTP_TEMPLATE_LANGUAGE',
] as const;

export function missingInfobipConfiguration(env: Env) {
  return required.filter((name) => !env[name]);
}

type Outcome =
  | 'startup'
  | 'local_config'
  | 'network'
  | 'provider_http'
  | 'provider_response'
  | 'provider_rejected'
  | 'provider_accepted';

export async function recordWhatsAppOtpDiagnostic(
  env: Env,
  outcome: Outcome,
  provider?: { httpStatus: number; statusId?: number },
) {
  if (env.NODE_ENV !== 'development') return;
  const directory = resolve('.local');
  const staged = resolve(directory, 'whatsapp-otp-' + randomUUID() + '.tmp');
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(staged, JSON.stringify({
      checkedAt: new Date().toISOString(),
      pid: process.pid,
      port: env.PORT,
      cwd: process.cwd(),
      outcome,
      missing: missingInfobipConfiguration(env),
      ...(provider ? { httpStatus: provider.httpStatus, statusId: provider.statusId } : {}),
    }) + '\n', { flag: 'wx' });
    await rename(staged, resolve(directory, 'whatsapp-otp.json'));
  } catch {
    console.warn('Catatan diagnosis OTP WhatsApp tidak dapat disimpan.');
    await rm(staged, { force: true }).catch(() => {
      console.warn('Berkas sementara diagnosis OTP WhatsApp tidak dapat dibersihkan.');
    });
  }
}

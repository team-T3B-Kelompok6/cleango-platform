import { GoogleAuth } from 'google-auth-library';
import type { CustomerNotificationEvent } from '../modules/notifications/notification.model.js';
import {
  listAllPushDevices,
  listPushDevices,
  unregisterPushDevice,
} from '../modules/notifications/customer-push-device.model.js';

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const REQUEST_TIMEOUT_MS = 10000;
const GCP_PROJECT_ID_REGEX = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const FCM_ERROR_TYPE = 'type.googleapis.com/google.firebase.fcm.v1.FcmError';

let authClient: GoogleAuth | null = null;
let warnedMissingConfig = false;

function warnMissingConfig(): void {
  if (warnedMissingConfig) return;
  warnedMissingConfig = true;
  console.warn(
    '[push] FCM belum dikonfigurasi; notifikasi hanya tersimpan di inbox.',
    {
      projectConfigured: Boolean(process.env.CLEANGO_FCM_PROJECT_ID),
      credentialConfigured: Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
    },
  );
}

function fcmSendUrl(projectId: string): string {
  return `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
}

function isValidProjectId(projectId: string): boolean {
  return GCP_PROJECT_ID_REGEX.test(projectId);
}

function getAuthClient(): GoogleAuth | null {
  if (!process.env.CLEANGO_FCM_PROJECT_ID || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return null;
  }
  if (!authClient) {
    authClient = new GoogleAuth({
      scopes: [FCM_SCOPE],
    });
  }
  return authClient;
}

function isUnregisteredError(body: unknown): boolean {
  const error = (body as { error?: { details?: Array<{ '@type'?: string; errorCode?: string }> } } | null)?.error;
  if (!error?.details) return false;
  return error.details.some(
    (detail) => detail['@type'] === FCM_ERROR_TYPE && detail.errorCode === 'UNREGISTERED'
  );
}

async function sendPush(
  token: string,
  projectId: string,
  accessToken: string,
  event: CustomerNotificationEvent,
): Promise<'sent' | 'unregistered' | 'failed'> {
  const data: Record<string, string> = { type: event.type };
  if (event.notificationId && event.notificationId !== '0') {
    data.notificationId = event.notificationId;
  }
  if (event.bookingId && event.bookingId > 0) {
    data.bookingId = String(event.bookingId);
  }
  const eventId = event.eventId ?? (
    event.notificationId && event.notificationId !== '0'
      ? `notification-${event.notificationId}`
      : undefined
  );
  if (eventId) data.eventId = eventId;
  const body = JSON.stringify({
    message: {
      token,
      notification: { title: event.title, body: event.message },
      android: {
        notification: { channel_id: 'cleango_orders', icon: 'ic_notification' },
        ...(eventId ? { collapse_key: eventId } : {}),
      },
      data,
    },
  });
  try {
    const response = await fetch(fcmSendUrl(projectId), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.ok) return 'sent';
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    if (isUnregisteredError(parsed)) return 'unregistered';
    return 'failed';
  } catch {
    return 'failed';
  }
}

export async function notifyCustomerNotification(
  event: CustomerNotificationEvent,
): Promise<void> {
  try {
    const projectId = process.env.CLEANGO_FCM_PROJECT_ID;
    if (!projectId || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      warnMissingConfig();
      return;
    }
    if (!isValidProjectId(projectId)) {
      console.warn('[push] CLEANGO_FCM_PROJECT_ID tidak valid; push dilewati.');
      return;
    }
    const tokens = await listPushDevices(event.userId);
    if (!tokens.length) return;
    const auth = getAuthClient();
    if (!auth) {
      warnMissingConfig();
      return;
    }
    const accessToken = await auth.getAccessToken();
    if (!accessToken) return;
    const summary = { sent: 0, failed: 0, unregistered: 0 };
    for (const token of tokens) {
      const result = await sendPush(token, projectId, accessToken, event);
      summary[result] += 1;
      if (result === 'unregistered') {
        await unregisterPushDevice(event.userId, token).catch(() => {});
      }
    }
    console.log('[push] hasil pengiriman.', {
      type: event.type,
      devices: tokens.length,
      ...summary,
    });
  } catch {
    // FCM failure must not break main transaction or business flow.
  }
}

export function notifyBookingCreated(userId: number, bookingId: number = 0): Promise<void> {
  return notifyCustomerNotification({
    notificationId: '0',
    userId,
    bookingId,
    type: 'order',
    title: 'CleanGo',
    message: 'Pesanan sedang menunggu pembayaran.',
  });
}

/** Kirim satu pengumuman promo ke seluruh perangkat pelanggan terdaftar. */
export async function notifyPromoBroadcast(event: {
  title: string;
  message: string;
  eventId?: string;
}): Promise<void> {
  try {
    const projectId = process.env.CLEANGO_FCM_PROJECT_ID;
    if (!projectId || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      warnMissingConfig();
      return;
    }
    if (!isValidProjectId(projectId)) {
      console.warn('[push] CLEANGO_FCM_PROJECT_ID tidak valid; push promo dilewati.');
      return;
    }
    const devices = await listAllPushDevices();
    if (!devices.length) {
      console.warn('[push] promo tidak dikirim: belum ada perangkat pelanggan aktif.');
      return;
    }
    const auth = getAuthClient();
    if (!auth) {
      warnMissingConfig();
      return;
    }
    const accessToken = await auth.getAccessToken();
    if (!accessToken) return;
    const summary = { sent: 0, failed: 0, unregistered: 0 };
    const chunkSize = 20;
    for (let index = 0; index < devices.length; index += chunkSize) {
      await Promise.all(
        devices.slice(index, index + chunkSize).map(async ({ userId, token }) => {
          const result = await sendPush(token, projectId, accessToken, {
            notificationId: '0',
            userId,
            bookingId: 0,
            type: 'promo',
            title: event.title,
            message: event.message,
            ...(event.eventId ? { eventId: event.eventId } : {}),
          });
          summary[result] += 1;
          if (result === 'unregistered') {
            await unregisterPushDevice(userId, token).catch(() => {});
          }
        }),
      );
    }
    console.log('[push] hasil pengiriman promo.', {
      devices: devices.length,
      ...summary,
    });
  } catch {
    // FCM failure must not break the promo flow.
  }
}

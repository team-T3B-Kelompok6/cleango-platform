import 'server-only';
import { ApiError, get, readSessionToken } from '@/lib/api';
import type { ApiItemEnvelope } from '@/lib/api';

export type OrderWorkResultData = {
  items: {
    assignmentId: number;
    staffName: string;
    summary: string | null;
    completedAt: string | null;
    photos: { id: string; type: string }[];
  }[];
};

export async function getOrderWorkResult(orderId: string) {
  const response = await get<ApiItemEnvelope<OrderWorkResultData>>(
    '/orders/' + encodeURIComponent(orderId) + '/work-result',
  );
  return response.data;
}

/** Photo credentials stay on the server; the browser only sees a same-origin URL. */
export async function getOrderWorkPhoto(orderId: string, photoId: string) {
  if (!/^[1-9]\d*$/.test(orderId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(photoId))
    throw new ApiError('Foto tidak tersedia.', 404);
  const token = await readSessionToken();
  if (!token) throw new ApiError('Silakan masuk kembali.', 401);
  const base = process.env.API_URL;
  if (!base) throw new ApiError('Layanan data belum dikonfigurasi.', 503);
  let response: Response;
  try {
    response = await fetch(
      base.replace(/\/$/, '') +
        '/orders/' +
        orderId +
        '/work-result/photos/' +
        encodeURIComponent(photoId),
      {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      },
    );
  } catch {
    throw new ApiError('Foto belum dapat dimuat.', 503);
  }
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok || !['image/png', 'image/jpeg'].includes(type ?? ''))
    throw new ApiError(
      'Foto tidak tersedia.',
      response.ok ? 502 : response.status,
    );
  return { bytes: new Uint8Array(await response.arrayBuffer()), type: type! };
}

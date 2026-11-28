import { ApiError, post } from '@/lib/api';
import {
  RESET_COPY,
  validateResetPassword,
} from '@/features/auth/data/resetPassword';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return Response.json(
      { message: RESET_COPY.unavailable },
      { status: 415, headers },
    );
  let body: unknown;
  try {
    const reader = request.body?.getReader();
    if (!reader) throw new Error('Missing body');
    const decoder = new TextDecoder();
    let size = 0,
      text = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return Response.json(
          { message: RESET_COPY.unavailable },
          { status: 413, headers },
        );
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    body = JSON.parse(text + decoder.decode());
  } catch {
    return Response.json(
      { message: RESET_COPY.invalid },
      { status: 400, headers },
    );
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return Response.json(
      { message: RESET_COPY.invalid },
      { status: 400, headers },
    );
  const input = body as Record<string, unknown>;
  const invalid = validateResetPassword(
    input.token,
    input.newPassword,
    input.confirmPassword,
  );
  if (invalid)
    return Response.json({ message: invalid }, { status: 400, headers });
  try {
    await post(
      '/customer/auth/reset-password-link',
      {
        token: input.token,
        newPassword: input.newPassword,
        confirmPassword: input.confirmPassword,
      },
      { anonymous: true },
    );
    return Response.json({ message: RESET_COPY.success }, { headers });
  } catch (error) {
    const status =
      error instanceof ApiError &&
      (error.status === 400 || error.status === 429)
        ? error.status
        : 503;
    return Response.json(
      {
        message:
          status === 400
            ? RESET_COPY.invalid
            : status === 429
              ? RESET_COPY.rateLimited
              : RESET_COPY.unavailable,
      },
      { status, headers },
    );
  }
}

import { RESET_COPY } from '../data/resetPassword';

/** Public same-origin endpoint; no admin session is created by this flow. */
export async function resetCustomerPassword(
  token: string,
  newPassword: string,
  confirmPassword: string,
  signal: AbortSignal,
) {
  const response = await fetch('/api/auth/reset-password-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ token, newPassword, confirmPassword }),
    signal,
  });
  if (response.status === 429) throw new Error(RESET_COPY.rateLimited);
  if (!response.ok)
    throw new Error(
      response.status === 400 ? RESET_COPY.invalid : RESET_COPY.unavailable,
    );
}

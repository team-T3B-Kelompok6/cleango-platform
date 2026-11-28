'use server';

import { redirect } from 'next/navigation';
import { request } from './resourceApi';
import { clearSession, hasSession } from './session';

/**
 * Logout di level API/sesi, bukan domain satu halaman, karena dipakai
 * sidebar admin, menu akun, dan dialog bantuan login.
 */
export async function logoutAction(): Promise<never> {
  try {
    if (await hasSession()) {
      await request('/admin/auth/logout', { method: 'POST' }, true);
    }
  } catch {
    // The local session still ends when the audit API is unavailable.
  } finally {
    await clearSession();
  }
  redirect('/login');
}

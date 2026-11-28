import type { Metadata } from 'next';
import { ResetPasswordPage } from '@/features/auth/pages/ResetPasswordPage';

export const metadata: Metadata = {
  title: 'Atur ulang kata sandi | CleanGo',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';
export default ResetPasswordPage;

import { AuthLayout } from '@/components/layouts';
import { hasSession } from '@/lib/api';
import { LoginForm, LoginHelp } from '../components';

export const dynamic = 'force-dynamic';

/**
 * Halaman login: hanya mengambil status sesi dari server lalu menyerahkan
 * seluruh interaksi ke komponen fitur auth.
 */
export async function LoginPage() {
  const session = await hasSession();

  return (
    <AuthLayout
      headerAction={<LoginHelp session={session} />}
    >
      <LoginForm />
    </AuthLayout>
  );
}

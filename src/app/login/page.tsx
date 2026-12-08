import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/session';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  // Already signed in (typically: the back button, or a home-screen app reopening on /login):
  // go straight in instead of asking for an email again.
  if (await getSessionUser()) redirect('/');
  return <LoginForm />;
}

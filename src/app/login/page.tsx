import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/session';
import { LoginForm } from './login-form';

// Already signed in (a back-button landing, a bookmark, the home-screen app): no form, straight home.
export default async function LoginPage() {
  if (await getSessionUser()) redirect('/');
  return <LoginForm />;
}

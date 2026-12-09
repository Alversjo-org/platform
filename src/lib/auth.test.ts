import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { buildAuth, SESSION_MAX_AGE_SECONDS } from './auth';

async function loginWithCode(auth: ReturnType<typeof buildAuth>, sent: string[], email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const otp = sent.at(-1)!;
  return auth.api.signInEmailOTP({ body: { email, otp } });
}

describe('auth', () => {
  beforeEach(() => {
    process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret';
    process.env.ADMIN_EMAILS = 'Admin@Example.org';
  });

  it('creates admins from ADMIN_EMAILS (case-insensitive) and members otherwise', async () => {
    const db = await createDb('pglite://memory');
    const sent: string[] = [];
    const auth = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });

    const admin = await loginWithCode(auth, sent, 'admin@example.org');
    const [adminRole] = await db.select().from(schema.userRole).where(eq(schema.userRole.userId, admin.user.id));
    expect(adminRole).toMatchObject({ role: 'admin', grantedByUserId: null });

    const member = await loginWithCode(auth, sent, 'someone@example.org');
    const memberRoles = await db.select().from(schema.userRole).where(eq(schema.userRole.userId, member.user.id));
    expect(memberRoles).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatch(/^\d{6}$/);
  });

  it('rejects a wrong code', async () => {
    const db = await createDb('pglite://memory');
    const sent: string[] = [];
    const auth = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
    await auth.api.sendVerificationOTP({ body: { email: 'x@example.org', type: 'sign-in' } });
    await expect(auth.api.signInEmailOTP({ body: { email: 'x@example.org', otp: '000000' } })).rejects.toThrow();
  });

  it('keeps a member signed in for 90 days', async () => {
    const db = await createDb('pglite://memory');
    const sent: string[] = [];
    const auth = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
    const res = await auth.api.signInEmailOTP({
      body: { email: 'long@example.org', otp: await (async () => {
        await auth.api.sendVerificationOTP({ body: { email: 'long@example.org', type: 'sign-in' } });
        return sent.at(-1)!;
      })() },
      returnHeaders: true,
    });
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(new RegExp(`session_token=[^;]+;[^,]*Max-Age=${SESSION_MAX_AGE_SECONDS}`));
    const [row] = await db.select().from(schema.session).where(eq(schema.session.userId, res.response.user.id));
    const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThanOrEqual(90);
  });

  it('lists no passkeys for a new member and offers registration options to a signed-in one', async () => {
    const db = await createDb('pglite://memory');
    const sent: string[] = [];
    const auth = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
    await auth.api.sendVerificationOTP({ body: { email: 'pk@example.org', type: 'sign-in' } });
    const res = await auth.api.signInEmailOTP({ body: { email: 'pk@example.org', otp: sent.at(-1)! }, returnHeaders: true });
    const token = /session_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
    const headers = new Headers({ cookie: `better-auth.session_token=${token}` });

    expect(await auth.api.listPasskeys({ headers })).toEqual([]);
    const opts = await auth.api.generatePasskeyRegistrationOptions({ headers });
    expect(opts.rp).toMatchObject({ name: 'Alversjö', id: 'localhost' });
    expect(opts.user.name).toBe('pk@example.org');
  });

  it('slides the session (row and cookie) through the API route, not through server-side reads', async () => {
    const db = await createDb('pglite://memory');
    const sent: string[] = [];
    const auth = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
    await auth.api.sendVerificationOTP({ body: { email: 'slide@example.org', type: 'sign-in' } });
    const res = await auth.api.signInEmailOTP({ body: { email: 'slide@example.org', otp: sent.at(-1)! }, returnHeaders: true });
    const signed = /better-auth\.session_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
    const cookie = `better-auth.session_token=${signed}`;

    // Pretend the session was last refreshed two days ago.
    const twoDaysOld = new Date(Date.now() + (SESSION_MAX_AGE_SECONDS - 2 * 86_400) * 1000);
    await db.update(schema.session).set({ expiresAt: twoDaysOld }).where(eq(schema.session.userId, res.response.user.id));
    const expiry = async () => (await db.select().from(schema.session).where(eq(schema.session.userId, res.response.user.id)))[0].expiresAt;

    await auth.api.getSession({ headers: new Headers({ cookie }), query: { disableRefresh: true } });
    expect(await expiry()).toEqual(twoDaysOld);

    const http = await auth.handler(new Request('http://localhost:3000/api/auth/get-session', { headers: { cookie } }));
    expect(http.status).toBe(200);
    expect(http.headers.get('set-cookie')).toMatch(new RegExp(`session_token=[^;]+;[^,]*Max-Age=${SESSION_MAX_AGE_SECONDS}`));
    expect((await expiry()).getTime()).toBeGreaterThan(twoDaysOld.getTime() + 86_400_000);
  });

  it('changes a member\'s own email after they confirm a code sent to the new address', async () => {
    const db = await createDb('pglite://memory');
    const mails: { to: string; otp: string; type: string }[] = [];
    const auth = buildAuth(db, { sendOtp: async (m) => void mails.push(m) });
    await auth.api.sendVerificationOTP({ body: { email: 'old@example.org', type: 'sign-in' } });
    const res = await auth.api.signInEmailOTP({ body: { email: 'old@example.org', otp: mails.at(-1)!.otp }, returnHeaders: true });
    const token = /session_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
    const headers = new Headers({ cookie: `better-auth.session_token=${token}` });

    await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'New@Example.org' } });
    expect(mails.at(-1)).toMatchObject({ to: 'new@example.org', type: 'change-email' });

    await expect(auth.api.changeEmailEmailOTP({ headers, body: { newEmail: 'New@Example.org', otp: '000000' } })).rejects.toThrow();
    const [unchanged] = await db.select().from(schema.user).where(eq(schema.user.id, res.response.user.id));
    expect(unchanged.email).toBe('old@example.org');

    await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'New@Example.org' } });
    await auth.api.changeEmailEmailOTP({ headers, body: { newEmail: 'New@Example.org', otp: mails.at(-1)!.otp } });
    const [changed] = await db.select().from(schema.user).where(eq(schema.user.id, res.response.user.id));
    expect(changed).toMatchObject({ email: 'new@example.org', emailVerified: true });

    await auth.api.sendVerificationOTP({ body: { email: 'new@example.org', type: 'sign-in' } });
    const signedIn = await auth.api.signInEmailOTP({ body: { email: 'new@example.org', otp: mails.at(-1)!.otp } });
    expect(signedIn.user.id).toBe(res.response.user.id);
  });
});

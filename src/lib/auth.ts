import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { emailOTP } from 'better-auth/plugins';
import { getDb, schema, type Db } from '@/db';
import { sendOtpEmail, type OtpMail } from '@/lib/email';

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;

export function buildAuth(db: Db, opts: { sendOtp?: (mail: OtpMail) => Promise<void> } = {}) {
  const sendOtp = opts.sendOtp ?? sendOtpEmail;
  const baseURL = process.env.PLATFORM_URL ?? 'http://localhost:3000';
  const cookieDomain = process.env.COOKIE_DOMAIN;
  return betterAuth({
    baseURL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    user: {
      changeEmail: { enabled: true },
    },
    // 90 days, sliding: any visit more than a day after the last refresh pushes the end out again.
    // Members mostly use this on their phones, often as a home-screen app, and signing in again
    // there is the most annoying part of the site. Signing out still ends the session at once.
    session: {
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: 60 * 60 * 24,
    },
    databaseHooks: {
      user: {
        create: {
          // Role is decided once, at first login, from ADMIN_EMAILS. An `after` hook (not
          // `before`) because it inserts into user_role, which needs the user's id to exist.
          after: async (u) => {
            if (adminEmails().includes(u.email.toLowerCase())) {
              await db.insert(schema.userRole).values({ userId: u.id, role: 'admin', grantedByUserId: null });
            }
          },
        },
      },
    },
    advanced: {
      crossSubDomainCookies: cookieDomain ? { enabled: true, domain: cookieDomain } : { enabled: false },
    },
    trustedOrigins: [baseURL],
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        // Members change their own email by confirming a code sent to the new address
        // (Member-Managers change it without one, see src/lib/members/email-change.ts).
        changeEmail: { enabled: true },
        async sendVerificationOTP({ email, otp, type }) {
          await sendOtp({ to: email, otp, type });
        },
      }),
      // Passkeys are an extra way in next to the emailed code, never instead of it: a member
      // adds one from their profile (or right after signing in) and then signs in with Face ID,
      // a fingerprint or their password manager. Bound to the platform's own host name.
      passkey({
        rpID: new URL(baseURL).hostname,
        rpName: 'Alversjö',
        origin: new URL(baseURL).origin,
      }),
      nextCookies(), // must stay last
    ],
  });
}

export type Auth = ReturnType<typeof buildAuth>;

let authPromise: Promise<Auth> | undefined;
export function getAuth(): Promise<Auth> {
  // Same as getDb(): a failed build (usually an unreachable database) must not be
  // cached, or every later request in this process inherits it.
  authPromise ??= getDb()
    .then((db) => buildAuth(db))
    .catch((e) => {
      authPromise = undefined;
      throw e;
    });
  return authPromise;
}

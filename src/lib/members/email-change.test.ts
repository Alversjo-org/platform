import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import {
  changeMemberEmail, EmailInUseError, RoleHolderEmailError, InvalidEmailError, normalizeEmail, pushEmailToStripe, SameEmailError,
  StripeEmailUpdateError, type StripeEmailClient,
} from './email-change';
import { UserNotFoundError } from './service';

type Call = { id: string; email: string; dbEmailAtCall?: string };

function fakeStripe(db: Db, opts: { fail?: boolean } = {}) {
  const calls: Call[] = [];
  const client: StripeEmailClient = {
    customers: {
      async update(id, params) {
        const [row] = await db.select().from(schema.user).where(eq(schema.user.stripeCustomerId, id));
        calls.push({ id, email: params.email, dbEmailAtCall: row?.email });
        if (opts.fail) throw new Error('stripe down');
        return {};
      },
    },
  };
  return { calls, getStripe: () => client };
}

const manager = { id: 'manager', roles: ['member-admin' as const] };
const superadmin = { id: 'boss', roles: ['admin' as const] };

const noStripe = () => { throw new Error('Stripe must not be used'); };

async function emailOf(db: Db, id: string) {
  const [row] = await db.select().from(schema.user).where(eq(schema.user.id, id));
  return row;
}

describe('email change', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'anna', email: 'anna@example.org', name: 'Anna' },
      { id: 'linked', email: 'linked@example.org', name: 'Linked', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' },
      { id: 'taken', email: 'Taken@Example.org', name: 'Taken' },
    ]);
  });

  it('normalizes an address to trimmed lower case and rejects non-addresses', () => {
    expect(normalizeEmail(' Anna@Example.ORG ')).toBe('anna@example.org');
    expect(() => normalizeEmail('nope')).toThrow(InvalidEmailError);
    expect(() => normalizeEmail('a b@example.org')).toThrow(InvalidEmailError);
    // Anything better-auth's own check (zod) refuses could never get a login code.
    for (const bad of ['åsa@exempel.se', 'a..b@x.org', 'a!b@x.org', 'anna@example.c']) {
      expect(() => normalizeEmail(bad), bad).toThrow(InvalidEmailError);
    }
  });

  it('changes the email lower-case, marks it verified and keeps the Stripe link', async () => {
    const { getStripe } = fakeStripe(db);
    const updated = await changeMemberEmail(db, getStripe, { actor: manager, id: 'linked', email: 'New@Example.org' });
    expect(updated).toMatchObject({ email: 'new@example.org', emailVerified: true, stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' });
  });

  it('refuses an address another account has, in any casing, and changes nothing', async () => {
    await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'taken@example.org' })).rejects.toThrow(EmailInUseError);
    expect((await emailOf(db, 'anna')).email).toBe('anna@example.org');
  });

  it("refuses the member's own current address in another casing", async () => {
    await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'ANNA@example.org' })).rejects.toThrow(SameEmailError);
  });

  it('updates the linked Stripe customer before saving on the platform', async () => {
    const { calls, getStripe } = fakeStripe(db);
    await changeMemberEmail(db, getStripe, { actor: manager, id: 'linked', email: 'new@example.org' });
    expect(calls).toEqual([{ id: 'cus_1', email: 'new@example.org', dbEmailAtCall: 'linked@example.org' }]);
  });

  it('changes nothing when Stripe fails', async () => {
    const { getStripe } = fakeStripe(db, { fail: true });
    await expect(changeMemberEmail(db, getStripe, { actor: manager, id: 'linked', email: 'new@example.org' })).rejects.toThrow(StripeEmailUpdateError);
    expect((await emailOf(db, 'linked')).email).toBe('linked@example.org');
  });

  it('never touches Stripe for a member without a Stripe customer', async () => {
    const updated = await changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'anna2@example.org' });
    expect(updated.email).toBe('anna2@example.org');
  });

  it('reports an unknown member', async () => {
    await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'ghost', email: 'ghost@example.org' })).rejects.toThrow(UserNotFoundError);
  });

  it('pushes the current email to a linked Stripe customer', async () => {
    const { calls, getStripe } = fakeStripe(db);
    expect(await pushEmailToStripe(db, getStripe, 'linked')).toBe(true);
    expect(calls.map(({ id, email }) => ({ id, email }))).toEqual([{ id: 'cus_1', email: 'linked@example.org' }]);
  });

  it('reports a failed Stripe push as false', async () => {
    const { getStripe } = fakeStripe(db, { fail: true });
    expect(await pushEmailToStripe(db, getStripe, 'linked')).toBe(false);
  });

  it('has nothing to push for a member without a Stripe customer', async () => {
    expect(await pushEmailToStripe(db, noStripe, 'anna')).toBe(true);
  });

  it('only lets a Superadmin change the email of a Superadmin, Role-Manager, Treasurer or Member-Manager', async () => {
    for (const role of ['admin', 'role-admin', 'treasurer', 'member-admin'] as const) {
      await db.delete(schema.userRole).where(eq(schema.userRole.userId, 'anna'));
      await db.insert(schema.userRole).values({ userId: 'anna', role, grantedByUserId: null });
      await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'thief@example.org' }), role).rejects.toThrow(RoleHolderEmailError);
    }
    expect((await emailOf(db, 'anna')).email).toBe('anna@example.org');
    const updated = await changeMemberEmail(db, noStripe, { actor: superadmin, id: 'anna', email: 'anna2@example.org' });
    expect(updated.email).toBe('anna2@example.org');
  });

  it('lets a Member-Manager change the email of a Mapper, Manual editor or platform contributor', async () => {
    await db.insert(schema.userRole).values([
      { userId: 'anna', role: 'mapper', grantedByUserId: null },
      { userId: 'anna', role: 'wiki-editor', grantedByUserId: null },
      { userId: 'anna', role: 'platform-contributor', grantedByUserId: null },
    ]);
    const updated = await changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'anna2@example.org' });
    expect(updated.email).toBe('anna2@example.org');
  });

  it('reports an unknown member', async () => {
    await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'ghost', email: 'ghost@example.org' })).rejects.toThrow(UserNotFoundError);
  });

  it('pushes the current email to a linked Stripe customer', async () => {
    const { calls, getStripe } = fakeStripe(db);
    expect(await pushEmailToStripe(db, getStripe, 'linked')).toBe(true);
    expect(calls.map(({ id, email }) => ({ id, email }))).toEqual([{ id: 'cus_1', email: 'linked@example.org' }]);
  });

  it('reports a failed Stripe push as false', async () => {
    const { getStripe } = fakeStripe(db, { fail: true });
    expect(await pushEmailToStripe(db, getStripe, 'linked')).toBe(false);
  });

  it('has nothing to push for a member without a Stripe customer', async () => {
    expect(await pushEmailToStripe(db, noStripe, 'anna')).toBe(true);
  });

  it("only lets a Superadmin change the email of someone who holds a role", async () => {
    await db.insert(schema.userRole).values({ userId: 'anna', role: 'treasurer', grantedByUserId: null });
    await expect(changeMemberEmail(db, noStripe, { actor: manager, id: 'anna', email: 'thief@example.org' })).rejects.toThrow(RoleHolderEmailError);
    expect((await emailOf(db, 'anna')).email).toBe('anna@example.org');
    const updated = await changeMemberEmail(db, noStripe, { actor: superadmin, id: 'anna', email: 'anna2@example.org' });
    expect(updated.email).toBe('anna2@example.org');
  });
});

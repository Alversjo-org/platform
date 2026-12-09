# Change a member's email — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Member-Managers can change a member's email (no code), and members can change their own (confirmed by a code sent to the new address); the Stripe customer's email follows.

**Architecture:** One service module, `src/lib/members/email-change.ts`, owns the rules (validate, lower-case, refuse an address another account uses, update Stripe, save). The Member-Manager path calls it directly from a server action. The member's own path uses better-auth's email-OTP change-email endpoints (they send the code, check it and save the email), with our availability pre-check before and the Stripe update after. One client component, `ChangeEmailBox`, renders both variants.

**Tech Stack:** Next.js 16 App Router (server actions, `useActionState`), better-auth 1.7.30 `emailOTP` plugin, Drizzle on Postgres/PGlite, Stripe SDK, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-change-email-design.md`

## Global Constraints

- Who: the Member-Manager path is gated by `requireMemberAdmin()`; the self path by `requireUser()` and only ever acts on the session user.
- Emails are saved lower-case and compared lower-case (`lower(email)`), on both paths.
- If the new address already belongs to another account (any casing): refuse with exactly `That email is already used by another account.`
- Member-Manager path: Stripe first, platform second; if Stripe fails nothing changes on the platform and the box says `Stripe couldn't be updated, so nothing was changed. Try again later.`
- Self path: if Stripe fails after the platform change, the change stands, the error is logged (`console.error`) and the box says `Your email is changed, but the payment provider still has the old one — tell a Member-Manager.`
- After either path `emailVerified = true`. Passkeys, sessions, `stripeCustomerId`, `stripeSubscriptionId` untouched.
- The Member-Manager box warning line: `They'll sign in with the new address from now on.`
- The change box is its own `<form>`, never nested inside `#member-form` or the profile form.
- No account merging, no notice to the old address.

## Review Focus

1. Mixed-case existing row (`Anna@Example.org`) vs new input `anna@example.org` → refused as in use (test in Task 1).
2. Changing to the member's own current address in another casing → refused with `That is already the current email.` (test in Task 1).
3. A Member-Manager changing a member with no `stripeCustomerId` → no Stripe call at all, works without `STRIPE_API_KEY` (test in Task 1; action passes a lazy Stripe getter).
4. Self path: code sent to an address that becomes taken before confirming → better-auth's `Email already in use` is shown as our in-use message (Task 3 maps it).
5. A wrong or expired code → `That code is wrong or has expired.`, email unchanged (test in Task 2).

---

### Task 1: Email-change service

**Files:**
- Create: `src/lib/members/email-change.ts`
- Test: `src/lib/members/email-change.test.ts`

**Interfaces:**
- Produces:
  - `type StripeEmailClient = { customers: { update(id: string, params: { email: string }): Promise<unknown> } }`
  - `class InvalidEmailError`, `class SameEmailError`, `class EmailInUseError`, `class StripeEmailUpdateError` (each `extends Error` with `name` set, like `InvalidPhoneError` in `service.ts`). Messages: `Not a valid email address.`, `That is already the current email.`, `That email is already used by another account.`, `Stripe couldn't be updated, so nothing was changed. Try again later.`
  - `normalizeEmail(raw: string): string` — trim + lower-case; throws `InvalidEmailError` unless it matches `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
  - `assertEmailAvailable(db: Db, userId: string, email: string): Promise<void>` — throws `SameEmailError` when it equals the user's own (lower-cased), `EmailInUseError` when `lower(email)` matches another user, `UserNotFoundError` (from `./service`) when the user is missing.
  - `changeMemberEmail(db: Db, getStripe: () => StripeEmailClient, input: { id: string; email: string }): Promise<User>` — normalize → assertEmailAvailable → if the user has `stripeCustomerId`, `getStripe().customers.update(id, { email })` (any throw becomes `StripeEmailUpdateError`) → update `email`, `emailVerified: true` → return the row. `getStripe` is only called when there is a customer ID.
  - `pushEmailToStripe(db: Db, getStripe: () => StripeEmailClient, userId: string): Promise<boolean>` — for the self path after the save: if the user has `stripeCustomerId`, update that customer's email to the user's current email; returns `false` (and `console.error`s) on failure, `true` otherwise.

- [ ] **Step 1: Write the failing tests** (same setup style as `service.test.ts`: `createDb('pglite://memory')`, seed users; a fake `StripeEmailClient` that records calls and can be made to throw)
  - `normalizeEmail(' Anna@Example.ORG ')` → `'anna@example.org'`; `normalizeEmail('nope')` throws `InvalidEmailError`.
  - changes the email, stores it lower-case, sets `emailVerified` true, leaves `stripeCustomerId`/`stripeSubscriptionId` as they were.
  - refuses an address another user has in other casing (seed `Taken@Example.org`, input `taken@example.org`) with `EmailInUseError`; DB unchanged.
  - refuses the member's own address in other casing with `SameEmailError`.
  - linked member (`stripeCustomerId: 'cus_1'`): Stripe gets exactly `update('cus_1', { email: 'new@example.org' })`, before the DB write (assert the fake sees the old email still in the DB when called).
  - Stripe throws → `StripeEmailUpdateError`, DB email unchanged.
  - unlinked member: `getStripe` is never called (pass a getter that throws).
  - unknown id → `UserNotFoundError`.
  - `pushEmailToStripe`: linked → update with the current DB email, returns true; Stripe throws → returns false; unlinked → returns true with no call.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/members/email-change.test.ts`
Expected: FAIL — cannot resolve `./email-change`.

- [ ] **Step 3: Implement `src/lib/members/email-change.ts`** per the Interfaces block. In-use lookup: `select … where lower(${schema.user.email}) = ${email} and id <> ${userId}` (same `sql` style as `src/lib/members/import.ts`).

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run src/lib/members/email-change.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/members/email-change.ts src/lib/members/email-change.test.ts
git commit -m "feat(members): email-change service with Stripe update"
```

### Task 2: Turn on better-auth's change-email code flow

**Files:**
- Modify: `src/lib/auth.ts` (the `emailOTP({...})` options)
- Modify: `src/lib/email.ts` (`sendOtpEmail` subject/text for `type === 'change-email'`)
- Test: `src/lib/auth.test.ts`, `src/lib/email.test.ts` if it exists (else assert the subject via a small exported `otpSubject(type, otp)` helper tested in a new `src/lib/email.test.ts`)

**Interfaces:**
- Produces: `auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail } })` and `auth.api.changeEmailEmailOTP({ headers, body: { newEmail, otp } })` work; the OTP mail for this flow has `type: 'change-email'` and subject `${otp} confirms your new Alversjö email address`.

- [ ] **Step 1: Write the failing tests** in `auth.test.ts`, signing in the way the passkey test does to get `headers`:
  - request a change to `New@Example.org` → the sender got one mail `{ to: 'new@example.org', type: 'change-email' }`; confirming with that code changes the user row's email to `new@example.org` with `emailVerified` true; signing in by code at the new address afterwards returns the same `user.id`.
  - confirming with `'000000'` rejects and the email is unchanged.
  - `otpSubject('change-email', '123456')` → `'123456 confirms your new Alversjö email address'`; `'sign-in'` keeps `'123456 is your Alversjö login code'`.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/auth.test.ts src/lib/email.test.ts`
Expected: FAIL — "Change email with OTP is disabled" / `otpSubject` not exported.

- [ ] **Step 3: Implement** — add `changeEmail: { enabled: true }` to `emailOTP({...})`; extract `otpSubject` in `email.ts` and use it in `sendOtpEmail`; the body text for change-email says the code confirms a new address for their Alversjö account and to ignore it if they didn't ask.

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run src/lib/auth.test.ts src/lib/email.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/auth.ts src/lib/email.ts src/lib/auth.test.ts src/lib/email.test.ts
git commit -m "feat(auth): confirm a new email address with a code"
```

### Task 3: Server actions for both paths

**Files:**
- Create: `src/app/members/email-actions.ts` (`'use server'`)
- Create: `src/app/profile/email-actions.ts` (`'use server'`)
- Create: `src/lib/members/email-change-messages.ts` + test `email-change-messages.test.ts`

**Interfaces:**
- Consumes: Task 1 service and errors; Task 2 endpoints; `getStripe` from `@/lib/stripe/client`; `requireMemberAdmin`, `requireUser` from `@/lib/session`; `getAuth` + `headers()` as `src/app/profile/actions.ts` does.
- Produces:
  - `type EmailChangeState = { step: 'enter' | 'code' | 'done'; newEmail?: string; error?: string; notice?: string }`
  - `emailChangeErrorMessage(e: unknown): string | undefined` — maps the four Task 1 errors to their messages; better-auth `APIError` with message `Email already in use` → the in-use message; `Invalid OTP` / `OTP expired` / `Too many attempts` (any `APIError` from the confirm step whose message mentions OTP) → `That code is wrong or has expired.`; else `undefined` (rethrow).
  - `changeMemberEmailAction(prev: EmailChangeState, formData: FormData): Promise<EmailChangeState>` — fields `id`, `email`; `requireMemberAdmin()`; `changeMemberEmail(db, getStripe, …)`; on success `revalidatePath('/members')` and return `{ step: 'done', notice: 'Email changed.' }`; known errors → `{ step: 'enter', error }`.
  - `requestOwnEmailChangeAction(prev, formData)` — field `email`; `requireUser()`; `normalizeEmail` + `assertEmailAvailable(db, user.id, email)`; then `auth.api.requestEmailChangeEmailOTP`; returns `{ step: 'code', newEmail }`.
  - `confirmOwnEmailChangeAction(prev, formData)` — fields `email`, `otp`; `requireUser()`; `auth.api.changeEmailEmailOTP`; then `pushEmailToStripe`; returns `{ step: 'done', notice: 'Email changed.' }` or, when Stripe failed, `{ step: 'done', notice: 'Your email is changed, but the payment provider still has the old one — tell a Member-Manager.' }`; `revalidatePath('/profile')`.

- [ ] **Step 1: Write the failing test** `email-change-messages.test.ts`: each Task 1 error → its message; `new APIError('BAD_REQUEST', { message: 'Email already in use' })` → in-use message; `new APIError('BAD_REQUEST', { message: 'Invalid OTP' })` → code message; `new Error('boom')` → `undefined`.

- [ ] **Step 2: Run to see it fail**

Run: `npx vitest run src/lib/members/email-change-messages.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** the mapper and the three actions per Interfaces. (`APIError` import: `better-auth/api`.)

- [ ] **Step 4: Run to see it pass, then typecheck**

Run: `npx vitest run src/lib/members/email-change-messages.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/app/members/email-actions.ts src/app/profile/email-actions.ts src/lib/members/email-change-messages.ts src/lib/members/email-change-messages.test.ts
git commit -m "feat(members): server actions for changing an email"
```

### Task 4: The "Change email" box on both pages, checked in a browser

**Files:**
- Create: `src/components/members/change-email-box.tsx` (client)
- Modify: `src/app/members/member-page.tsx` (render after `#member-form`'s closing tag, as its own glass section)
- Modify: `src/app/profile/page.tsx` (a third Card, after the profile Card, before Passkeys)
- Create (outside the repo): `tools/screenshots/e2e-change-email.mjs`

**Interfaces:**
- Consumes: Task 3 actions and `EmailChangeState`.
- Produces: `ChangeEmailBox({ mode: 'admin' | 'self', memberId?: string, currentEmail: string })`.

UI (both): heading "Email", the current address, an `email` input labelled "New email address", a "Change email" button. Admin adds the warning line under the input. Self, after the code is sent: "We sent a code to <newEmail>." + a 6-digit input (`inputMode="numeric"`, `autoComplete="one-time-code"`) + "Confirm" + "Use another address" (back to step `enter`). Errors in a destructive `Alert`, notices in a plain one, inside the box.

- [ ] **Step 1: Write the browser check first** — `e2e-change-email.mjs` (pattern of `e2e-passkeys.mjs`; one dev server via `run-dev.sh` on a fresh PGlite folder; login codes from the log):
  - admin on `/members?edit=<christian id>`: the box is not inside `#member-form`; changing to `carina@example.org` shows the in-use message; changing to `Chris.New@Example.org` shows "Email changed." and the page shows `chris.new@example.org`.
  - carina on `/profile`: enter `carina2@example.org` → code step; the log has a mail to `carina2@example.org` with subject `… confirms your new Alversjö email address`; a wrong code shows the code message; the right code shows "Email changed." and the profile shows the new address.
  - phone width 390: the box fits (no horizontal overflow).

- [ ] **Step 2: Run it to see it fail**

Run: `cd tools/screenshots && DEV_LOG=<log> node e2e-change-email.mjs <out dir>`
Expected: FAIL — no "Change email" box.

- [ ] **Step 3: Implement** the component (`useActionState` with the action chosen by `mode`) and render it on both pages.

- [ ] **Step 4: Run the check and the full gates**

Run: the e2e script again; then `npm run lint && npx tsc --noEmit && npm test && npm run build`
Expected: all e2e checks pass; lint 0 errors; tests pass (the known flaky `wiki/page-service.test.ts` timestamp-tie test may fail as on main — note it if so); build OK.

- [ ] **Step 5: Commit**

```bash
git add src/components/members/change-email-box.tsx src/app/members/member-page.tsx src/app/profile/page.tsx
git commit -m "feat(members): change email from the member page and the profile"
```

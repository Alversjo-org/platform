# Change a member's email — design

Date: 2026-12-09. Short design (small change).

## Why

Some members paid with a different email than the one their account has now, and want a
specific address to be the one on their account. Today nobody can change an email: the
member edit form has no email field and the profile page doesn't offer it either.

## What we build

**Member-Manager (or admin), on `/members/<id>`** — a separate "Change email" box, not a
field in the existing edit form:
- shows the current address, a field for the new one, a Change button, and the line
  "They'll sign in with the new address from now on."
- no code needed: the Member-Manager vouches for the address.
- steps: validate the address → refuse if another account already uses it
  (case-insensitive) → if the member has a `stripeCustomerId`, update that Stripe
  customer's email → save the new email on the platform.
- if any step fails, nothing on the platform changes and the box shows why
  ("already used by another account", "Stripe couldn't be updated").

**The member, on `/profile`** — the same box, but Change first sends a 6-digit code to the
new address; the member types it in to confirm, then the same checks, Stripe update and save
run. Uses better-auth's email-OTP change-email flow (`emailOTP({ changeEmail: { enabled: true } })`,
endpoints `/email-otp/request-email-change` and `/email-otp/change-email`, OTP type
`change-email`); the code email needs its own wording ("confirm your new email address").

## Unchanged

- Passkeys and current sign-ins keep working.
- The Stripe link (`stripeCustomerId`, `stripeSubscriptionId`) stays. Checkout and the
  webhook match by customer ID / account ID, and the member sync matches by customer ID
  before email, so syncing and in-platform payments keep working after a change.
- Who can edit members: `requireMemberAdmin()` as today. Added after review: only a Superadmin
  may change the email of a Superadmin, Role-Manager, Treasurer or Member-Manager, since whoever
  controls an email can sign in as that account. Other roles (Mapper, Manual editor, platform
  contributor) are changed by Member-Managers like anyone else.

## Approaches considered

- A. Email field inside the existing member edit form — least UI, but a stray edit silently
  changes how someone signs in, and a Stripe error would block saving unrelated fields.
- **B. Separate "Change email" box (chosen)** — a deliberate step with its own warning and
  errors; the existing form stays untouched.
- Stripe: platform-only (Stripe keeps mailing the old address) vs **also update the Stripe
  customer's email (chosen)** so receipts and renewal notices follow the new address.

## Non-goals

- Merging two accounts. If the new address already belongs to another account, the change
  is refused; merging is a separate job.
- Emailing a notice to the old address (could be added later).
- Fixing the existing sync behaviour where a second active subscription under another
  address creates a separate member account.

## Left to the builder (my calls, correctable)

- Self-service order: better-auth's change-email endpoint writes the new email itself, so
  for members the Stripe update runs right after (or in a `user.update` hook). If Stripe
  fails there, the platform change stands, the error is logged and the member sees
  "Your email is changed, but the payment provider still has the old one — tell a
  Member-Manager." Member-Manager changes do Stripe first, then the platform.
- Store the new email lower-case and compare lower-case. better-auth looks users up by the
  lower-cased address (`findUserByEmail`), so an address saved with capitals could not sign
  in; its own change-email endpoint lower-cases too.
- Set `emailVerified = true` after either path.

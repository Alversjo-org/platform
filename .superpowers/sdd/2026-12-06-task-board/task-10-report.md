# Task 10 report: File route
Implemented src/app/tasks/files/[id]/route.ts (GET) and route.test.ts.
- 401 no session; 403 empty body for non-paid (isPaidMember, admins pass); 404 unknown id/missing object.
- Headers: Content-Type, Content-Disposition (stored disposition only; ASCII fallback replaces non-printable-ASCII, quote, backslash, % with _; filename* = encodeURIComponent), nosniff, CSP sandbox on every response (comment: verify Chromium PDF viewer by hand, Task 18), private no-store, Content-Length. variant=display else full.
## TDD
RED: `npx vitest run src/app/tasks/files` -> "Failed to resolve import ./route", no tests ran.
GREEN: same command -> 1 file, 8 tests passed. `npx tsc --noEmit` clean.
## Notes
- Paid test users need isActiveMember AND membershipExpiresAt in the future (isActiveNow).
- Test creates one PGlite per file (beforeAll, 120s timeout): per-test PGlite exceeded the 10s hook timeout here.
- next/headers is mocked in the test to feed the session cookie.

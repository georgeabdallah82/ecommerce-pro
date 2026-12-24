# Security audit and hardening (December 2026)

A full pass over the website and admin: every API route, sessions and passwords, headers, uploads, data in public
pages, exports and the activity log.

## What was checked and found sound

- **Every API route** (249) checks who is asking or is public on purpose. Admin, account, till and app routes check the
  signed-in user and the permission; internal jobs check the scheduler's own random key or GitHub's signed token; the
  public ones are rate limited and protected by their own signed links or tokens. Now enforced by a test (below).
- **No raw SQL built from text**, no open redirects, no request body written straight to the database.
- **HTML from people** (blog posts, pages, policies, product descriptions) is sanitized before it is shown; structured
  data is escaped; tracking pixel IDs accept digits only.
- **Uploads** (review photos, payment proofs): size checked before and after reading, type taken from the bytes.
- **Image proxy**: listed hosts only, every redirect hop checked, at most 3.
- **Sign-in**: staff need 2-step login and are locked out after failed tries; customer sign-in is rate limited per IP and
  per email; sign-up and "forgot password" never say whether an email has an account; WhatsApp codes are limited per
  IP, number, day and store; the till's manager PIN locks after 5 wrong tries; "confirm it is you" is rate limited.
- **Customer links** (order view, invoices, reviews, refill reminders, drivers, tracking) are signed or long random
  tokens; order lookup needs the order's phone or email and is limited per order.
- **Headers**: a strict content security policy (per-request nonce, strict-dynamic), HSTS, no framing, nosniff, a
  strict referrer policy, camera and microphone off.
- **Dependencies**: `npm audit` finds no known vulnerabilities in what ships.

## Fixed

1. **Staff account takeover without confirming.** Editing a staff member asked "confirm it is you" only for a role
   change. Now creating a staff account, setting someone's password, turning off their 2-step login, changing their
   email and turning the account off or on all ask (`app/api/admin/users`). A customer's new email asks too, since it
   decides who can reset the password (`app/api/admin/customers/[id]`). Both routes now pass the confirm request to the
   screen (they answered a bare "Forbidden" or a server error before).
2. **Weak passwords.** One rule everywhere a password is set (`lib/password-policy.ts`): customers 8 to 128 characters,
   staff and the owner **12** to 128; never one of the most common passwords (with capitals or trailing digits), the
   store's name, one character repeated, a run like 12345678, or the email's own name. Existing passwords keep working.
3. **Policy text in the admin** is sanitized again before it is shown, so text saved before saves were sanitized can never
   run as a script in a staff member's session.
4. **Spreadsheet exports**: one cell writer for all (`lib/csv.ts`); the product export now also neutralises cells that
   start with a tab or a carriage return (CSV formula injection).
5. **Activity log**: money records (supplier bills and payments, the books, approvals, staff time, cost updates) are
   kept 10 years instead of 1.
6. **A test that every route is guarded** (`tests/route-guards.test.ts`): admin, account, till and app routes must check
   the signed-in user; internal jobs their key; every other route must be on the public list with its reason; public
   routes that write must be rate limited. Proved by adding an unguarded admin route: the test named it and failed.

## Checked

- Unit tests: `tests/password-policy.test.ts`, `tests/csv.test.ts`, `tests/route-guards.test.ts`, `tests/admin-reauth.test.ts`.
- Database test: `tests/db/audit-retention.dbtest.ts` (an ordinary entry over a year old goes, money records stay, and go
  after 10 years).
- Under the real Worker: staff passwords "Short1!", "Password1234" and "Cedar-tree8" refused with their reasons, a good
  one accepted; creating staff, turning off 2-step and setting a password ask to confirm, a name change does not; the
  Users screen shows the confirm prompt and then creates the account; a customer's new email asks, a new name does not;
  sign-up with "password123" shows "too easy to guess"; no page errors.

# The POS's own sign-in (December 2026)

The till at `pos.yallahaul.com` has its own sign-in page, `/pos/login`, apart from the admin's at
`admin.yallahaul.com/admin/login`.

## What is separate

| | POS sign-in | Admin sign-in |
|---|---|---|
| Address | `pos.yallahaul.com/pos/login` | `admin.yallahaul.com/admin/login` |
| Who gets in | Staff with the "POS (point of sale)" permission only. Anyone else (an Editor, a Support account without it) is told "This account cannot use the POS" at the password, before any 2-step code, and gets no session | Every staff account |
| Where it ends | The till (`/pos`) | The admin |
| Look | A receipt fed out of the till's printer onto the counter (`components/pos-login-form.tsx`, `components/pos-login.module.css`) | A split card with the store's bag and speed lines, animated (`app/admin/login/admin-login-form.tsx`, `admin-login.module.css`): see below |

- On the POS address, `/admin/login` and `/admin-login` send to `/pos/login`; `/admin/...` sends to the till. On the
  admin's and the store's addresses, `/pos/login` is "page not found" (`POS_HOST` is set).
- The till, and its Sign out, send to `/pos/login`. A cashier already signed in who opens it goes to the till.
- While the store is in maintenance mode, `/pos` and `/pos/login` stay open (staff only; the till sends anyone else to
  sign in). Before, a signed-out visit to the POS showed the "coming soon" page with no way to sign in.

## What is shared

The sign-in runs through the same API as the admin's (`/api/admin/login`, `/code`, `/enroll`), asked "for the POS":
the same password check, 2-step code, first-time 2-step set-up with backup codes, rate limits (15 tries an address and
8 an email per 15 minutes), lockout, and owner alert on a lockout. Nothing about security is copied or weakened. A wrong
password or too many tries get the POS's own words, never "admin".

## Design

A receipt, the shop's own artefact: paper (`#FCFBF8`) on a graphite counter (`#33383D`, darker in dark mode, where
the paper stays paper), a torn edge, and the store's brand colour on the button. Printed lines (store, time, footer)
use the fixed-width face the shop's real receipts use; labels and fields use the system sans. The paper feeds out of
the printer once on opening (not with reduced motion). Large touch targets (52–64 px fields, 56 px button) for a
counter screen.

## Tests

- `tests/pos-login.test.ts`: the address rules, maintenance, the till's links, signing in "for the POS", and the POS
  check placed after the password and before any 2-step ticket.
- `tests/pos.test.ts`: the POS address serves `/pos/login` and no longer `/admin/login`.
- Browser walkthrough on the local Cloudflare runtime, 18/18: signed out → the POS sign-in, nothing of the admin's on
  it, an old `/admin/login` link lands on it, an Editor refused with no session or ticket, the owner's first-time
  2-step set-up (QR, code, 10 backup codes) straight into the till, the till's Sign out back to it, password + code
  into the till with the cursor in the code box, the admin's sign-in unchanged and `/pos/login` 404 there, a phone in
  dark mode with no sideways scroll, no page errors.

## The admin's sign-in, restyled (24 December 2026)

Chosen by the owner after several tries the same day (a kraft shipping label, a plain card, an isometric box): a split
card in the store's own branding, animated.

- **The artwork side**, on the brand's ink panel: the store's red shopping bag (handle, cream dot, as in its logo) with
  its orange speed lines, in the theme's own colours (`--login-bag` = theme primary, `--login-lines` = theme accent,
  `app/admin/login/login-brand.ts`), and "Yalla, let's get today's orders moving."
- **Animation** that answers what happens: on opening, the speed lines draw in, the bag slides in and lands with a
  squash, and its handle swings; the lines then drift gently. While a sign-in is checked the bag hops; a wrong one
  shakes it ("no"); a sign-in that opens the admin sends it off on stretched lines (480 ms) before the admin loads.
  Reduced motion turns all of it off (and opens the admin at once).
- **The form side**: the store's logo (its dark version in dark mode), "Sign in to your back office", the form, one
  brand-colour button. On phones the bag sits above the form.

Nothing about signing in changed: the same API, steps (password, 2-step code or backup code, first-time 2-step set-up
with QR, key and backup codes), and the backup-code notice in the admin. A wrong password and too many tries now get
plain words ("That email or password is not right.") instead of "Invalid admin credentials", and the code box takes
the cursor through a ref (no `autoFocus`): the file has 5 fewer lint warnings and none new.

Checked in a browser on the local Cloudflare runtime, 9/9: signed out `/admin` opens it, the old panel gone, a wrong
password in plain words, first-time 2-step set-up into the admin, password and code into the admin with the cursor in
the code box, a phone with no sideways scroll, no page errors; the heading's colour checked in light and dark (a
global heading colour had made it black on the dark card: fixed).

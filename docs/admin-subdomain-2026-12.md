# The admin on its own address: admin.yallahaul.com (December 2026)

Shoppers should never see the admin. The admin moves to `admin.yallahaul.com`, which Cloudflare Zero Trust guards as a
whole, and `yallahaul.com/admin` becomes "page not found". It is done in two stages so nobody is ever locked out.

## Stage 1 (this change): the admin address works

Nothing changes on `yallahaul.com` yet. Once `admin.yallahaul.com` is connected to the Worker (below):

| On admin.yallahaul.com | Answer |
|---|---|
| `/` | the admin (`/admin`, then sign-in) |
| `/admin...`, `/api/...`, `/_next/...`, files, `/theme-editor-preview` | served as usual |
| any store page (`/shop`, `/product/...`, `/ar/...`) | 307 to the same page on `yallahaul.com` |
| `/?view=store` (the admin's "View store" buttons) | 307 to the store's home |
| `/robots.txt` | `Disallow: /`; every answer also carries `X-Robots-Tag: noindex, nofollow` |

- **Sign-in:** the `session` cookie belongs to `admin.yallahaul.com` only. A copy, `staff_view`, goes to `yallahaul.com`
  so staff still see the store while it is in maintenance mode. proxy.ts accepts it only as a valid staff session (2-step
  on, not revoked, shift not over). Signing out clears both.
- **Theme editor:** its preview frame is on the admin address too, so it keeps working.
- **Live chat and team chat** connect to the address the admin is open on; nothing to change.
- **Android app:** unchanged. It talks to `yallahaul.com/api/admin` and `/api/mobile`, which stay on the store's address.

### Owner steps
1. Cloudflare › Workers & Pages › the store's Worker › Settings › Domains & Routes › **Add › Custom domain**:
   `admin.yallahaul.com`. Cloudflare creates the DNS record and certificate.
2. Cloudflare › Zero Trust › Access › Applications › **Add › Self-hosted**: domain `admin.yallahaul.com` (whole address,
   no path). Policy: Allow, Emails: the staff addresses. Login method: One-time PIN.
3. Open `https://admin.yallahaul.com`, pass the Zero Trust email code, sign in, and check orders, the theme editor and live
   chat. Turn on phone alerts again from this address (Settings › Notifications): browser alerts belong to an address.
4. Tell the developer it works: stage 2 follows.

## Stage 2: hide the admin on the store's address (done, without Zero Trust)

The owner chose not to use Cloudflare Zero Trust: `admin.yallahaul.com` shows the admin sign-in (password and 2-step code,
with lockouts), and the store's address no longer shows the admin at all.

`"ADMIN_HOST": "admin.yallahaul.com"` is added to `vars` in wrangler.jsonc. From then on:

- `yallahaul.com/admin`, `/admin/login`, `/admin-login` and `/theme-editor-preview` are "page not found" (404).
- Browser alerts and owner emails (daily summary, order problems, security notices) link to `admin.yallahaul.com`.
- `yallahaul.com/api/admin` stays for the Android app.

**Way back:** remove `ADMIN_HOST` from wrangler.jsonc and deploy; `yallahaul.com/admin` works again.

## How it works

- `lib/admin-host.ts`: which address is the admin's, what it serves, what the store hides, `adminLink()`.
- `proxy.ts`: the rules above. Next runs the proxy a second time on a rewritten request (`/admin/login` ->
  `/admin-login`), and that pass can arrive with another host. The first pass leaves `x-admin-pass` with an HMAC of the
  request's nonce (`x-admin-mark`, keyed with AUTH_SECRET), so the second pass knows it is still on the admin address and a
  visitor cannot fake it. The maintenance check also accepts `staff_view`.
- `lib/auth.ts`: `setSession` / `clearSession` add and remove `staff_view` on the admin address.
- `lib/push.ts`, `lib/email.ts`: admin links through `adminLink()`. The Android app keeps the plain path.

## Checked

On `wrangler dev` (the production build) with `ADMIN_HOST=admin.shop.localhost`, two hostnames pointed at it, in a browser:
sign-in on the admin address (2-step), `session` on the admin address and `staff_view` on `.shop.localhost`, "View store"
opens the store, the theme preview opens on the admin address, the store's `/admin` is 404 for a visitor, signing out clears
both cookies. With curl: the store address answers 404 for the admin pages (also with forged marker headers), the admin
address sends store pages to the store and serves `robots.txt` as `Disallow: /`.
Without `ADMIN_HOST` (next dev): sign-in and "View store" work as before, and no `staff_view` cookie is set.

Not checked locally: the maintenance pass for staff. The local runtime cannot read the maintenance switch (the proxy reads it
through Neon's HTTP driver), so maintenance never turns on there. It uses the same staff check as the session cookie.

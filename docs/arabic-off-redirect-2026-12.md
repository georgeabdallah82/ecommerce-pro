# Arabic addresses while the Arabic store is off (December 2026)

## The bug

With the Arabic store switched off, an Arabic address (`/ar`, `/ar/shop`, `/ar/product/...`) was meant to send the
visitor to the English page. Instead it answered **500** after about 20 internal redirects.

How: `proxy.ts` serves an Arabic address by rewriting it to the English one with an "Arabic" marker
(`x-lang-path: ar`). `app/layout.tsx` then saw Arabic was off and called `redirect()`. On Cloudflare (OpenNext), a
rewrite is fetched internally and that fetch follows redirects, still carrying the marker. So the same request came
back, redirected again, and so on until the fetch gave up ("Too many redirects"). A redirect from the page can never
reach the browser there.

Who would hit it: anyone following an old `/ar` link, a search result or a shared address, whenever Arabic is off.

## The fix

The decision moved in front of the rewrite, into `proxy.ts`:

- The proxy's settings copy in the media bucket (`lib/edge-config.ts`, read without waking the database) now carries
  `arabic`, the published theme's Arabic switch (`lib/edge-db.ts` `loadEdgeConfigRows`). A copy saved before this
  change has no such field and counts as none, so it is rebuilt rather than trusted.
- Publishing the theme clears that copy (`app/api/admin/theme/publish/route.ts`, `clearEdgeCopies('all')`), so
  switching Arabic on or off takes effect at once. Restoring a theme version only writes the draft, so it does not.
- An Arabic address with Arabic known to be **off** gets a 307 to the same English address, query string kept
  (`arabicAddressGoesToEnglish` in `lib/lang-path.ts`). The owner's theme preview (`lang_preview` cookie) still shows
  Arabic.
- Without the copy, the switch is read from the database for Arabic addresses only. When nothing can tell (no Neon
  database: local development and CI), there is no redirect: the page renders, in English if Arabic is off.
- The layout no longer redirects at all. If the copy and the database ever disagree for a moment, the page simply
  shows in English: no loop, no error.

## Checked (local, built Worker under `wrangler dev`)

| Situation | Before | After |
| --- | --- | --- |
| Arabic on | Arabic page | Arabic page (`lang="ar" dir="rtl"`), 200 |
| Arabic off, copy available (as in production) | 500 | 307 to the English page; `/ar/shop?q=kit` → `/shop?q=kit` |
| Arabic off, owner's preview | 500 | Arabic page, 200 |
| Arabic off, nothing can tell (local, CI) | 500 | English page, 200, no redirect |
| Copy says on, database says off | 500 (the loop) | English page, 200, 0 loops, 0 errors |

The production branch was exercised by placing a settings copy in the local media bucket (wrangler's local R2), which
the real Worker then read. The copy being rebuilt from Neon and cleared on publish is covered by unit tests: the
local database is not Neon.

`npm test` 1694/1694, browser e2e 69/69 on a fresh database, and the accessibility check now includes `/ar`,
`/ar/shop` and `/ar/product/...` again (all pass).

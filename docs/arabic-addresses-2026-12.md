# Arabic store addresses: /ar/... (December 2026)

Part 3 of the Google Ads / SEO review. Before this, Arabic was chosen by a cookie at the same address as English, so
search engines (which send no cookies) only ever saw, and indexed, the English store.

## What a visitor sees

- `/ar`, `/ar/shop`, `/ar/product/<slug>`, `/ar/collections/<slug>`, `/ar/blog/...`, `/ar/<page>`: the same pages,
  in Arabic (right to left). Any store page works under `/ar`.
- The header's language switch now changes the address too: "العربية" opens the page's `/ar` address, "English" the
  plain one. In the owner's preview (Arabic not switched on yet), it only reloads, as before.
- Opening an `/ar` address also remembers Arabic in the language cookie, so links from there (which point to the
  plain addresses) stay in Arabic, as they did before.
- While the Arabic store is off (Theme settings > Languages), an `/ar` address sends the visitor to the English one
  (307), so nothing is indexed twice.
- The admin, the API, Next's own files and plain files (`/ar/admin`, `/ar/api/...`, `/ar/sitemap.xml`) have no Arabic
  address: 404.

## What search engines see (only while the Arabic store is on)

- Every store page names itself as canonical in its own language and lists both versions:
  `<link rel="alternate" hreflang="en|ar|x-default">`. English is `x-default`.
- Cart, checkout, account, order, tracking and similar private pages get no language pair.
- `/sitemap.xml` lists every page twice, English and Arabic, each with the same three alternates.
- `robots.txt` also keeps `/ar/account/` and `/ar/review/` out, like their English versions.

## How it works

- `lib/lang-path.ts`: which addresses are Arabic (`arabicInnerPath`), `localePath`, `storePath`, `langAlternates`.
- `proxy.ts`: an `/ar` address is rewritten to its page with the `x-lang-path: ar` header. Next runs the proxy again on
  the rewritten request, so a header already set to `ar` is kept (anything else is dropped). A visitor who sends it
  themselves only gets the Arabic page, as with the cookie.
- `lib/i18n.ts` `resolveLang`: an Arabic address is Arabic whatever the cookie says, once Arabic is on (or in preview).
- `app/layout.tsx`: the redirect while Arabic is off, and the default canonical/hreflang links. The home, shop,
  collections and product pages set their own through `lib/lang-alternates.ts` `storeAlternates`.
- Client components read the page path through `components/use-store-pathname.ts`, which drops the `/ar`: the server
  renders `/ar/shop` as `/shop`, and reading the browser's address would make the two disagree.

Checked in a browser against local next dev with Arabic on: `/ar/shop`, `/ar` and an `/ar/product/...` page are in Arabic
with the right canonical and alternates; the switch moves between the two addresses; a fresh English visitor gets English
with the same alternates; no hydration errors. With Arabic off, `/ar/shop` gives 307 to `/shop`.

## Notes

- Product names and descriptions show in Arabic only where the owner typed an Arabic version; otherwise they stay in English
  on the Arabic page (the store's own texts are translated by the dictionary).
- Links inside an Arabic page still point to the plain addresses (the cookie keeps them in Arabic). Search engines find the
  Arabic addresses through the sitemap and the hreflang links.
- After launch: submit `/sitemap.xml` in Search Console; Arabic pages appear there once Google has crawled them.

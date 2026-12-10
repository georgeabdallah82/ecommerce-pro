# Accessibility round (December 2026)

Branch `claude/accessibility`, from `main` after #687. No redesign: the fixes are invisible, except one shade of grey
and one bar that moved up out of the way.

## How it was measured

- **axe-core 4.10** (WCAG 2.0, 2.1 and 2.2 at levels A and AA), in Chromium, on the built Worker (`wrangler dev`) and
  PostgreSQL: 21 storefront pages (Arabic, checkout and the 404 page included) and 74 admin pages, each at desktop
  (1280 px) and phone (390 px) size. Admin pages were checked signed in as the owner.
- **Keyboard**: each pop-up was opened from the keyboard. The checks: focus moves into it, Tab stays inside, Escape
  closes it, focus returns to its button. Plus the skip link and visible focus rings.
- The linter (Oxlint's jsx-a11y rules) was used as a list of places to look, not as the measure: most of its warnings
  turned out not to affect shoppers (below).

## Found and fixed

| Area | Problem | Fix |
| --- | --- | --- |
| Storefront, phone menu | Tab wandered into the page behind; closing left focus at the top of the page | Shared `useDialogFocus` hook |
| Storefront, cart drawer | Focus never moved into the drawer, Tab escaped, focus was lost on close; not marked modal | Same hook; `aria-modal="true"` |
| Storefront, filter sheet (phones) | Same as the cart drawer | Same hook |
| Storefront, review stars | Five separate Tab stops; no arrow keys | One radio group: one Tab stop, arrow keys (reading direction aware, so Left moves forward in Arabic), Home/End |
| Storefront, cart and shop counts | Grey `#6b7280` on the beige page: 4.47:1, below 4.5:1 | `#646b78` (4.96:1) |
| Admin, phones | The theme/navigation "Draft changes / Publish" bar covered the bottom tab bar (Home, Orders, Products, Customers, More) | Bar sits above the tab bar up to 900 px wide, like the new-order save bar |
| Admin, 31 tables | Tables that scroll sideways (most on phones) could not be reached by keyboard | Each table area is focusable and named (`role="region"`, `tabIndex={0}`, `aria-label`) |
| Admin, media library | Grid/list view buttons had no name | `aria-label` and `aria-pressed` |
| Admin, draft orders and reports | Status filter and "Compare" dropdown had no name | `aria-label` |
| Admin, returns | The "receive return" dialog's close button had no name | `aria-label="Close"` |
| Admin, push campaigns | Title, Message and Link labels were not linked to their fields | `htmlFor` / `id` |
| Admin, 7 tables | Empty header on the actions column | Hidden "Actions" header text |

Results, before → after:

| Check | Before | After |
| --- | --- | --- |
| axe, storefront (21 pages × 2 sizes) | 3 | 0 |
| axe, admin (74 pages × 2 sizes, starter store) | 10 | 0 |
| axe, admin on phones after the e2e run (store full of test data) | 1 (the covered tab bar) | 0 |
| Keyboard checks (storefront pop-ups, skip link, focus rings) | 8 failing | 23 of 23 pass |

Admin dialogs (add customer, gift card, discount, staff, segment) already handled focus correctly: no change.

## Checked, not a problem

- About 80 storefront warnings are clicks on whole page sections that only do something in the theme editor's
  preview (selecting a section). Shoppers get no handler; the editor's section list is the keyboard route.
- `role="status" / "region" / "group" / "search" / "dialog"` on plain elements is correct ARIA; the linter only
  prefers newer HTML tags, which would change styling. That rule (`prefer-tag-over-role`) is now off.
- Labels wrapping custom inputs (`CountrySelect`, `NumInput`) and checkboxes inside their labels work; the linter
  cannot see inside the components. `autocomplete="given-name"` / `"family-name"` are valid values.
- Product-card links show their focus ring on the card (`:has(.mkCardLink:focus-visible)`); the search box on its bar.
- `autoFocus` is only used inside pop-ups the shopper just opened, where moving focus is expected.

## Kept from regressing

- `scripts/e2e/accessibility.mjs` runs in the PostgreSQL staging check (every pull request, and before every deploy
  on `main`): axe on storefront and admin pages at both sizes, and the keyboard checks for the four pop-ups and the
  skip link. Any violation fails the check. `axe-core` is installed in that CI step only, like Playwright.
- `tests/accessibility-wiring.test.ts` pins the fixes above in the unit tests.
- Oxlint: `prefer-tag-over-role` off; `no-noninteractive-tabindex` allows `region` and `tabpanel`. Lint warnings went
  from 829 to 613; the remaining accessibility warnings are the theme-preview section clicks and the false
  positives above.

## Found on the way (not fixed here)

- **Arabic addresses while the Arabic store is off**: `/ar/...` should redirect to the English page, but the internal
  rewrite follows that redirect with the Arabic marker still set, loops about 20 times and answers 500. Only when
  Arabic is switched off. CI's starter store has Arabic off, so the CI accessibility list leaves `/ar` pages out until
  this is fixed.
- **Product videos have no captions** (`<video>` without a captions track): captions depend on files the owner uploads.

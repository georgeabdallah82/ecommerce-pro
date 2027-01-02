# Admin enterprise redesign: "Yalla Haul brand" (January 2027)

Branch: `claude/admin-enterprise-redesign` (not main; nothing here reaches the live admin until it is merged).
Scope: presentation only. No API route, Prisma model, migration, permission, business rule or calculation changed.

## What the admin is (findings)

- **Size**: 124 admin pages in 63 folders under `app/admin`, 165 admin API routes under `app/api/admin`, 120 admin
  components. Areas, sections and pages are one map, `lib/admin-areas.ts` (9 areas: Home, Sell, Stock, Money,
  Customers, Marketing, Website, Insights, Settings); the nav, browser tab titles, search and "Recent" all read it.
- **Permissions**: 42 permissions (`lib/permissions.ts`), built-in roles (Super admin, Admin, …) plus custom staff
  roles; a page or area is shown only when the person has its permission. The layout (`app/admin/layout.tsx`) checks
  the session (2-step login required for staff, revoked and ended sessions refused) before anything renders.
- **Shared behaviour already there**: Ctrl K command search (pages, actions, saved views), pinned pages (on the
  account), recent pages, notifications bell with device alerts, saved views of list pages, bulk actions, record
  timelines, confirm and re-authentication dialogs, toasts, phone cards for wide tables, a per-person Appearance
  setting (light / dark / system and a glass level), the store's Primary colour as the admin accent.
- **Styling**: four global admin layers (`admin-overhaul.css`, `admin-glass.css`, `admin-midnight.css`,
  `admin-motion.css`), a shared component module (`components/admin-ui.module.css`, used by 160 components) and 69
  per-feature CSS modules. About 2,700 uses of `--admin-*` tokens against 271 hard-coded colours, so a token layer
  restyles most of the admin at once.

## What was wrong (audit, before)

1. Red did every job: primary buttons, the current area, badges, warnings, the current nav item. Urgency stopped
   meaning anything.
2. Cards in cards: figures, toolbars, tables and empty sections each in a bordered, rounded, shadowed box.
3. Two rows of navigation (areas across the top, the area's pages in a sidebar), with the area's name repeated as a
   big title in the sidebar.
4. The orders table was cramped: the payment chip wrapped onto four lines and a "Call first" warning overlapped the
   total.
5. Inconsistent status pills (round, square, outlined, filled) from page to page.
6. Labels above titles ("INVENTORY", "FINANCE", "STORE CONFIGURATION", dialog eyebrows in capitals).
7. Area overview pages as grids of icon tiles; Settings as a column of large card buttons.
8. Cool blue-grey dark theme (Midnight Pro) with no tie to the store's brand.

## The direction

Chosen on the direction page after a first hand of three (souk slate board, Beirut enamel signs, the usual dark SaaS):
the owner asked for "something that looks professional while taking into consideration brand assets", and picked
**Yalla Haul brand**: the store's own ink, stone and paper, DM Sans (the brand guide) with Bricolage Grotesque for
page titles only (as on the store), Yalla red kept for the one main action and for alerts, and the logo's orange
speed-lines mark as the single signature: beside the page you are on. Kept from the roll: numbers in strict tabular
columns, finished and archived rows in grey, thin rules instead of boxes.

## Design system (app/admin/admin-brand.css)

| Token | Dark | Light | Job |
|---|---|---|---|
| `--admin-bg` | `#161513` | `#f6f4f0` | page |
| `--admin-surface` | `#1b1a18` | `#fbfaf8` | panels |
| `--admin-sidebar-bg` | `#100f0e` | `#ece8e1` | the rail |
| `--admin-ink` / `-soft` | `#f3f1ec` / `#d6d2ca` | `#121212` / `#2f2c28` | text |
| `--admin-muted` | `#a7a29a` | `#5f5a54` | secondary text (≥ 4.5:1) |
| `--admin-border` / `-soft` | paper 14% / 8% | `#d9d3ca` / `#e6e1d9` | rules |
| `--admin-field` | `#121110` | `#ffffff` | inputs |
| `--admin-accent` | store Primary (red) | store Primary (red) | the main action, alerts |
| `--admin-signal` | `#ff7a1a` | `#ff7a1a` | speed-lines mark, keyboard focus |
| success / warning / danger / info | soft tints with readable text in both themes | | statuses |

- Type: `--admin-font-sans` DM Sans for everything; `--admin-font-title` Bricolage Grotesque for the page's `h1`;
  tabular figures in tables. Sentence-case table headers, no small-capitals labels.
- Shape: 6–8 px corners (`--admin-radius-*`), status pills 5 px, no shadows on panels (hairlines instead), no lift
  on hover (colour is the feedback).
- Focus: 2 px orange outline on links and buttons, a 2 px ink line on fields.
- Theme colours from Theme settings (`lib/admin-accent.ts`) still set the accent; the brand tokens are written with
  `:root` selectors so they outrank that file's page and surface colours.

## Phase log

### Phase 1–3: discovery, audit, design system
This document, the direction page, `app/admin/admin-brand.css`, and the dialog eyebrow label no longer drawn
(`components/admin-form-dialog.tsx` keeps the prop for its callers).

### Phase 4: the shared shell (components/admin-nav.tsx, admin-nav.module.css)
- One full-height rail: the store logo (its square icon when collapsed), "Search or jump to… Ctrl K", pinned pages,
  then every area the person may open; the current area open with its sections under it, the current page marked with
  the speed lines. Collapsed, the rail is 64 px of area icons.
- The top bar is in the page column: breadcrumbs (area › page), the notifications bell and the account menu.
- Phones and small tablets keep the bottom tab bar and the area drawer; the top bar there shows the logo and a search
  button.
- Kept as they were: permissions (areas and pages come from `visibleAreas`), pins (saved on the account), saved views,
  recent pages, the command search and its actions, the bell and device alerts, tab titles (`data-admin-title`), the
  theme switch in the account menu, sign-out, phone table cards.

### Next
Orders (list and detail), products and inventory, purchasing and receiving, dashboard and money, then customers,
marketing, website and settings, each verified and committed on this branch.

## Phase 5a: Orders (list and detail)

- Four counts are one strip with hairline dividers; the open view is marked with the orange signal underline.
- Waiting counts on the view tabs use the brand signal with ink text instead of alarm red.
- Wide-screen rows: payment reads as coloured words (no wrapped block), the "Next:" hint moves to the button itself,
  the next step is one ink button per row, WhatsApp and More become icon buttons (their names stay for screen readers).
  Rows went from about 115px to about 62px tall. Phone and tablet cards are unchanged.
- Order detail: the risk warning is a calm strip with a danger edge instead of a red box.
- Rail search hides the Ctrl K hint below 1100px (it wrapped on tablets).
- Verified: confirm flow from the list (dialog, PATCH 200, status CONFIRMED in the local database), More menu items,
  bulk bar, axe on the orders pages in dark and light at desktop and phone size, tsc, unit tests, lint unchanged.

## Phase 5b: Products, product editor and inventory

- Design-system fix: the global rules in `app/admin/admin-brand.css` named module classes (`.table`, `.btn`, `.statusPill`…),
  which the build renames (`m5kkLW_btn`), so they never matched. They now use elements (`table thead th`) or
  `[class*="_name"]`. Effect across the admin: sentence-case table headings, flat buttons and cards, square-ish pills.
  Printed documents shown on screen (receipts, invoices) are excluded so they keep their paper styling
  (the POS setup receipt preview failed contrast in dark mode before the exclusion).
- Focus on fields is one ink line everywhere (the red accent glow is gone); boxed fields (money, search) draw it on the box.
- Products list: counts as one divided strip, 56px rows with a 36px photo, status as a small square pill, channels as
  words, the row's Edit link quiet until the row is pointed at (always visible on touch screens and on keyboard focus).
  Phones: the header starts at the left and the search row no longer stretches to 320px tall (both were existing bugs).
- Phone tables everywhere: the label above each value is sentence case like the table headings. Inventory on phones:
  search and the stock filter share one row.
- Inventory: divided counts strip with the signal underline on the active filter, denser rows, status as coloured
  words with their icon, drawer tab in ink and without the "INVENTORY" label.
- Product editor: open tab marked with the signal orange, status pill sized to its word, flat cards.
- Verified on the local database: inventory stepper +1/−1 (10 → 11 → 10, API 200), row opens the stock drawer,
  product edit saved (PATCH 200), kept after reload, then restored; bulk bar on selecting a product.

## Phase 5c: Purchasing and receiving (and labels across the admin)

- Purchase orders: status in words ("Partially received", not "PARTIALLY RECEIVED"), small square pills, sentence-case
  item headings, ink receiving bar, "1 item" (was "1 items"). The receive-now field is named after its product for
  screen readers (it had no name).
- New purchase order: Currency and VAT fields sit under their labels (they sat beside them).
- Suppliers: left-aligned like every other page (it was centred in a narrower column), counts as a divided strip,
  the search box draws one focus line.
- Compact fields in table rows (17 screens) get the standard 1px field line instead of the browser's sunken border.
- Labels above page titles, across 40 screens: the ones that only repeated the area ("FINANCE", "INVENTORY",
  "MARKETING"… 28 of them) are gone, because the breadcrumb already says it; the ones that name the kind of record
  ("Quote", "Credit note", "Supplier statement", "Draft order"… 14) stay, in sentence case. The small-label style
  no longer forces capitals.
- Verified on the local database: created a purchase order (201), Draft → Ordered → received 3 (Received, a stock
  receipt of 3 into Main warehouse recorded); supplier note saved, kept after reload, restored.

## Phase 5d: Home, area overviews, money pages and reports

- Home: date and "Needs your attention" in sentence case; each count is bold ink with the signal edge instead of a
  tinted chip; the four figures are one divided strip with plain icons; the change against last week is coloured
  words, not a highlighted block; the revenue line uses the chart colour (signal orange in dark), like the sparklines.
- Area overviews (the one template behind all nine areas): the "Overview" label is gone (the breadcrumb says it);
  section titles read as headings; "Needs your attention" is a plain panel of rows with ink counts (it was a dark
  gradient panel with red chips); key figures are one divided strip without the coloured side bars; page cards are
  quiet with plain icons.
- Money pages sharing one stylesheet (books, supplier bills, customer accounts, payroll, budgets and about 20 more):
  figures as one divided strip; ledger row names sit on the row instead of a lighter column.
- Analytics & reports: the open report tab is ink instead of a red pill and is announced as pressed; flat figure
  cards with plain icons; the "ANALYTICS" label is gone.
- Verified: Home range switch to 30 days, report tab switching (pressed state moves), a Money to-do opens Customer
  accounts, the Books journal tab lists entries.

## Phase 5e: Customers, marketing, website and settings

- 24 more area labels above page titles removed (they used a second label style): "ONLINE STORE", "SETTINGS",
  "MARKETING", "GROWTH", "OWNER"… and "Store configuration" on Settings; "Zone details" (a section of the shipping
  zone dialog) stays, in sentence case.
- Design system: row delete buttons are quiet until pointed at or focused (a list was a column of red); initials
  badges are neutral; the shared catalogue figure rows (discounts and three more) are a divided strip with the signal
  underline on the chosen filter; shared search boxes no longer draw a second box inside.
- Customers: counts as a divided strip. Customer profile: figures as a strip; timeline day headings in sentence case.
- Users & roles: counts as a strip, with staff lacking 2-step marked by an amber edge instead of a filled tile;
  neutral initials and owner pill; one search box.
- Settings: the open section is marked by an ink tint and the signal edge (it was a red block); "All changes saved"
  is green (it used the accent red); section and card heads lost the accent tile, bar and gradient.
- Verified on the local database: customer search; discount disabled (through its confirmation) and enabled again;
  a setting saved (badge shows saved), kept after reload, restored to its original empty value; staff search.

## Phase 6: Finish review, verdict and design documentation

Checked against the direction contract in `.impeccable/surfaces/app-admin-layout-tsx.md` and the Impeccable detector.

- Detector on the 91 changed files: one finding (a coloured side bar on a rounded box, on the order risk warning),
  fixed; the same pattern on the Settings open section (drawn with a shadow) also replaced. Re-scan: no findings.
- Contract drift fixed: orange had spread to "needs attention" counts; it now only marks a place or a choice (current
  page, chosen tab or figure, keyboard focus, today's chart line). "Finished rows in grey" was in the contract but not
  built; finished orders (delivered, cancelled, refunded) now recede to stone on the Orders list.
- Remaining capitals: one design-system rule turns off forced capitals in the admin's main area (printed documents
  excluded); "Saved views" and the phone Settings "Section" label were the visible ones.
- Search boxes drawn around an input now have one box and one focus line everywhere (the collections search also got
  its missing accessible name).
- Known deviation from the contract, kept on purpose: the page's main red action stays in the page header rather than
  moving into the top bar, so it sits beside the title it acts on.

Verdict: the admin reads as one product built from the brand (ink, stone and paper; one red action; orange for where
you are), with the old red-everywhere look gone from every module reviewed. `DESIGN.md` (root) and
`.impeccable/design.json` now document the system; the sidecar is stamped to `DESIGN.md`.

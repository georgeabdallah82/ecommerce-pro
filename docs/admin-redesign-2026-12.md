# Admin redesign (December 2026)

The admin had grown to 69 pages in one long sidebar. It is being reorganised and restyled in phases; each phase is
released on its own.

## Phase 1: areas across the top, one area in the sidebar

The top bar holds the store's logo, the **areas**, search and the account menu. Click an area and the sidebar shows
only that area's pages, grouped under small headings. The page you are on is lit in the sidebar and its area in the
top bar.

| Area | Sections and pages |
|---|---|
| **Home** | Dashboard · Team: Team notices, Team chat, Staff time, Approvals · You: My profile, My payslips, Appearance |
| **Sell** | Orders: Orders, Drivers, Returns, Draft orders, Order edits · In the shop: POS |
| **Stock** | Catalog: Products, Collections, Change prices, Custom fields · Inventory: Inventory, What to reorder, Stock count, Stock takes, Batches & expiry, Transfers, Barcode stickers · Buying: Suppliers, Purchase orders, Operations |
| **Money** | Money in: Customer accounts · Money out: Supplier bills, Payroll · Books: Books, Bank reconciliation, Budgets, Fixed assets, Stock value |
| **Customers** | People: Customers, Segments, Price lists, Wholesale inquiries, Gift cards · Conversations: Live chat, Reviews, Questions |
| **Marketing** | Offers: Discounts, Quantity deals, Bundles, Occasions · Reach: Email subscribers, Push campaigns, Win back · Loyalty: Influencers, Rewards, Invite a friend |
| **Website** | Online store: Overview, Theme editor, Navigation · Content: Pages, Blog, Policies, Files, URL redirects · Help: AI assistant |
| **Insights** | Analytics & reports, Live visitors, Searches |
| **Settings** | Store: Settings, Shipping, Tax · Team & safety: Users & roles, Activity log, Health |

Nothing was hidden behind "More" any more: every page is one click from its area.

- **Only what you may open.** Each page keeps its permission; an area with nothing you may open isn't shown.
- **In the order of your job.** Owner and admins: Home, Sell, Stock, Money, Customers, Marketing, Website, Insights,
  Settings. A manager has Money after Insights; support starts with Sell and Customers; an editor with Website. A
  custom role uses the owner's order.
- **Badges** travel with the area: the orders waiting to ship show on Sell as well as on Orders.
- **Every width.** On narrower screens the area icons go first, then the order alerts text (the bell stays) and the
  search box shrinks to its icon (Ctrl K still opens it), so all nine areas always fit without scrolling.
- **Phones:** the bottom bar is unchanged; **More** opens a drawer with the nine areas as buttons and the chosen
  area's pages below them.
- The sidebar still folds to an icon rail (the corner then shows the store's square icon), and pinned pages stay at
  the top of every area's sidebar.

How it's built: `lib/admin-areas.ts` is the one map of areas, sections and pages (with search keywords), used by
`app/admin/layout.tsx` and `components/admin-nav.tsx` for the top bar, the sidebar, the browser tab title, search and
"Recent". `tests/admin-areas.test.ts` checks that every admin page has exactly one place and every link is a real page.

## Phase 2: bold & premium look

- **Dark sidebar** in light and dark mode alike: deep graphite with a faint glow of the brand colour at the top. The
  logo's corner of the top bar is part of it, so logo and sidebar read as one dark column. The page you are on is
  filled with the brand colour and softly glows; the area's name sits large at the top.
- **Phone drawer** wears the same dark look.
- **Bigger headings and figures:** page titles 38px and heavier; the money figures on finance pages (You owe, Overdue,
  ...) 27px and heavier.
- **Page transitions:** each page fades in when you move to it. Off when the device asks for reduced motion, or when
  Appearance > animations is off. (It first slid in; the movement, and the animation staying applied, left dialogs
  under the top bar and sidebar. Fixed in phase 3: a fade that leaves nothing applied once it has played.)
- The sidebar and its corner narrow together on smaller screens (220px under 1360px, 200px under 1000px) so the
  areas in the top bar always fit.

Contrast was checked with the full accessibility test (every admin page, light, desktop and phone).

## Phase 3: a home page for each area

Each area's tab now opens its **Overview** (`/admin/hub/<area>`; Home still opens the Dashboard), also the first
entry in the area's sidebar:

- **Needs your attention:** a dark panel listing what is waiting, each with its count and a link, for example
  "3 transfer receipts to check", "2 supplier bills are due within 7 days", "5 products are low: see what to reorder",
  "1 draft payroll to pay". Nothing waiting: "All caught up".
- **At a glance:** the area's key figures as large numbers, each a link to its page; late or low ones are marked
  (amber or red bar and colour).
- **Everything in the area:** every page as a card, under the sidebar's headings.

| Area | Figures and to-dos |
|---|---|
| Sell | Sales today, to confirm, to prepare, out for delivery, open returns |
| Stock | Low on stock, sold out, batches expiring in 30 days, purchase orders on the way; drafts to order, orders to receive |
| Money | Customers owe you, overdue from customers, you owe suppliers, due in the next 7 days; receipts to check, late customers, bills due, draft payrolls |
| Customers | Customers, new this month, reviews to approve; wholesale inquiries, questions to answer |
| Marketing | Discounts running, ending this week |
| Website | Pages and blog posts live; drafts not published |
| Insights | Sales this month, visitors now and today |
| Settings | Staff accounts, changes in the last day |

Each figure is behind the permission of the page it links to; one that can't be read is left out rather than
breaking the page. An area you have nothing in reads "not found". Code: `lib/admin-hubs.ts`,
`app/admin/hub/[area]/page.tsx`, `components/admin-hub.module.css`.

## Phase 4: pinned and recent pages, and search that does things

- **Pinned pages follow your account.** Pin a page with the star beside it in the sidebar; it stays at the top of
  every area's sidebar, on every device you sign in on (saved per person, `app/api/admin/nav-pins`). Pins made before
  this were kept in one browser only and start empty.
- **Recent:** Home's sidebar lists the last pages you opened, from any area (this browser).
- **Search (Ctrl K or the search icon)** finds pages *and actions*. Every word you type must match the page's name,
  its area or its keywords ("vat" finds Books and Tax, "rent" finds Supplier bills); names come before keyword
  matches. Actions: Create an order, Add a product, New draft order, New purchase order, Move stock between locations,
  New invoice, New supplier bill, Record a supplier payment, Record a staff advance, each shown only to those allowed.
  An action opens its page with the form already open.
- Empty, the search shows your pinned pages, recent pages and quick actions. Up and down move through the results;
  Enter opens one.

Code: `ADMIN_ACTIONS` and the pins in `lib/admin-areas.ts`, `lib/admin-open.ts` (a page opening a form from the
search), `components/admin-nav.tsx`.

## Premium pass (December 2026)

The bold look was toned into a calmer, more premium one, closer to mature ERP systems:

- **Neutral base.** Cool near-white page (`--admin-bg #f4f5f7`), crisp 1px borders, slate ink and greys; the soft
  background light is a faint cool tint instead of a brand-red wash.
- **Brand colour where it means something.** The store's colour is kept for the main action on each page, the
  "you are here" markers (a 2px line under the current area tab, a bar at the edge of the current sidebar row) and
  counts. Selected list views (All, Active, To confirm...) are ink pills, not red; secondary buttons (View store,
  More tools) are white. Red no longer competes with "overdue" in the money pages.
- **Calmer type.** Page titles 30px at weight 720 (were 38px at 850); buttons 13px at 650; status pills 11.5px at 600;
  every number uses even-width digits so columns line up.
- **Cleaner tables.** A light header row in small caps, 13px cells, a quiet hover, no line under the last row; text
  links carry a soft underline that darkens on hover.
- **Flatter surfaces.** Cards 14px radius with a hairline shadow; buttons no longer jump on hover; the dark sidebar,
  logo corner and overview panels are plain graphite without the red glow.
- Dark mode follows: the new greys are mixed from the theme's own colours.

## Midnight Pro (December 2026)

Picked by the owner from the design canvas (Round 2, D). Two themes of one design, switched by the Light / Dark /
System control in the top bar and in Admin > Appearance (each staff member's choice is kept on their account):

- **Dark (the default):** deep midnight page (`#0a0e15`), slightly lifted panels (`#111723`) with hairline borders, a
  midnight sidebar and logo corner, light text; the brand red for the main action and the current page's icon; soft
  green, amber and red status colours tuned for a dark background.
- **Light:** the same structure on a cool near-white page with white panels, a white sidebar with a hairline edge and
  ink text; the current page is a soft grey row with its icon in the brand red.
- **Type:** DM Sans, the brand's font. Page titles 28px; 8px button radius; 12px cards.
- New staff (and anyone who never picked a theme) open in dark; anyone who chose light keeps it. The shop till keeps its
  own light default.

Code: `app/admin/admin-midnight.css` (the two themes' tokens), `components/admin-nav.module.css` (sidebar, logo corner
and phone drawer follow the theme), `lib/admin-appearance.ts` and `app/layout.tsx` (dark default for the admin only).

## Home charts

- **Sales today** and **Orders today** carry a 14-day trend line (decorative; the number beside it is the fact).
- A new Home block, **Revenue, last 14 days**, draws daily sales as a line with the 14 days before as a dashed line, the total, and the change. It shows only to people with money access and can be hidden or moved under Customize Home.
- The dashboard data now covers 28 days so both periods come from one query.
- Fixes found on the way: the area under chart lines faded in to fully solid (it now stays at 12%), and in dark mode the coupon table headers and the danger text buttons (for example "Write off" on expiry) were unreadable.

## Interactive revenue chart (26 December 2026)

- Home > Revenue by day switches between 7, 14, 30 and 90 days (`?range=`), each against the same number of days
  before. Daily totals are added up in the database in the store's timezone (`getDailyRevenue`, cached a minute).
- Every day is a column: hovering or tabbing to it shows a card (sales, orders not counting cancelled, the day before
  it in the earlier period). For people who can see orders it opens Orders for that day (`/admin/orders?day=`).
- Orders accepts `day=YYYY-MM-DD` (store timezone), shows "Placed on ..." with an "Every day" button, and keeps the
  day in saved views.
- CI's accessibility check now runs every admin page in both themes (`ADMIN_THEMES=dark,light`).

## Main screens (26 December 2026)

Built from the approved prototypes (design canvas, page "Main screens"). Every action, menu and shortcut each screen
had is still there; only the layout changed.

- **Orders:** four summary cards that open their view (to confirm with the oldest wait, to prepare with how many
  are from before today, out for delivery with the cash to collect, delivered today against the same weekday last
  week: `lib/order-summary.ts`). Views and search share one row on wide screens. From 1280px wide the orders are
  rows under column headings (CSS subgrid, so headings and rows share one set of columns); narrower, they stay cards.
- **Order detail:** one header row (back, number, status and payment, then Print and More), progress as a row of
  bars, customer and delivery in the side column, and the timeline under the items.
- **Product editor:** title and status on one line, section tabs with an accent underline, price and margin in the
  side summary, and a wider side column on large screens.

## More screens and new features (26 December 2026)

Built from the approved prototypes (design canvas, page "More screens"); every action each screen had is kept.

- **Products:** summary cards (active, running low, sold out, missing a photo: `lib/product-summary.ts`), views,
  search and Filters on one row, a stock level bar with words ("6 left · reorder at 10"), margin, and an Edit button.
- **Customers:** summary cards (new this month against last month, bought again, owe money: `lib/customers-list.ts`),
  status tabs with search and tag filter on one row, last order and "Owes …" on each row (one helper feeds the first
  page and every reload), WhatsApp beside Open.
- **Customer profile:** one header (name, status, tags, Email, WhatsApp, Call, Delete, New order); orders, reviews and
  timeline on the left; contact as rows with Edit (saved with the bar above), account, wallet, coins, tags and
  segments, addresses on the right.
- **Inventory:** summary cards, location tabs, search and status on one row, a level bar against the reorder point,
  and − / + that change the count by one straight away (kept in the stock history; a row still opens the full panel).
- **Order detail:** a new order's next step on one row (Ask on WhatsApp, "They said", Confirm).
- **Website status > Slowest pages:** the Worker times every admin page a person opens until its last byte, with the
  time the database was busy (overlapping queries counted once), per page and day (`lib/page-timing.ts`,
  `ops/page-timing.json`); the card lists the five slowest over 7 days (pages seen at least 3 times).
- **Home > Staff activity:** each person's confirmed, preparing, delivered and notes for today or yesterday, with their
  latest actions and a link to their activity log (`lib/staff-activity.ts`; needs activity log access).
- Search fields drawn inside their own box (`data-bare`) are left out of the dark theme's input colour.

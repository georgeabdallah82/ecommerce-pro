# Yalla Haul

The code behind the Yalla Haul online store: the shop customers use, the admin the team runs it from, the
shop till (POS), and the delivery drivers' page. One Next.js app serves all of them from one database. The
team's Android app lives in [`android-admin/`](android-admin/README.md) and uses the same backend.

| Address | What it is |
| --- | --- |
| `yallahaul.com` | The store |
| `admin.yallahaul.com` | The admin (`/admin`), when `ADMIN_HOST` is set |
| `pos.yallahaul.com` | The shop till (`/pos`), when `POS_HOST` is set |

## What it does

**Store** (English and Arabic, with right-to-left layout in Arabic)
- Home page built from sections the team arranges in the theme editor; shop, collections, search with
  suggestions, product pages with options and live stock.
- Cart kept in the browser and checked against the server: prices, stock (including options that share one
  stock count), and an estimate of free delivery that matches what checkout will charge.
- Checkout with cash on delivery, card (Areeba), bank transfer and wallet; discount codes, gift cards, loyalty
  coins, quantity deals, bundles, flash sales and free gifts. Prices, stock, delivery and tax are always
  worked out again on the server.
- Customer accounts, order history and tracking, wishlist, reviews and product questions, back-in-stock
  alerts, web push notifications, newsletter, blog and custom pages, and a WhatsApp button.
- An optional AI shopping assistant (Anthropic or Cloudflare Workers AI) in a chat window, which the team
  can join to answer shoppers live.

**Admin**
- Orders, returns, draft orders and invoices; products, collections, bundles, inventory, purchase orders,
  transfers and suppliers; customers and segments.
- Discounts, gift cards, marketing tools, push campaigns, reviews and questions.
- Theme editor and menu editor (save a draft, then publish), pages, blog and media.
- Shipping zones, tax, payments and store settings; reports and profit; staff, roles and permissions; activity
  log, team chat, live chat with shoppers, live visitors and website status.

**Till (POS)**: registers and shifts, cash drawer counts, USD and LBP with the exchange rate locked per sale,
receipts, returns and exchanges, manager approvals, and customers on account.

**Drivers**: each driver gets a private link (`/driver/<token>`) listing their deliveries and the cash to
collect.

## How it is built

- **App**: Next.js 16 (App Router) and React, written in TypeScript. This Next.js version differs from older
  ones; see [AGENTS.md](AGENTS.md) before changing framework code.
- **Hosting**: Cloudflare Workers through OpenNext (`@opennextjs/cloudflare`), with R2 for uploaded media,
  a Durable Object for live chat, and Cron Triggers for scheduled jobs (`wrangler.jsonc`, `worker.ts`).
- **Database**: PostgreSQL on Neon, through Prisma (`prisma/schema.prisma`, migrations in
  `prisma/migrations`). The Worker connects with Prisma's Neon driver adapter using `NEON_DATABASE_URL`.
- **Email** through Resend, **WhatsApp** messages and **Meta/Google** conversion events through their APIs,
  **push** through Web Push (store) and Firebase Cloud Messaging (Android app).

## Folders

| Folder | What is in it |
| --- | --- |
| `app/` | Pages and API routes: the store, `admin/`, `pos/`, `driver/`, `api/` |
| `components/` | React components for the store, admin and till |
| `lib/` | Server and shared code: pricing, checkout, payments, inventory, auth, theme, messages |
| `prisma/` | Database schema, migrations and the seed script |
| `tests/` | Unit tests (`*.test.ts`) and database tests (`tests/db/*.dbtest.ts`) |
| `scripts/` | Build checks, the backend audit, admin and migration helpers |
| `docs/` | Notes on each piece of work: what changed, why, and how it was checked |
| `android-admin/` | The Android staff app (Kotlin, Jetpack Compose) |
| `shopify-theme/`, `shopify-import/` | A Shopify version of the store's theme and a product export, kept for a possible move; not used by the app |

## Run it on your computer

You need Node.js 22 or newer and a PostgreSQL database (any local PostgreSQL works).

```bash
npm ci
cp .env.example .env
```

In `.env`, set at least:

```env
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/DATABASE"
AUTH_SECRET="a long random value, 32 characters or more"
```

Then create the tables, add the starter data and start the app:

```bash
npm run db:deploy        # applies the migrations
npx tsx prisma/seed.ts   # starter products, settings and two accounts
npm run dev
```

- Store: http://localhost:3000
- Admin: http://localhost:3000/admin
- Sign in: http://localhost:3000/account/login

The seed creates two accounts:

| Account | Email | Password |
| --- | --- | --- |
| Owner (full admin) | `admin@example.com` | the value of `SEED_ADMIN_PASSWORD`, or `ChangeMe123!` if it is not set |
| Customer | `customer@example.com` | `Customer123!` |

Card payments, email, WhatsApp, push and the assistant stay off until their keys are set; the store works
without them (cash on delivery and bank transfer need no keys).

## Settings

Every setting the app reads is listed in [`.env.example`](.env.example), with a note on what each optional
one is for. The main ones:

| Setting | What it is for |
| --- | --- |
| `DATABASE_URL` | The database, for Prisma commands and local development |
| `NEON_DATABASE_URL` | The database the Worker uses in production |
| `AUTH_SECRET` | Signs sign-in sessions and other tokens; use a long random value |
| `CRON_SECRET` | Protects the scheduled-job endpoints |
| `NEXT_PUBLIC_SITE_URL`, `APP_URL` | The store's address, used in links in emails and messages |
| `ADMIN_HOST`, `POS_HOST` | Serve the admin and the till on their own addresses |
| `AREEBA_WEBHOOK_SECRET` | Checks that card payment notifications really come from Areeba |
| `RESEND_API_KEY`, `EMAIL_FROM` | Sending email |
| `VAPID_*`, `FCM_SERVICE_ACCOUNT_JSON` | Push notifications for the store and for the Android app |
| `DATA_ENCRYPTION_KEY` | Encrypts keys stored in the database; read PRODUCTION-OPS.md before setting or changing it |

Most store settings (payment methods, delivery, tax, emails, theme) are not environment variables: the team
changes them in the admin, and they are saved in the database.

## Checks

```bash
npm run lint             # oxlint
npm run typecheck        # TypeScript
npm test                 # unit tests, no database needed
npm run test:db          # database tests; needs a throwaway PostgreSQL in NEON_DATABASE_URL or DATABASE_URL
npm run backend:audit    # every admin API route that changes data must check permissions, plus payment and checkout rules
npm run build:cloudflare # the production build
```

Run the database tests only against a throwaway database, never production.

## Deployment

Every push to `main` runs the GitHub Actions workflow in `.github/workflows/ci.yml`:

1. **quality**: lint, type check, unit tests, backend audit, dependency audit and the Cloudflare build;
2. **PostgreSQL staging**: applies the migrations, seeds the starter store and runs the database tests on a
   temporary PostgreSQL;
3. **Deploy to Cloudflare Workers**: applies new database migrations to Neon, then deploys the Worker.

Scheduled jobs run from the Worker's Cron Triggers: a daily morning summary and reminders, and every 15
minutes order alerts plus hourly clean-up (expired stock reservations, refund checks, retrying failed emails
and webhooks). Other GitHub workflows back up the database every night, test restoring a backup every month,
check Neon usage daily, and report on Cloudflare when run by hand.

More detail:
- [PRODUCTION-OPS.md](PRODUCTION-OPS.md): secrets, scheduled jobs, payments, email, push, inventory rules,
  and what to check after a release.
- [CLOUDFLARE-DEPLOY.md](CLOUDFLARE-DEPLOY.md): Worker settings and deploying by hand.
- [android-admin/README.md](android-admin/README.md): building, signing and installing the Android app.

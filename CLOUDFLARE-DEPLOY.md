# Cloudflare Workers deployment

This app is configured for Cloudflare Workers with the OpenNext adapter.

## Cloudflare Worker settings

- Worker name: `ecommerce-pro`
- Build command: `npm run build:cloudflare`
- Root directory: `/`
- Compatibility date: `2026-09-08`
- Compatibility flags: `nodejs_compat`, `global_fetch_strictly_public`

The Cloudflare Worker entrypoint is generated at `.open-next/worker.js` and static assets at `.open-next/assets`.

## Production variables and secrets

Configure the same application variables documented in `.env.example` as Cloudflare Worker secrets. At minimum:

- `AUTH_SECRET`
- `DATABASE_URL`
- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_BRAND_NAME`
- `NEXT_PUBLIC_COUNTRY`
- `NEXT_PUBLIC_CURRENCY`
- `NEXT_PUBLIC_LOCALE`

Add the remaining payment, webhook, password-reset email, and push-notification variables when those features are enabled.

Do not commit real secret values to GitHub. Store sensitive values as Cloudflare Worker secrets.

## Database

The application uses Neon PostgreSQL through Prisma (the store moved off MongoDB and Prisma Accelerate on 2026-10-09; see PRODUCTION-OPS.md). Requests reach Neon over its serverless driver using `NEON_DATABASE_URL` (the pooled connection string), which the deploy job uploads with each version from the GitHub Actions secret of the same name. Migrations run against Neon's direct (non-pooled) address in the deploy job before the new version goes live.

Before switching production traffic, follow the backup, migration, secret, scheduled-job (the main Worker's own Cron Triggers; there is no separate scheduler Worker), and smoke-test procedures in [PRODUCTION-OPS.md](PRODUCTION-OPS.md). In particular, validate login, registration, admin login, checkout, order creation, and administrative CRUD against the deployed Worker and its production Neon PostgreSQL data.

## Local Workers-runtime preview

```bash
npm ci
npm run preview
```

This builds the Next.js app with OpenNext and runs the generated Worker locally through Wrangler.

## Deploy from the CLI

```bash
npx wrangler login
npm run deploy
```

Alternatively, connect the GitHub repository to Cloudflare Workers Builds and use `npm run build:cloudflare` as the build command. Cloudflare can then deploy the generated Worker on merges to the production branch.

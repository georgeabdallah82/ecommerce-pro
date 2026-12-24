# Deploy check, live chat warning, till live check (December 2026)

## A deploy only counts once the live store runs it

On 24 December four admin sign-in commits passed their own checks but never went live: a browser test
(`scripts/e2e/write-path.mjs`) still clicked the old page's `button.adminLoginSubmit`, so CI skipped the deploy.
The owner alert (`check-alerts.yml`) did fire once (`alerted: true`); the next three were held by its
once-every-6-hours rule. The test now finds the button by its name ("Sign in").

To catch the other way a change can fail to reach the store, the deploy now proves it:

- The deploy uploads `BUILD_COMMIT` (the commit being shipped) with the Worker version, next to `STATUS_GITHUB_REPO`.
- `GET /api/health/version` answers `{ "commit": "<sha>" }`, never cached, no database. It stays open in maintenance
  mode (`/api/health` is on the bypass list).
- The deploy's last step, **Check the live store runs this commit**, asks the live store every 10 seconds for up to
  5 minutes. If the store never reports the new commit, the run fails and the owner is alerted like any failed CI run.

Checked: unit tests (`tests/deploy-version.test.ts`); the endpoint under the real Worker (`wrangler dev`) on the store
and POS addresses; the step's own script against it for a match (exit 0), a different commit (exit 1) and a store that
does not answer (exit 1, also under `bash -e -o pipefail` as GitHub runs it).

## "LiveChatHub is not exported" in the build logs: harmless

`next build` reads Cloudflare bindings through a stand-in Worker (`initOpenNextCloudflareForDev()` in
`next.config.ts`). That stand-in is not `worker.ts`, so wrangler warns the class is missing. The real Worker exports it
(`worker.ts`), the production deploy lists `env.LIVE_CHAT (LiveChatHub) Durable Object`, and under `wrangler dev` the
admin's "I'm online" switch was saved, read back by a separate request and switched off again through the Durable
Object (`available: true`).

## The till on pos.yallahaul.com, checked live without a cashier login

Passed: `/` and `/admin` go to the till, `/admin/login` goes to `/pos/login`; product search and the offline catalogue
refuse a signed-out visitor (401); the sign-in works on a tablet and a phone with no sideways scroll and no page errors;
a wrong password (made-up address) is refused in plain words.

A signed-out sale is refused with 503: maintenance mode answers before the sign-in check, because `/api/pos` is not on
the maintenance bypass list. Signed-in staff skip maintenance (`proxy.ts` `isStaffSession`), and cashiers are staff
(built-in role SUPPORT with their Cashier role), so their sales go through.

Still to do in person at the counter: sign in as a cashier, open a shift, ring up a cash sale, print the receipt, then
turn off Wi-Fi, ring up one more cash sale and turn Wi-Fi back on to see it sent. This is the one path no check here
can run with a real account.

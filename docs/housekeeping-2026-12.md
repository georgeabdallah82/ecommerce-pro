# Housekeeping (R2, December 2026)

## Advisories in the build and development tools: 0 left

`npm audit` listed 9 (4 high, 5 moderate), all in tools that build and run the Worker locally, none in what the live
store runs (`npm audit --omit=dev` was already 0).

| Advisory | Fixed by |
|---|---|
| ws (high), via wrangler and miniflare | wrangler 4.159 → 4.175 |
| minimatch (high), glob (moderate), via OpenNext | the existing `overrides` raised: minimatch ^11.0.13, glob ^14.0.9 |
| terser (moderate), via OpenNext's minifier | a new override, terser ^5.51.4 (same major version) |

- `npm audit fix` alone wanted OpenNext 1.21, which requires **Next.js 16.5**: a framework change for the live store,
  not housekeeping. It was not taken: Next.js stays at 16.4.6 and OpenNext at 1.20.16.
- The build still writes "Latin-1 only", and every test, walkthrough and the accessibility check passed on it.

## Appearance changes in the activity log

Saving one's own appearance (Admin › Appearance, or the POS bar's light/dark switch) now writes
`appearance.updated`, shown as "Appearance · updated" in Staff activity, with what changed (e.g. theme light → dark).

- Only a real change is logged: saving the same appearance again writes nothing.
- A first save counts from the defaults the person was seeing.
- The audit step runs after the save and cannot make the save fail. (Found while testing: an early version answered 500
  on a first save, after saving; fixed and covered by a test.)
- The backend audit no longer has any warning.

## React "set state in effect" lint warnings (84): reviewed, left as they are

They are lint warnings, not errors, and none is a bug:

- about 40 read browser-only things after the page loads (saved cart, cookie choice, held sales, sidebar state, the
  address bar), which is the correct way in a server-rendered app (reading them earlier breaks hydration);
- about 25 show a loading or empty state just before fetching;
- about 20 reset a form when the item shown changes (a new product starts at quantity 1).

Rewriting them would touch checkout, product pages, the cart and the POS for no visible gain.

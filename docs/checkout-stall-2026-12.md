# Checkout stall when two transactions overlap (December 2026)

## What happened

After #686 merged, the PostgreSQL staging check on `main` sat for 36 minutes in the e2e step "two shoppers racing
for the last one" and was cancelled at its 40-minute limit, so that version was not deployed. The same step had
passed on the pull request: the stall was intermittent.

## Reproduced

`wrangler dev` with the built Worker on a fresh PostgreSQL, checkouts fired at a product with one left:

- Two shoppers, 30 rounds: 4 of 60 requests never answered.
- With a trace in the database adapter (timing shifted): the losing shopper stalled in every round.
- The database showed the stuck connections as `idle in transaction`, waiting for the client (`ClientRead`), blocked
  by nobody, and never closed. Not a lock wait: the store opened a transaction and never sent the next query.

## Cause

Inside an interactive transaction, Prisma (6.19) sends every query through its DataLoader, batched by transaction
id (`batchBy: transaction-<id>`). All batches share one `process.nextTick` dispatcher and one `tickActive` flag. When
two requests' transactions queue queries in the same tick, `dispatchBatches()` runs both, in the context of the
request that scheduled the tick. The trace showed request 1's next query logged under request 2.

The store has one Prisma client per isolate (memory, see `lib/prisma.ts`), with each request's queries on its own
connection. Request 1's query therefore ran on request 1's connection from request 2's context. Workers do not
deliver I/O across requests: request 1 never got its answer, and its transaction stayed open. On Cloudflare the
request is cancelled as hung, so a shopper would see an error when two checkouts land on one isolate at once.

`findUnique` outside transactions batches the same way; the repository already sends those as `findFirst`. Nothing
covered queries inside transactions.

## Fix

`withRequestTransactionLock` (`lib/prisma.ts`): on Workers, one request's transactions run at a time per isolate.
It wraps both `db.$transaction(fn)` and `db.$transaction([...])`.

- The same request can run several transactions (nested or side by side); they stay in its own context.
- Others wait by checking on a 5 ms timer, never on a promise another request settles (that hangs the same way).
- A holder that dies mid-transaction frees the lock after 20 s (transactions are limited to 15 s).
- Off Workers (Node, tests, scripts) nothing changes.

Transactions here take tens of milliseconds, so queueing them per isolate costs little at this store's traffic.

## Results (local, built Worker, fresh PostgreSQL)

| Run | Before | After |
| --- | --- | --- |
| 2 shoppers, last item | 4 of 60 stalled | 0 of 60 stalled (30 valid rounds), one sale each |
| 5 shoppers, last item | not run | 33 rounds: 0 stalled, exactly one sale and four "sold out" each |
| Transactions left open | piling up | 0 |
| `npm run test:db` | 9/9 | 9/9 |
| Browser e2e (`write-path.mjs`) | intermittent stall | 69/69 |

Rounds rejected by the store's own guest checkout limit (60 per 10 minutes, per address) were not counted.

The e2e checkout helper now gives up after 30 s, so a stall fails its step instead of using up the job's 40 minutes.

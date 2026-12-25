// A database call that got no answer in time (lib/prisma.ts "Time limits"). In its own module so error handling
// (lib/api-error.ts, lib/auth.ts) can recognise it without loading the database client.
export class DatabaseTimeoutError extends Error {
  constructor(ms: number) { super(`The database did not answer within ${Math.round(ms / 1000)} seconds`); this.name = 'DatabaseTimeoutError' }
}

// Prisma may wrap the adapter's error; this finds a time-out either way.
export function isDatabaseTimeout(error: unknown): boolean {
  for (let e: any = error, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (e instanceof DatabaseTimeoutError || e?.name === 'DatabaseTimeoutError' || /did not answer within \d+ seconds/.test(String(e?.message || ''))) return true
  }
  return false
}

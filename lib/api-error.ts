import { json } from '@/lib/utils'
import { GENERIC_SERVER_ERROR, isUniqueConflict } from '@/lib/error-classify'
import { UserError } from '@/lib/user-error'
import { isDatabaseTimeout } from '@/lib/db-timeout'

// The reply for an error caught in an API route:
//  - sign-in / permission errors → 401 / 403 (json() maps them),
//  - a message written for the person (a UserError, lib/user-error.ts) → its text, with the status it
//    carries or else the route's status,
//  - a malformed request body or failed validation → 400 with a plain message,
//  - a duplicate value → 409,
//  - anything else (a plain Error: a database, network, provider or code error, or a message nobody
//    marked for the person) → logged, 500, and the route's generic line. Its text never reaches the browser.
// `headers` is for a route whose replies carry headers, such as Cache-Control.
export const DATABASE_SLOW = 'The database is slow to answer right now. Please try again in a moment.'

export function routeError(e: unknown, fallback: string, status = 400, headers?: HeadersInit) {
  const init = (s: number): ResponseInit => (headers ? { status: s, headers } : { status: s })
  if (e instanceof Error && (e.message === 'UNAUTHORIZED' || e.message === 'FORBIDDEN')) return json({ error: e.message }, init(status))
  if (e instanceof UserError) return json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, init(e.status ?? status))
  // The database refused a write above an approval rule (lib/approvals.ts) on a path that did not file the request.
  const needs = e instanceof Error ? /Needs approval: ([^\n"]{1,120})/.exec(e.message) : null
  if (needs) return json({ error: `This needs a manager's approval first (${needs[1]}).`, code: 'APPROVAL_REQUIRED' }, init(409))
  // A write that must run as one transaction could not run, so none of it was kept (lib/prisma.ts): ask for a retry.
  if (e instanceof Error && e.name === 'TransactionUnavailableError') return json({ error: e.message }, init(503))
  // The database did not answer in time (lib/prisma.ts "Time limits"): nothing is wrong with the request, so ask for a retry.
  if (isDatabaseTimeout(e)) { console.error(`[api] ${fallback}: database time-out`); return json({ error: DATABASE_SLOW }, init(503)) }
  if (e instanceof SyntaxError) return json({ error: 'The request was not valid. Please try again.' }, init(400))
  if (e instanceof Error && e.name === 'ZodError') return json({ error: 'Please check the details and try again.' }, init(400))
  if (isUniqueConflict(e)) return json({ error: 'That value is already used by another record.' }, init(409))
  console.error(`[api] ${fallback}:`, e)
  return json({ error: status >= 500 ? fallback : GENERIC_SERVER_ERROR }, init(500))
}

// For a route with its own catch block: the 401 / 403 reply when the error is a sign-in or permission error
// (requireUser / requirePermission), otherwise null. Without it, a signed-out request to such a route fell through to
// the route's 500, which also counted toward the owner's server-error alerts.
export function authErrorReply(e: unknown, headers?: HeadersInit) {
  if (e instanceof Error && (e.message === 'UNAUTHORIZED' || e.message === 'FORBIDDEN')) {
    return json({ error: e.message }, headers ? { status: e.message === 'UNAUTHORIZED' ? 401 : 403, headers } : { status: e.message === 'UNAUTHORIZED' ? 401 : 403 })
  }
  return null
}

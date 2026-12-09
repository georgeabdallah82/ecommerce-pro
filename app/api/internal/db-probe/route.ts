import { timingSafeEqual } from 'node:crypto'
import { databaseClientStats, db } from '@/lib/prisma'

// Rehearsal diagnostics: runs one small query and reports how the database client is doing. It exists only on a
// preview version uploaded by .github/workflows/preview-load.yml with REHEARSAL_ERROR_DETAILS=1 AND a one-off
// REHEARSAL_PROBE_TOKEN that only that run knows; every other request (and every other version) gets a 404.
// A preview version runs with the production database and secrets and its URL is reachable from the internet, so:
// - the caller must send the run's token (compared in constant time);
// - a failure answers with the error's name and Prisma code only. The full error, which can carry host names or
//   query text, goes to the Worker's log (the workflow's `wrangler tail` captures it), never into the response.
const MIN_TOKEN_LENGTH = 32

function authorized(req: Request) {
  const token = (process.env.REHEARSAL_PROBE_TOKEN || '').trim()
  if (process.env.REHEARSAL_ERROR_DETAILS !== '1' || token.length < MIN_TOKEN_LENGTH) return false
  const given = Buffer.from(req.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${token}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  const started = Date.now()
  try {
    await db.setting.findFirst({ select: { key: true } })
    return Response.json({ ok: true, ms: Date.now() - started, clients: databaseClientStats() }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    const error = e as { name?: string; code?: string; stack?: string }
    console.error(JSON.stringify({ component: 'db-probe', event: 'query-failed', name: error?.name, code: error?.code, detail: String(error?.stack || e).slice(0, 3000) }))
    return Response.json({ ok: false, ms: Date.now() - started, error: { name: error?.name || 'Error', code: typeof error?.code === 'string' ? error.code : undefined }, clients: databaseClientStats() }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}

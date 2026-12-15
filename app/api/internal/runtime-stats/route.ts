import { timingSafeEqual } from 'node:crypto'
import { databaseClientStats } from '@/lib/prisma'

// The database connections this Worker isolate holds (lib/prisma.ts): one shared Prisma client and
// the per-request connection pools, which must all be closed again ("open" back to zero) once
// requests finish; the rehearsal e2e checks that after a burst of page loads. Same bearer secret as
// the cron jobs.
// Compared in constant time, like the other internal routes, so the secret cannot be guessed from response timing.
function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = Buffer.from(req.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  return Response.json({ database: databaseClientStats() }, { headers: { 'Cache-Control': 'no-store' } })
}

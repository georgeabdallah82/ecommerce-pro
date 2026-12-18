import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { searchReport } from '@/lib/search-analytics'

const noStore = { 'Cache-Control': 'private, no-store' }

// Admin > Analytics > Searches for the Android app: what shoppers searched for and what found nothing (?days=7|30|90).
export async function GET(req: Request) {
  try {
    await requirePermission('reports.view')
    return json(await searchReport(new Date(), Number(new URL(req.url).searchParams.get('days'))), { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load searches', 400, noStore) }
}

import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'

const noStore = { 'Cache-Control': 'private, no-store' }

// Admin > Customers > Wholesale inquiries for the Android app (the same list as app/admin/wholesale). Read only
// (customers.view); status and delete go through /api/admin/wholesale/[id] (customers.manage).
export async function GET() {
  try {
    await requirePermission('customers.view')
    const rows = await db.wholesaleInquiry.findMany({ orderBy: { createdAt: 'desc' }, take: 200 })
    return json({ rows }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load inquiries', 400, noStore) }
}

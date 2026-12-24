import { assertRecentSignIn, requirePermission, requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { APPROVAL_VALID_DAYS, cancel, decide, saveRules } from '@/lib/approvals'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Approvals (docs/erp-approvals-staff-time-2026-12.md). GET: the rules, and requests (all of them
// for someone who may decide, otherwise your own). POST { action: 'decide' | 'cancel' | 'rules' }.
export async function GET() {
  try {
    const user = await requireStaff()
    const canDecide = hasPermission(user, 'approvals.decide')
    const [rules, requests, currency] = await Promise.all([
      db.approvalRule.findMany({ orderBy: { kind: 'asc' } }),
      db.approvalRequest.findMany({ where: canDecide ? {} : { requestedById: user.id }, orderBy: { createdAt: 'desc' }, take: 300 }),
      getStoreCurrency(),
    ])
    const ids = [...new Set(requests.flatMap(r => [r.requestedById, r.decidedById].filter((x): x is string => !!x)))]
    const names = new Map((ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []).map(u => [u.id, u.name || u.email]))
    const expiry = Date.now() - APPROVAL_VALID_DAYS * 86_400_000
    return json({
      currency, rules, me: user.id, canDecide, canRules: hasPermission(user, 'approvals.rules'),
      requests: requests.map(r => ({ ...r, requestedBy: names.get(r.requestedById) || 'Staff', decidedBy: r.decidedById ? names.get(r.decidedById) || 'Staff' : null, expired: r.status === 'APPROVED' && !!r.decidedAt && r.decidedAt.getTime() < expiry })),
    }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load approvals', 500, NO_STORE)
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'decide': {
        const actor = await requirePermission('approvals.decide')
        await assertRecentSignIn(actor)
        return json({ request: await decide(actor, String(body.id || ''), body.approve === true, body.note) }, { headers: NO_STORE })
      }
      case 'cancel': {
        const user = await requireStaff()
        return json(await cancel({ id: user.id, canDecide: hasPermission(user, 'approvals.decide') }, String(body.id || '')), { headers: NO_STORE })
      }
      case 'rules': {
        const owner = await requirePermission('approvals.rules')
        await assertRecentSignIn(owner)
        return json({ rules: await saveRules(owner, body.rules) }, { headers: NO_STORE })
      }
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(e, 'Unable to save', 400, NO_STORE)
  }
}

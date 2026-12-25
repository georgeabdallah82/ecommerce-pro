import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { balancePaymentsFor, balanceProofsFor, checkBalancePayment } from '@/lib/balance-payment'
import { approveBalanceProof, rejectBalanceProof } from '@/lib/invoice-proof'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One customer's payments of their whole balance from their account page (docs/balance-payment-2026-12.md): transfer
// receipts to check and card attempts, checked like an invoice's (app/api/admin/receivables/invoice/[id]). GET lists them; POST { action: 'approve-proof' | 'reject-proof' | 'check-payment' }.
export async function GET(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const user = await requirePermission('receivables.view')
    const { userId } = await params
    const [proofs, payments] = await Promise.all([balanceProofsFor(userId), balancePaymentsFor(userId)])
    return json({ proofs, payments, canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load balance payments', 400, NO_STORE) }
}

export async function POST(req: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const actor = await requirePermission('receivables.manage')
    const { userId } = await params
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (body?.action === 'approve-proof') {
      const r = await approveBalanceProof(actor, userId, body.proofId, body.amount)
      return json({ amount: r.proof.amount, overpaid: r.overpaid }, { headers: NO_STORE })
    }
    if (body?.action === 'reject-proof') { await rejectBalanceProof(actor, userId, body.proofId, body.reason); return json({ ok: true }, { headers: NO_STORE }) }
    if (body?.action === 'check-payment') { const r = await checkBalancePayment(actor, userId, body.paymentId); return json({ status: r?.status ?? null }, { headers: NO_STORE }) }
    return json({ error: 'Unknown action' }, { status: 400, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not save', 400, NO_STORE) }
}

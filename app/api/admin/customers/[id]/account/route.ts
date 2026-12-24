import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { accountStatement, adjustAccount, receivePayment, setCreditLimit } from '@/lib/pos-accounts'

// A customer's account (docs/pos-on-account-2026-12.md): GET the limit, balance, aging and statement
// (customers.view). POST changes it (customers.manage): set the credit limit (0 switches paying later off), record a
// payment received outside the POS (bank transfer, card, cash at the office: never into a register's drawer), or
// correct the balance with a reason (with the password or a 2-step code from the last few minutes). Each change is in
// the audit log.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission('customers.view')
    const { id } = await params
    return json(await accountStatement(id), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the account', 400, NO_STORE) }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('customers.manage')
    const { id } = await params
    const body = await req.json().catch(() => ({}))
    if (body?.action === 'limit') {
      const acct = await setCreditLimit(id, body.limit, body.note, actor.id)
      await audit(actor.id, 'account.limit_set', 'CustomerAccount', id, { creditLimit: acct.creditLimit, note: acct.note })
    } else if (body?.action === 'payment') {
      if (!['CASH', 'CARD', 'BANK_TRANSFER'].includes(String(body.method))) throw userError('Choose how the customer paid.')
      const { entry, replay } = await receivePayment({ userId: id, amount: body.amount, method: body.method, note: body.note, clientRef: body.clientRef }, { actorId: actor.id })
      if (!replay) await audit(actor.id, 'account.payment_recorded', 'CustomerAccountEntry', entry.id, { userId: id, method: entry.method, amount: -entry.amount, note: entry.note })
    } else if (body?.action === 'adjust') {
      // A correction changes what the customer owes (a write-off by another name): the password again, like Finance's
      // write-offs (docs/erp-receivables-2026-12.md).
      await assertRecentSignIn(actor)
      const entry = await adjustAccount(id, body.amount, body.reason, actor.id)
      await audit(actor.id, 'account.adjusted', 'CustomerAccountEntry', entry.id, { userId: id, amount: entry.amount, reason: entry.note })
    } else throw userError('Unknown change.')
    return json(await accountStatement(id), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to change the account', 400, NO_STORE) }
}

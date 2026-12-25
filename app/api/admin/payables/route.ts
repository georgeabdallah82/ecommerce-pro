import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { AUTO_BILL_KEY, TERMS_KEY, allocateAll, readTerms } from '@/lib/payables'
import { createBill, loadPayables, recordPayment, saveTerms, voidBill, voidPayment } from '@/lib/payables-server'
import { createSupplierReturn, returnable } from '@/lib/supplier-returns'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Supplier bills (docs/erp-payables-2026-12.md). GET: what is owed to every supplier, aging, every
// bill with what is paid on it, and the payments. POST: { action: 'bill' | 'payment' | 'return' | 'void-bill' |
// 'void-payment' | 'settings', ... }. A return of goods, like voiding, also needs the password or a 2-step code from the last few
// minutes.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('payables.view')
    // ?returnable=<billId>: what can still go back to the supplier from that bill (docs/supplier-returns-2026-12.md).
    const billId = new URL(req.url).searchParams.get('returnable')
    if (billId) {
      const r = await returnable(billId)
      if (!r) throw userError('Bill not found.', 404)
      return json(r, { headers: NO_STORE })
    }
    const [{ bills, payments }, termsRow, autoRow, currency] = await Promise.all([
      loadPayables(),
      db.setting.findUnique({ where: { key: TERMS_KEY }, select: { value: true } }),
      db.setting.findUnique({ where: { key: AUTO_BILL_KEY }, select: { value: true } }),
      getStoreCurrency(),
    ])
    const { suppliers, bills: states } = allocateAll(bills, payments)
    return json({
      currency,
      suppliers,
      bills: bills.map(b => ({ ...b, ...states.get(b.id), id: b.id, total: b.total })),
      payments,
      terms: readTerms(termsRow?.value),
      billOnReceipt: autoRow?.value !== 'false',
      canManage: hasPermission(user, 'payables.manage'),
    }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load supplier bills', 500, NO_STORE)
  }
}

// The database refuses deleting or rewriting a saved bill or payment (migration erp_payables): say so plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(Supplier bills and payments are never deleted[^"\n]*|More than was billed cannot be returned|Goods were returned from this bill, so it cannot be voided|A return's credit is never voided|A supplier (?:bill|payment)[^"\n]*cannot change[^"\n]*|This was already voided and cannot change|The books for \d{4}-\d{2} are closed)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('payables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'bill': return json({ bill: await createBill(actor, body) }, { status: 201, headers: NO_STORE })
      case 'payment': return json({ payment: await recordPayment(actor, body) }, { status: 201, headers: NO_STORE })
      case 'return':
        await assertRecentSignIn(actor)
        return json({ supplierReturn: await createSupplierReturn(actor, body) }, { status: 201, headers: NO_STORE })
      case 'void-bill':
        await assertRecentSignIn(actor)
        return json({ bill: await voidBill(actor, String(body.id || ''), body.reason) }, { headers: NO_STORE })
      case 'void-payment':
        await assertRecentSignIn(actor)
        return json({ payment: await voidPayment(actor, String(body.id || ''), body.reason) }, { headers: NO_STORE })
      case 'settings': return json({ terms: await saveTerms(actor, body as never) }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(guarded(e), 'Unable to save', 400, NO_STORE)
  }
}

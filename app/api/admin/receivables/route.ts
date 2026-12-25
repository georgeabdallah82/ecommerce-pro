import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { waitingProofList } from '@/lib/invoice-proof'
import { currentRate } from '@/lib/pos-fx'
import { productsForCustomer } from '@/lib/price-lists'
import { readReminderSettings, saveReminderSettings, setCustomerRemindersOff } from '@/lib/receivables-reminders'
import { readStatementSettings, saveStatementSettings, setCustomerStatementsOff } from '@/lib/monthly-statements'
import { createInvoice, loadReceivables, noteWhatsappReminder, recordCustomerPayment, saveTermsDays, sendReminder, voidInvoice, writeOff } from '@/lib/receivables-server'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Customer accounts (docs/erp-receivables-2026-12.md). GET: everyone who owes, what is overdue and by
// how long, and the automatic reminder settings. POST: { action: 'invoice' | 'void-invoice' | 'payment' | 'write-off' |
// 'terms' | 'remind' | 'remind-whatsapp' | 'reminder-settings' | 'reminders-off' | 'statement-settings' | 'statements-off' }
// (docs/receivables-reminders-2026-12.md, docs/monthly-statements-2026-12.md).
// Voiding an invoice and writing off also need the password or a 2-step code from the last few minutes.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('receivables.view')
    // ?rate=1: the LBP rate in force, for an invoice in pounds or pounds received (docs/lbp-invoices-2026-12.md).
    // ?products=<search>&customer=<id>: products with the price this customer pays (docs/price-lists-2026-12.md).
    const params = new URL(req.url).searchParams
    if (params.get('products') !== null) return json(await productsForCustomer(params.get('customer') || null, params.get('products') || ''), { headers: NO_STORE })
    if (new URL(req.url).searchParams.get('rate')) return json({ lbpRate: (await currentRate())?.lbpPerUsd ?? null }, { headers: NO_STORE })
    return json({ ...(await loadReceivables()), autoReminders: await readReminderSettings(), monthlyStatements: await readStatementSettings(), waitingProofs: await waitingProofList(), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load customer accounts', 500, NO_STORE)
  }
}

// The database refuses deleting or rewriting a saved invoice (migration erp_receivables): say so plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(Customer invoices are never deleted[^"\n]*|A customer invoice[^"\n]*cannot change[^"\n]*|This invoice was already voided and cannot change|The books for \d{4}-\d{2} are closed)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'invoice': {
        const { invoice, overLimit } = await createInvoice(actor, body)
        return json({ invoice, overLimit }, { status: 201, headers: NO_STORE })
      }
      case 'void-invoice':
        await assertRecentSignIn(actor)
        return json({ invoice: await voidInvoice(actor, body.id, body.reason) }, { headers: NO_STORE })
      case 'payment': {
        const { entry } = await recordCustomerPayment(actor, body)
        return json({ entry }, { status: 201, headers: NO_STORE })
      }
      case 'write-off':
        await assertRecentSignIn(actor)
        return json({ entry: await writeOff(actor, body.userId, body.amount, body.reason) }, { status: 201, headers: NO_STORE })
      case 'terms': return json({ account: await saveTermsDays(actor, body.userId, body.termsDays) }, { headers: NO_STORE })
      case 'remind': return json(await sendReminder(actor, body.userId), { headers: NO_STORE })
      case 'remind-whatsapp': await noteWhatsappReminder(actor, body.userId); return json({ ok: true }, { headers: NO_STORE })
      case 'reminder-settings': return json({ autoReminders: await saveReminderSettings(actor, body) }, { headers: NO_STORE })
      case 'reminders-off': return json(await setCustomerRemindersOff(actor, body.userId, body.off), { headers: NO_STORE })
      case 'statement-settings': return json({ monthlyStatements: await saveStatementSettings(actor, body) }, { headers: NO_STORE })
      case 'statements-off': return json(await setCustomerStatementsOff(actor, body.userId, body.off), { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(guarded(e), 'Unable to save', 400, NO_STORE)
  }
}

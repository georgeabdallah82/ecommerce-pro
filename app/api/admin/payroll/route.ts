import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { emailPayslips, payslipsEmailed } from '@/lib/payslips'
import { deleteDraft, loadPayroll, loadRun, payRun, prepareRun, recordAdvance, savePay, updateLine, voidAdvance } from '@/lib/payroll'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Payroll (docs/payroll-2026-12.md). GET: everyone's pay, advances and payrolls; ?run=<id>: one
// payroll with its lines. POST { action: 'pay-settings' | 'advance' | 'void-advance' | 'prepare' | 'line' | 'pay' |
// 'delete-draft' | 'email-payslips', ... } needs payroll.manage; paying a payroll and voiding an advance also need the password or a
// 2-step code from the last few minutes.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('payroll.view')
    const runId = new URL(req.url).searchParams.get('run')
    const canManage = hasPermission(user, 'payroll.manage')
    const currency = await getStoreCurrency()
    if (runId) {
      const run = await loadRun(runId)
      if (!run) throw userError('Payroll not found.', 404)
      return json({ run, currency, canManage, emailed: await payslipsEmailed(run.lines.map(l => l.id)) }, { headers: NO_STORE })
    }
    return json({ ...(await loadPayroll()), currency, canManage }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load payroll', 400, NO_STORE) }
}

// The database refuses changing a paid payroll or an advance (migration payroll): say so plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(A paid payroll is never changed or deleted|Staff advances are never deleted[^"\n]*|This advance was already voided|The books for \d{4}-\d{2} are closed)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('payroll.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'pay-settings': return json({ pay: await savePay(actor, body) }, { headers: NO_STORE })
      case 'advance': return json({ advance: await recordAdvance(actor, body) }, { status: 201, headers: NO_STORE })
      case 'void-advance':
        await assertRecentSignIn(actor)
        return json({ advance: await voidAdvance(actor, body.id, body.reason) }, { headers: NO_STORE })
      case 'prepare': return json({ run: await prepareRun(actor, body.month) }, { headers: NO_STORE })
      case 'line': return json({ line: await updateLine(actor, body) }, { headers: NO_STORE })
      case 'pay':
        await assertRecentSignIn(actor)
        return json({ run: await payRun(actor, body) }, { headers: NO_STORE })
      // Payslips by email (docs/payslips-2026-12.md): one line, or the whole paid payroll.
      case 'email-payslips': return json(await emailPayslips(actor, body), { headers: NO_STORE })
      case 'delete-draft': await deleteDraft(actor, body.id); return json({ ok: true }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) { return routeError(guarded(e), 'Unable to save', 400, NO_STORE) }
}

import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { addLine, autoMatch, candidatesFor, checkReconciliation, deleteLine, explainLine, importStatement, loadBank, matchLine, reconcile, undoReconciliation, unmatchLine } from '@/lib/bank-server'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Bank reconciliation (docs/erp-bank-reconciliation-2026-12.md). GET: statement lines still to match,
// book entries the bank has not shown, recent matches, reconciliations (?candidates=<line> lists the book entries a
// line could be). accounting.view. POST { action }: import, add-line, delete-line, auto-match, match, unmatch, explain,
// check, reconcile (accounting.manage; explain, and unmatching an explained line, with the password again); undo-reconcile (the owner's accounting.reopen, with the password again).
export async function GET(req: Request) {
  try {
    const user = await requirePermission('accounting.view')
    const line = new URL(req.url).searchParams.get('candidates')
    if (line) return json({ candidates: await candidatesFor(line) }, { headers: NO_STORE })
    return json({ ...(await loadBank()), canManage: hasPermission(user, 'accounting.manage'), canUndo: hasPermission(user, 'accounting.reopen') }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load the bank', 500, NO_STORE)
  }
}

// The database's own refusals (migration erp_bank_reconciliation, the books' closed months): said plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(The bank is (?:already )?reconciled up to [0-9-]+[^"\n]*|A statement line[^"\n]*|The matched book lines would add up[^"\n]*|That book line is not on this account[^"\n]*|Only the latest bank reconciliation[^"\n]*|The books for \d{4}-\d{2} are closed)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('accounting.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'import': return json(await importStatement(actor, body), { headers: NO_STORE })
      case 'add-line': return json({ line: await addLine(actor, body) }, { status: 201, headers: NO_STORE })
      case 'delete-line': return json(await deleteLine(actor, body.id), { headers: NO_STORE })
      case 'auto-match': return json(await autoMatch(actor), { headers: NO_STORE })
      case 'match': return json(await matchLine(actor, body.statementLineId, body.journalLineIds), { headers: NO_STORE })
      // Explaining posts a book entry, and unmatching an explained line reverses one: like a manual entry in Books,
      // they need the password (or a 2-step code) from the last few minutes.
      case 'unmatch':
        if (await db.bankMatch.findFirst({ where: { statementLineId: String(body.statementLineId || ''), explained: true }, select: { id: true } })) await assertRecentSignIn(actor)
        return json(await unmatchLine(actor, body.statementLineId), { headers: NO_STORE })
      case 'explain':
        await assertRecentSignIn(actor)
        return json(await explainLine(actor, body), { status: 201, headers: NO_STORE })
      case 'check': return json(await checkReconciliation(body), { headers: NO_STORE })
      case 'reconcile': return json({ reconciliation: await reconcile(actor, body) }, { status: 201, headers: NO_STORE })
      case 'undo-reconcile': {
        const owner = await requirePermission('accounting.reopen')
        await assertRecentSignIn(owner)
        return json(await undoReconciliation(owner), { headers: NO_STORE })
      }
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(guarded(e), 'Unable to save', 400, NO_STORE)
  }
}

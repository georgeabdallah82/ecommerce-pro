import { requirePermission } from '@/lib/auth'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { creditNoteDocument, creditNoteHtml } from '@/lib/credit-note-doc'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One credit note as a printable A4 page (receivables.view; docs/credit-notes-2026-12.md).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission('receivables.view')
    const doc = await creditNoteDocument((await params).id)
    return json({ doc, html: creditNoteHtml(doc) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the credit note', 400, NO_STORE) }
}

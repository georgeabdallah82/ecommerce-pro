import { requireUser } from '@/lib/auth'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { MAX_PROOF_BYTES, PROOF_MESSAGES, readProofForm, sniffProofType } from '@/lib/payment-proof'
import { deletePaymentProof, savePaymentProof } from '@/lib/payment-proof-storage'
import { addBalanceProof } from '@/lib/balance-payment'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const FORM_LIMIT = MAX_PROOF_BYTES + 64 * 1024

// "I paid my balance by transfer" on the account page (docs/balance-payment-2026-12.md): the screenshot and, if they
// like, the amount and a note. Signed-in customers only. The file is checked by what it really is and kept privately;
// a refused one is removed again.
export async function POST(req: Request) {
  let savedKey = ''
  try {
    const user = await requireUser()
    if (Number(req.headers.get('content-length') || 0) > FORM_LIMIT) return json({ error: PROOF_MESSAGES.tooBig }, { status: 413, headers: NO_STORE })
    const limit = await consumeDurableRateLimit(`balance-proof:${user.id}`, 10, 15 * 60_000)
    if (!limit.allowed) return json({ error: PROOF_MESSAGES.slow }, { status: 429, headers: { ...NO_STORE, 'Retry-After': String(Math.max(limit.retryAfterSeconds, 60)) } })
    const form = await readProofForm(req, FORM_LIMIT)
    if (form === 'too-big') return json({ error: PROOF_MESSAGES.tooBig }, { status: 413, headers: NO_STORE })
    if (!form) return json({ error: PROOF_MESSAGES.file }, { status: 400, headers: NO_STORE })
    const file = form.get('file')
    if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') return json({ error: PROOF_MESSAGES.file }, { status: 400, headers: NO_STORE })
    const bytes = new Uint8Array(await (file as File).arrayBuffer())
    if (!bytes.byteLength || bytes.byteLength > MAX_PROOF_BYTES) return json({ error: bytes.byteLength ? PROOF_MESSAGES.tooBig : PROOF_MESSAGES.file }, { status: 400, headers: NO_STORE })
    const type = sniffProofType(bytes)
    if (!type) return json({ error: PROOF_MESSAGES.file }, { status: 400, headers: NO_STORE })
    const stored = await savePaymentProof(bytes, type)
    savedKey = stored.key
    await addBalanceProof(user.id, stored, { statedAmount: form.get('amount'), note: form.get('note') })
    savedKey = ''
    return json({ ok: true }, { status: 201, headers: NO_STORE })
  } catch (e) {
    if (savedKey) await deletePaymentProof(savedKey).catch(() => {})
    return routeError(e, PROOF_MESSAGES.failed, 400, NO_STORE)
  }
}

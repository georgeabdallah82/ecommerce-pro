import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { clientIp } from '@/lib/request-ip'
import { MAX_PROOF_BYTES, PROOF_MESSAGES, readProofForm, sniffProofType } from '@/lib/payment-proof'
import { deletePaymentProof, savePaymentProof } from '@/lib/payment-proof-storage'
import { addInvoiceProof } from '@/lib/invoice-proof'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const FORM_LIMIT = MAX_PROOF_BYTES + 64 * 1024

// "I paid by transfer" from an invoice's link (docs/invoice-transfer-proof-2026-12.md): a form with the invoice id, the
// link's code, the screenshot and, optionally, the amount and a note. The link's code is the only key. The file is
// checked by what it really is (lib/payment-proof.ts) and kept privately; a refused one is removed again.
export async function POST(req: Request) {
  let savedKey = ''
  try {
    if (Number(req.headers.get('content-length') || 0) > FORM_LIMIT) return json({ error: PROOF_MESSAGES.tooBig }, { status: 413, headers: NO_STORE })
    const ip = await consumeDurableRateLimit(`invoice-proof:ip:${clientIp(req.headers)}`, 10, 15 * 60_000)
    if (!ip.allowed) return json({ error: PROOF_MESSAGES.slow }, { status: 429, headers: { ...NO_STORE, 'Retry-After': String(Math.max(ip.retryAfterSeconds, 60)) } })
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
    await addInvoiceProof(String(form.get('id') ?? ''), String(form.get('token') ?? ''), stored, { statedAmount: form.get('amount'), note: form.get('note') })
    savedKey = ''
    return json({ ok: true }, { status: 201, headers: NO_STORE })
  } catch (e) {
    if (savedKey) await deletePaymentProof(savedKey).catch(() => {})
    return routeError(e, PROOF_MESSAGES.failed, 400, NO_STORE)
  }
}

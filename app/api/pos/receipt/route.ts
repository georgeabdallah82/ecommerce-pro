import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { buildReceipt, receiptText } from '@/lib/pos-receipt'

// The till's receipts (lib/pos-receipt.ts). GET ?number=: a till sale's receipt by its number, with how many times it
// was printed. POST { number, action: "printed" }: records a print; every print after the first is a copy. Neither
// writes anything to the sale: a reprint never creates a sale.
const NO_STORE = { 'Cache-Control': 'no-store' }
const cleanNumber = (raw: unknown) => { const n = String(raw ?? '').trim().replace(/^#/, ''); if (!/^[A-Za-z0-9-]{1,40}$/.test(n)) throw userError('Type the receipt number, e.g. 1042.'); return n }
const printsOf = (orderId: string) => db.auditLog.count({ where: { action: 'pos.receipt_printed', entity: 'Order', entityId: orderId } })

export async function GET(req: Request) {
  try {
    await requirePermission('pos.sell')
    const receipt = await buildReceipt({ orderNumber: cleanNumber(new URL(req.url).searchParams.get('number')) })
    if (!receipt) return json({ error: 'No till sale has that receipt number.' }, { status: 404, headers: NO_STORE })
    return json({ receipt, text: receiptText(receipt), prints: await printsOf(receipt.orderId) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the receipt', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    if (body?.action !== 'printed') throw userError('Unknown receipt action.')
    const order = await db.order.findFirst({ where: { orderNumber: cleanNumber(body.number), channel: 'pos' }, select: { id: true, orderNumber: true } })
    if (!order) return json({ error: 'No till sale has that receipt number.' }, { status: 404, headers: NO_STORE })
    const before = await printsOf(order.id)
    await audit(cashier.id, 'pos.receipt_printed', 'Order', order.id, { orderNumber: order.orderNumber, copy: before > 0, paper: String(body.paper ?? '').slice(0, 4) })
    return json({ copy: before > 0, prints: before + 1 }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to record the print', 400, NO_STORE) }
}

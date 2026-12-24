import { isInternalJobRequest } from '@/lib/internal-job'
import { settlePendingInvoicePayments } from '@/lib/invoice-online'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// Hourly (worker.ts): invoice card payments still waiting on the gateway (docs/invoice-online-payment-2026-12.md).
export async function POST(req: Request) {
  if (!isInternalJobRequest(req)) return json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  return json(await settlePendingInvoicePayments(), { headers: NO_STORE })
}

import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { readPaymentProof } from '@/lib/payment-proof-storage'
import { routeError } from '@/lib/api-error'

// A balance transfer receipt's picture, for staff only (receivables.view; docs/balance-payment-2026-12.md). Never
// cached, never run, never framed by another site.
export async function GET(_req: Request, { params }: { params: Promise<{ userId: string; proofId: string }> }) {
  try {
    await requirePermission('receivables.view')
    const { userId, proofId } = await params
    const proof = await db.invoicePaymentProof.findUnique({ where: { id: proofId.slice(0, 40) } })
    if (!proof || proof.invoiceId !== null || proof.userId !== userId) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
    const file = await readPaymentProof(proof.key)
    if (!file) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
    return new Response(file.body as BodyInit, { headers: { 'Content-Type': file.contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox", 'Content-Disposition': 'inline' } })
  } catch (e) { return routeError(e, 'Unable to load the receipt', 400, { 'Cache-Control': 'no-store' }) }
}

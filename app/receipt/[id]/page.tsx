import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { canViewOrder } from '@/lib/order-access'
import { buildReceipt } from '@/lib/pos-receipt'
import Receipt from '@/components/pos-receipt'
import ReceiptPrintButton from '@/components/receipt-print-button'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Receipt', robots: { index: false, follow: false } }

// The customer's copy of a till receipt (lib/pos-receipt.ts): the link on the emailed or WhatsApp receipt
// (/receipt/<id>?t=<view code>), the signed-in customer, or staff. Anyone else gets "not found" (no hint that the sale
// exists). "Print or save as PDF" uses the browser's own print, which saves a PDF.
export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ id }, { t }, viewer] = await Promise.all([params, searchParams, getCurrentUser().catch(() => null)])
  const order = await db.order.findFirst({ where: { id, channel: 'pos' }, select: { id: true, orderNumber: true, userId: true, email: true } })
  if (!order) notFound()
  const staff = !!viewer && (hasPermission(viewer, 'orders.view') || hasPermission(viewer, 'pos.sell'))
  if (!staff && !canViewOrder(order, { userId: viewer?.id, token: t })) notFound()
  const receipt = await buildReceipt({ id: order.id })
  if (!receipt) notFound()
  return (
    <main style={{ padding: '24px 16px 48px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, background: '#f3f4f6', minHeight: '70vh' }}>
      <Receipt data={receipt} paper="80" printable />
      <ReceiptPrintButton />
    </main>
  )
}

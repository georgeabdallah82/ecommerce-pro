import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { invoiceDocument } from '@/lib/invoice-doc'
import { canPayOnline, invoiceForLink } from '@/lib/invoice-online'
import BillPayClient from '@/components/bill-pay-client'
import s from '@/app/order/success/success.module.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Pay invoice', robots: { index: false, follow: false }, referrer: 'no-referrer' }

const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// "Pay by card" for one invoice, from its private link (docs/invoice-online-payment-2026-12.md). The same code as the
// link opens it; an invoice that can't be paid online (paid, voided, no card gateway) goes back to the invoice.
export default async function PayBillPage({ params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  const found = await invoiceForLink(id, token).catch(() => null)
  if (!found) notFound()
  const back = `/bill/${encodeURIComponent(found.invoice.id)}/${encodeURIComponent(token)}`
  if (found.state !== 'on') redirect(back)
  const doc = await invoiceDocument(found.invoice.id)
  if (!(await canPayOnline(found.invoice, doc.due))) redirect(back)
  const due = money(doc.due, doc.currency)
  return (
    <main className={s.page}>
      <div className={s.wrap}>
        <section className={s.card}>
          <h1 className={s.title}>Invoice {doc.number}</h1>
          <p className={s.lead}>From {doc.shop.name}, for {doc.customer.name}.</p>
          <div className={s.totals}>
            <div><span>Invoice total</span><strong dir="ltr">{money(doc.total, doc.currency)}</strong></div>
            {doc.paid > 0 && <div><span>Already paid</span><strong dir="ltr">{money(doc.paid, doc.currency)}</strong></div>}
            <div className={s.grand}><span>To pay now</span><span dir="ltr">{due}</span></div>
          </div>
          <BillPayClient id={doc.id} token={token} label={`Pay ${due} by card`} buttonClassName={`${s.btn} ${s.btnPrimary}`} />
          <p className={s.small}>You will enter your card on the bank&apos;s secure page, then come back to your invoice. <a href={back}>Back to the invoice</a></p>
        </section>
      </div>
    </main>
  )
}

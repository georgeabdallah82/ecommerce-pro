import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { invoiceDocument } from '@/lib/invoice-doc'
import { invoiceForLink } from '@/lib/invoice-online'
import { payOptions } from '@/lib/invoice-proof'
import BillPayClient from '@/components/bill-pay-client'
import BillTransferClient from '@/components/bill-transfer-client'
import s from '@/app/order/success/success.module.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Pay invoice', robots: { index: false, follow: false }, referrer: 'no-referrer' }

const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Paying one invoice from its private link: by card (docs/invoice-online-payment-2026-12.md) and, when the owner takes
// transfers, by bank, Whish or OMT with a receipt (docs/invoice-transfer-proof-2026-12.md). The same code as the link
// opens it; an invoice that can't be paid here (paid, voided, neither way set up) goes back to the invoice.
export default async function PayBillPage({ params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  const found = await invoiceForLink(id, token).catch(() => null)
  if (!found) notFound()
  const back = `/bill/${encodeURIComponent(found.invoice.id)}/${encodeURIComponent(token)}`
  if (found.state !== 'on') redirect(back)
  const doc = await invoiceDocument(found.invoice.id)
  const options = await payOptions(found.invoice, doc.due)
  if (!options.card && !options.bank) redirect(back)
  const bank = options.bank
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
          {options.card && <>
            <BillPayClient id={doc.id} token={token} label={`Pay ${due} by card`} buttonClassName={`${s.btn} ${s.btnPrimary}`} />
            <p className={s.small}>You will enter your card on the bank&apos;s secure page, then come back to your invoice.</p>
          </>}
          <p className={s.small}><a href={back}>Back to the invoice</a></p>
        </section>
        {bank && <section className={s.card} id="transfer" aria-labelledby="transfer-title">
          <h2 id="transfer-title" className={s.title}>Pay by {bank.label || 'bank transfer'}</h2>
          <ul className={s.items}>
            {bank.bankName && <li><span>Bank</span><strong>{bank.bankName}</strong></li>}
            {bank.accountName && <li><span>Account name</span><strong>{bank.accountName}</strong></li>}
            {bank.iban && <li style={{ flexWrap: 'wrap', rowGap: 4 }}><span>Account or IBAN</span><strong dir="ltr" style={{ overflowWrap: 'anywhere' }}>{bank.iban}</strong></li>}
            <li><span>Amount</span><strong dir="ltr">{due}</strong></li>
            <li><span>Reference</span><strong>{doc.number}</strong></li>
          </ul>
          {bank.instructions && <p className={s.small}>{bank.instructions}</p>}
          <p className={s.lead}>Already sent it? Send us the receipt and we will confirm the payment.</p>
          <BillTransferClient id={doc.id} token={token} due={due} buttonClassName={`${s.btn} ${options.card ? '' : s.btnPrimary}`} />
        </section>}
      </div>
    </main>
  )
}

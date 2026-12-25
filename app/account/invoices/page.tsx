import { lbpText } from '@/lib/lbp-invoice'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { money } from '@/lib/config'
import { StoreFooter } from '@/components/store-footer'
import { getLang, getT } from '@/lib/i18n-server'
import { dateLocale } from '@/lib/i18n'
import { customerAccountView } from '@/lib/customer-account-view'
import { balancePayState } from '@/lib/balance-payment'
import AccountBalancePay from '@/components/account-balance-pay'

export const dynamic = 'force-dynamic'

// A customer's invoices and quotes with the shop (docs/customer-account-invoices-2026-12.md): what they owe, what is
// overdue, their credit, each invoice with its link to view and pay, and quotes waiting for their answer. They can pay
// the whole balance here, by card or with a transfer receipt (docs/balance-payment-2026-12.md).
export default async function AccountInvoices({ searchParams }: { searchParams: Promise<{ payment?: string }> }) {
  const u = await getCurrentUser()
  if (!u) redirect('/account/login?next=/account/invoices')
  const t = await getT()
  const locale = dateLocale(await getLang())
  const [view, pay, sp] = await Promise.all([customerAccountView(u.id), balancePayState(u.id), searchParams])
  const result = sp.payment === 'paid' ? t('Thank you! Your card payment was received.') : sp.payment === 'failed' ? t('The card payment did not go through. You can try again.') : sp.payment === 'pending' ? t('We are waiting for the bank to confirm your payment. This page will show it once it does.') : ''
  const bank = pay.bank
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const STATUS: Record<string, string> = { overdue: t('Overdue'), paid: t('Paid'), cancelled: t('Cancelled') }
  return <><main className="section"><div className="container">
    <Link className="textLink" href="/account">{t('Back to account')}</Link>
    <div className="sectionHead"><div><span className="muted">{t('ACCOUNT')}</span><h1 className="h2">{t('Invoices and quotes')}</h1></div></div>
    {!view ? <div className="card empty"><p className="muted">{t('No invoices yet.')}</p></div> : <>
      <div className="accountQuick">
        <div className="card accountTile"><span className="muted">{t('You owe')}</span><strong dir="ltr">{money(view.owed, view.currency)}</strong></div>
        <div className="card accountTile"><span className="muted">{t('Overdue')}</span><strong dir="ltr">{money(view.overdue, view.currency)}</strong></div>
        {view.credit > 0 && <div className="card accountTile"><span className="muted">{t('Your credit')}</span><strong dir="ltr">{money(view.credit, view.currency)}</strong></div>}
      </div>
      {result && <div className={sp.payment === 'failed' ? 'alert danger' : 'alert'} role="status" style={{ marginTop: 14 }}>{result}</div>}
      {(pay.card || bank) && <section className="card accountRecent" id="pay-balance" aria-labelledby="pay-balance-title" style={{ padding: 18 }}>
        <h2 className="accountTitle" id="pay-balance-title">{t('Pay your balance')}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{t('Pay everything you owe, {amount}, in one go. It goes to your oldest invoices first.', { amount: money(pay.owed, pay.currency) })}</p>
        {pay.pendingCard > 0 && <p className="muted small">{t('A card payment you started is still waiting for the bank. Check back before paying again.')}</p>}
        {pay.waitingProofs > 0 && <p className="muted small">{t('We have your transfer receipt and will confirm it soon.')}</p>}
        {bank && <ul className="muted small" style={{ margin: '0 0 12px', paddingInlineStart: 18 }}>
          <li>{t('Pay by {method}', { method: bank.label || t('bank transfer') })}</li>
          {bank.bankName && <li>{t('Bank')}: <strong>{bank.bankName}</strong></li>}
          {bank.accountName && <li>{t('Account name')}: <strong>{bank.accountName}</strong></li>}
          {bank.iban && <li>{t('Account or IBAN')}: <strong dir="ltr" style={{ overflowWrap: 'anywhere' }}>{bank.iban}</strong></li>}
          {bank.instructions && <li>{bank.instructions}</li>}
        </ul>}
        <AccountBalancePay card={pay.card} transfer={!!bank} txt={{
          payCard: t('Pay {amount} by card', { amount: money(pay.owed, pay.currency) }), starting: t('Starting payment…'), opening: t('Opening the secure payment page…'),
          cardNote: t('You will enter your card on the bank\'s secure page, then come back here.'), startFailed: t('Unable to start the payment right now. Please try again.'), pageFailed: t('The secure payment page could not load. Please try again.'),
          transferToggle: t('Paid by transfer? Send the receipt'), file: t('Screenshot of the transfer'), fileHint: t('(JPG, PNG or WebP, up to 5 MB)'),
          amount: t('Amount you sent'), amountHint: t('(optional, you owe {amount})', { amount: money(pay.owed, pay.currency) }), note: t('Note'), noteHint: t('(optional, like the transfer reference)'),
          send: t('Send the receipt'), sending: t('Sending…'), sent: t('Thank you! We have your receipt and will confirm the payment soon.'), sendFailed: t('We could not save your receipt right now. Please try again.'),
        }} />
      </section>}
      {view.quotes.length > 0 && <section className="accountRecent" aria-labelledby="quotes-title">
        <h2 className="accountTitle" id="quotes-title">{t('Quotes waiting for your answer')}</h2>
        <div className="grid" style={{ gap: 10 }}>{view.quotes.map(q => (
          <a href={q.link} className="card orderCard" key={q.id} aria-label={`${q.number}, ${money(q.total, q.currency)}, ${t('Valid until {date}', { date: day(q.validUntil) })}`}>
            <div><strong dir="ltr" style={{ whiteSpace: 'nowrap' }}>{q.number}</strong><span className="muted">{t('Valid until {date}', { date: day(q.validUntil) })}</span></div>
            <div><span className="pill">{t('View')}</span><strong dir="ltr">{money(q.total, q.currency)}</strong></div>
          </a>
        ))}</div>
      </section>}
      <section className="accountRecent" aria-labelledby="invoices-title">
        <h2 className="accountTitle" id="invoices-title">{t('Your invoices')}</h2>
        {!view.invoices.length ? <div className="card empty"><p className="muted">{t('No invoices yet.')}</p></div> : <div className="grid" style={{ gap: 10 }}>{view.invoices.map(i => {
          const body = <>
            <div><strong dir="ltr" style={{ whiteSpace: 'nowrap' }}>{i.number}</strong><span className="muted">{day(i.issuedOn)} · {i.status === 'open' ? t('Due {date}', { date: day(i.dueOn) }) : STATUS[i.status]}{i.due > 0 && i.due < i.total ? ` · ${t('Left to pay {amount}', { amount: money(i.due, view.currency) })}` : ''}</span></div>
            <div><span className="pill" data-status={i.status === 'paid' ? 'DELIVERED' : i.status === 'cancelled' ? 'CANCELLED' : i.status === 'overdue' ? 'PENDING' : 'CONFIRMED'}>{i.link ? (i.due > 0 ? t('View and pay') : t('View')) : STATUS[i.status] || t('Invoice')}</span><strong dir="ltr">{money(i.total, view.currency)}</strong>{i.lbpTotal !== null && <span className="muted" dir="ltr" style={{ display: 'block', fontSize: 12 }}>{lbpText(i.lbpTotal)}</span>}</div>
          </>
          return i.link ? <a href={i.link} className="card orderCard" key={i.id} aria-label={`${i.number}, ${money(i.total, view.currency)}, ${i.due > 0 ? t('View and pay') : t('View')}`}>{body}</a> : <div className="card orderCard" key={i.id}>{body}</div>
        })}</div>}
        <p className="muted small">{t('Need a copy of an invoice without a link? Contact us.')}</p>
      </section>
    </>}
  </div></main><StoreFooter /></>
}

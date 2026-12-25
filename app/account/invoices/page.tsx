import { lbpText } from '@/lib/lbp-invoice'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { money } from '@/lib/config'
import { StoreFooter } from '@/components/store-footer'
import { getLang, getT } from '@/lib/i18n-server'
import { dateLocale } from '@/lib/i18n'
import { customerAccountView } from '@/lib/customer-account-view'

export const dynamic = 'force-dynamic'

// A customer's invoices and quotes with the shop (docs/customer-account-invoices-2026-12.md): what they owe, what is
// overdue, their credit, each invoice with its link to view and pay, and quotes waiting for their answer.
export default async function AccountInvoices() {
  const u = await getCurrentUser()
  if (!u) redirect('/account/login')
  const t = await getT()
  const locale = dateLocale(await getLang())
  const view = await customerAccountView(u.id)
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

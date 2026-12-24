'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Plus } from 'lucide-react'
import { money } from '@/lib/config'
import { api, InvoiceDialog } from './admin-receivables'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Customer accounts > Quotes (docs/customer-quotes-2026-12.md): every quote, its customer, total, dates and where it
// stands, with "New quote".
type QuoteRow = { id: string; number: string; userId: string; customer: string; total: number; currency: string; issuedOn: string; validUntil: string; state: 'open' | 'expired' | 'accepted' | 'declined' | 'cancelled'; invoice: { id: string; number: string } | null }
const STATE: Record<QuoteRow['state'], string> = { open: 'Open', expired: 'Expired', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled' }
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export default function AdminQuotes() {
  const [data, setData] = useState<{ quotes: QuoteRow[]; currency: string; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [show, setShow] = useState<'open' | 'all'>('open')
  const [creating, setCreating] = useState(false)
  const load = useCallback(async () => { try { setData(await api('/api/admin/receivables/quotes')); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/receivables/quotes').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  const rows = useMemo(() => (data?.quotes ?? []).filter(q => show === 'all' || q.state === 'open'), [data, show])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading quotes…</p></div>
  return (
    <div className={s.page}>
      <Link className={ui.textLink} href="/admin/receivables"><ArrowLeft size={14} aria-hidden="true" /> Customer accounts</Link>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Quotes</h1>
          <p className={ui.muted}>Prices you offer customers. They accept from the quote&apos;s link and it becomes an invoice. Until then they owe nothing.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" /> New quote</button></div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      <div className={ui.card}>
        <div className={s.filter}>
          <label>Show <select className={ui.selectCompact} value={show} onChange={e => setShow(e.target.value as 'open' | 'all')}><option value="open">Open</option><option value="all">All</option></select></label>
        </div>
        {rows.length === 0 ? <p className={ui.empty}>{show === 'open' ? 'No open quotes.' : 'No quotes yet.'}</p> : (
          <div tabIndex={0} role="region" aria-label="Quotes">
            <table className={ui.table}>
              <thead><tr><th>Quote</th><th>Customer</th><th>Date</th><th>Valid until</th><th className={s.num}>Total</th><th>Status</th></tr></thead>
              <tbody>{rows.map(q => (
                <tr key={q.id}>
                  <td data-label="Quote"><Link className={ui.textLink} href={`/admin/receivables/quotes/${encodeURIComponent(q.id)}`}>{q.number}</Link></td>
                  <td data-label="Customer"><Link className={ui.textLink} href={`/admin/receivables/${encodeURIComponent(q.userId)}`}>{q.customer}</Link></td>
                  <td data-label="Date">{day(q.issuedOn)}</td>
                  <td data-label="Valid until" className={q.state === 'expired' ? s.late : undefined}>{day(q.validUntil)}</td>
                  <td data-label="Total" className={s.num}>{money(q.total, q.currency)}</td>
                  <td data-label="Status">{STATE[q.state]}{q.invoice && <> · <Link className={ui.textLink} href={`/admin/receivables/invoice/${encodeURIComponent(q.invoice.id)}`}>{q.invoice.number}</Link></>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      {creating && <InvoiceDialog kind="quote" preset={{}} currency={data.currency} onClose={() => setCreating(false)} onDone={async number => { setCreating(false); await load(); setNotice(`Quote ${number} saved. Open it to send the customer its link.`) }} />}
    </div>
  )
}

'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { METHOD_LABELS, type StatementLine } from '@/lib/payables'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'
import RecordTimeline from './record-timeline'

// A supplier's statement (docs/erp-payables-2026-12.md): what was owed at the start, every bill and payment in the
// dates chosen with the running balance, and what is owed at the end. Prints on one page; CSV for the accountant.

type Statement = { supplierName: string; currency: string; currencies: string[]; from: string; to: string; opening: number; closing: number; billed: number; paid: number; lines: StatementLine[] }
const iso = (d: Date) => d.toISOString().slice(0, 10)

export default function SupplierStatement({ supplier, currency: initialCurrency }: { supplier: string; currency: string }) {
  // The last 90 days, counted from when the page was opened.
  const [today] = useState(() => iso(new Date()))
  const [from, setFrom] = useState(() => iso(new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86_400_000)))
  const [to, setTo] = useState(today)
  const [currency, setCurrency] = useState(initialCurrency)
  const [data, setData] = useState<Statement | null>(null)
  const [error, setError] = useState('')
  const query = `supplier=${encodeURIComponent(supplier)}&from=${from}&to=${to}${currency ? `&currency=${currency}` : ''}`

  // Loads again when the dates or currency change; an answer for dates no longer shown is dropped.
  useEffect(() => {
    let live = true
    fetchRead(`/api/admin/payables/statement?${query}`, { cache: 'no-store' })
      .then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) }))
      .then(({ ok, d }) => { if (!live) return; if (ok) { setData(d); setError('') } else setError(d.error || 'Could not load the statement.') }, () => { if (live) setError('Could not load the statement.') })
    return () => { live = false }
  }, [query])

  if (!supplier) return <div className={s.page}><p>Choose a supplier from <Link className={ui.textLink} href="/admin/payables">Supplier bills</Link>.</p></div>

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <Link className={`${ui.textLink} ${s.noPrint}`} href="/admin/payables"><ArrowLeft size={15} aria-hidden="true" /> Supplier bills</Link>
          <span className={`${ui.muted} ${ui.tiny}`} style={{ display: 'block', marginTop: 10 }}>SUPPLIER STATEMENT</span>
          <h1 className={ui.heading}>{data?.supplierName || supplier}</h1>
          {data && <p className={ui.muted}>{data.from} to {data.to}{data.currency ? ` · ${data.currency}` : ''}</p>}
        </div>
        <div className={s.actions}>
          <a className={`${ui.btn} ${ui.btnSecondary}`} href={`/api/admin/payables/statement?${query}&format=csv`}><Download size={15} aria-hidden="true" /> CSV</a>
          <button className={ui.btn} onClick={() => window.print()}><Printer size={15} aria-hidden="true" /> Print</button>
        </div>
      </div>

      <div className={`${ui.card} ${s.statementHead} ${s.noPrint}`}>
        <label>From<input className={ui.inputCompact} type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
        <label>To<input className={ui.inputCompact} type="date" value={to} min={from} max={today} onChange={e => setTo(e.target.value)} /></label>
        {data && data.currencies.length > 1 && <label>Currency<select className={ui.selectCompact} value={data.currency} onChange={e => setCurrency(e.target.value)}>{data.currencies.map(c => <option key={c}>{c}</option>)}</select></label>}
      </div>

      {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}
      {data && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Statement">
          <table className={ui.table}>
            <caption className={ui.srOnly}>Statement for {data.supplierName}</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col">Number</th><th scope="col" className={s.num}>Billed</th><th scope="col" className={s.num}>Paid</th><th scope="col" className={s.num}>Balance</th></tr></thead>
            <tbody>
              <tr><td>{data.from}</td><td colSpan={4}><strong>Owed at the start</strong></td><td className={s.num}><strong>{money(data.opening, data.currency)}</strong></td></tr>
              {data.lines.length === 0 && <tr><td colSpan={6} className={ui.muted}>No bills or payments in these dates.</td></tr>}
              {data.lines.map(l => (
                <tr key={`${l.kind}-${l.id}`} className={l.voided ? s.voided : undefined}>
                  <td>{l.date}</td>
                  <td>{l.kind === 'BILL' ? 'Bill' : `Payment${l.method ? `, ${METHOD_LABELS[l.method as keyof typeof METHOD_LABELS] || l.method}` : ''}`}{l.reference && <span className={ui.muted}> · {l.reference}</span>}{l.voided && <div className={`${s.note} ${s.late}`}>Voided: {l.voidReason}</div>}</td>
                  <td>{l.number}</td>
                  <td className={s.num}>{l.billed ? money(l.billed, data.currency) : ''}</td>
                  <td className={s.num}>{l.paid ? money(l.paid, data.currency) : ''}</td>
                  <td className={s.num}>{money(l.balance, data.currency)}</td>
                </tr>
              ))}
              <tr><td>{data.to}</td><td colSpan={2}><strong>{data.closing < 0 ? 'Paid ahead at the end' : 'Owed at the end'}</strong></td><td className={s.num}>{money(data.billed, data.currency)}</td><td className={s.num}>{money(data.paid, data.currency)}</td><td className={s.num}><strong>{money(Math.abs(data.closing), data.currency)}</strong></td></tr>
            </tbody>
          </table>
        </div>
      )}
      {/* Who recorded each bill and payment, and the purchase orders (components/record-timeline.tsx). Not printed. */}
      {data && <div className={`${ui.card} ${s.noPrint} ${s.timelineCard}`}><RecordTimeline type="supplier" id={data.supplierName} title="Timeline" /></div>}
    </div>
  )
}

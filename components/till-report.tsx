'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { AlertTriangle, Download, FileSpreadsheet } from 'lucide-react'
import { money } from '@/lib/config'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import type { TillReport as Report } from '@/lib/pos-report-compute'
import { csvOf, tillReportSheets } from '@/lib/pos-report-sheets'
import { buildXlsx } from '@/lib/xlsx'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-profit.module.css'

// Reports › POS (lib/pos-report.ts): the shop's sales at the counter over the chosen dates, with refunds, profit,
// payment methods, cashiers, registers, busy hours and products, and the online store to compare. Downloads: an Excel
// workbook with every table, or one table as CSV.
type Data = { range: { since: string; until: string; days: number }; report: Report & { currency: string; timezone: string } }
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function Line({ label, value, strong, sub }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean; sub?: boolean }) {
  return <div className={`${s.line} ${strong ? s.lineStrong : ''} ${sub ? s.lineSub : ''}`}><span>{label}</span><span>{value}</span></div>
}

export default function TillReport({ query, reloadKey }: { query: string; reloadKey: number }) {
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    fetchRead(`/api/admin/reports/till?${query}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Unable to load the POS report'); if (live) setData(d) })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Unable to load the POS report') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [query, reloadKey])

  if (loading && !data) return <div className={`${ui.card} ${s.skeleton}`} />
  if (error) return <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>
  if (!data) return null
  const r = data.report, sum = r.summary
  const m = (cents: number) => money(cents, r.currency)
  const from = dayLabel(data.range.since), to = dayLabel(new Date(new Date(data.range.until).getTime() - 86400000).toISOString())
  const sheets = tillReportSheets(r, { from, to, currency: r.currency })
  const sheet = (name: string) => sheets.find(x => x.name === name)!.rows
  const stamp = data.range.since.slice(0, 10) + '_' + new Date(new Date(data.range.until).getTime() - 86400000).toISOString().slice(0, 10)
  const csvButton = (name: string, file: string) => <button type="button" className={ui.iconBtn} title={`Download ${name} as CSV`} aria-label={`Download ${name} as CSV`} onClick={() => save(`pos-${file}-${stamp}.csv`, csvOf(sheet(name)), 'text/csv;charset=utf-8')}><Download size={15} /></button>
  const head = (title: string, name: string, file: string) => <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><h3>{title}</h3>{csvButton(name, file)}</div>

  return <div className={s.wrap}>
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
      <p className={ui.muted} style={{ margin: 0 }}>{from} to {to} · amounts in {r.currency} · hours and days in {r.timezone} · sales on the day made, refunds on the day given</p>
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}><Link className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} href="/admin/pos/day">One day in full</Link>
      <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => save(`pos-report-${stamp}.xlsx`, buildXlsx(sheets) as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}><FileSpreadsheet size={14} /> Download Excel</button></span>
    </div>
    {sum.sales === 0 && sum.refundCount === 0 ? <div className={ui.alert}>No POS sales in these dates.</div> : null}
    {sum.costMissingUnits > 0 && <div className={s.estimate}><AlertTriangle size={16} /><div><strong>Profit is an estimate, probably too high.</strong> {sum.costMissingUnits} unit{sum.costMissingUnits === 1 ? '' : 's'} sold with no cost entered on the product.</div></div>}

    <div className={s.big}>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>Net sales at the POS</span><strong>{m(sum.net)}</strong><small className={ui.muted}>{sum.sales} sale{sum.sales === 1 ? '' : 's'} · average {m(sum.average)}</small></div>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>Gross profit</span><strong className={sum.profit < 0 ? s.negative : ''}>{m(sum.profit)}</strong><small className={ui.muted}>{sum.margin === null ? 'No sales' : `${sum.margin}% of net sales`}, before running costs</small></div>
    </div>

    <section className={`${ui.card} ${s.card}`}>
      {head('Sales', 'Summary', 'summary')}
      <div className={s.lines}>
        <Line label={`Gross sales (${sum.items} item${sum.items === 1 ? '' : 's'})`} value={m(sum.gross)} />
        <Line sub label="Discounts given (already taken off)" value={m(sum.discounts)} />
        <Line label={`Refunds (${sum.refundCount} return${sum.refundCount === 1 ? '' : 's'})`} value={`- ${m(sum.refunds)}`} />
        <Line label="Net sales" value={m(sum.net)} strong />
        <Line label="Cost of goods (items sold, less items back on the shelf)" value={`- ${m(sum.cost)}`} />
        <Line label="Gross profit" value={m(sum.profit)} strong />
        {sum.lbpTaken > 0 && <Line sub label="Pounds taken in cash" value={`${sum.lbpTaken.toLocaleString('en-US')} LBP`} />}
      </div>
    </section>

    <section className={`${ui.card} ${s.card}`}>
      <h3>Till and online</h3>
      <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Till and online compared</caption>
        <thead><tr><th scope="col">Channel</th><th scope="col">Orders</th><th scope="col">Net sales</th><th scope="col">Net per order</th></tr></thead>
        <tbody>
          <tr><td data-cell="primary"><strong>POS (shop)</strong></td><td>{r.channels.till.orders}</td><td>{m(r.channels.till.net)}</td><td>{m(r.channels.till.average)}</td></tr>
          <tr><td data-cell="primary"><strong>Online</strong></td><td>{r.channels.online.orders}</td><td>{m(r.channels.online.net)}</td><td>{m(r.channels.online.average)}</td></tr>
        </tbody></table></div>
      {r.channels.tillShare !== null && <p className={ui.muted}>The POS made {r.channels.tillShare}% of net sales. Online: orders placed and not cancelled, less refunds.</p>}
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('Payment methods', 'Payment methods', 'payments')}
      <div className={s.lines}>
        {r.methods.length ? r.methods.map(x => <Line key={x.method} label={MONEY_LABEL[x.method] ?? x.method} value={m(x.amount)} />) : <p className={ui.muted}>No payments.</p>}
        {r.refundMethods.map(x => <Line key={`r-${x.method}`} sub label={`Refunded · ${MONEY_LABEL[x.method] ?? x.method}`} value={`- ${m(x.amount)}`} />)}
      </div>
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('Cashiers', 'Cashiers', 'cashiers')}
      <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Sales by cashier</caption>
        <thead><tr><th scope="col">Cashier</th><th scope="col">Sales</th><th scope="col">Discounts</th><th scope="col">Refunds</th><th scope="col">Net sales</th><th scope="col">Average</th></tr></thead>
        <tbody>{r.cashiers.map(x => <tr key={x.name}><td data-cell="primary"><strong>{x.name}</strong></td><td>{x.sales}</td><td>{m(x.discounts)}</td><td>{x.refundCount ? `${m(x.refunds)} (${x.refundCount})` : m(0)}</td><td>{m(x.net)}</td><td>{m(x.average)}</td></tr>)}</tbody></table></div>
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('Registers', 'Registers', 'registers')}
      <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Sales by register</caption>
        <thead><tr><th scope="col">Register</th><th scope="col">Sales</th><th scope="col">Refunds</th><th scope="col">Net sales</th></tr></thead>
        <tbody>{r.registers.map(x => <tr key={x.name}><td data-cell="primary"><strong>{x.name}</strong></td><td>{x.sales}</td><td>{m(x.refunds)}</td><td>{m(x.net)}</td></tr>)}</tbody></table></div>
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('By day', 'By day', 'days')}
      <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Sales by day</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Sales</th><th scope="col">Gross</th><th scope="col">Refunds</th><th scope="col">Net</th></tr></thead>
        <tbody>{r.days.map(x => <tr key={x.day}><td data-cell="primary"><strong>{x.day}</strong></td><td>{x.sales}</td><td>{m(x.gross)}</td><td>{m(x.refunds)}</td><td>{m(x.net)}</td></tr>)}</tbody></table></div>
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('Busy hours', 'Hours', 'hours')}
      {r.hours.length ? <div className={s.lines}>{(() => { const top = Math.max(...r.hours.map(h => h.gross), 1); return r.hours.map(h => <div key={h.hour} className={s.line}><span>{String(h.hour).padStart(2, '0')}:00 · {h.sales} sale{h.sales === 1 ? '' : 's'}</span><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span aria-hidden="true" style={{ display: 'inline-block', height: 8, width: `${Math.max(4, Math.round((h.gross / top) * 120))}px`, background: 'currentColor', opacity: 0.35, borderRadius: 4 }} />{m(h.gross)}</span></div>) })()}</div> : <p className={ui.muted}>No sales.</p>}
    </section>

    <section className={`${ui.card} ${s.card}`}>
      {head('Products', 'Products', 'products')}
      <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Products sold at the POS</caption>
        <thead><tr><th scope="col">Product</th><th scope="col">Sold</th><th scope="col">Returned</th><th scope="col">Net sales</th><th scope="col">Profit</th></tr></thead>
        <tbody>{r.products.slice(0, 50).map(x => <tr key={x.productId}><td data-cell="primary"><strong>{x.name}</strong></td><td>{x.units}</td><td>{x.returned || ''}</td><td>{m(x.net)}</td><td>{x.profit === null ? <span className={s.notEntered}>Cost not entered</span> : <span className={x.profit < 0 ? s.negative : ''}>{m(x.profit)}</span>}</td></tr>)}</tbody></table></div>
      {r.products.length > 50 && <p className={ui.muted}>The top 50 by net sales; the Excel and CSV downloads have all {r.products.length}.</p>}
    </section>
  </div>
}

'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ChevronLeft, ChevronRight, FileSpreadsheet, Printer } from 'lucide-react'
import { money } from '@/lib/config'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import type { PosDayReport } from '@/lib/pos-activity'
import { posDaySheets } from '@/lib/pos-day-sheets'
import { buildXlsx } from '@/lib/xlsx'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-pos-day.module.css'

// Admin › POS › Day report (GET /api/admin/reports/pos-day): one day at the POS in full. The totals, every shift and
// its drawer, cashiers, registers, payment methods and hours, then every sale, return and cash movement, everything
// a manager approved, rate changes, and the whole day in order. Print it, or download it all as Excel.
const shiftDay = (ymd: string, n: number) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10) }
const title = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function AdminPosDay({ initialDay, today }: { initialDay: string; today: string }) {
  const [day, setDay] = useState(initialDay)
  const [data, setData] = useState<PosDayReport | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    fetchRead(`/api/admin/reports/pos-day?date=${day}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Unable to load the day report'); return d.report as PosDayReport })
      .then(r => { if (live) { setData(r); setError('') } }, e => { if (live) setError(e instanceof Error ? e.message : 'Unable to load the day report') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [day])
  const go = (next: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || next === day) return
    setLoading(true); setDay(next)
    try { window.history.replaceState(null, '', `?date=${next}`) } catch {}
  }

  const r = data && data.day === day ? data : null
  const m = (cents: number | null | undefined) => cents === null || cents === undefined ? '—' : money(cents, r?.currency)
  const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${money(Math.abs(cents), r?.currency)}`
  const lbp = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString('en-US')} LBP`
  const at = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: r?.timezone }).format(new Date(iso)) : '—'
  const atFull = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: r?.timezone }).format(new Date(iso)) : ''
  const paid = (list: { method: string; amount: number; lbp: number | null }[]) => list.map(t => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${lbp(t.lbp)}` : `${MONEY_LABEL[t.method] ?? t.method} ${m(t.amount)}`).join(' + ')
  const diffClass = (n: number | null | undefined) => !n ? s.ok : n > 0 ? s.over : s.short

  const t = r?.totals, sum = r?.summary.summary
  const diffTotal = r ? r.shifts.reduce((n, x) => n + (x.difference?.cents ?? 0), 0) : 0
  const openShifts = r ? r.shifts.filter(x => x.status !== 'CLOSED').length : 0

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href="/admin/pos">POS</Link> › Day report</p>
          <h1 className={ui.title}>POS day report</h1>
          <p className={ui.muted} style={{ margin: 0 }}>{title(day)}{r ? ` · times in ${r.timezone} · amounts in ${r.currency}` : ''}</p>
        </div>
        <div className={s.controls}>
          <button type="button" className={ui.iconBtn} onClick={() => go(shiftDay(day, -1))} aria-label="Previous day" title="Previous day"><ChevronLeft size={16}/></button>
          <label className={ui.srOnly} htmlFor="pos-day">Day</label>
          <input id="pos-day" type="date" className={`${ui.input} ${ui.inputCompact}`} value={day} max={today} onChange={e => go(e.target.value)}/>
          <button type="button" className={ui.iconBtn} onClick={() => go(shiftDay(day, 1))} disabled={day >= today} aria-label="Next day" title="Next day"><ChevronRight size={16}/></button>
          {day !== today ? <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => go(today)}>Today</button> : null}
          <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => window.print()} disabled={!r}><Printer size={14}/> Print</button>
          <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={!r} onClick={() => r && save(`pos-day-${r.day}.xlsx`, buildXlsx(posDaySheets(r, atFull)) as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}><FileSpreadsheet size={14}/> Excel</button>
        </div>
      </div>

      {error ? <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div> : null}
      {loading && !r ? <div className={`${ui.card} ${s.skeleton}`} aria-busy="true"/> : null}

      {r && t && sum ? (<div className={s.body} aria-busy={loading}>
        {t.sales === 0 && t.returns === 0 && !r.shifts.length && !r.movements.length ? <div className={ui.alert}>Nothing happened at the POS on this day.</div> : null}
        {openShifts ? <div className={ui.alert}>{openShifts} register{openShifts === 1 ? ' is' : 's are'} still open: {openShifts === 1 ? 'its' : 'their'} drawer is not counted yet, so the figures can still change.</div> : null}

        <div className={s.kpis}>
          <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Net sales</span><strong>{m(t.net)}</strong><small className={ui.muted}>{t.sales} sale{t.sales === 1 ? '' : 's'} · average {m(t.average)}</small></div>
          <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Gross profit</span><strong>{m(sum.profit)}</strong><small className={ui.muted}>{sum.margin === null ? 'No sales' : `${sum.margin}% of net sales`}{sum.costMissingUnits ? ` · ${sum.costMissingUnits} unit${sum.costMissingUnits === 1 ? '' : 's'} with no cost` : ''}</small></div>
          <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Returns</span><strong>{t.refunds ? `−${m(t.refunds)}` : m(0)}</strong><small className={ui.muted}>{t.returns} return{t.returns === 1 ? '' : 's'} · {t.unitsReturned} item{t.unitsReturned === 1 ? '' : 's'}{t.damaged ? `, ${t.damaged} damaged` : ''}</small></div>
          <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Drawers</span><strong className={diffClass(diffTotal)}>{diffTotal ? signed(diffTotal) : 'Exact'}</strong><small className={ui.muted}>{r.shifts.length} shift{r.shifts.length === 1 ? '' : 's'}{openShifts ? `, ${openShifts} still open` : ''}</small></div>
        </div>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Totals</h2>
          <dl className={s.grid}>
            <div><dt>Total sold</dt><dd>{m(t.gross)}</dd></div>
            <div><dt>Items sold</dt><dd>{t.units}</dd></div>
            <div><dt>Discounts given</dt><dd>{m(t.discounts)}</dd></div>
            <div><dt>Refunds</dt><dd>{t.refunds ? `−${m(t.refunds)}` : m(0)}</dd></div>
            <div><dt>Net sales</dt><dd>{m(t.net)}</dd></div>
            <div><dt>Cost of goods</dt><dd>{m(sum.cost)}</dd></div>
            <div><dt>Pounds taken</dt><dd>{lbp(t.lbpTaken)}</dd></div>
            <div><dt>Manager approvals</dt><dd>{r.approvals.length}</dd></div>
            {t.accountReceivedTotal ? <div><dt>Account payments received</dt><dd>{m(t.accountReceivedTotal)}</dd></div> : null}
          </dl>
          <h3 className={s.h3}>Payment methods</h3>
          <dl className={s.grid}>
            {Object.entries(t.byMethod).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{MONEY_LABEL[k] ?? k}</dt><dd>{m(v)}</dd></div>)}
            {Object.entries(t.refundsByMethod).filter(([, v]) => v).map(([k, v]) => <div key={`r-${k}`}><dt>Refunded · {MONEY_LABEL[k] ?? k}</dt><dd>−{m(v)}</dd></div>)}
          </dl>
        </section>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Shifts and drawers</h2>
          {r.shifts.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Shifts and drawers"><table className={ui.table}>
            <caption className={ui.srOnly}>Shifts and drawers</caption>
            <thead><tr><th scope="col">Register</th><th scope="col">Cashier</th><th scope="col">Open</th><th scope="col">Sales</th><th scope="col">Net</th><th scope="col">Expected</th><th scope="col">Counted</th><th scope="col">Difference</th></tr></thead>
            <tbody>{r.shifts.map(x => <tr key={x.id}>
              <td>{x.register}</td><td>{x.cashier}</td>
              <td>{x.closedBy && x.closedBy !== x.cashier ? <small className={ui.muted} style={{ display: 'block' }}>Ended by {x.closedBy}</small> : null}{atFull(x.openedAt)} → {x.closedAt ? atFull(x.closedAt) : <><span className={`${ui.statusPill} ${ui.statusPillWarning}`}>{x.status === 'SUSPENDED' ? 'Stepped away' : 'Still open'}</span> <Link className={ui.textLink} href="/admin/pos/sessions#open-shifts">End it</Link></>}</td>
              <td>{x.sales}</td><td>{m(x.net)}</td>
              <td>{x.counted ? <>{m(x.expected.usd)}<br/>{lbp(x.expected.lbp)}</> : '—'}</td>
              <td>{x.counted ? <>{m(x.counted.usd)}<br/>{lbp(x.counted.lbp)}</> : '—'}</td>
              <td>{x.difference ? <><span className={diffClass(x.difference.usd)}>{signed(x.difference.usd ?? 0)}</span><br/><span className={diffClass(x.difference.lbp)}>{x.difference.lbp ? `${x.difference.lbp > 0 ? '+' : '−'}${lbp(Math.abs(x.difference.lbp))}` : lbp(0)}</span>{x.closeApprovedBy ? <><br/><small className={ui.muted}>approved by {x.closeApprovedBy}</small></> : null}{x.note ? <><br/><small className={ui.muted}>“{x.note}”</small></> : null}</> : '—'}</td>
            </tr>)}</tbody>
          </table></div> : <p className={ui.muted}>No register was open on this day.</p>}
        </section>

        <div className={s.twoCol}>
          <section className={`${ui.card} ${s.card}`}>
            <h2 className={s.h2}>Cashiers</h2>
            {r.summary.cashiers.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Cashiers"><table className={ui.table}><caption className={ui.srOnly}>Cashiers</caption>
              <thead><tr><th scope="col">Cashier</th><th scope="col">Sales</th><th scope="col">Discounts</th><th scope="col">Returns</th><th scope="col">Net</th></tr></thead>
              <tbody>{r.summary.cashiers.map(x => <tr key={x.name}><td>{x.name}</td><td>{x.sales}</td><td>{m(x.discounts)}</td><td>{x.refundCount ? `${x.refundCount} · −${m(x.refunds)}` : '0'}</td><td>{m(x.net)}</td></tr>)}</tbody>
            </table></div> : <p className={ui.muted}>No sales.</p>}
          </section>
          <section className={`${ui.card} ${s.card}`}>
            <h2 className={s.h2}>Registers</h2>
            {r.summary.registers.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Registers"><table className={ui.table}><caption className={ui.srOnly}>Registers</caption>
              <thead><tr><th scope="col">Register</th><th scope="col">Sales</th><th scope="col">Returns</th><th scope="col">Net</th></tr></thead>
              <tbody>{r.summary.registers.map(x => <tr key={x.name}><td>{x.name}</td><td>{x.sales}</td><td>{x.refundCount ? `${x.refundCount} · −${m(x.refunds)}` : '0'}</td><td>{m(x.net)}</td></tr>)}</tbody>
            </table></div> : <p className={ui.muted}>No sales.</p>}
          </section>
        </div>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Busy hours</h2>
          {r.summary.hours.some(h => h.sales) ? <ol className={s.hours} aria-label="Sales by hour">
            {r.summary.hours.filter(h => h.sales).map(h => { const top = Math.max(...r.summary.hours.map(x => x.gross), 1); return <li key={h.hour}><span>{String(h.hour).padStart(2, '0')}:00</span><span className={s.bar}><span style={{ width: `${Math.max(2, Math.round(h.gross / top * 100))}%` }}/></span><span>{h.sales} · {m(h.gross)}</span></li> })}
          </ol> : <p className={ui.muted}>No sales.</p>}
        </section>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Every sale ({r.sales.length})</h2>
          {r.sales.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Every sale"><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>Every sale</caption>
            <thead><tr><th scope="col">Time</th><th scope="col">Sale</th><th scope="col">Cashier</th><th scope="col">Items</th><th scope="col">Paid by</th><th scope="col">Total</th></tr></thead>
            <tbody>{r.sales.map(x => <tr key={x.id}>
              <td>{at(x.at)}</td>
              <td><Link className={ui.textLink} href={`/admin/orders/${x.id}`}>#{x.number}</Link>{x.customer ? <><br/><small className={ui.muted}>{x.customer.name || x.customer.email}</small></> : null}</td>
              <td>{x.cashier ?? '—'}{x.register ? <><br/><small className={ui.muted}>{x.register}</small></> : null}</td>
              <td>{x.items.map((i, n) => <div key={n}>{i.quantity} × {i.name}</div>)}
                {x.discount ? <small className={ui.muted}>Discount {m(x.discount)}{x.discountApprovedBy ? `, approved by ${x.discountApprovedBy}` : ''}<br/></small> : null}
                {x.overrides.length ? <small className={ui.muted}>Price changed: {x.overrides.map(o => `${o.name} ${m(o.from)} → ${m(o.to)} (${o.reason})`).join('; ')}{x.overrideApprovedBy ? `, approved by ${x.overrideApprovedBy}` : ''}<br/></small> : null}
                {x.exchangeFrom ? <small className={ui.muted}>Exchange for sale #{x.exchangeFrom}</small> : null}</td>
              <td>{paid(x.tenders)}{x.change.usd ? <><br/><small className={ui.muted}>change {m(x.change.usd)}</small></> : x.change.lbp ? <><br/><small className={ui.muted}>change {lbp(x.change.lbp)}</small></> : null}</td>
              <td><strong>{m(x.total)}</strong></td>
            </tr>)}</tbody>
          </table></div> : <p className={ui.muted}>No sales.</p>}
        </section>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Returns ({r.returns.length})</h2>
          {r.returns.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Returns"><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>Returns</caption>
            <thead><tr><th scope="col">Time</th><th scope="col">Sale</th><th scope="col">Cashier</th><th scope="col">Items</th><th scope="col">Refunded by</th><th scope="col">Refund</th></tr></thead>
            <tbody>{r.returns.map(x => <tr key={x.id}>
              <td>{at(x.at)}</td><td>#{x.orderNumber ?? '?'}<br/><small className={ui.muted}>{x.reason}</small></td>
              <td>{x.cashier ?? '—'}{x.approvedBy ? <><br/><small className={ui.muted}>approved by {x.approvedBy}</small></> : null}</td>
              <td>{x.items.map((i, n) => <div key={n}>{i.quantity} × {i.name}{i.condition === 'DAMAGED' ? ' (damaged)' : ''}</div>)}</td>
              <td>{paid(x.refund)}</td><td><strong>−{m(x.amount)}</strong></td>
            </tr>)}</tbody>
          </table></div> : <p className={ui.muted}>No returns.</p>}
        </section>

        <div className={s.twoCol}>
          <section className={`${ui.card} ${s.card}`}>
            <h2 className={s.h2}>Cash in and out ({r.movements.length})</h2>
            {r.movements.length ? <ul className={s.list}>{r.movements.map(x => <li key={x.id}><span>{at(x.at)} · {x.label} · {x.register ?? ''} · {x.cashier ?? ''}: {x.reason}{x.approvedBy ? ` (approved by ${x.approvedBy})` : ''}</span><strong>{x.currency === 'USD' ? signed(x.amount) : `${x.amount > 0 ? '+' : '−'}${lbp(Math.abs(x.amount))}`}</strong></li>)}</ul> : <p className={ui.muted}>None.</p>}
          </section>
          <section className={`${ui.card} ${s.card}`}>
            <h2 className={s.h2}>Manager approvals ({r.approvals.length})</h2>
            {r.approvals.length ? <ul className={s.list}>{r.approvals.map((x, n) => <li key={n}><span>{at(x.at)} · {x.what} · {x.cashier ?? ''}, approved by <strong>{x.approvedBy}</strong></span>{x.amount !== null ? <strong>{m(x.amount)}</strong> : null}</li>)}</ul> : <p className={ui.muted}>None.</p>}
            {r.rateChanges.length ? <><h3 className={s.h3}>Rate changes</h3><ul className={s.list}>{r.rateChanges.map((x, n) => <li key={n}><span>{at(x.at)} · {x.by ?? ''}{x.note ? `: ${x.note}` : ''}</span><strong>{x.lbpPerUsd.toLocaleString('en-US')} LBP/$</strong></li>)}</ul></> : null}
          </section>
        </div>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Voids ({r.voids.totals.count})</h2>
          <p className={ui.muted} style={{ margin: 0 }}>Items taken out of a sale before it was paid. Nothing was charged.{r.voids.totals.count ? <> <Link className={ui.textLink} href={`/admin/pos/voids?from=${r.day}&to=${r.day}`}>See each one</Link></> : null}</p>
          {r.voids.byCashier.length ? <ul className={s.list}>{r.voids.byCashier.map(x => <li key={x.cashierId}><span>{x.cashier} · {x.count} void{x.count === 1 ? '' : 's'}, {x.items} item{x.items === 1 ? '' : 's'}</span><strong>{m(x.value)}</strong></li>)}</ul> : <p className={ui.muted}>None.</p>}
        </section>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>Products</h2>
          {r.summary.products.length ? <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Products"><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>Products</caption>
            <thead><tr><th scope="col">Product</th><th scope="col">Sold</th><th scope="col">Returned</th><th scope="col">Net</th><th scope="col">Profit</th></tr></thead>
            <tbody>{r.summary.products.map(x => <tr key={x.name}><td>{x.name}</td><td>{x.units}</td><td>{x.returned}</td><td>{m(x.net)}</td><td>{x.profit === null ? '—' : m(x.profit)}</td></tr>)}</tbody>
          </table></div> : <p className={ui.muted}>No sales.</p>}
        </section>

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>The day in order ({r.timeline.length})</h2>
          {r.timeline.length ? <ol className={s.timeline}>{r.timeline.map((e, n) => <li key={n} data-kind={e.kind}><time>{at(e.at)}</time><span>{e.text}</span>{e.amount !== null && e.amount !== undefined ? <strong>{signed(e.amount)}</strong> : 'lbp' in e && Number(e.lbp) ? <strong>{`${Number(e.lbp) > 0 ? '+' : '−'}${lbp(Math.abs(Number(e.lbp)))}`}</strong> : <span/>}</li>)}</ol> : <p className={ui.muted}>Nothing happened.</p>}
        </section>
      </div>) : null}
    </div>
  )
}

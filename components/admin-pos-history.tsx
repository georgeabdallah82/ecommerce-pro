'use client'

import { useEffect, useMemo, useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import Link from '@/components/admin-link'
import { money } from '@/lib/config'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import type { HistoryKind } from '@/lib/pos-history'
import { buildXlsx, type Cell } from '@/lib/xlsx'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-pos-day.module.css'

// Admin › POS › Closed invoices / Closed returns / Payments / Manager activity (GET /api/admin/pos/history): one list
// over any dates (up to 92 days), with filters, totals for what is shown, and an Excel download of it.
const TITLES: Record<HistoryKind, { title: string; intro: string; empty: string }> = {
  invoices: { title: 'Closed invoices', intro: 'Every sale made at the POS, newest first.', empty: 'No sales in these dates.' },
  returns: { title: 'Closed returns', intro: 'Every return and refund given at the POS, newest first.', empty: 'No returns in these dates.' },
  payments: { title: 'Payments', intro: 'Every payment taken and every refund given at the POS, one line each, with totals by method.', empty: 'No payments in these dates.' },
  voids: { title: 'Void history', intro: 'Items taken out of a sale before it was paid: removed, fewer, the sale cleared, a held sale deleted. Nothing was charged; the value is the shop price at the time.', empty: 'Nothing was voided in these dates.' },
  activity: { title: 'Manager activity', intro: 'Everything a manager approved or did at the POS: discounts above the limit, price changes, refunds, cash out, drawer differences, shifts they ended, rate and register changes, PINs.', empty: 'No manager activity in these dates.' },
}
const KIND_LABEL: Record<string, string> = { discount: 'Discount', price: 'Price change', refund: 'Refund', cash: 'Cash out', end_shift: 'Ended a shift', drawer: 'Drawer difference', move: 'Register moved', rate: 'Exchange rate', setup: 'POS setup', offline: 'Offline sale to check' }
const VOID_LABEL: Record<string, string> = { LINE_REMOVED: 'Item removed', QTY_REDUCED: 'Quantity lowered', CART_CLEARED: 'Sale cleared', HELD_DISCARDED: 'Held sale deleted' }
const METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'GIFT_CARD', 'STORE_CREDIT', 'EXCHANGE']
const PAGE = 100

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const shiftDay = (ymd: string, n: number) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10) }

type Filters = { from: string; to: string; cashier: string; register: string; method: string; type: string; q: string }

export default function AdminPosHistory({ list, today, initial }: { list: HistoryKind; today: string; initial: Partial<Filters> }) {
  const [f, setF] = useState<Filters>({ from: initial.from || shiftDay(today, -6), to: initial.to || today, cashier: initial.cashier || '', register: initial.register || '', method: initial.method || '', type: initial.type || '', q: initial.q || '' })
  const [search, setSearch] = useState(f.q)
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [shown, setShown] = useState(PAGE)
  const query = useMemo(() => { const p = new URLSearchParams({ list }); for (const [k, v] of Object.entries(f)) if (v) p.set(k, v); return p.toString() }, [list, f])

  useEffect(() => {
    let live = true
    fetchRead(`/api/admin/pos/history?${query}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Unable to load the list'); return d })
      .then(d => { if (live) { setData(d); setError('') } }, e => { if (live) { setError(e instanceof Error ? e.message : 'Unable to load the list'); setData(null) } })
      .finally(() => { if (live) setLoading(false) })
    try { window.history.replaceState(null, '', `?${query.replace(/^list=[^&]*&?/, '')}`) } catch {}
    return () => { live = false }
  }, [query])
  const change = (patch: Partial<Filters>) => { setLoading(true); setShown(PAGE); setF(prev => ({ ...prev, ...patch })) }
  // The search box waits for a pause in typing.
  useEffect(() => { if (search.trim() === f.q) return; const t = setTimeout(() => { setLoading(true); setShown(PAGE); setF(prev => ({ ...prev, q: search.trim() })) }, 350); return () => clearTimeout(t) }, [search, f.q])

  const tz = data?.timezone
  const m = (c: number | null | undefined) => c === null || c === undefined ? '—' : money(c)
  const lbp = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString('en-US')} LBP`
  const at = (iso: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: tz }).format(new Date(iso))
  const paid = (list: { method: string; amount: number; lbp: number | null }[]) => list.map(t => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${lbp(t.lbp)}` : `${MONEY_LABEL[t.method] ?? t.method} ${m(t.amount)}`).join(' + ')
  const rows: any[] = data?.rows ?? []
  const t = TITLES[list]

  const sheet = (): Cell[][] => {
    const d = (c: number | null | undefined) => c === null || c === undefined ? '' : Math.round(c) / 100
    if (list === 'invoices') return [['Time', 'Sale', 'Cashier', 'Register', 'Customer', 'Items', 'Units', 'Subtotal', 'Discount', 'Total', 'Paid by', 'Status', 'Discount approved by', 'Price changes'], ...rows.map(x => [at(x.at), x.number, x.cashier ?? '', x.register ?? '', x.customer ? (x.customer.name || x.customer.email || '') : '', x.items.map((i: any) => `${i.quantity} × ${i.name}`).join('; '), x.units, d(x.subtotal), d(x.discount), d(x.total), paid(x.tenders), x.status, x.discountApprovedBy ?? '', x.overrides.map((o: any) => `${o.name} (${o.reason})`).join('; ')] as Cell[])]
    if (list === 'returns') return [['Time', 'Sale', 'Cashier', 'Register', 'Items', 'Reason', 'Refunded by', 'Approved by', 'Refund'], ...rows.map(x => [at(x.at), x.orderNumber ?? '', x.cashier ?? '', x.register ?? '', x.items.map((i: any) => `${i.quantity} × ${i.name}${i.condition === 'DAMAGED' ? ' (damaged)' : ''}`).join('; '), x.reason, paid(x.refund), x.approvedBy ?? '', d(x.amount)] as Cell[])]
    if (list === 'voids') return [['Time', 'Type', 'Cashier', 'Register', 'Item', 'SKU', 'Quantity', 'Unit price', 'Value'], ...rows.map(x => [at(x.at), VOID_LABEL[x.kind] ?? x.kind, x.cashier, x.register ?? '', x.name, x.sku ?? '', x.quantity, d(x.unitPrice), d(x.value)] as Cell[])]
    if (list === 'payments') return [['Time', 'Type', 'Sale', 'Cashier', 'Register', 'Customer', 'Method', 'Amount', 'Pounds (LBP)'], ...rows.map(x => [at(x.at), x.type, x.sale ?? '', x.cashier ?? '', x.register ?? '', x.customer ?? '', MONEY_LABEL[x.method] ?? x.method, d(x.amount), x.lbp ?? ''] as Cell[])]
    return [['Time', 'Type', 'What', 'Cashier', 'Manager', 'Amount'], ...rows.map(x => [at(x.at), KIND_LABEL[x.kind] ?? x.kind, x.what, x.cashier ?? '', x.approvedBy ?? '', d(x.amount)] as Cell[])]
  }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href="/admin/pos">POS</Link> › {t.title}</p>
          <h1 className={ui.title}>{t.title}</h1>
          <p className={ui.muted} style={{ margin: 0 }}>{t.intro}</p>
        </div>
        <div className={s.controls}>
          <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={!rows.length} onClick={() => save(`pos-${list}-${f.from}_${f.to}.xlsx`, buildXlsx([{ name: t.title, rows: sheet() }]) as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}><FileSpreadsheet size={14}/> Excel</button>
        </div>
      </div>

      <section className={`${ui.card} ${s.card}`} aria-label="Filters">
        <div className={s.filters}>
          <label><span className={ui.fieldLabel}>From</span><input type="date" className={`${ui.input} ${ui.inputCompact}`} value={f.from} max={f.to} onChange={e => e.target.value && change({ from: e.target.value })}/></label>
          <label><span className={ui.fieldLabel}>To</span><input type="date" className={`${ui.input} ${ui.inputCompact}`} value={f.to} min={f.from} max={today} onChange={e => e.target.value && change({ to: e.target.value })}/></label>
          <label><span className={ui.fieldLabel}>{list === 'activity' ? 'Person' : 'Cashier'}</span><select className={`${ui.selectCompact}`} value={f.cashier} onChange={e => change({ cashier: e.target.value })}><option value="">Everyone</option>{(data?.options.cashiers ?? (f.cashier ? [f.cashier] : [])).map((c: string) => <option key={c} value={c}>{c}</option>)}</select></label>
          {list !== 'activity' ? <label><span className={ui.fieldLabel}>Register</span><select className={`${ui.selectCompact}`} value={f.register} onChange={e => change({ register: e.target.value })}><option value="">All</option>{(data?.options.registers ?? (f.register ? [f.register] : [])).map((c: string) => <option key={c} value={c}>{c}</option>)}</select></label> : null}
          {list !== 'activity' && list !== 'voids' ? <label><span className={ui.fieldLabel}>{list === 'returns' ? 'Refunded by' : 'Paid by'}</span><select className={`${ui.selectCompact}`} value={f.method} onChange={e => change({ method: e.target.value })}><option value="">Any</option>{METHODS.map(x => <option key={x} value={x}>{MONEY_LABEL[x] ?? x}</option>)}</select></label>
            : <label><span className={ui.fieldLabel}>Type</span><select className={`${ui.selectCompact}`} value={f.type} onChange={e => change({ type: e.target.value })}><option value="">Everything</option>{Object.entries(list === 'voids' ? VOID_LABEL : KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
          <label className={s.grow}><span className={ui.fieldLabel}>Search</span><input type="search" className={`${ui.input} ${ui.inputCompact}`} value={search} onChange={e => setSearch(e.target.value)} placeholder={list === 'invoices' ? 'Sale number, customer, product' : list === 'activity' ? 'Words in the entry' : list === 'voids' ? 'Product or SKU' : 'Sale number'}/></label>
        </div>
        <div className={s.quick}>{[['Today', 0, 0], ['Yesterday', -1, -1], ['Last 7 days', -6, 0], ['Last 30 days', -29, 0]].map(([label, a, b]) => <button key={label as string} type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSmall}`} onClick={() => change({ from: shiftDay(today, a as number), to: shiftDay(today, b as number) })}>{label}</button>)}</div>
      </section>

      {error ? <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div> : null}
      {loading && !data ? <div className={`${ui.card} ${s.skeleton}`} aria-busy="true"/> : null}

      {data ? (<div className={s.body} aria-busy={loading}>
        <div className={s.kpis}>
          {list === 'invoices' ? <>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Sales</span><strong>{data.totals.sales}</strong><small className={ui.muted}>{data.totals.units} item{data.totals.units === 1 ? '' : 's'}</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Total sold</span><strong>{m(data.totals.gross)}</strong><small className={ui.muted}>average {m(data.totals.average)}</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Discounts given</span><strong>{m(data.totals.discounts)}</strong><small className={ui.muted}>{rows.filter(x => x.discount).length} sale{rows.filter(x => x.discount).length === 1 ? '' : 's'} with a discount</small></div>
          </> : list === 'returns' ? <>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Returns</span><strong>{data.totals.returns}</strong><small className={ui.muted}>{data.totals.unitsReturned} item{data.totals.unitsReturned === 1 ? '' : 's'}{data.totals.damaged ? `, ${data.totals.damaged} damaged` : ''}</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Refunded</span><strong>{m(data.totals.refunds)}</strong><small className={ui.muted}>{rows.filter(x => x.approvedBy).length} approved by a manager</small></div>
          </> : list === 'payments' ? <>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Taken</span><strong>{m(data.totals.taken)}</strong><small className={ui.muted}>{rows.filter(x => x.amount > 0).length} payment{rows.filter(x => x.amount > 0).length === 1 ? '' : 's'}</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Refunded</span><strong>{data.totals.refunded ? `−${m(data.totals.refunded)}` : m(0)}</strong><small className={ui.muted}>{rows.filter(x => x.amount < 0).length} refund{rows.filter(x => x.amount < 0).length === 1 ? '' : 's'}</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Net</span><strong>{m(data.totals.net)}</strong><small className={ui.muted}>after refunds</small></div>
          </> : list === 'voids' ? <>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Voids</span><strong>{data.totals.count}</strong><small className={ui.muted}>{data.totals.items} item{data.totals.items === 1 ? '' : 's'} taken out</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Value</span><strong>{m(data.totals.value)}</strong><small className={ui.muted}>at the shop price</small></div>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Most by</span><strong>{Object.entries(data.totals.byCashier as Record<string, any>).sort((a, b) => b[1].value - a[1].value)[0]?.[0] ?? '—'}</strong><small className={ui.muted}>{Object.keys(data.totals.byCashier).length} cashier{Object.keys(data.totals.byCashier).length === 1 ? '' : 's'}</small></div>
          </> : <>
            <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Entries</span><strong>{data.totals.count}</strong><small className={ui.muted}>{Object.entries(data.totals.byKind as Record<string, number>).map(([k, v]) => `${v} ${(KIND_LABEL[k] ?? k).toLowerCase()}`).join(' · ') || 'none'}</small></div>
          </>}
        </div>

        {list === 'payments' && Object.keys(data.totals.byMethod).length ? (
          <section className={`${ui.card} ${s.card}`}>
            <h2 className={s.h2}>By method</h2>
            <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Totals by payment method"><table className={ui.table}><caption className={ui.srOnly}>Totals by payment method</caption>
              <thead><tr><th scope="col">Method</th><th scope="col">Lines</th><th scope="col">Taken</th><th scope="col">Refunded</th><th scope="col">Net</th></tr></thead>
              <tbody>{Object.entries(data.totals.byMethod as Record<string, any>).map(([k, v]) => <tr key={k}><td>{MONEY_LABEL[k] ?? k}</td><td>{v.count}</td><td>{m(v.taken)}{k === 'CASH_LBP' && v.lbp ? <><br/><small className={ui.muted}>{lbp(v.lbp)} net</small></> : null}</td><td>{v.refunded ? `−${m(v.refunded)}` : '—'}</td><td><strong>{m(v.net)}</strong></td></tr>)}</tbody>
            </table></div>
          </section>
        ) : null}

        <section className={`${ui.card} ${s.card}`}>
          <h2 className={s.h2}>{t.title} ({rows.length})</h2>
          {!rows.length ? <p className={ui.muted}>{t.empty}</p> : <div className={ui.tableWrap} tabIndex={0} role="region" aria-label={t.title}><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>{t.title}</caption>
            {list === 'invoices' ? <>
              <thead><tr><th scope="col">Time</th><th scope="col">Sale</th><th scope="col">Cashier</th><th scope="col">Items</th><th scope="col">Paid by</th><th scope="col">Total</th></tr></thead>
              <tbody>{rows.slice(0, shown).map(x => <tr key={x.id}>
                <td>{at(x.at)}</td>
                <td><Link className={ui.textLink} href={`/admin/orders/${x.id}`}>#{x.number}</Link>{x.status === 'REFUNDED' ? <><br/><small className={ui.muted}>returned</small></> : null}{x.customer ? <><br/><small className={ui.muted}>{x.customer.name || x.customer.email}</small></> : null}</td>
                <td>{x.cashier ?? '—'}{x.register ? <><br/><small className={ui.muted}>{x.register}</small></> : null}</td>
                <td>{x.items.map((i: any, n: number) => <div key={n}>{i.quantity} × {i.name}</div>)}{x.discount ? <small className={ui.muted}>Discount {m(x.discount)}{x.discountApprovedBy ? `, approved by ${x.discountApprovedBy}` : ''}</small> : null}{x.overrides.length ? <><br/><small className={ui.muted}>Price changed{x.overrideApprovedBy ? `, approved by ${x.overrideApprovedBy}` : ''}</small></> : null}</td>
                <td>{paid(x.tenders)}</td><td><strong>{m(x.total)}</strong></td>
              </tr>)}</tbody>
            </> : list === 'returns' ? <>
              <thead><tr><th scope="col">Time</th><th scope="col">Sale</th><th scope="col">Cashier</th><th scope="col">Items</th><th scope="col">Refunded by</th><th scope="col">Refund</th></tr></thead>
              <tbody>{rows.slice(0, shown).map(x => <tr key={x.id}>
                <td>{at(x.at)}</td><td>#{x.orderNumber ?? '?'}<br/><small className={ui.muted}>{x.reason}</small></td>
                <td>{x.cashier ?? '—'}{x.register ? <><br/><small className={ui.muted}>{x.register}</small></> : null}{x.approvedBy ? <><br/><small className={ui.muted}>approved by {x.approvedBy}</small></> : null}</td>
                <td>{x.items.map((i: any, n: number) => <div key={n}>{i.quantity} × {i.name}{i.condition === 'DAMAGED' ? ' (damaged)' : ''}</div>)}</td>
                <td>{paid(x.refund)}</td><td><strong>−{m(x.amount)}</strong></td>
              </tr>)}</tbody>
            </> : list === 'payments' ? <>
              <thead><tr><th scope="col">Time</th><th scope="col">Type</th><th scope="col">Sale</th><th scope="col">Cashier</th><th scope="col">Method</th><th scope="col">Amount</th></tr></thead>
              <tbody>{rows.slice(0, shown).map(x => <tr key={x.id}>
                <td>{at(x.at)}</td><td>{x.type}</td><td>#{x.sale ?? '?'}{x.customer ? <><br/><small className={ui.muted}>{x.customer}</small></> : null}</td>
                <td>{x.cashier ?? '—'}{x.register ? <><br/><small className={ui.muted}>{x.register}</small></> : null}</td>
                <td>{MONEY_LABEL[x.method] ?? x.method}</td>
                <td><strong className={x.amount < 0 ? s.short : undefined}>{x.amount < 0 ? `−${m(-x.amount)}` : m(x.amount)}</strong>{x.lbp ? <><br/><small className={ui.muted}>{x.lbp < 0 ? '−' : ''}{lbp(Math.abs(x.lbp))}</small></> : null}</td>
              </tr>)}</tbody>
            </> : list === 'voids' ? <>
              <thead><tr><th scope="col">Time</th><th scope="col">Type</th><th scope="col">Cashier</th><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Value</th></tr></thead>
              <tbody>{rows.slice(0, shown).map(x => <tr key={x.id}>
                <td>{at(x.at)}</td><td>{VOID_LABEL[x.kind] ?? x.kind}</td>
                <td>{x.cashier}{x.register ? <><br/><small className={ui.muted}>{x.register}</small></> : null}</td>
                <td>{x.name}{x.sku ? <><br/><small className={ui.muted}>{x.sku}</small></> : null}</td>
                <td>{x.quantity} × {m(x.unitPrice)}</td><td><strong>{m(x.value)}</strong></td>
              </tr>)}</tbody>
            </> : <>
              <thead><tr><th scope="col">Time</th><th scope="col">Type</th><th scope="col">What</th><th scope="col">Cashier</th><th scope="col">Manager</th><th scope="col">Amount</th></tr></thead>
              <tbody>{rows.slice(0, shown).map((x, n) => <tr key={n}>
                <td>{at(x.at)}</td><td>{KIND_LABEL[x.kind] ?? x.kind}</td><td>{x.what}</td><td>{x.cashier ?? '—'}</td><td><strong>{x.approvedBy ?? '—'}</strong></td><td>{x.amount === null ? '—' : m(x.amount)}</td>
              </tr>)}</tbody>
            </>}
          </table></div>}
          {rows.length > shown ? <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}</button> : null}
        </section>
      </div>) : null}
    </div>
  )
}

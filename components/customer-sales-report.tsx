'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from '@/components/admin-link'
import { Download } from 'lucide-react'
import { money } from '@/lib/config'
import { shareText, type CustomerSalesReport } from '@/lib/customer-sales'
import { csvOf } from '@/lib/pos-report-sheets'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-profit.module.css'
import pay from './admin-payables.module.css'
import cs from './customer-sales.module.css'

type Data = CustomerSalesReport & { range: { since: string; until: string; days: number } }
type Sort = 'total' | 'orders' | 'latest'

const dayLabel = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const SHOWN = 50

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Reports > Customers: who bought, how much and how often over the chosen dates (lib/customer-sales.ts,
// docs/sales-by-customer-2026-12.md).
export default function CustomerSalesReport({ query, reloadKey }: { query: string; reloadKey: number }) {
  // What the last finished request was for: loading is "the dates (or Refresh) changed since", with no state set in the effect.
  const want = `${query}|${reloadKey}`
  const [got, setGot] = useState<{ key: string; data: Data | null; error: string }>({ key: '', data: null, error: '' })
  const loading = got.key !== want
  const data = got.data
  const error = loading ? '' : got.error
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('total')
  const [all, setAll] = useState(false)

  useEffect(() => {
    let live = true
    const key = `${query}|${reloadKey}`
    fetchRead(`/api/admin/reports/customers?${query}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Unable to load the customer report'); if (live) setGot({ key, data: d, error: '' }) })
      .catch(e => { if (live) setGot(g => ({ key, data: g.data, error: e instanceof Error ? e.message : 'Unable to load the customer report' })) })
    return () => { live = false }
  }, [query, reloadKey])

  const rows = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    const found = q ? data.rows.filter(r => r.name.toLowerCase().includes(q) || r.email.includes(q)) : data.rows
    return sort === 'total' ? found : [...found].sort((a, b) => sort === 'orders' ? b.orders + b.invoices - (a.orders + a.invoices) || b.total - a.total : b.lastOn.localeCompare(a.lastOn) || b.total - a.total)
  }, [data, search, sort])

  if (loading && !data) return <div className={`${ui.card} ${s.skeleton}`} />
  if (error) return <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>
  if (!data) return null
  const t = data.totals
  const m = (cents: number) => money(cents, data.currency)
  const lastDay = new Date(new Date(data.range.until).getTime() - 86400000).toISOString().slice(0, 10)
  const from = dayLabel(data.range.since), to = dayLabel(lastDay)
  const stamp = `${data.range.since.slice(0, 10)}_${lastDay}`
  const download = () => save(`sales-by-customer-${stamp}.csv`, csvOf([
    ['Customer', 'Email', 'Type', 'New in period', 'Orders', 'Shop sales', 'Invoices', 'Invoiced', 'Total', 'Share %', 'Average order', 'Last bought', 'Owes now'],
    ...rows.map(r => [r.name, r.email, r.kind === 'account' ? 'Account' : r.kind === 'guest' ? 'Guest' : 'Walk-in', r.isNew ? 'Yes' : 'No', r.orders, r.orderSales / 100, r.invoices, r.invoiced / 100, r.total / 100, r.shareBps / 100, r.avgOrder / 100, r.lastOn, r.owes / 100]),
  ]), 'text/csv;charset=utf-8')
  const shown = all ? rows : rows.slice(0, SHOWN)

  return <div className={s.wrap}>
    <p className={ui.muted} style={{ margin: 0 }}>{from} to {to} · amounts in {data.currency}, with tax · orders after refunds, invoices less credit notes</p>
    <div className={s.big}>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>Customers who bought</span><strong>{t.customers}</strong><span className={ui.muted}>{t.newCustomers} new · {t.returningCustomers} returning</span></div>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>Sales</span><strong>{m(t.total)}</strong><span className={ui.muted}>{m(t.orderSales)} from orders{t.invoiced ? ` · ${m(t.invoiced)} invoiced` : ''}</span></div>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>From new customers</span><strong>{m(t.newSales)}</strong><span className={ui.muted}>First bought in these dates</span></div>
      <div className={`${ui.card} ${s.bigCard}`}><span className={ui.muted}>Top 10 customers</span><strong>{shareText(t.topTenBps)}</strong><span className={ui.muted}>of all sales{t.walkin ? ` · walk-in ${m(t.walkin)}` : ''}</span></div>
    </div>
    {t.otherCurrency > 0 && <p className={ui.muted} style={{ margin: 0 }}>{t.otherCurrency} sale{t.otherCurrency === 1 ? '' : 's'} in another currency {t.otherCurrency === 1 ? 'is' : 'are'} not added in.</p>}

    <section className={`${ui.card} ${s.card}`}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h3>Sales by customer</h3>
        <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={download} disabled={!rows.length}><Download size={14} /> Download CSV</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end', margin: '8px 0 12px' }}>
        <label className={ui.fieldLabel} style={{ flex: '1 1 220px', margin: 0 }}>Find a customer<input className={ui.input} type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or email" maxLength={80} /></label>
        <div className="inline" style={{ gap: 6, flexWrap: 'wrap' }} role="radiogroup" aria-label="Order by">
          {([['total', 'Most sales'], ['orders', 'Most purchases'], ['latest', 'Bought most recently']] as const).map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={sort === id} className={`${ui.btn} ${ui.btnSmall} ${sort === id ? '' : ui.btnSecondary}`} onClick={() => setSort(id)}>{label}</button>)}
        </div>
      </div>
      {!data.rows.length ? <p className={ui.muted}>No sales in these dates.</p> : !rows.length ? <p className={ui.muted}>No customer matches &ldquo;{search}&rdquo;.</p> : <>
        <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Sales by customer">
          <table className={ui.table}>
            <thead><tr><th scope="col">Customer</th><th scope="col">Orders</th><th scope="col">Shop sales</th><th scope="col">Invoiced</th><th scope="col">Total</th><th scope="col">Share</th><th scope="col">Last bought</th><th scope="col">Owes now</th></tr></thead>
            <tbody>
              {shown.map(r => <tr key={r.key}>
                <th scope="row" className={pay.rowHead}>
                  {r.userId ? <Link className={ui.textLink} href={`/admin/customers/${r.userId}`}>{r.name}</Link> : r.name}
                  {r.isNew && <span className={ui.pill} style={{ marginLeft: 6 }}>New</span>}
                  <div className={ui.muted} style={{ fontSize: 12, fontWeight: 400 }}>{r.kind === 'walkin' ? 'Till sales with no customer chosen' : r.kind === 'guest' ? `${r.email} · guest checkout` : r.email}</div>
                  <div className={cs.phoneOnly}>{m(r.total)} · {shareText(r.shareBps)}{r.owes > 0 ? ` · owes ${m(r.owes)}` : ''}</div>
                </th>
                <td>{r.orders || '—'}{r.orders > 1 && <div className={ui.muted} style={{ fontSize: 12 }}>avg {m(r.avgOrder)}</div>}</td>
                <td>{r.orderSales ? m(r.orderSales) : '—'}</td>
                <td>{r.invoices || r.invoiced ? <>{m(r.invoiced)}{r.invoices > 0 && <div className={ui.muted} style={{ fontSize: 12 }}>{r.invoices} invoice{r.invoices === 1 ? '' : 's'}</div>}</> : '—'}</td>
                <td><strong>{m(r.total)}</strong></td>
                <td>{shareText(r.shareBps)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.lastOn ? dayLabel(r.lastOn) : '—'}</td>
                <td>{r.owes > 0 ? <Link className={ui.textLink} href={`/admin/receivables/${r.userId}`}>{m(r.owes)}</Link> : '—'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {rows.length > SHOWN && <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} style={{ justifySelf: 'start', marginTop: 10 }} onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
      </>}
    </section>
  </div>
}

'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from '@/components/admin-link'
import { Download } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { BAND_LABELS, type ProductValue, type SlowBand } from '@/lib/stock-value'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Stock value (docs/erp-stock-value-2026-12.md): what the stock on hand cost, what it sells for,
// where it is, what has stopped selling, and every change of a product's cost.

type Data = {
  currency: string; averageCost: boolean; canManage: boolean
  totals: { units: number; value: number; retail: number; missingCostProducts: number; negativeProducts: number }
  byLocation: { id: string; name: string; units: number; value: number; retail: number; missingCost: number }[]
  bands: Record<SlowBand, { products: number; value: number }>
  rows: ProductValue[]
  costs: { id: string; productId: string; productName: string; sku: string; oldCost: number | null; newCost: number | null; source: string; reference: string | null; quantityOnHand: number | null; quantityReceived: number | null; receivedUnitCost: number | null; createdAt: string }[]
}

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.')
  return d
}

const FILTERS: { key: 'all' | 'nocost' | SlowBand; label: string }[] = [
  { key: 'all', label: 'All with stock' }, { key: 'nocost', label: 'Missing a cost' },
  { key: 'slow30', label: BAND_LABELS.slow30 }, { key: 'slow90', label: BAND_LABELS.slow90 }, { key: 'dead180', label: BAND_LABELS.dead180 }, { key: 'never', label: BAND_LABELS.never },
]
const SLOW: SlowBand[] = ['slow30', 'slow90', 'dead180', 'never']

export default function AdminStockValue() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'products' | 'locations' | 'costs'>('products')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all')
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    api('/api/admin/stock-value').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])

  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.rows.filter(r => r.onHand > 0 || filter === 'all')
      .filter(r => filter === 'all' ? true : filter === 'nocost' ? r.cost === null : r.band === filter)
      .filter(r => !q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q))
      .slice(0, 500)
  }, [data, filter, query])

  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading stock value…</p></div>
  const cur = data.currency
  const margin = data.totals.retail - data.totals.value
  const slowValue = SLOW.reduce((n, b) => n + data.bands[b].value, 0)

  const toggle = async () => {
    setSaving(true)
    try { const d = await api('/api/admin/stock-value', { method: 'POST', body: JSON.stringify({ averageCost: !data.averageCost }) }); setData({ ...data, averageCost: d.averageCost }) } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') } finally { setSaving(false) }
  }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Stock value</h1>
          <p className={ui.muted}>What your stock on hand cost you, what it sells for, and what has stopped selling. Costs {data.averageCost ? 'follow deliveries: each purchase order delivery moves a product\'s cost to the average of what was on hand and what arrived' : 'are only changed by hand (updating from deliveries is off)'}.</p>
        </div>
        <div className={s.actions}>
          {data.canManage && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={toggle} disabled={saving} aria-pressed={data.averageCost}>{data.averageCost ? 'Stop updating costs from deliveries' : 'Update costs from deliveries'}</button>}
          <a className={ui.btn} href={`/api/admin/stock-value?format=csv`} download><Download size={15} aria-hidden="true" /> CSV</a>
        </div>
      </div>

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Stock at cost</span><strong>{money(data.totals.value, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Stock at selling price</span><strong>{money(data.totals.retail, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Margin in stock</span><strong>{money(margin, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat} ${slowValue ? s.statLate : ''}`}><span>Not sold in 30+ days</span><strong>{money(slowValue, cur)}</strong></div>
      </div>
      {(data.totals.missingCostProducts > 0 || data.totals.negativeProducts > 0) && (
        <div className={`${ui.alert} ${ui.alertWarning}`} role="status">
          {data.totals.missingCostProducts > 0 && <>{data.totals.missingCostProducts} product{data.totals.missingCostProducts === 1 ? ' has' : 's have'} stock but no cost, so the stock value leaves {data.totals.missingCostProducts === 1 ? 'it' : 'them'} out. <button className={ui.textLink} onClick={() => { setTab('products'); setFilter('nocost') }}>Show them</button>. </>}
          {data.totals.negativeProducts > 0 && <>{data.totals.negativeProducts} product{data.totals.negativeProducts === 1 ? ' shows' : 's show'} less than zero in stock: a stock count will put it right.</>}
        </div>
      )}

      <div className={s.tabs} role="tablist" aria-label="Stock value">
        {(['products', 'locations', 'costs'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? s.tabOn : s.tab} onClick={() => setTab(t)}>{t === 'products' ? 'Products' : t === 'locations' ? 'By location' : 'Cost changes'}</button>)}
      </div>

      {tab === 'products' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Stock value by product">
          <div className={s.statementHead} style={{ marginBottom: 10 }}>
            <label>Show<select className={ui.selectCompact} value={filter} onChange={e => setFilter(e.target.value as never)}>{FILTERS.map(f => <option key={f.key} value={f.key}>{f.label}{f.key !== 'all' && f.key !== 'nocost' ? ` (${data.bands[f.key as SlowBand].products})` : ''}</option>)}</select></label>
            <label>Search products<input className={ui.inputCompact} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name or SKU" /></label>
          </div>
          {rows.length === 0 ? <p className={ui.empty}>Nothing here.</p> : (
            <table className={ui.table}>
              <caption className={ui.srOnly}>Stock value by product</caption>
              <thead><tr><th scope="col">Product</th><th scope="col" className={s.num}>On hand</th><th scope="col" className={s.num}>Cost each</th><th scope="col" className={s.num}>At cost</th><th scope="col" className={s.num}>At price</th><th scope="col">Last sold</th><th scope="col" className={s.num}>Days of stock</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id}>
                    <th scope="row" className={s.rowHead}><Link className={ui.textLink} href={`/admin/products/${r.id}`}>{r.name}</Link>{r.sku && <div className={`${ui.muted} ${s.note}`}>{r.sku}</div>}</th>
                    <td className={`${s.num} ${r.onHand < 0 ? s.late : ''}`}>{r.onHand}</td>
                    <td className={s.num}>{r.cost === null ? <span className={s.late}>No cost</span> : money(r.cost, cur)}</td>
                    <td className={s.num}>{r.cost === null ? '-' : money(r.value, cur)}</td>
                    <td className={s.num}>{money(r.retail, cur)}</td>
                    <td className={SLOW.includes(r.band) ? s.late : undefined}>{r.daysSinceSale === null ? (r.band === 'new' ? 'New' : 'Never') : r.daysSinceSale === 0 ? 'Today' : `${r.daysSinceSale} days ago`}</td>
                    <td className={s.num}>{r.coverDays === null ? '-' : r.coverDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'locations' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Stock value by location">
          <table className={ui.table}>
            <caption className={ui.srOnly}>Stock value by location</caption>
            <thead><tr><th scope="col">Location</th><th scope="col" className={s.num}>Units</th><th scope="col" className={s.num}>At cost</th><th scope="col" className={s.num}>At price</th><th scope="col" className={s.num}>Units with no cost</th></tr></thead>
            <tbody>{data.byLocation.map(l => <tr key={l.id || 'none'}><th scope="row" className={s.rowHead}>{l.name}</th><td className={s.num}>{l.units}</td><td className={s.num}>{money(l.value, cur)}</td><td className={s.num}>{money(l.retail, cur)}</td><td className={s.num}>{l.missingCost || '-'}</td></tr>)}</tbody>
          </table>
        </div>
      )}

      {tab === 'costs' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Cost changes">
          {data.costs.length === 0 ? <p className={ui.empty}>No cost has changed yet.</p> : (
            <table className={ui.table}>
              <caption className={ui.srOnly}>Recent cost changes</caption>
              <thead><tr><th scope="col">When</th><th scope="col">Product</th><th scope="col" className={s.num}>Was</th><th scope="col" className={s.num}>Now</th><th scope="col">Why</th></tr></thead>
              <tbody>{data.costs.map(c => (
                <tr key={c.id}>
                  <td>{new Date(c.createdAt).toLocaleString()}</td>
                  <th scope="row" className={s.rowHead}>{c.productName}{c.sku && <div className={`${ui.muted} ${s.note}`}>{c.sku}</div>}</th>
                  <td className={s.num}>{c.oldCost === null ? '-' : money(c.oldCost, cur)}</td>
                  <td className={s.num}>{c.newCost === null ? '-' : money(c.newCost, cur)}</td>
                  <td>{c.source === 'receipt' ? <>Delivery {c.reference}: {c.quantityReceived} at {c.receivedUnitCost !== null ? money(c.receivedUnitCost, cur) : '?'}, {c.quantityOnHand} on hand</> : 'Changed by hand or by an import'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}

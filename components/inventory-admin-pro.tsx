'use client'

import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Boxes, Check, History, MapPin, Minus, Plus, Search, X } from 'lucide-react'
import Link from './admin-link'
import ui from './admin-ui.module.css'
import s from './admin-inventory.module.css'
import { fetchRead } from '@/lib/retry-fetch'
import { useModalFocus } from './use-modal-focus'
import { SavedViewsBar } from './admin-saved-views'

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || 'Request failed')
  return data
}

type InventoryRow = any
type Filter = 'ALL' | 'IN_STOCK' | 'LOW' | 'OUT'
type DrawerTab = 'ADJUST' | 'HISTORY'

function availability(row: InventoryRow) {
  const quantity = Number(row.quantity || 0)
  const reserved = Number(row.reserved || 0)
  return { quantity, reserved, available: Math.max(0, quantity - reserved) }
}
function statusFor(row: InventoryRow) {
  const a = availability(row)
  const threshold = Number(row.lowStockThreshold ?? 5)
  if (a.available <= 0) return { label: 'Out of stock', tone: 'danger' }
  if (a.available <= threshold) return { label: 'Low stock', tone: 'warning' }
  return { label: 'In stock', tone: 'success' }
}
function formatMovement(row: any) {
  const type = String(row.type || '').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (m: string) => m.toUpperCase())
  const qty = Number(row.quantity || 0)
  return `${qty >= 0 ? '+' : '-'}${Math.abs(qty)} ${type}`
}

type StoreLocationRow = { id: string; name: string; isDefault?: boolean }

export default function InventoryAdminPro({ initial, filters = {}, locations: locationOptions, canManage = true }: { initial: InventoryRow[]; filters?: Record<string, string>; locations?: StoreLocationRow[]; canManage?: boolean }) {
  const [rows, setRows] = useState<InventoryRow[]>(initial || [])
  // The filters start from the address (?stock=…&location=…&q=…: a saved view or a shared link).
  const [q, setQ] = useState(filters.q || '')
  const [filter, setFilter] = useState<Filter>((filters.stock || 'ALL') as Filter)
  const [location, setLocation] = useState(filters.location || 'ALL')
  const [selected, setSelected] = useState<InventoryRow | null>(null)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('ADJUST')
  const [delta, setDelta] = useState('1')
  const [reason, setReason] = useState('Stock received')
  const [movementType, setMovementType] = useState<'ADJUSTMENT' | 'DAMAGE'>('ADJUSTMENT')
  const [newLocationId, setNewLocationId] = useState('')
  const [threshold, setThreshold] = useState('5')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const locations = locationOptions || []
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(r => {
      const state = statusFor(r).label
      const matchesQ = !needle || `${r.product?.name || ''} ${r.product?.sku || ''} ${r.variant?.name || ''} ${r.variant?.sku || ''}`.toLowerCase().includes(needle)
      const matchesFilter = filter === 'ALL' || (filter === 'IN_STOCK' && state === 'In stock') || (filter === 'LOW' && state === 'Low stock') || (filter === 'OUT' && state === 'Out of stock')
      const matchesLocation = location === 'ALL' || (location === 'UNASSIGNED' ? !r.locationId : r.locationId === location)
      return matchesQ && matchesFilter && matchesLocation
    })
  }, [rows, q, filter, location])
  const stats = useMemo(() => rows.reduce((acc, r) => {
    const s = availability(r)
    acc.onHand += s.quantity
    acc.reserved += s.reserved
    acc.available += s.available
    const state = statusFor(r).label
    if (state === 'Low stock') acc.low += 1
    if (state === 'Out of stock') acc.out += 1
    return acc
  }, { onHand: 0, reserved: 0, available: 0, low: 0, out: 0 }), [rows])

  function openAdjust(row: InventoryRow, amount = 1) {
    setSelected(row)
    setDrawerTab(canManage ? 'ADJUST' : 'HISTORY')
    setDelta(String(amount))
    setReason(amount > 0 ? 'Stock received' : amount < 0 ? 'Stock reduction' : 'Stock adjustment')
    setMovementType('ADJUSTMENT')
    setNewLocationId(row.locationId || '')
    setThreshold(String(row.lowStockThreshold ?? 5))
    setError('')
    setNotice('')
  }
  function closeDrawer() { if (!busy) setSelected(null) }
  // The edit drawer is a modal dialog: focus moves in, Tab stays inside, Escape closes it and focus goes back to the row.
  const drawerRef = useRef<HTMLElement>(null)
  useModalFocus(drawerRef, !!selected, closeDrawer)

  async function saveAdjustment() {
    if (!selected) return
    const change = Number(delta)
    const thresholdValue = Number(threshold)
    if (!Number.isInteger(change)) return setError('Enter a whole-number adjustment.')
    if (change < 0 && Math.abs(change) > availability(selected).available) return setError(`You cannot reduce more than the ${availability(selected).available} currently available units.`)
    if (!Number.isInteger(thresholdValue) || thresholdValue < 0) return setError('Low-stock threshold must be a non-negative whole number.')
    if (reason === 'Damaged stock' && (movementType !== 'DAMAGE' || change >= 0)) return setError('Damaged stock must use a negative quantity and DAMAGE movement type.')
    const originalThreshold = Number(selected.lowStockThreshold ?? 5)
    const originalLocationId = selected.locationId || ''
    if (change === 0 && thresholdValue === originalThreshold && newLocationId === originalLocationId) return setError('Make a change before saving.')

    setBusy(true); setError(''); setNotice('')
    try {
      const payload = { id: selected.id, delta: change, reason, movementType, locationId: newLocationId || null, lowStockThreshold: thresholdValue }
      const data = await api('/api/admin/inventory', { method: 'PATCH', body: JSON.stringify(payload) })
      setRows(prev => prev.map(r => r.id === selected.id ? { ...r, ...data.item, product: r.product, variant: r.variant, movements: data.item.movements || r.movements } : r))
      setSelected(null)
      setNotice(change === 0 ? 'Inventory settings updated.' : `${change > 0 ? '+' : ''}${change} units updated.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update inventory')
    } finally {
      setBusy(false)
    }
  }

  // − / + on a row: changes the count by one straight away, kept in the stock history like any adjustment.
  const [stepping, setStepping] = useState<string | null>(null)
  async function quickStep(row: InventoryRow, change: 1 | -1) {
    if (change < 0 && availability(row).available <= 0) return
    setStepping(row.id); setError(''); setNotice('')
    try {
      const data = await api('/api/admin/inventory', { method: 'PATCH', body: JSON.stringify({ id: row.id, delta: change, reason: change > 0 ? 'Stock received' : 'Stock count correction', movementType: 'ADJUSTMENT', locationId: row.locationId || null, lowStockThreshold: Number(row.lowStockThreshold ?? 5) }) })
      setRows(prev => prev.map(r => r.id === row.id ? { ...r, ...data.item, product: r.product, variant: r.variant, movements: data.item.movements || r.movements } : r))
      setNotice(`${row.product?.name || 'Item'}: ${change > 0 ? '+1' : '−1'}, now ${Math.max(0, Number(data.item?.quantity ?? availability(row).quantity + change))} on hand.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update inventory')
    } finally {
      setStepping(null)
    }
  }

  const current = selected ? availability(selected) : null
  const selectedStatus = selected ? statusFor(selected) : null

  return <div className={s.page}>
    <div className={ui.sectionHead}>
      <div><h1 className={s.title}>Inventory</h1><p className={ui.muted}>{stats.available.toLocaleString()} units ready to sell across {locations.length} location{locations.length === 1 ? '' : 's'}</p></div>
      <div className={s.headActions}>
        <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/inventory/count">Stock count</Link>
        <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/inventory/transfers/new">Transfer stock</Link>
        <Link className={ui.btn} href="/admin/inventory/reorder">What to reorder</Link>
      </div>
    </div>

    {error && !selected && <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>}
    {notice && <div className={ui.alert}><Check size={15}/>{notice}</div>}

    <SavedViewsBar path="/admin/inventory" filters={{ stock: filter, location, q: q.trim() }} />

    <div className={s.summary}>
      <div className={s.sumCard}><span>Ready to sell</span><span className={s.sumRow}><strong>{stats.available.toLocaleString()}</strong><em>units</em></span></div>
      <div className={s.sumCard}><span>Held for orders</span><span className={s.sumRow}><strong>{stats.reserved.toLocaleString()}</strong><em>units</em></span></div>
      <button type="button" className={`${s.sumCard}${filter === 'LOW' ? ` ${s.sumOn}` : ''}`} aria-pressed={filter === 'LOW'} onClick={() => setFilter(filter === 'LOW' ? 'ALL' : 'LOW')}><span>Running low</span><span className={s.sumRow}><strong>{stats.low.toLocaleString()}</strong><em className={s.warnNote}>items</em></span></button>
      <button type="button" className={`${s.sumCard}${filter === 'OUT' ? ` ${s.sumOn}` : ''}`} aria-pressed={filter === 'OUT'} onClick={() => setFilter(filter === 'OUT' ? 'ALL' : 'OUT')}><span>Sold out</span><span className={s.sumRow}><strong>{stats.out.toLocaleString()}</strong><em className={s.badNote}>items</em></span></button>
    </div>

    <div className={s.toolbar}>
      <div className={s.locTabs} role="tablist" aria-label="Locations">
        {[{ id: 'ALL', name: 'All locations' }, ...locations.map(l => ({ id: l.id, name: l.name })), ...(rows.some(r => !r.locationId) ? [{ id: 'UNASSIGNED', name: 'Unassigned' }] : [])].map(l => <button key={l.id} type="button" role="tab" aria-selected={location === l.id} className={location === l.id ? s.locOn : s.loc} onClick={() => setLocation(l.id)}>{l.name}<span>{(l.id === 'ALL' ? rows.length : rows.filter(r => l.id === 'UNASSIGNED' ? !r.locationId : r.locationId === l.id).length).toLocaleString()}</span></button>)}
      </div>
      <div className={s.tools}>
        <label className={s.searchBox}><Search size={16} aria-hidden="true"/><input aria-label="Search inventory" value={q} onChange={e => setQ(e.target.value)} placeholder="Product, SKU or variant" data-bare/>{q && <button type="button" className={s.searchClear} onClick={() => setQ('')} aria-label="Clear search"><X size={14}/></button>}</label>
        <select className={`${ui.select} ${s.statusSelect}`} aria-label="Stock status" value={filter} onChange={e => setFilter(e.target.value as Filter)}><option value="ALL">All stock</option><option value="IN_STOCK">In stock</option><option value="LOW">Running low</option><option value="OUT">Sold out</option></select>
      </div>
    </div>

    <div className={ui.card}>
      <div className={s.tableHeader}><div><strong>{filtered.length.toLocaleString()} visible records</strong><span className={ui.muted}> · {rows.length.toLocaleString()} total · {locations.length} {locations.length === 1 ? 'location' : 'locations'}</span></div><div className={ui.muted}>Open a row for receiving, damage, location and history</div></div>
      <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Inventory"><table className={ui.table}><thead><tr><th>Product</th><th>Location</th><th>On hand</th><th style={{ textAlign: 'right' }}>Held</th><th style={{ textAlign: 'right' }}>Ready</th><th>Level</th><th>Status</th></tr></thead><tbody>
        {filtered.map(r => { const a = availability(r), state = statusFor(r); return <tr key={r.id} className={s.row} onClick={() => openAdjust(r, 0)}>
          <td><div className={s.productCell}><div className={s.thumb}>{r.product?.images?.[0]?.url ? <img src={r.product.images[0].url} alt=""/> : <Boxes size={18}/>}</div><div><strong>{r.product?.name || 'Product'}</strong><div className={ui.muted}>{r.variant?.name || r.product?.sku || 'Default'}{r.variant?.sku ? ` · ${r.variant.sku}` : ''}</div></div></div></td>
          <td><span className={s.locationTag}><MapPin size={13}/>{r.location?.name || 'Unassigned'}</span></td>
          <td onClick={e => e.stopPropagation()}>{canManage ? <span className={s.stepper}><button type="button" aria-label={`Remove one ${r.product?.name || ''}`} onClick={() => quickStep(r, -1)} disabled={stepping === r.id || a.available <= 0}><Minus size={14}/></button><strong aria-live="polite">{a.quantity}</strong><button type="button" aria-label={`Add one ${r.product?.name || ''}`} onClick={() => quickStep(r, 1)} disabled={stepping === r.id}><Plus size={14}/></button></span> : <strong>{a.quantity}</strong>}</td>
          <td style={{ textAlign: 'right' }}><span className={s.reservedValue}>{a.reserved}</span></td>
          <td style={{ textAlign: 'right' }}><strong className={a.available <= 0 ? `${s.qty} ${s.qtyDanger}` : a.available <= Number(r.lowStockThreshold ?? 5) ? `${s.qty} ${s.qtyWarning}` : s.qty}>{a.available}</strong></td>
          <td className={s.level}><span className={s.levelBar} aria-hidden="true"><span className={a.available <= 0 ? s.barOut : a.available <= Number(r.lowStockThreshold ?? 5) ? s.barLow : s.barOk} style={{ width: `${Math.min(100, a.available <= 0 ? 0 : Math.max(6, (a.available / Math.max(1, Number(r.lowStockThreshold ?? 5) * 3)) * 100))}%` }}/></span><small>Reorder at {r.lowStockThreshold ?? 5}</small></td>
          <td><span className={`${ui.statusPill} ${state.tone === 'success' ? ui.statusPillSuccess : state.tone === 'warning' ? ui.statusPillWarning : ui.statusPillDanger}`}>{state.tone === 'success' ? <Check size={12}/> : <AlertTriangle size={12}/>} {state.label}</span></td>
        </tr> })}
      </tbody></table></div>
      {!filtered.length && <div className={ui.empty}><Boxes size={30}/><h3>No inventory found</h3><p className={ui.muted}>Try a different search, stock status, or location.</p></div>}
    </div>

    {selected && <div className={s.drawerOverlay} onMouseDown={closeDrawer}>
      <aside ref={drawerRef} className={s.drawer} role="dialog" aria-modal="true" aria-label={`Edit inventory for ${selected.product?.name || 'product'}`} onMouseDown={e => e.stopPropagation()}>
        <div className={s.drawerHeader}><div><span className={`${ui.muted} ${ui.tiny}`}>INVENTORY</span><h2>{selected.product?.name || 'Product'}</h2><p className={ui.muted}>{selected.variant?.name || selected.product?.sku || 'Default'} · {selected.location?.name || 'Unassigned'}</p></div><button type="button" className={s.drawerClose} onClick={closeDrawer} disabled={busy} aria-label="Close inventory drawer"><X size={18}/></button></div>
        <div className={s.drawerStats}><div><span>On hand</span><strong>{current?.quantity}</strong></div><div><span>Reserved</span><strong>{current?.reserved}</strong></div><div><span>Available</span><strong>{current?.available}</strong></div></div>
        <div className={s.drawerStatus}><span className={`${ui.statusPill} ${selectedStatus?.tone === 'success' ? ui.statusPillSuccess : selectedStatus?.tone === 'warning' ? ui.statusPillWarning : ui.statusPillDanger}`}>{selectedStatus?.tone === 'success' ? <Check size={12}/> : <AlertTriangle size={12}/>} {selectedStatus?.label}</span><span className={ui.muted}>Threshold {selected.lowStockThreshold ?? 5}</span></div>
        <div className={s.drawerTabs}><button type="button" className={drawerTab === 'ADJUST' ? s.active : ''} onClick={() => setDrawerTab('ADJUST')}>Adjust</button><button type="button" className={drawerTab === 'HISTORY' ? s.active : ''} onClick={() => setDrawerTab('HISTORY')}>History</button></div>
        {drawerTab === 'ADJUST' ? <div className={s.drawerBody}>
          <div className={s.amountBlock}><div className={s.fieldLabel}><span>Quantity adjustment</span><small>Use + for receiving and − for reductions</small></div><div className={s.quickAmounts}>{[-10, -5, -1, 1, 5, 10].map(v => <button type="button" key={v} className={delta === String(v) ? s.active : ''} disabled={v < 0 && current != null && Math.abs(v) > current.available} onClick={() => setDelta(String(v))}>{v > 0 ? `+${v}` : v}</button>)}</div><input className={s.amountInput} aria-label="Quantity adjustment" type="number" step="1" value={delta} onChange={e => setDelta(e.target.value)}/></div>
          <label className={s.fieldLabel}><span>Reason</span><select className={ui.select} value={reason} onChange={e => { const value = e.target.value; setReason(value); if (value === 'Damaged stock') { setMovementType('DAMAGE'); if (Number(delta) > 0) setDelta(String(-Number(delta))) } else setMovementType('ADJUSTMENT') }}><option>Stock received</option><option>Stock return</option><option>Stock count correction</option><option>Stock reduction</option><option>Damaged stock</option><option>Stock adjustment</option></select></label>
          {reason === 'Damaged stock' && <label className={s.fieldLabel}><span>Movement type</span><select className={ui.select} value={movementType} onChange={e => setMovementType(e.target.value as 'ADJUSTMENT' | 'DAMAGE')}><option value="DAMAGE">Damage</option><option value="ADJUSTMENT">Adjustment</option></select></label>}
          <div className={s.twoFields}><label className={s.fieldLabel}><span>Location</span><select className={ui.select} value={newLocationId} onChange={e => setNewLocationId(e.target.value)}><option value="">Unassigned</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className={s.fieldLabel}><span>Low-stock threshold</span><input className={ui.input} min="0" type="number" value={threshold} onChange={e => setThreshold(e.target.value)}/></label></div>
          {Number(delta) !== 0 && current && <div className={s.preview}><div><span>Current available</span><strong>{current.available}</strong></div><div><span>After adjustment</span><strong>{Math.max(0, current.quantity + Number(delta) - current.reserved)}</strong></div></div>}
          {error && <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>}
          <div className={s.drawerActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={closeDrawer}>Cancel</button><button type="button" className={ui.btn} disabled={busy} onClick={saveAdjustment}>{busy ? 'Saving…' : 'Save adjustment'}</button></div>
        </div> : <div className={s.historyList}>{(selected.movements || []).length ? selected.movements.map((m: any) => <div className={s.historyItem} key={m.id}><div className={s.historyIcon}><History size={14}/></div><div><strong>{formatMovement(m)}</strong><div className={ui.muted}>{m.reason || 'Inventory update'} · {new Date(m.createdAt).toLocaleString()}</div></div></div>) : <div className={`${ui.empty} ${s.emptyCompact}`}><History size={24}/><p className={ui.muted}>No inventory movements loaded.</p></div>}</div>}
      </aside>
    </div>}
  </div>
}

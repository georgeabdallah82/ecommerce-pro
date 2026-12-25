'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from '@/components/admin-link'
import { Plus, Trash2 } from 'lucide-react'
import { money, config } from '@/lib/config'
import s from './admin-order-detail.module.css'
import ui from './admin-ui.module.css'
import { CurrencySelect } from './field-selects'
import { MoneyInput, NumInput } from './num-input'
import { fetchRead } from '@/lib/retry-fetch'

type Variant = { id: string; name: string; sku: string }
type Product = { id: string; name: string; sku: string; costPrice: number | null; basePrice: number; variants?: Variant[] }
type Location = { id: string; name: string; isDefault: boolean }
type Line = { productId: string; variantId: string | null; name: string; sku: string; quantityOrdered: number; unitCost: number }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Request failed')
  return d
}

export default function PurchaseOrderForm({ products, locations }: { products: Product[]; locations: Location[] }) {
  const router = useRouter()
  const [supplierName, setSupplierName] = useState('')
  const [locationId, setLocationId] = useState(locations.find(l => l.isDefault)?.id || '')
  const [currency, setCurrency] = useState(config.currency)
  const [notes, setNotes] = useState('')
  // The supplier's VAT rate, added to each receipt's bill to reclaim (docs/purchase-vat-2026-12.md).
  const [vatPercent, setVatPercent] = useState('')
  const [productId, setProductId] = useState('')
  const [variantId, setVariantId] = useState('')
  const [qty, setQty] = useState(1)
  const [lines, setLines] = useState<Line[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const product = products.find(p => p.id === productId)
  const variants = product?.variants || []
  const unitCost = product?.costPrice ?? 0

  const totalCost = useMemo(() => lines.reduce((sum, l) => sum + l.quantityOrdered * l.unitCost, 0), [lines])
  const vatPct = Number(vatPercent || 0)
  const vat = Number.isFinite(vatPct) && vatPct > 0 && vatPct <= 50 ? Math.round(totalCost * Math.round(vatPct * 100) / 10000) : 0

  function addLine() {
    if (!product) return setError('Select a product')
    const variant = variants.find(v => v.id === variantId)
    const q = Math.min(9999, Math.max(1, Math.floor(qty)))
    const existing = lines.find(l => l.productId === product.id && l.variantId === (variant?.id || null))
    if (existing) setLines(prev => prev.map(l => (l === existing ? { ...l, quantityOrdered: l.quantityOrdered + q } : l)))
    else setLines(prev => [...prev, { productId: product.id, variantId: variant?.id || null, name: product.name + (variant ? ` — ${variant.name}` : ''), sku: variant?.sku || product.sku, quantityOrdered: q, unitCost }])
    setQty(1); setError('')
  }

  async function create() {
    if (!lines.length) return setError('Add at least one line item')
    setSaving(true); setError('')
    try {
      const d = await api('/api/admin/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierName: supplierName || undefined,
          locationId: locationId || undefined,
          currency,
          notes: notes || undefined,
          vatPercent: vatPercent.trim() || null,
          items: lines.map(l => ({ productId: l.productId, variantId: l.variantId, quantityOrdered: l.quantityOrdered, unitCost: l.unitCost })),
        }),
      })
      router.push(`/admin/purchase-orders/${d.purchaseOrder.id}`)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to create purchase order'); setSaving(false) }
  }

  return (
    <div>
      <div className={ui.sectionHead}>
        <div>
          <Link className={ui.textLink} href="/admin/purchase-orders">← Back to purchase orders</Link>
          <span className={`${ui.muted} ${ui.tiny}`} style={{ display: 'block', marginTop: 12 }}>INVENTORY</span>
          <h1 className={ui.title}>New purchase order</h1>
          <p className={ui.muted}>Order stock from a supplier and receive it into a location.</p>
        </div>
        <div className="inline"><span className={ui.pill}>Draft</span><button className={ui.btn} disabled={saving || !lines.length} onClick={create}>{saving ? 'Creating…' : 'Create purchase order'}</button></div>
      </div>

      {error && <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>}

      <div className={s.grid}>
        {/* Not a <main>: the admin layout\'s <main> already holds the page. */}<div className={s.main}>
          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={s.formSectionTitle}>Supplier & location</h2></div>
            <div className={ui.twoCol}>
              <label className={ui.fieldLabel}>Supplier name<input className={ui.input} value={supplierName} onChange={e => setSupplierName(e.target.value)} placeholder="Supplier or vendor name" /></label>
              <label className={ui.fieldLabel}>Receiving location<select className={ui.select} value={locationId} onChange={e => setLocationId(e.target.value)}><option value="">Unassigned</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}{l.isDefault ? ' (default)' : ''}</option>)}</select></label>
            </div>
            <div className={ui.twoCol}>
              <label className={ui.fieldLabel}>Currency<CurrencySelect className={ui.select} style={{ maxWidth: 140 }} value={currency} onChange={setCurrency} /></label>
              <label className={ui.fieldLabel}>Supplier&apos;s VAT % <span className={ui.muted}>(optional, like 11)</span><input className={ui.input} style={{ maxWidth: 140 }} inputMode="decimal" placeholder="0" value={vatPercent} onChange={e => setVatPercent(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} /></label>
            </div>
          </section>

          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={s.formSectionTitle}>Items</h2></div>
            <div className={ui.twoCol}>
              <label className={ui.fieldLabel}>Product<select className={ui.select} value={productId} onChange={e => { setProductId(e.target.value); setVariantId('') }}><option value="">Select product</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} — {p.sku}</option>)}</select></label>
              <label className={ui.fieldLabel}>Variant<select className={ui.select} value={variantId} disabled={!variants.length} onChange={e => setVariantId(e.target.value)}><option value="">Default / shared stock</option>{variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
            </div>
            <div className="inline" style={{ alignItems: 'end' }}>
              <label className={ui.fieldLabel} style={{ maxWidth: 140 }}>Qty<NumInput className={ui.input} value={qty} onValue={n => setQty(Number(n) || 1)} /></label>
              <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={addLine}><Plus size={15} /> Add item</button>
            </div>
            <div className={ui.tableWrap} style={{ marginTop: 14 }} tabIndex={0} role="region" aria-label="Items ordered">
              <table className={ui.table}>
                <thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Unit cost</th><th>Total</th><th style={{ position: 'relative' }}><span className={ui.srOnly}>Actions</span></th></tr></thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={`${l.productId}:${l.variantId || ''}`}>
                      <td><strong>{l.name}</strong></td>
                      <td className={ui.muted}>{l.sku}</td>
                      <td><NumInput className={ui.inputCompact} style={{ width: 80 }} value={l.quantityOrdered} onValue={n => setLines(prev => prev.map((x, j) => (j === i ? { ...x, quantityOrdered: Math.max(1, Number(n) || 1) } : x)))} /></td>
                      <td><MoneyInput className={ui.inputCompact} style={{ width: 100 }} cents={l.unitCost} empty={0} onCents={c => setLines(prev => prev.map((x, j) => (j === i ? { ...x, unitCost: Math.max(0, c ?? 0) } : x)))} /></td>
                      <td>{money(l.quantityOrdered * l.unitCost, currency)}</td>
                      <td><button className={`${ui.btn} ${ui.btnGhost} ${ui.btnSmall}`} onClick={() => setLines(prev => prev.filter((_, j) => j !== i))}><Trash2 size={14} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!lines.length && <p className={ui.muted} style={{ marginTop: 10 }}>No items added yet.</p>}
          </section>

          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={s.formSectionTitle}>Notes</h2></div>
            <textarea className={ui.textarea} rows={4} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional note for this purchase order…" />
          </section>
        </div>

        <aside className={s.rail}>
          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={s.formSectionTitle}>Summary</h2></div>
            <div className={s.summaryLine}><span>Items</span><strong>{lines.length}</strong></div>
            <div className={`${s.summaryLine} ${s.summaryLineTotal}`}><span>Total cost</span><strong>{money(totalCost, currency)}</strong></div>
            {vat > 0 && <><div className={s.summaryLine}><span>Supplier&apos;s VAT {vatPercent}%</span><strong>{money(vat, currency)}</strong></div><div className={s.summaryLine}><span>With VAT</span><strong>{money(totalCost + vat, currency)}</strong></div></>}
            <button className={`${ui.btn} ${ui.btnWide}`} disabled={saving || !lines.length} onClick={create} style={{ marginTop: 14 }}>{saving ? 'Creating…' : 'Create purchase order'}</button>
          </section>
        </aside>
      </div>
    </div>
  )
}

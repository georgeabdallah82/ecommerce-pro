'use client'

import { useMemo, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Ban, PackageCheck, Send } from 'lucide-react'
import { money } from '@/lib/config'
import styles from './admin-purchase-orders.module.css'
import ui from './admin-ui.module.css'
import { useConfirm } from './admin-confirm'
import { fetchRead } from '@/lib/retry-fetch'

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Request failed')
  return d
}

// Status in words ("Partially received"), not the stored code ("PARTIALLY RECEIVED").
const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', ORDERED: 'Ordered', PARTIALLY_RECEIVED: 'Partially received', RECEIVED: 'Received', CANCELLED: 'Cancelled' }
function statusLabel(status: string) { return STATUS_LABEL[status] || status.replace('_', ' ') }

function statusClass(status: string) {
  return {
    DRAFT: styles.statusDraft, ORDERED: styles.statusOrdered, PARTIALLY_RECEIVED: styles.statusPartial,
    RECEIVED: styles.statusReceived, CANCELLED: styles.statusCancelled,
  }[status] || styles.statusDraft
}

export default function PurchaseOrderDetail({ initial, canManage }: { initial: any; canManage: boolean }) {
  const confirm = useConfirm()
  const [po, setPo] = useState(initial)
  const [receiveNow, setReceiveNow] = useState<Record<string, number>>({})
  // A lot code and expiry date for what arrives now (optional): kept as a batch (Inventory > Batches & expiry).
  const [lots, setLots] = useState<Record<string, { lot: string; expiresOn: string }>>({})
  const [busy, setBusy] = useState(false)
  // The supplier's VAT rate: added to each receipt's bill from now on (docs/purchase-vat-2026-12.md).
  const [vatPercent, setVatPercent] = useState(initial.vatBps ? String(initial.vatBps / 100) : '')
  const savedVat = po.vatBps ? String(po.vatBps / 100) : ''
  const vatChanged = Math.round(Number(vatPercent || 0) * 100) !== (po.vatBps || 0)
  const vatField = vatChanged ? { vatPercent: vatPercent.trim() || null } : {}
  const [msg, setMsg] = useState('')

  const isTerminal = po.status === 'RECEIVED' || po.status === 'CANCELLED'
  const remaining = (item: any) => Math.max(0, item.quantityOrdered - item.quantityReceived)

  const totalReceiveNow = useMemo(() => Object.values(receiveNow).reduce((s: number, n: any) => s + (Number(n) || 0), 0), [receiveNow])

  async function refresh(updated: any) {
    setPo((c: any) => ({ ...c, ...updated, items: (updated.items || c.items).map((it: any) => ({ ...it, product: c.items.find((x: any) => x.id === it.id)?.product || null, variant: c.items.find((x: any) => x.id === it.id)?.variant || null })) }))
  }

  async function updateStatus(status: string) {
    if (status === 'CANCELLED' && !(await confirm({ title: 'Cancel this purchase order?', confirmLabel: 'Cancel order', cancelLabel: 'Keep order' }))) return
    setBusy(true); setMsg('')
    try {
      const d = await api(`/api/admin/purchase-orders/${po.id}`, { method: 'PATCH', body: JSON.stringify({ status, ...(status === 'CANCELLED' ? {} : vatField) }) })
      await refresh(d.purchaseOrder)
      setMsg(`Purchase order marked ${d.purchaseOrder.status.toLowerCase().replace('_', ' ')}.`)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Unable to update purchase order') } finally { setBusy(false) }
  }

  async function saveReceiving() {
    const items = po.items
      .filter((it: any) => (receiveNow[it.id] || 0) > 0)
      .map((it: any) => ({ id: it.id, received: Math.min(it.quantityOrdered, it.quantityReceived + (Number(receiveNow[it.id]) || 0)), lot: lots[it.id]?.lot.trim() || undefined, expiresOn: lots[it.id]?.expiresOn || undefined }))
    if (!items.length) return setMsg('Enter a quantity to receive for at least one item.')
    if (items.some((it: any) => it.expiresOn && !it.lot)) return setMsg('Enter the lot code with its expiry date.')
    if (!po.location) return setMsg('This purchase order has no receiving location. Set one before receiving items.')
    setBusy(true); setMsg('')
    try {
      const d = await api(`/api/admin/purchase-orders/${po.id}`, { method: 'PATCH', body: JSON.stringify({ items, ...vatField }) })
      await refresh(d.purchaseOrder)
      const withLots = items.filter((it: any) => it.lot).length
      setReceiveNow({}); setLots({})
      setMsg(`Received quantities saved.${withLots ? ` ${withLots} lot${withLots === 1 ? '' : 's'} recorded with ${withLots === 1 ? 'its' : 'their'} expiry date${withLots === 1 ? '' : 's'}.` : ''}`)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Unable to save received quantities') } finally { setBusy(false) }
  }

  async function saveVat() {
    setBusy(true); setMsg('')
    try {
      const d = await api(`/api/admin/purchase-orders/${po.id}`, { method: 'PATCH', body: JSON.stringify({ vatPercent: vatPercent.trim() || null }) })
      await refresh(d.purchaseOrder)
      setVatPercent(d.purchaseOrder.vatBps ? String(d.purchaseOrder.vatBps / 100) : '')
      setMsg(d.purchaseOrder.vatBps ? `Supplier's VAT set to ${d.purchaseOrder.vatBps / 100}%. It is added to the bill for what arrives from now on.` : 'Supplier\'s VAT removed. What arrives from now on is billed without VAT.')
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Unable to save the VAT') } finally { setBusy(false) }
  }

  return (
    <div className={styles.page}>
      <div className={styles.detailHead}>
        <div>
          <Link className={ui.textLink} href="/admin/purchase-orders"><ArrowLeft size={15} /> Back to purchase orders</Link>
          <div className="inline" style={{ gap: 8 }}>
            <h1 className={ui.heading}>{po.number}</h1>
            <span className={`${styles.statusPill} ${statusClass(po.status)}`}>{statusLabel(po.status)}</span>
          </div>
          <p className={ui.muted}>Created {new Date(po.createdAt).toLocaleString()}</p>
        </div>
        {canManage && !isTerminal && (
          <div className="inline">
            {po.status === 'DRAFT' && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => updateStatus('ORDERED')} disabled={busy}><Send size={15} /> Mark as ordered</button>}
            <button className={`${ui.btn} ${ui.btnDanger}`} onClick={() => updateStatus('CANCELLED')} disabled={busy}><Ban size={15} /> Cancel</button>
            <button className={ui.btn} onClick={() => updateStatus('RECEIVED')} disabled={busy || !po.location} title={!po.location ? 'A receiving location is required' : undefined}><PackageCheck size={15} /> Mark fully received</button>
          </div>
        )}
      </div>

      {msg && <div className={ui.alert}>{msg}</div>}
      {!po.location && !isTerminal && <div className={`${ui.alert} ${ui.alertDanger}`}>This purchase order has no receiving location. Set one before it can be marked received.</div>}

      <div className={styles.detailGrid}>
        {/* Not a <main>: the admin layout\'s <main> already holds the page. */}<div className={styles.detailMain}>
          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={styles.formSectionTitle}>Items</h2><span className={ui.muted}>{po.items.length} {po.items.length === 1 ? 'item' : 'items'}</span></div>
            <div className={styles.itemRow + ' ' + styles.itemHead}>
              <span>Product</span><span>Ordered</span><span>Received</span><span>Unit cost</span><span>Total</span><span>{!isTerminal ? 'Receive now' : ''}</span>
            </div>
            {po.items.map((it: any) => (
              <div className={styles.itemRow} key={it.id}>
                <div>
                  <strong>{it.product?.name || it.productId}</strong>
                  {it.variant?.name && <div className={ui.muted} style={{ fontSize: 11 }}>{it.variant.name}</div>}
                  {(it.variant?.sku || it.product?.sku) && <div className={ui.muted} style={{ fontSize: 11 }}>{it.variant?.sku || it.product?.sku}</div>}
                </div>
                <span>{it.quantityOrdered}</span>
                <span>{it.quantityReceived}</span>
                <span>{money(it.unitCost, po.currency)}</span>
                <span>{money(it.totalCost, po.currency)}</span>
                <span>
                  {!isTerminal && canManage ? (
                    remaining(it) > 0 ? (
                      <input
                        className={styles.receiveInput}
                        aria-label={`Receive now: ${it.product?.name || 'item'}`}
                        type="number" min="0" max={remaining(it)}
                        value={receiveNow[it.id] || ''}
                        placeholder="0"
                        onChange={e => setReceiveNow(prev => ({ ...prev, [it.id]: Math.max(0, Math.min(remaining(it), Number(e.target.value) || 0)) }))}
                      />
                    ) : <span className={ui.muted}>Complete</span>
                  ) : null}
                </span>
                {!isTerminal && canManage && (receiveNow[it.id] || 0) > 0 && (
                  <div className={styles.lotRow}>
                    <label>Lot code <span className={ui.muted}>(optional)</span><input className={ui.input} value={lots[it.id]?.lot ?? ''} maxLength={60} aria-label={`Lot code for ${it.product?.name || 'this item'}`} onChange={e => setLots(prev => ({ ...prev, [it.id]: { lot: e.target.value, expiresOn: prev[it.id]?.expiresOn ?? '' } }))} /></label>
                    <label>Expiry date<input className={ui.input} type="date" value={lots[it.id]?.expiresOn ?? ''} aria-label={`Expiry date for ${it.product?.name || 'this item'}`} onChange={e => setLots(prev => ({ ...prev, [it.id]: { lot: prev[it.id]?.lot ?? '', expiresOn: e.target.value } }))} /></label>
                  </div>
                )}
              </div>
            ))}
            {!isTerminal && canManage && (
              <div className="inline" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
                <button className={ui.btn} onClick={saveReceiving} disabled={busy || totalReceiveNow <= 0 || !po.location} title={!po.location ? 'Set a receiving location first' : undefined}>{busy ? 'Saving…' : 'Save received quantities'}</button>
              </div>
            )}
          </section>

          {po.notes && (
            <section className={ui.card} style={{ padding: 20 }}>
              <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={styles.formSectionTitle}>Notes</h2></div>
              <p>{po.notes}</p>
            </section>
          )}
        </div>

        <aside className={styles.detailRail}>
          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={styles.formSectionTitle}>Details</h2></div>
            <div className={ui.summaryLine}><span>Supplier</span><strong>{po.supplierName || '—'}</strong></div>
            <div className={ui.summaryLine}><span>Location</span><strong>{po.location?.name || 'Unassigned'}</strong></div>
            <div className={ui.summaryLine}><span>Currency</span><strong>{po.currency}</strong></div>
            <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Total cost</span><strong>{money(po.totalCost, po.currency)}</strong></div>
            {canManage && !isTerminal ? (
              <div className={styles.vatRow}>
                <label className={ui.fieldLabel}>Supplier&apos;s VAT % <span className={ui.muted}>(added to each delivery&apos;s bill)</span><input className={ui.input} inputMode="decimal" placeholder="0" value={vatPercent} onChange={e => setVatPercent(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} /></label>
                {vatChanged && <button className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={saveVat} disabled={busy}>Save VAT</button>}
              </div>
            ) : po.vatBps > 0 && <div className={ui.summaryLine}><span>Supplier&apos;s VAT</span><strong>{savedVat}%</strong></div>}
            {/* An estimate at today's rate, so only while goods can still arrive: the bills hold what was charged. */}
            {po.vatBps > 0 && !isTerminal && <div className={ui.summaryLine}><span>With VAT at {savedVat}%</span><strong>{money(po.totalCost + Math.round(po.totalCost * po.vatBps / 10000), po.currency)}</strong></div>}
          </section>
          <section className={ui.card} style={{ padding: 20 }}>
            <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><h2 className={styles.formSectionTitle}>Timeline</h2></div>
            <div className={ui.summaryLine}><span>Created</span><strong>{new Date(po.createdAt).toLocaleDateString()}</strong></div>
            {po.orderedAt && <div className={ui.summaryLine}><span>Ordered</span><strong>{new Date(po.orderedAt).toLocaleDateString()}</strong></div>}
            {po.receivedAt && <div className={ui.summaryLine}><span>Received</span><strong>{new Date(po.receivedAt).toLocaleDateString()}</strong></div>}
          </section>
        </aside>
      </div>
    </div>
  )
}

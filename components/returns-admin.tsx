'use client'

import { runReauthed, useReauth } from './admin-reauth'
import { useMemo, useState } from 'react'
import Link from '@/components/admin-link'
import { Check, Plus, RefreshCw, RotateCcw, Search, X, XCircle } from 'lucide-react'
import { money } from '@/lib/config'
import styles from './admin-returns.module.css'
import ui from './admin-ui.module.css'
import { NumInput } from './num-input'
import { fetchRead } from '@/lib/retry-fetch'

type ReturnItem = { id: string; orderItemId: string; productId: string; variantId: string | null; quantity: number; condition: string | null }
type OrderSummary = { id: string; orderNumber: string; email: string; grandTotal: number; currency: string; status: string; items?: { id: string; name: string }[] } | null
type ReturnRequest = {
  id: string; orderId: string; status: string; reason: string; refundAmount: number; restock: boolean
  createdAt: string; receivedAt: string | null; refundedAt: string | null; items: ReturnItem[]; order: OrderSummary
}
type OrderItem = { id: string; name: string; sku: string; quantity: number; totalPrice: number }
type Order = { id: string; orderNumber: string; email: string; status: string; paymentStatus: string; grandTotal: number; currency: string; items: OrderItem[] }

const STATUS_TONE: Record<string, string> = {
  REQUESTED: ui.statusPillWarning, APPROVED: ui.statusPillWarning, RECEIVED: ui.statusPillWarning, REFUNDED: ui.statusPillSuccess, REJECTED: ui.statusPillDanger, CANCELLED: ui.statusPillDanger,
}

// Informational only -- recorded per item when a return is received, doesn't affect
// the restock/refund decision (which stays a whole-return toggle).
const CONDITION_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Not recorded' },
  { value: 'GOOD', label: 'Good condition' },
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'MISSING_PARTS', label: 'Missing parts' },
  { value: 'OPENED', label: 'Opened / used' },
]
const CONDITION_LABELS: Record<string, string> = Object.fromEntries(CONDITION_OPTIONS.filter(o => o.value).map(o => [o.value, o.label]))

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } })
  const data = await r.json().catch(() => ({}))
  // `code` tells the screen when the server wants the person to confirm it is them (REAUTH_REQUIRED).
  if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed'), { code: data.code as string | undefined })
  return data
}

export default function ReturnsAdmin({ initial, canManage, canRefund }: { initial: ReturnRequest[]; canManage: boolean; canRefund: boolean }) {
  // A return with a refund asks the person to confirm it is them first (REAUTH_REQUIRED, components/admin-reauth.tsx).
  const askForConfirmation = useReauth()
  const [rows, setRows] = useState<ReturnRequest[]>(initial || [])
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [wizardOpen, setWizardOpen] = useState(false)
  const [orderQuery, setOrderQuery] = useState('')
  const [orderResults, setOrderResults] = useState<Order[]>([])
  const [searchingOrders, setSearchingOrders] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [refundAmount, setRefundAmount] = useState('')
  const [restock, setRestock] = useState(true)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [wizardError, setWizardError] = useState('')

  const [receiving, setReceiving] = useState<ReturnRequest | null>(null)
  const [receiveRefund, setReceiveRefund] = useState('')
  const [receiveRestock, setReceiveRestock] = useState(true)
  const [receiveConditions, setReceiveConditions] = useState<Record<string, string>>({})
  const [receiveError, setReceiveError] = useState('')
  const [actingId, setActingId] = useState<string | null>(null)

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter(r => `${r.order?.orderNumber || ''} ${r.order?.email || ''} ${r.status} ${r.reason}`.toLowerCase().includes(needle))
  }, [rows, q])

  async function refresh() {
    setLoading(true); setError('')
    try { setRows(await api('/api/admin/returns')) }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load returns') }
    finally { setLoading(false) }
  }

  function openWizard() {
    setWizardOpen(true); setOrderQuery(''); setOrderResults([]); setSelectedOrder(null)
    setQuantities({}); setRefundAmount(''); setRestock(true); setReason(''); setWizardError('')
  }
  function closeWizard() { setWizardOpen(false) }

  async function searchOrders() {
    if (!orderQuery.trim()) return
    setSearchingOrders(true); setWizardError('')
    try {
      const data = await api(`/api/admin/orders?q=${encodeURIComponent(orderQuery.trim())}&limit=10`)
      setOrderResults(Array.isArray(data.rows) ? data.rows : [])
    } catch (e) { setWizardError(e instanceof Error ? e.message : 'Unable to search orders') }
    finally { setSearchingOrders(false) }
  }

  function pickOrder(order: Order) {
    setSelectedOrder(order)
    setOrderResults([])
    setQuantities(Object.fromEntries((order.items || []).map(i => [i.id, 0])))
  }

  async function submitReturn() {
    if (!selectedOrder) return
    const items = Object.entries(quantities).filter(([, qty]) => qty > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity }))
    if (!items.length) { setWizardError('Enter a return quantity for at least one item.'); return }
    const refundCents = refundAmount.trim() ? Math.round(Number(refundAmount) * 100) : 0
    if (!Number.isInteger(refundCents) || refundCents < 0) { setWizardError('Refund amount must be a valid, non-negative number.'); return }
    setSubmitting(true); setWizardError('')
    try {
      const data = await runReauthed(askForConfirmation, () => api('/api/admin/returns', {
        method: 'POST',
        body: JSON.stringify({ orderId: selectedOrder.id, items, refundAmount: refundCents, restock, reason: reason.trim() || 'Customer return' }),
      }))
      const created: ReturnRequest = {
        ...data.returnRequest,
        order: { id: selectedOrder.id, orderNumber: selectedOrder.orderNumber, email: selectedOrder.email, grandTotal: selectedOrder.grandTotal, currency: selectedOrder.currency, status: selectedOrder.status, items: selectedOrder.items.map(i => ({ id: i.id, name: i.name })) },
      }
      setRows(current => [created, ...current])
      setNotice(`Return ${data.returnId || created.id} created for order #${selectedOrder.orderNumber}.`)
      setWizardOpen(false)
    } catch (e) { setWizardError(e instanceof Error ? e.message : 'Unable to create return') }
    finally { setSubmitting(false) }
  }

  function applyUpdate(returnRequest: ReturnRequest) {
    setRows(current => current.map(r => (r.id === returnRequest.id ? { ...returnRequest, order: r.order } : r)))
  }

  async function approve(r: ReturnRequest) {
    setActingId(r.id); setError('')
    try {
      const data = await api(`/api/admin/returns/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: JSON.stringify({ action: 'approve' }) })
      applyUpdate(data.returnRequest)
      setNotice(`Return ${r.id.slice(0, 10)}… approved.`)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to approve this return') }
    finally { setActingId(null) }
  }

  async function reject(r: ReturnRequest) {
    const note = window.prompt('Reason for declining this return (optional):') ?? undefined
    if (note === undefined) return
    setActingId(r.id); setError('')
    try {
      const data = await api(`/api/admin/returns/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: JSON.stringify({ action: 'reject', note }) })
      applyUpdate(data.returnRequest)
      setNotice(`Return ${r.id.slice(0, 10)}… declined.`)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to decline this return') }
    finally { setActingId(null) }
  }

  function openReceive(r: ReturnRequest) {
    setReceiving(r); setReceiveRefund(''); setReceiveRestock(r.restock); setReceiveConditions({}); setReceiveError('')
  }
  function closeReceive() { setReceiving(null) }

  async function submitReceive() {
    if (!receiving) return
    const refundCents = receiveRefund.trim() ? Math.round(Number(receiveRefund) * 100) : 0
    if (!Number.isInteger(refundCents) || refundCents < 0) { setReceiveError('Refund amount must be a valid, non-negative number.'); return }
    setSubmitting(true); setReceiveError('')
    try {
      const itemConditions = Object.fromEntries(Object.entries(receiveConditions).filter(([, v]) => v))
      const data = await runReauthed(askForConfirmation, () => api(`/api/admin/returns/${encodeURIComponent(receiving.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'receive', refundAmount: refundCents, restock: receiveRestock, itemConditions }),
      }))
      applyUpdate(data.returnRequest)
      setNotice(`Return ${receiving.id.slice(0, 10)}… received.`)
      setReceiving(null)
    } catch (e) { setReceiveError(e instanceof Error ? e.message : 'Unable to receive this return') }
    finally { setSubmitting(false) }
  }

  return <div className={styles.page}>
    <div className={styles.header}>
      <div><span className={`${ui.muted} ${ui.tiny}`}>COMMERCE</span><h1 className={ui.heading}>Returns</h1><p className={ui.muted}>Review return requests and initiate a return on a shipped or delivered order.</p></div>
      <div className="inline">
        <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={refresh} disabled={loading}><RefreshCw size={15} /> Refresh</button>
        {canManage && <button className={ui.btn} onClick={openWizard}><Plus size={15} /> New return</button>}
      </div>
    </div>

    {(error || notice) && <div className={`${ui.alert} ${error ? ui.alertDanger : ''}`}>{error || notice}</div>}

    <div className={`${ui.card} ${styles.toolbar}`}>
      <div className={styles.search}><Search size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by order number, email, status or reason…" /></div>
    </div>

    <div className={ui.card}>
      <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Returns">
        <table className={ui.table}>
          <thead><tr><th>Return</th><th>Order</th><th>Status</th><th>Items</th><th>Refund</th><th>Restock</th><th>Created</th>{canManage && <th>Actions</th>}</tr></thead>
          <tbody>
            {shown.map(r => <tr key={r.id}>
              <td><strong>{r.id.slice(0, 10)}…</strong></td>
              <td>{r.order ? <Link className={ui.textLink} href={`/admin/orders/${r.order.id}`}>#{r.order.orderNumber}</Link> : <span className={ui.muted}>Order removed</span>}<div className={ui.muted}>{r.order?.email}</div></td>
              <td><span className={`${ui.statusPill} ${STATUS_TONE[r.status] || ''}`}>{r.status}</span></td>
              <td><div className={styles.itemsCell}>{r.items.map(i => <span key={i.id}>{i.quantity} × {r.order?.items?.find(x => x.id === i.orderItemId)?.name || 'Item'}{i.condition ? ` — ${CONDITION_LABELS[i.condition] || i.condition}` : ''}</span>)}{!r.items.length && <span>—</span>}</div></td>
              <td><strong>{money(r.refundAmount, r.order?.currency)}</strong></td>
              <td>{r.restock ? <span className={`${ui.statusPill} ${ui.statusPillSuccess}`}>Restocked</span> : <span className={ui.statusPill}>Not restocked</span>}</td>
              <td className={ui.muted}>{new Date(r.createdAt).toLocaleString()}</td>
              {canManage && <td>
                <div className="inline" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {r.status === 'REQUESTED' && <button className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={actingId === r.id} onClick={() => approve(r)}><Check size={13} /> Approve</button>}
                  {(r.status === 'REQUESTED' || r.status === 'APPROVED') && <button className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={actingId === r.id} onClick={() => reject(r)}><XCircle size={13} /> Decline</button>}
                  {(r.status === 'REQUESTED' || r.status === 'APPROVED') && <button className={`${ui.btn} ${ui.btnSmall}`} disabled={actingId === r.id} onClick={() => openReceive(r)}>Receive</button>}
                  {!['REQUESTED', 'APPROVED'].includes(r.status) && <span className={ui.muted}>—</span>}
                </div>
              </td>}
            </tr>)}
          </tbody>
        </table>
      </div>
      {!shown.length && <div className={ui.empty}><RotateCcw size={28} /><h3>No return requests found</h3><p className={ui.muted}>{canManage ? 'Start a return from an order to see it here.' : 'Returns initiated by staff will show up here.'}</p></div>}
    </div>

    {wizardOpen && <div className={ui.modalOverlay} onClick={closeWizard}>
      <div className={`${ui.card} ${styles.modal}`} onClick={e => e.stopPropagation()}>
        <div className={ui.modalHead}>
          <div><span className={`${ui.muted} ${ui.tiny}`}>NEW RETURN</span><h2>Initiate a return</h2><p className={ui.muted}>Find a shipped or delivered order, choose what's coming back, and optionally issue a refund.</p></div>
          <button className={ui.iconBtn} onClick={closeWizard}><X size={17} /></button>
        </div>

        <div className={styles.modalBody}>
          {wizardError && <div className={`${ui.alert} ${ui.alertDanger}`}>{wizardError}</div>}

          {!selectedOrder && <>
            <div className={styles.search}>
              <Search size={15} />
              <input value={orderQuery} onChange={e => setOrderQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && searchOrders()} placeholder="Search order number, email or phone…" autoFocus />
              <button className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={searchOrders} disabled={searchingOrders || !orderQuery.trim()}>{searchingOrders ? 'Searching…' : 'Search'}</button>
            </div>
            <div className={styles.orderResults}>
              {orderResults.map(o => <button key={o.id} type="button" className={styles.orderResult} onClick={() => pickOrder(o)}>
                <div><strong>#{o.orderNumber}</strong><span>{o.email}</span></div>
                <span className={ui.statusPill}>{o.status}</span>
                <strong>{money(o.grandTotal, o.currency)}</strong>
              </button>)}
              {!orderResults.length && orderQuery.trim() && !searchingOrders && <p className={ui.muted}>No matching orders. Try another search.</p>}
            </div>
          </>}

          {selectedOrder && <>
            <div className={styles.selectedOrder}>
              <div><strong>#{selectedOrder.orderNumber}</strong><div className={ui.muted}>{selectedOrder.email} · {selectedOrder.status}</div></div>
              <button className={`${ui.btn} ${ui.btnGhost} ${ui.btnSmall}`} onClick={() => setSelectedOrder(null)}>Change order</button>
            </div>

            {!['SHIPPED', 'DELIVERED'].includes(selectedOrder.status) && <div className={`${ui.alert} ${ui.alertDanger}`}>Only shipped or delivered orders can be returned.</div>}

            <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Items to return">
              <table className={styles.returnItemsTable}>
                <thead><tr><th>Item</th><th>Purchased</th><th>Return qty</th></tr></thead>
                <tbody>{(selectedOrder.items || []).map(item => <tr key={item.id}>
                  <td><strong>{item.name}</strong><div className={ui.muted}>{item.sku}</div></td>
                  <td>{item.quantity}</td>
                  <td><NumInput className={`${ui.input} ${ui.selectCompact} ${styles.qtyInput}`} value={quantities[item.id] ?? 0} onValue={n => setQuantities(current => ({ ...current, [item.id]: Math.max(0, Math.min(item.quantity, Number(n) || 0)) }))} /></td>
                </tr>)}</tbody>
              </table>
            </div>

            {canRefund ? <>
              <label className={ui.fieldLabel}>Refund amount<input className={ui.input} type="number" min="0" step="0.01" value={refundAmount} onChange={e => setRefundAmount(e.target.value)} placeholder="0.00" /></label>
              <p className={ui.muted} style={{ fontSize: 11 }}>Order total: {money(selectedOrder.grandTotal, selectedOrder.currency)}. The refund can't exceed what's still refundable on this order (already-refunded amounts are excluded). Leave blank for no refund.</p>
            </> : <p className={ui.muted} style={{ fontSize: 11 }}>You don't have permission to issue refunds. This return will restock inventory only; ask someone with refund access to process any money back.</p>}

            <label className={styles.restockRow}><input type="checkbox" checked={restock} onChange={e => setRestock(e.target.checked)} /> Restock returned items into inventory</label>

            <label className={ui.fieldLabel}>Reason<textarea className={ui.textarea} rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="Why is this being returned?" /></label>

            <div className={styles.modalFooter}>
              <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={closeWizard} disabled={submitting}>Cancel</button>
              <button className={ui.btn} onClick={submitReturn} disabled={submitting}>{submitting ? 'Processing…' : 'Create return'}</button>
            </div>
          </>}
        </div>
      </div>
    </div>}

    {receiving && <div className={ui.modalOverlay} onClick={closeReceive}>
      <div className={`${ui.card} ${styles.modal}`} onClick={e => e.stopPropagation()}>
        <div className={ui.modalHead}>
          <div><span className={`${ui.muted} ${ui.tiny}`}>RECEIVE RETURN</span><h2>Receive return {receiving.id.slice(0, 10)}…</h2><p className={ui.muted}>Confirm what came back for order {receiving.order ? `#${receiving.order.orderNumber}` : ''} and optionally issue a refund.</p></div>
          <button type="button" className={ui.iconBtn} onClick={closeReceive} aria-label="Close"><X size={17} /></button>
        </div>

        <div className={styles.modalBody}>
          {receiveError && <div className={`${ui.alert} ${ui.alertDanger}`}>{receiveError}</div>}

          <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Items received">
            <table className={styles.returnItemsTable}>
              <thead><tr><th>Item</th><th>Requested qty</th><th>Condition</th></tr></thead>
              <tbody>{receiving.items.map(i => <tr key={i.id}>
                <td><strong>{receiving.order?.items?.find(x => x.id === i.orderItemId)?.name || 'Item'}</strong></td>
                <td>{i.quantity}</td>
                <td><select className={ui.input} value={receiveConditions[i.id] ?? i.condition ?? ''} onChange={e => setReceiveConditions({ ...receiveConditions, [i.id]: e.target.value })}>
                  {CONDITION_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select></td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className={ui.muted} style={{ fontSize: 11 }}>Reason given: {receiving.reason}</p>

          {canRefund ? <>
            <label className={ui.fieldLabel}>Refund amount<input className={ui.input} type="number" min="0" step="0.01" value={receiveRefund} onChange={e => setReceiveRefund(e.target.value)} placeholder="0.00" /></label>
            <p className={ui.muted} style={{ fontSize: 11 }}>Order total: {money(receiving.order?.grandTotal || 0, receiving.order?.currency)}. The refund can't exceed what's still refundable on this order. Leave blank for no refund.</p>
          </> : <p className={ui.muted} style={{ fontSize: 11 }}>You don't have permission to issue refunds. This return will restock inventory only; ask someone with refund access to process any money back.</p>}

          <label className={styles.restockRow}><input type="checkbox" checked={receiveRestock} onChange={e => setReceiveRestock(e.target.checked)} /> Restock returned items into inventory</label>

          <div className={styles.modalFooter}>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={closeReceive} disabled={submitting}>Cancel</button>
            <button className={ui.btn} onClick={submitReceive} disabled={submitting}>{submitting ? 'Processing…' : 'Mark received'}</button>
          </div>
        </div>
      </div>
    </div>}
  </div>
}

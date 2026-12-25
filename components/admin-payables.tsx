'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { clearOpenParam, openedFromSearch } from '@/lib/admin-open'
import Link from '@/components/admin-link'
import { Ban, FileText, Plus, Settings2, Trash2, Wallet } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { METHOD_LABELS, PAYMENT_METHODS, type Aging, type SupplierTotals } from '@/lib/payables'
import { REFUND_LABELS, REFUND_METHODS, returnVat } from '@/lib/supplier-returns-shared'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import AdminRepeatBills from './admin-repeat-bills'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'
import { SavedViewsBar } from './admin-saved-views'

// Admin > Finance > Supplier bills (docs/erp-payables-2026-12.md): what the shop owes each supplier, how late it is,
// every bill and payment, and the forms to add, pay and void them. The numbers come from the server
// (lib/payables.ts allocateAll), worked out from the rows every time.

type Bill = { id: string; number: string; supplierName: string; supplierKey: string; currency: string; total: number; paid: number; open: number; status: 'PAID' | 'PART_PAID' | 'OPEN' | 'VOID'; daysOverdue: number; issuedOn: string; dueOn: string; reference: string | null; source: string; purchaseOrderId: string | null; voidReason: string | null }
type Payment = { id: string; number: string; supplierName: string; supplierKey: string; currency: string; amount: number; method: string; paidOn: string; reference: string | null; billId: string | null; voidedAt: string | null; voidReason: string | null }
type Data = { currency: string; suppliers: SupplierTotals[]; bills: Bill[]; payments: Payment[]; terms: { default: number; suppliers: Record<string, number> }; billOnReceipt: boolean; canManage: boolean }
type Line = { description: string; quantity: string; unitCost: string }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}

const day = (iso: string) => new Date(iso).toISOString().slice(0, 10)
const today = () => new Date().toISOString().slice(0, 10)
const toCents = (value: string) => { const n = Number(String(value).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const ref = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
const AGING: { key: keyof Aging; label: string }[] = [
  { key: 'current', label: 'Not due' }, { key: 'd1_30', label: '1-30 days' }, { key: 'd31_60', label: '31-60' }, { key: 'd61_90', label: '61-90' }, { key: 'd90plus', label: '90+' },
]
const STATUS: Record<Bill['status'], { label: string; cls: string }> = {
  PAID: { label: 'Paid', cls: ui.statusPillSuccess }, PART_PAID: { label: 'Part paid', cls: ui.statusPillWarning }, OPEN: { label: 'Unpaid', cls: '' }, VOID: { label: 'Voided', cls: ui.statusPillDanger },
}

export default function AdminPayables({ suppliersKnown, filters = {} }: { suppliersKnown: string[]; filters?: Record<string, string> }) {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState('')
  // The tab and bill filter start from the address (?tab=…&bills=…: a saved view or a shared link).
  const [tab, setTab] = useState<'suppliers' | 'bills' | 'payments'>((filters.tab || 'suppliers') as 'suppliers' | 'bills' | 'payments')
  const [billFilter, setBillFilter] = useState<'open' | 'overdue' | 'all'>((filters.bills || 'open') as 'open' | 'overdue' | 'all')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<null | { kind: 'bill' } | { kind: 'payment'; supplier?: string; billId?: string; currency?: string } | { kind: 'void'; what: 'bill' | 'payment'; id: string; label: string } | { kind: 'settings' } | { kind: 'return'; billId: string }>(() => openedFromSearch('bill') ? { kind: 'bill' } : openedFromSearch('payment') ? { kind: 'payment' } : null)
  useEffect(() => { clearOpenParam() }, [])

  const load = useCallback(async () => {
    try { setData(await api('/api/admin/payables')); setLoadError('') } catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  // The first load: state is set when the answer arrives, and not at all if the page was left meanwhile.
  useEffect(() => {
    let live = true
    api('/api/admin/payables').then(d => { if (live) setData(d) }, e => { if (live) setLoadError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  // "Due in the next 7 days" counts from when the page was opened.
  const [openedAt] = useState(() => Date.now())

  const totals = useMemo(() => {
    const byCurrency = new Map<string, { owed: number; overdue: number; credit: number; dueSoon: number }>()
    if (!data) return []
    const soon = openedAt + 7 * 86_400_000
    for (const sp of data.suppliers) {
      const t = byCurrency.get(sp.currency) || { owed: 0, overdue: 0, credit: 0, dueSoon: 0 }
      t.owed += sp.owed; t.overdue += sp.overdue; t.credit += sp.credit
      byCurrency.set(sp.currency, t)
    }
    for (const b of data.bills) if (b.open > 0 && b.daysOverdue === 0 && new Date(b.dueOn).getTime() <= soon) {
      const t = byCurrency.get(b.currency)
      if (t) t.dueSoon += b.open
    }
    return [...byCurrency.entries()].sort((a, b) => b[1].owed - a[1].owed)
  }, [data, openedAt])

  if (loadError) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{loadError} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading supplier bills…</p></div>

  const bills = data.bills.filter(b => billFilter === 'all' ? true : billFilter === 'overdue' ? b.open > 0 && b.daysOverdue > 0 : b.open > 0)
  const owing = data.suppliers.filter(sp => sp.owed > 0 || sp.credit > 0)
  const names = [...new Set([...suppliersKnown, ...data.suppliers.map(sp => sp.supplierName)])].sort((a, b) => a.localeCompare(b))
  // The numbers reload first, so the notice and the new totals appear together.
  const done = async (message: string) => { setDialog(null); await load(); setNotice(message) }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Supplier bills</h1>
          <p className={ui.muted}>What you owe your suppliers, what is late, and what you have paid. Bills are made by themselves when purchase order stock arrives{data.billOnReceipt ? '' : ' (turned off)'}.</p>
        </div>
        {data.canManage && (
          <div className={s.actions}>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'settings' })}><Settings2 size={15} aria-hidden="true" /> Terms</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'bill' })}><Plus size={15} aria-hidden="true" /> New bill</button>
            <button className={ui.btn} onClick={() => setDialog({ kind: 'payment' })}><Wallet size={15} aria-hidden="true" /> Record payment</button>
          </div>
        )}
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cards}>
        {(totals.length ? totals : [[data.currency, { owed: 0, overdue: 0, credit: 0, dueSoon: 0 }] as const]).map(([cur, t]) => (
          <div key={cur} className={s.cardRow}>
            <div className={`${ui.card} ${s.stat}`}><span>You owe{totals.length > 1 ? ` (${cur})` : ''}</span><strong>{money(t.owed, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat} ${t.overdue ? s.statLate : ''}`}><span>Overdue</span><strong>{money(t.overdue, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat}`}><span>Due in the next 7 days</span><strong>{money(t.dueSoon, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat}`}><span>Paid ahead</span><strong>{money(t.credit, cur)}</strong></div>
          </div>
        ))}
      </div>

      <SavedViewsBar path="/admin/payables" filters={{ tab, bills: billFilter }} />

      <div className={s.tabs} role="tablist" aria-label="Supplier bills">
        {(['suppliers', 'bills', 'payments'] as const).map(t => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? s.tabOn : s.tab} onClick={() => setTab(t)}>{t === 'suppliers' ? 'By supplier' : t === 'bills' ? 'Bills' : 'Payments'}</button>
        ))}
      </div>

      {tab === 'suppliers' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Owed by supplier">
          {owing.length === 0 ? <p className={ui.empty}>Nothing is owed to any supplier.</p> : (
            <table className={ui.table}>
              <caption className={ui.srOnly}>What is owed to each supplier, by how late it is</caption>
              <thead><tr><th scope="col">Supplier</th><th scope="col" className={s.num}>Owed</th>{AGING.map(a => <th key={a.key} scope="col" className={s.num}>{a.label}</th>)}<th scope="col">Next due</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>
                {owing.map(sp => (
                  <tr key={`${sp.supplierKey}-${sp.currency}`}>
                    <th scope="row" className={s.rowHead}>{sp.supplierName}{sp.credit > 0 && <div className={`${ui.muted} ${s.note}`}>Paid ahead {money(sp.credit, sp.currency)}</div>}</th>
                    <td className={s.num}><strong>{money(sp.owed, sp.currency)}</strong></td>
                    {AGING.map(a => <td key={a.key} className={`${s.num} ${a.key !== 'current' && sp.aging[a.key] ? s.late : ''}`}>{sp.aging[a.key] ? money(sp.aging[a.key], sp.currency) : '-'}</td>)}
                    <td>{sp.nextDue || '-'}</td>
                    <td className={s.rowActions}>
                      <Link className={ui.textLink} href={`/admin/payables/statement?supplier=${encodeURIComponent(sp.supplierName)}&currency=${sp.currency}`}><FileText size={14} aria-hidden="true" /> Statement</Link>
                      {data.canManage && sp.owed > 0 && <button className={ui.textLink} onClick={() => setDialog({ kind: 'payment', supplier: sp.supplierName, currency: sp.currency })}>Pay</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'bills' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Supplier bills">
          <div className={s.filter}>
            <label>Show <select className={ui.selectCompact} value={billFilter} onChange={e => setBillFilter(e.target.value as never)}><option value="open">Not fully paid</option><option value="overdue">Overdue</option><option value="all">All bills</option></select></label>
          </div>
          {bills.length === 0 ? <p className={ui.empty}>No bills here.</p> : (
            <table className={ui.table}>
              <caption className={ui.srOnly}>Supplier bills</caption>
              <thead><tr><th scope="col">Bill</th><th scope="col">Supplier</th><th scope="col">Date</th><th scope="col">Due</th><th scope="col" className={s.num}>Total</th><th scope="col" className={s.num}>Still to pay</th><th scope="col">Status</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>
                {bills.map(b => (
                  <tr key={b.id} className={b.status === 'VOID' ? s.voided : undefined}>
                    <th scope="row" className={s.rowHead}>{b.number}{b.reference && <div className={`${ui.muted} ${s.note}`}>{b.source === 'PURCHASE_ORDER' && b.purchaseOrderId ? <Link className={ui.textLink} href={`/admin/purchase-orders/${b.purchaseOrderId}`}>{b.reference}</Link> : `Their no. ${b.reference}`}</div>}</th>
                    <td>{b.supplierName}</td>
                    <td>{day(b.issuedOn)}</td>
                    <td className={b.daysOverdue ? s.late : undefined}>{day(b.dueOn)}{b.daysOverdue > 0 && <div className={s.note}>{b.daysOverdue} day{b.daysOverdue === 1 ? '' : 's'} late</div>}</td>
                    <td className={s.num}>{money(b.total, b.currency)}</td>
                    <td className={s.num}>{b.status === 'VOID' ? '-' : money(b.open, b.currency)}</td>
                    <td><span className={`${ui.statusPill} ${STATUS[b.status].cls}`}>{STATUS[b.status].label}</span>{b.voidReason && <div className={`${ui.muted} ${s.note}`}>{b.voidReason}</div>}</td>
                    <td className={s.rowActions}>
                      {data.canManage && b.open > 0 && <button className={ui.textLink} onClick={() => setDialog({ kind: 'payment', supplier: b.supplierName, billId: b.id, currency: b.currency })}>Pay</button>}
                      {data.canManage && b.status !== 'VOID' && <button className={ui.textLink} onClick={() => setDialog({ kind: 'return', billId: b.id })}>Return goods</button>}
                      {data.canManage && b.status !== 'VOID' && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'void', what: 'bill', id: b.id, label: `${b.number} from ${b.supplierName} (${money(b.total, b.currency)})` })}>Void</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'payments' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Supplier payments">
          {data.payments.length === 0 ? <p className={ui.empty}>No payments recorded yet.</p> : (
            <table className={ui.table}>
              <caption className={ui.srOnly}>Payments to suppliers</caption>
              <thead><tr><th scope="col">Payment</th><th scope="col">Supplier</th><th scope="col">Date</th><th scope="col">How</th><th scope="col">For bill</th><th scope="col" className={s.num}>Amount</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>
                {data.payments.map(p => (
                  <tr key={p.id} className={p.voidedAt ? s.voided : undefined}>
                    <th scope="row" className={s.rowHead}>{p.number}{p.reference && <div className={`${ui.muted} ${s.note}`}>{p.reference}</div>}</th>
                    <td>{p.supplierName}</td>
                    <td>{day(p.paidOn)}</td>
                    <td>{METHOD_LABELS[p.method as keyof typeof METHOD_LABELS] || p.method}</td>
                    <td>{p.billId ? data.bills.find(b => b.id === p.billId)?.number || '-' : 'Oldest bills'}</td>
                    <td className={s.num}>{money(p.amount, p.currency)}{p.voidedAt && <div className={`${s.note} ${s.late}`}>Voided: {p.voidReason}</div>}</td>
                    <td className={s.rowActions}>{data.canManage && !p.voidedAt && p.method !== 'RETURN' && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'void', what: 'payment', id: p.id, label: `${p.number} to ${p.supplierName} (${money(p.amount, p.currency)})` })}>Void</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <AdminRepeatBills suppliersKnown={names} />

      {dialog?.kind === 'bill' && <BillDialog names={names} currency={data.currency} onClose={() => setDialog(null)} onDone={b => done(`Bill ${b.number} saved.`)} />}
      {dialog?.kind === 'payment' && <PaymentDialog names={names} data={data} preset={dialog} onClose={() => setDialog(null)} onDone={p => done(`Payment ${p.number} recorded.`)} />}
      {dialog?.kind === 'void' && <VoidDialog what={dialog.what} id={dialog.id} label={dialog.label} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => done(`${dialog.what === 'bill' ? 'Bill' : 'Payment'} voided.`)} />}
      {dialog?.kind === 'return' && <ReturnDialog billId={dialog.billId} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={r => done(`Return ${r.number} saved: ${money(r.total, r.currency)}${r.refundAmount ? `, ${money(r.refundAmount, r.currency)} paid back` : ''}.`)} />}
      {dialog?.kind === 'settings' && <TermsDialog data={data} names={names} onClose={() => setDialog(null)} onDone={() => done('Terms saved.')} />}
    </div>
  )
}

function BillDialog({ names, currency, onClose, onDone }: { names: string[]; currency: string; onClose: () => void; onDone: (bill: { number: string }) => void }) {
  const [form, setForm] = useState({ supplierName: '', reference: '', issuedOn: today(), dueOn: '', notes: '' })
  const [vat, setVat] = useState('')
  const [lines, setLines] = useState<Line[]>([{ description: '', quantity: '1', unitCost: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const linesTotal = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * (toCents(l.unitCost) || 0), 0)
  const vatCents = vat.trim() ? toCents(vat) : 0
  const total = linesTotal + (Number.isFinite(vatCents) ? vatCents : 0)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (!Number.isFinite(vatCents)) throw new Error('Enter the VAT as an amount, or leave it empty.')
      const bad = lines.findIndex(l => !l.description.trim() || !Number.isFinite(toCents(l.unitCost)))
      if (bad >= 0) throw new Error(`Line ${bad + 1} needs a description and a price.`)
      const d = await api('/api/admin/payables', { method: 'POST', body: JSON.stringify({ action: 'bill', ...form, vatAmount: vatCents, currency, clientRef, lines: lines.map(l => ({ description: l.description, quantity: Number(l.quantity), unitCost: toCents(l.unitCost) })) }) })
      onDone(d.bill)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="NEW BILL" title="Enter a supplier bill" description="For anything not billed from a purchase order: transport, services, goods bought on the spot." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Supplier<input className={ui.input} list="payables-suppliers" value={form.supplierName} onChange={e => setForm({ ...form, supplierName: e.target.value })} required maxLength={80} data-autofocus /></label>
        <datalist id="payables-suppliers">{names.map(n => <option key={n} value={n}>{n}</option>)}</datalist>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Bill date<input className={ui.input} type="date" value={form.issuedOn} max={today()} onChange={e => setForm({ ...form, issuedOn: e.target.value })} required /></label>
          <label className={ui.fieldLabel}>Due date <span className={ui.muted}>(empty: from their terms)</span><input className={ui.input} type="date" value={form.dueOn} min={form.issuedOn} onChange={e => setForm({ ...form, dueOn: e.target.value })} /></label>
        </div>
        <label className={ui.fieldLabel}>Their invoice number <span className={ui.muted}>(optional)</span><input className={ui.input} value={form.reference} maxLength={60} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
        <fieldset className={s.lines}>
          <legend className={ui.fieldLabel}>Lines</legend>
          {lines.map((l, i) => (
            <div key={i} className={s.line}>
              <input className={ui.input} aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} maxLength={200} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} quantity`} inputMode="numeric" value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value.replace(/[^0-9]/g, '').slice(0, 7) } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} price each`} placeholder="Price" inputMode="decimal" value={l.unitCost} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, unitCost: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) } : x))} />
              <button type="button" className={ui.iconBtn} aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden="true" /></button>
            </div>
          ))}
          <button type="button" className={ui.textLink} onClick={() => setLines([...lines, { description: '', quantity: '1', unitCost: '' }])} disabled={lines.length >= 200}><Plus size={14} aria-hidden="true" /> Add a line</button>
        </fieldset>
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>(optional)</span><textarea className={ui.textarea} value={form.notes} maxLength={500} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
        <label className={ui.fieldLabel}>VAT on this bill <span className={ui.muted}>(optional: the amount charged, to reclaim)</span><input className={ui.input} inputMode="decimal" placeholder="0.00" value={vat} onChange={e => setVat(e.target.value.replace(/[^0-9.]/g, '').slice(0, 12))} /></label>
        {vatCents > 0 && <div className={ui.summaryLine}><span>Lines</span><strong>{money(linesTotal, currency)}</strong></div>}
        {vatCents > 0 && <div className={ui.summaryLine}><span>VAT</span><strong>{money(vatCents, currency)}</strong></div>}
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Total</span><strong>{money(total, currency)}</strong></div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save bill'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function PaymentDialog({ names, data, preset, onClose, onDone }: { names: string[]; data: Data; preset: { supplier?: string; billId?: string; currency?: string }; onClose: () => void; onDone: (p: { number: string }) => void }) {
  const [form, setForm] = useState({ supplierName: preset.supplier || '', billId: preset.billId || '', amount: '', method: 'CASH', paidOn: today(), reference: '', notes: '', currency: preset.currency || data.currency })
  const [payAhead, setPayAhead] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const key = form.supplierName.replace(/\s+/g, ' ').trim().toLowerCase()
  const open = data.bills.filter(b => b.supplierKey === key && b.currency === form.currency && b.open > 0)
  const owed = data.suppliers.find(sp => sp.supplierKey === key && sp.currency === form.currency)?.owed || 0
  const chosen = open.find(b => b.id === form.billId)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const amount = toCents(form.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter the amount paid.')
      const d = await api('/api/admin/payables', { method: 'POST', body: JSON.stringify({ action: 'payment', ...form, billId: form.billId || null, amount, clientRef, payAhead }) })
      onDone(d.payment)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PAYMENT" title="Record a payment to a supplier" busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Supplier<input className={ui.input} list="payables-suppliers-pay" value={form.supplierName} onChange={e => setForm({ ...form, supplierName: e.target.value, billId: '' })} required maxLength={80} data-autofocus={!preset.supplier || undefined} /></label>
        <datalist id="payables-suppliers-pay">{names.map(n => <option key={n} value={n}>{n}</option>)}</datalist>
        {key && <p className={ui.muted}>{owed ? <>Owed: <strong>{money(owed, form.currency)}</strong></> : 'Nothing is owed to this supplier.'}</p>}
        <label className={ui.fieldLabel}>For which bill<select className={ui.input} value={form.billId} onChange={e => setForm({ ...form, billId: e.target.value, amount: e.target.value ? ((open.find(b => b.id === e.target.value)?.open || 0) / 100).toFixed(2) : form.amount })}>
          <option value="">The oldest bills first</option>
          {open.map(b => <option key={b.id} value={b.id}>{b.number} · due {day(b.dueOn)} · {money(b.open, b.currency)} to pay</option>)}
        </select></label>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Amount ({form.currency})<input className={ui.input} inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} required data-autofocus={preset.supplier ? true : undefined} /></label>
          <label className={ui.fieldLabel}>Date<input className={ui.input} type="date" value={form.paidOn} max={today()} onChange={e => setForm({ ...form, paidOn: e.target.value })} required /></label>
        </div>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>How<select className={ui.input} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}</select></label>
          <label className={ui.fieldLabel}>Reference <span className={ui.muted}>(cheque or transfer no.)</span><input className={ui.input} value={form.reference} maxLength={60} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
        </div>
        {chosen && toCents(form.amount) > chosen.open && <p className={ui.muted}>More than this bill: the rest pays their other bills, oldest first.</p>}
        <label className={s.check}><input type="checkbox" checked={payAhead} onChange={e => setPayAhead(e.target.checked)} /> Paying ahead (a deposit, or more than is owed)</label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function VoidDialog({ what, id, label, askForConfirmation, onClose, onDone }: { what: 'bill' | 'payment'; id: string; label: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await runReauthed(askForConfirmation, () => api('/api/admin/payables', { method: 'POST', body: JSON.stringify({ action: what === 'bill' ? 'void-bill' : 'void-payment', id, reason }) }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not void.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="VOID" title={`Void this ${what}?`} description={`${label}. It stops counting but stays on the supplier's statement with your reason. ${what === 'bill' ? 'Stock that arrived stays in stock; payments for it then pay their other bills.' : 'What it paid is owed again.'}`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={200} required data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}><Ban size={15} aria-hidden="true" /> {busy ? 'Voiding…' : `Void ${what}`}</button></div>
      </form>
    </AdminFormDialog>
  )
}

type Returnable = {
  bill: { id: string; number: string; supplierName: string; currency: string; total: number; vatAmount: number; source: string; voided: boolean }
  stock: { locationName: string; purchaseOrder: string } | null
  lines: { id: string; description: string; unitCost: number; billed: number; returned: number; left: number }[]
  vatReturned: number
  returns: { id: string; number: string; total: number; refundAmount: number; reason: string; issuedOn: string }[]
}

// Goods going back to the supplier from one bill (docs/supplier-returns-2026-12.md).
function ReturnDialog({ billId, askForConfirmation, onClose, onDone }: { billId: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: (r: { number: string; total: number; refundAmount: number; currency: string }) => void }) {
  const [info, setInfo] = useState<Returnable | null>(null)
  const [loadError, setLoadError] = useState('')
  const [qty, setQty] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [refund, setRefund] = useState('')
  const [method, setMethod] = useState<string>('CASH')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  useEffect(() => {
    let live = true
    api(`/api/admin/payables?returnable=${encodeURIComponent(billId)}`).then(d => { if (live) setInfo(d) }, e => { if (live) setLoadError(e instanceof Error ? e.message : 'Could not load the bill.') })
    return () => { live = false }
  }, [billId])
  const cur = info?.bill.currency || 'USD'
  const goods = info ? info.lines.reduce((n, l) => n + Math.min(l.left, Number(qty[l.id]) || 0) * l.unitCost, 0) : 0
  const vat = info ? returnVat({ billTotal: info.bill.total, billVat: info.bill.vatAmount, vatReturned: info.vatReturned, goods }) : 0
  const total = goods + vat
  const refundCents = refund.trim() ? toCents(refund) : 0
  const anyLeft = !!info && info.lines.some(l => l.left > 0)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (!Number.isFinite(refundCents) || refundCents < 0) throw new Error('Enter the money paid back as an amount, or leave it empty.')
      const lines = Object.entries(qty).map(([billLineId, q]) => ({ billLineId, quantity: Number(q) || 0 })).filter(l => l.quantity > 0)
      const d = await runReauthed(askForConfirmation, () => api('/api/admin/payables', { method: 'POST', body: JSON.stringify({ action: 'return', billId, reason, lines, refundAmount: refundCents, refundMethod: refundCents > 0 ? method : null, clientRef }) }))
      onDone({ ...d.supplierReturn, currency: cur })
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="RETURN TO SUPPLIER" title={info ? `Return goods from ${info.bill.number}` : 'Return goods'} description={info ? `${info.bill.supplierName}. ${info.stock ? `What goes back leaves stock at ${info.stock.locationName} (${info.stock.purchaseOrder}).` : 'A bill typed in by hand: nothing leaves stock; the books reduce supplier costs.'} The total comes off what you owe them, less any money they pay back now.` : undefined} busy={busy} onClose={onClose}>
      {loadError ? <DialogError error={loadError} /> : !info ? <p className={ui.muted}>Loading the bill…</p> : (
        <form onSubmit={save} className={s.form}>
          {info.returns.length > 0 && <p className={ui.muted}>Already returned: {info.returns.map(r => `${r.number} (${money(r.total, cur)})`).join(', ')}.</p>}
          {!anyLeft ? <p>Everything on this bill has already gone back.</p> : <>
            <fieldset className={s.returnLines}>
              <legend className={ui.fieldLabel}>How many go back</legend>
              {info.lines.map((l, i) => (
                <div key={l.id} className={s.returnLine}>
                  <span><strong>{l.description}</strong><br /><span className={ui.muted}>{money(l.unitCost, cur)} each · billed {l.billed}{l.returned ? ` · ${l.returned} already back` : ''}</span></span>
                  <input className={ui.input} aria-label={`How many of ${l.description} go back (up to ${l.left})`} inputMode="numeric" placeholder="0" disabled={l.left === 0} value={qty[l.id] ?? ''} data-autofocus={i === info.lines.findIndex(x => x.left > 0) || undefined}
                    onChange={e => { const v = e.target.value.replace(/[^0-9]/g, '').slice(0, 7); setQty({ ...qty, [l.id]: v && Number(v) > l.left ? String(l.left) : v }) }} />
                  <span className={ui.muted}>of {l.left}</span>
                </div>
              ))}
            </fieldset>
            <label className={ui.fieldLabel}>Why are they going back<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={300} required placeholder="Broken, wrong item, expired…" /></label>
            <div className={s.twoUp}>
              <label className={ui.fieldLabel}>Money they pay back now <span className={ui.muted}>(optional)</span><input className={ui.input} inputMode="decimal" placeholder="0.00" value={refund} onChange={e => setRefund(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14))} /></label>
              <label className={ui.fieldLabel}>Paid back by<select className={ui.input} value={method} disabled={!(refundCents > 0)} onChange={e => setMethod(e.target.value)}>{REFUND_METHODS.map(m => <option key={m} value={m}>{REFUND_LABELS[m]}</option>)}</select></label>
            </div>
            <div className={ui.summaryLine}><span>Goods</span><strong>{money(goods, cur)}</strong></div>
            {info.bill.vatAmount > 0 && <div className={ui.summaryLine}><span>Their VAT on them</span><strong>{money(vat, cur)}</strong></div>}
            <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Return total</span><strong>{money(total, cur)}</strong></div>
            {total > 0 && <div className={ui.summaryLine}><span>Off what you owe them</span><strong>{money(Math.max(0, total - (refundCents || 0)), cur)}</strong></div>}
          </>}
          <DialogError error={error} />
          <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button>{anyLeft && <button className={ui.btn} disabled={busy || goods <= 0}>{busy ? 'Saving…' : 'Save return'}</button>}</div>
        </form>
      )}
    </AdminFormDialog>
  )
}

function TermsDialog({ data, names, onClose, onDone }: { data: Data; names: string[]; onClose: () => void; onDone: () => void }) {
  const [def, setDef] = useState(String(data.terms.default))
  const [auto, setAuto] = useState(data.billOnReceipt)
  const [per, setPer] = useState<Record<string, string>>(Object.fromEntries(names.map(n => [n, data.terms.suppliers[n.replace(/\s+/g, ' ').trim().toLowerCase()] !== undefined ? String(data.terms.suppliers[n.replace(/\s+/g, ' ').trim().toLowerCase()]) : ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const suppliers: Record<string, number> = {}
      for (const [n, v] of Object.entries(per)) if (v.trim() !== '') suppliers[n.replace(/\s+/g, ' ').trim().toLowerCase()] = Number(v)
      await api('/api/admin/payables', { method: 'POST', body: JSON.stringify({ action: 'settings', default: Number(def), suppliers, billOnReceipt: auto }) })
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="SETTINGS" title="Payment terms" description="How many days after a bill each supplier expects to be paid. New bills use these; bills already saved keep their due date." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Usual terms (days)<input className={ui.input} inputMode="numeric" value={def} onChange={e => setDef(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} required data-autofocus /></label>
        {names.length > 0 && <div className={s.termsList}>{names.map(n => (
          <label key={n} className={s.termsRow}><span>{n}</span><input className={ui.inputCompact} inputMode="numeric" placeholder={def} aria-label={`${n}: days`} value={per[n] || ''} onChange={e => setPer({ ...per, [n]: e.target.value.replace(/[^0-9]/g, '').slice(0, 3) })} /></label>
        ))}</div>}
        <label className={s.check}><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Make the supplier&apos;s bill when purchase order stock arrives</label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

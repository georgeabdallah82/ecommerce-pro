'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { clearOpenParam, openedFromSearch } from '@/lib/admin-open'
import Link from '@/components/admin-link'
import { FileText, Plus, Repeat, Search, Trash2 } from 'lucide-react'
import { money } from '@/lib/config'
import { lbpOf, lbpText } from '@/lib/lbp-invoice'
import { fetchRead } from '@/lib/retry-fetch'
import type { Buckets } from '@/lib/receivables'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { NumInput } from './num-input'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'
import { SavedViewsBar } from './admin-saved-views'
import { useConfirm } from './admin-confirm'

// Admin > Finance > Customer accounts (docs/erp-receivables-2026-12.md): who owes the shop, how much is overdue and by
// how long, and a new invoice for a sale made outside the till. Each customer's statement is one click away.

type Row = { userId: string; name: string; email: string; phone: string | null; termsDays: number; limit: number; owed: number; credit: number; overdue: number; buckets: Buckets; oldestDue: string | null; maxOverdueDays: number; openInvoices: number; lastPayment: string | null; lastReminder: string | null }
type Reminders = { on: boolean; afterDays: number; everyDays: number; max: number }
type Data = { currency: string; rows: Row[]; totals: { owed: number; overdue: number; customers: number; overdueCustomers: number; buckets: Buckets }; autoReminders: Reminders; monthlyStatements: { on: boolean; day: number }; waitingProofs: { id: string; at: string; statedAmount: number | null; invoiceId: string | null; number: string | null; userId: string; customer: string | null; currency: string }[]; canManage: boolean }
export type InvoiceLine = { description: string; quantity: string; unitPrice: string; productId?: string | null }

export async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}

export const day = (iso: string | null) => iso ? new Date(iso).toISOString().slice(0, 10) : '-'
export const today = () => new Date().toISOString().slice(0, 10)
export const toCents = (value: string) => { const n = Number(String(value).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
export const ref = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
export const BUCKETS: { key: keyof Buckets; label: string }[] = [
  { key: 'current', label: 'Not due' }, { key: 'd30', label: '1-30 days' }, { key: 'd60', label: '31-60' }, { key: 'd90', label: '61-90' }, { key: 'over90', label: '90+' },
]

export default function AdminReceivables({ filters = {} }: { filters?: Record<string, string> }) {
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState('')
  // The filters start from the address (?show=…&q=…: a saved view or a shared link).
  const [filter, setFilter] = useState<'owing' | 'overdue' | 'all'>((filters.show || 'owing') as 'owing' | 'overdue' | 'all')
  const [query, setQuery] = useState(filters.q || '')
  const [notice, setNotice] = useState('')
  // Customers ticked for a reminder by email (one at a time on the server, as from their statement).
  const [picked, setPicked] = useState<string[]>([])
  const [reminding, setReminding] = useState(false)
  const confirm = useConfirm()
  const [invoiceFor, setInvoiceFor] = useState<null | { userId?: string; name?: string }>(() => openedFromSearch('invoice') ? {} : null)
  useEffect(() => { clearOpenParam() }, [])

  const load = useCallback(async () => {
    try { setData(await api('/api/admin/receivables')); setLoadError('') } catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/receivables').then(d => { if (live) setData(d) }, e => { if (live) setLoadError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])

  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.rows.filter(r => (filter === 'all' ? true : filter === 'overdue' ? r.overdue > 0 : r.owed > 0 || r.credit > 0)
      && (!q || r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q) || (r.phone || '').includes(q)))
  }, [data, filter, query])

  async function remindPicked() {
    const chosen = rows.filter(r => picked.includes(r.userId) && r.owed > 0)
    if (!chosen.length) { setNotice('None of the ticked customers owe anything.'); return }
    if (!(await confirm({ title: `Email ${chosen.length} reminder${chosen.length === 1 ? '' : 's'}?`, message: 'Each customer gets the same reminder as from their statement: what they owe and how to pay. Customers with no email address, or already reminded today, are skipped.', confirmLabel: 'Send reminders', tone: 'default' }))) return
    setReminding(true); setNotice('')
    let sent = 0
    const skipped: Record<string, number> = {}
    for (const r of chosen) {
      try { await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'remind', userId: r.userId }) }); sent++ }
      catch (e) { const why = e instanceof Error ? e.message : 'Could not send'; skipped[why] = (skipped[why] || 0) + 1 }
    }
    setReminding(false); setPicked([])
    await load()
    const notes = Object.entries(skipped).map(([why, n]) => `${n} skipped: ${why}`)
    setNotice([`${sent} reminder${sent === 1 ? '' : 's'} sent.`, ...notes].join(' '))
  }

  if (loadError) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{loadError} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading customer accounts…</p></div>
  const cur = data.currency, t = data.totals

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Customer accounts</h1>
          <p className={ui.muted}>What customers owe you, from sales on account at the POS and from invoices, and how overdue it is. Payments pay their oldest charges first.</p>
        </div>
        <div className={s.actions}>
          <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/receivables/quotes"><FileText size={15} aria-hidden="true" /> Quotes</Link>
          <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/receivables/repeat"><Repeat size={15} aria-hidden="true" /> Repeat invoices</Link>
          {data.canManage && <button className={ui.btn} onClick={() => setInvoiceFor({})}><Plus size={15} aria-hidden="true" /> New invoice</button>}
        </div>
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      {data.waitingProofs.length > 0 && <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="proofs-title">
        <div className={s.form}>
          <strong id="proofs-title">Transfer receipts to check ({data.waitingProofs.length})</strong>
          <ul className={s.setupList}>{data.waitingProofs.map(p => <li key={p.id}>{p.invoiceId ? <Link className={ui.textLink} href={`/admin/receivables/invoice/${encodeURIComponent(p.invoiceId)}`}>Invoice {p.number}</Link> : <Link className={ui.textLink} href={`/admin/receivables/${encodeURIComponent(p.userId)}`}>{p.customer}: whole balance</Link>}{p.statedAmount ? `: ${money(p.statedAmount, p.currency)}` : ''}, sent {day(p.at)}</li>)}</ul>
        </div>
      </section>}

      <AutoReminders value={data.autoReminders} canManage={data.canManage} onSaved={async message => { await load(); setNotice(message) }} />
      <MonthlyStatements value={data.monthlyStatements} canManage={data.canManage} onSaved={async message => { await load(); setNotice(message) }} />

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Customers owe</span><strong>{money(t.owed, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat} ${t.overdue ? s.statLate : ''}`}><span>Overdue</span><strong>{money(t.overdue, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Customers who owe</span><strong>{t.customers}</strong></div>
        <div className={`${ui.card} ${s.stat} ${t.overdueCustomers ? s.statLate : ''}`}><span>Of them overdue</span><strong>{t.overdueCustomers}</strong></div>
      </div>

      <SavedViewsBar path="/admin/receivables" filters={{ show: filter, q: query.trim() }} />

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="What each customer owes">
        <div className={s.statementHead}>
          <label className={s.searchBox}><span className={ui.srOnly}>Find a customer</span><Search size={15} aria-hidden="true" /><input className={ui.inputCompact} type="search" placeholder="Name, email or phone" value={query} onChange={e => setQuery(e.target.value)} maxLength={80} /></label>
          <label>Show <select className={ui.selectCompact} value={filter} onChange={e => setFilter(e.target.value as never)}><option value="owing">Who owes</option><option value="overdue">Overdue</option><option value="all">Every account</option></select></label>
        </div>
        {data.canManage && picked.length > 0 && <div className={ui.bulkBar}>
          <div className={ui.bulkCount}><strong>{picked.length}</strong><span> selected</span></div>
          <div className={ui.bulkActions}>
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={reminding} onClick={() => void remindPicked()}>{reminding ? 'Sending…' : 'Email reminders'}</button>
            <button className={`${ui.btn} ${ui.btnGhost}`} disabled={reminding} onClick={() => setPicked([])}>Clear</button>
          </div>
        </div>}
        {rows.length === 0 ? <p className={ui.empty}>{filter === 'overdue' ? 'Nobody is overdue.' : 'No customer owes anything.'}</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <caption className={ui.srOnly}>What each customer owes, by how overdue it is</caption>
            <thead><tr>{data.canManage && <th scope="col"><input type="checkbox" aria-label="Select every customer shown" checked={rows.length > 0 && rows.every(r => picked.includes(r.userId))} onChange={e => setPicked(e.target.checked ? rows.map(r => r.userId) : [])} /></th>}<th scope="col">Customer</th><th scope="col" className={s.num}>Owes</th>{BUCKETS.map(b => <th key={b.key} scope="col" className={s.num}>{b.label}</th>)}<th scope="col">Terms</th><th scope="col">Last paid</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.userId}>
                  {data.canManage && <td data-cell="select"><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.includes(r.userId)} onChange={() => setPicked(p => p.includes(r.userId) ? p.filter(x => x !== r.userId) : [...p, r.userId])} /></td>}
                  <th scope="row" className={s.rowHead}>{r.name}<div className={`${ui.muted} ${s.note}`}>{r.phone || r.email}{r.credit > 0 ? ` · paid ahead ${money(r.credit, cur)}` : ''}</div></th>
                  <td data-label="Owes" className={s.num}><strong>{money(r.owed, cur)}</strong>{r.limit > 0 && r.owed > r.limit && <div className={`${s.note} ${s.late}`}>Above the {money(r.limit, cur)} limit</div>}</td>
                  {BUCKETS.map(b => <td key={b.key} data-label={b.label} className={`${s.num} ${b.key !== 'current' && r.buckets[b.key] ? s.late : ''} ${r.buckets[b.key] ? '' : s.emptyCell}`}>{r.buckets[b.key] ? money(r.buckets[b.key], cur) : '-'}</td>)}
                  <td data-label="Terms">{r.termsDays ? `${r.termsDays} days` : 'On receipt'}</td>
                  <td data-label="Last paid">{day(r.lastPayment)}{r.lastReminder && <div className={`${ui.muted} ${s.note}`}>Reminded {day(r.lastReminder)}</div>}</td>
                  <td className={s.rowActions}>
                    <Link className={ui.textLink} href={`/admin/receivables/${encodeURIComponent(r.userId)}`}><FileText size={14} aria-hidden="true" /> Statement</Link>
                    {data.canManage && <button className={ui.textLink} onClick={() => setInvoiceFor({ userId: r.userId, name: r.name })}>Invoice</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {invoiceFor && <InvoiceDialog preset={invoiceFor} currency={cur} onClose={() => setInvoiceFor(null)} onDone={async (number, overLimit) => { setInvoiceFor(null); await load(); setNotice(`Invoice ${number} saved.${overLimit ? ' It takes the customer above their credit limit.' : ''}`) }} />}
    </div>
  )
}

type Found = { id: string; name: string | null; email: string; phone: string | null }
type ProductHit = { productId: string; variantId: string | null; name: string; sku: string; own: number; price: number; fromList: boolean }

// A new invoice: the customer (searched by name, email or phone), the date, an optional due date (empty: their terms),
// the lines. Saved once even if the button is pressed twice (clientRef).
// kind 'quote': the same form makes a quote (docs/customer-quotes-2026-12.md): the second date is how long it holds.
// kind 'repeat': a repeat invoice (docs/repeat-invoices-2026-12.md): a first date, how often, an optional last date.
export function InvoiceDialog({ preset, currency, onClose, onDone, kind = 'invoice' }: { preset: { userId?: string; name?: string }; currency: string; onClose: () => void; onDone: (number: string, overLimit: boolean, id?: string) => void; kind?: 'invoice' | 'quote' | 'repeat' }) {
  const quote = kind === 'quote', repeat = kind === 'repeat'
  const [plan, setPlan] = useState({ everyMonths: '1', endOn: '', sendEmail: true })
  // VAT added to the lines (docs/vat-summary-2026-12.md): a percentage, empty for none.
  const [vatPercent, setVatPercent] = useState('')
  // In Lebanese pounds (docs/lbp-invoices-2026-12.md): the rate in force now, shown and sent back to confirm.
  const [inLbp, setInLbp] = useState(false)
  const [lbpRate, setLbpRate] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    if (quote) return
    let live = true
    api('/api/admin/receivables?rate=1').then(d => { if (live) setLbpRate(d.lbpRate ?? null) }, () => { if (live) setLbpRate(null) })
    return () => { live = false }
  }, [quote])
  const [who, setWho] = useState<{ id: string; label: string } | null>(preset.userId ? { id: preset.userId, label: preset.name || '' } : null)
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<Found[]>([])
  const [form, setForm] = useState({ issuedOn: today(), dueOn: '', reference: '', notes: '' })
  const [lines, setLines] = useState<InvoiceLine[]>([{ description: '', quantity: '1', unitPrice: '' }])
  // A product from the shop at the price this customer pays (their price list, docs/price-lists-2026-12.md).
  const [productQuery, setProductQuery] = useState('')
  const [productHits, setProductHits] = useState<{ list: { name: string } | null; products: ProductHit[] } | null>(null)
  useEffect(() => {
    const q = productQuery.trim()
    if (q.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      api(`/api/admin/receivables?products=${encodeURIComponent(q)}&customer=${encodeURIComponent(who?.id ?? '')}`).then(d => { if (live) setProductHits(d) }, () => { if (live) setProductHits(null) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [productQuery, who])
  const addProduct = (h: ProductHit) => {
    const line = { description: `${h.name}${h.sku ? ` (${h.sku})` : ''}`.slice(0, 200), quantity: '1', unitPrice: (h.price / 100).toFixed(2), productId: h.productId }
    setLines(ls => ls.length === 1 && !ls[0].description.trim() && !ls[0].unitPrice.trim() ? [line] : [...ls, line])
    setProductQuery(''); setProductHits(null)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const subtotal = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * (toCents(l.unitPrice) || 0), 0)
  const vatPct = Number(vatPercent || 0)
  const vat = Number.isFinite(vatPct) && vatPct > 0 ? Math.round(subtotal * Math.round(vatPct * 100) / 10000) : 0
  const total = subtotal + vat

  useEffect(() => {
    const q = search.trim()
    if (who || q.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      api(`/api/admin/customers?q=${encodeURIComponent(q)}&pageSize=10`).then(d => { if (live) setFound(Array.isArray(d.rows) ? d.rows : []) }, () => { if (live) setFound([]) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [search, who])

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (!who) throw new Error('Choose the customer.')
      const bad = lines.findIndex(l => !l.description.trim() || !Number.isFinite(toCents(l.unitPrice)))
      if (bad >= 0) throw new Error(`Line ${bad + 1} needs a description and a price.`)
      const payload = { userId: who.id, issuedOn: form.issuedOn, reference: form.reference, notes: form.notes, vatPercent: vatPercent.trim() || null, inLbp: !quote && inLbp, lbpRate: inLbp ? lbpRate : null, clientRef, lines: lines.map(l => ({ description: l.description, quantity: Number(l.quantity), unitPrice: toCents(l.unitPrice), productId: l.productId ?? null })) }
      if (repeat) { const d = await api('/api/admin/receivables/repeat', { method: 'POST', body: JSON.stringify({ action: 'create', ...payload, startOn: form.issuedOn, everyMonths: Number(plan.everyMonths), endOn: plan.endOn || null, sendEmail: plan.sendEmail }) }); onDone('', false, d.repeat.id); return }
      if (quote) { const d = await api('/api/admin/receivables/quotes', { method: 'POST', body: JSON.stringify({ action: 'quote', ...payload, validUntil: form.dueOn }) }); onDone(d.quote.number, false, d.quote.id); return }
      const d = await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'invoice', ...payload, dueOn: form.dueOn }) })
      onDone(d.invoice.number, !!d.overLimit, d.invoice.id)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow={repeat ? 'NEW REPEAT INVOICE' : quote ? 'NEW QUOTE' : 'NEW INVOICE'} title={repeat ? 'Invoice a customer on a schedule' : quote ? 'Quote a customer' : 'Invoice a customer'} description={repeat ? 'Set up once. Each invoice is made on its day in the morning run, due by the customer\'s terms, and emailed with its pay link if you like.' : quote ? 'A price you offer. The customer accepts it from its link and it becomes an invoice; until then they owe nothing.' : 'For a sale made outside the till: wholesale, an order by phone. The customer owes it from the invoice date.'} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        {who ? (
          <div className={s.chosen}><span>Customer: <strong>{who.label}</strong></span>{!preset.userId && <button type="button" className={ui.textLink} onClick={() => { setWho(null); setFound([]) }}>Change</button>}</div>
        ) : (
          <div className={s.pick}>
            <label className={ui.fieldLabel}>Customer<input className={ui.input} type="search" value={search} onChange={e => { setSearch(e.target.value); if (e.target.value.trim().length < 2) setFound([]) }} placeholder="Name, email or phone" maxLength={80} data-autofocus /></label>
            {found.length > 0 && <ul className={s.pickList} aria-label="Matching customers">{found.map(c => (
              <li key={c.id}><button type="button" className={s.pickItem} onClick={() => setWho({ id: c.id, label: c.name?.trim() || c.email })}><strong>{c.name?.trim() || c.email}</strong><span className={ui.muted}>{c.phone || c.email}</span></button></li>
            ))}</ul>}
          </div>
        )}
        {repeat ? <>
          <div className={s.twoUp}>
            <label className={ui.fieldLabel}>First invoice on <span className={ui.muted}>(the 1st to the 28th)</span><input className={ui.input} type="date" value={form.issuedOn} min={today()} onChange={e => setForm({ ...form, issuedOn: e.target.value })} required /></label>
            <label className={ui.fieldLabel}>Every<select className={ui.select} value={plan.everyMonths} onChange={e => setPlan({ ...plan, everyMonths: e.target.value })}><option value="1">Month</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">Year</option></select></label>
          </div>
          <label className={ui.fieldLabel}>Last invoice on <span className={ui.muted}>(optional)</span><input className={ui.input} type="date" value={plan.endOn} min={form.issuedOn} onChange={e => setPlan({ ...plan, endOn: e.target.value })} /></label>
          <label className={s.check}><input type="checkbox" checked={plan.sendEmail} onChange={e => setPlan({ ...plan, sendEmail: e.target.checked })} /> Email each invoice to the customer, with its pay link</label>
        </> : (
          <div className={s.twoUp}>
          <label className={ui.fieldLabel}>{quote ? 'Quote date' : 'Invoice date'}<input className={ui.input} type="date" value={form.issuedOn} max={today()} onChange={e => setForm({ ...form, issuedOn: e.target.value })} required /></label>
          <label className={ui.fieldLabel}>{quote ? 'Valid until' : 'Due date'} <span className={ui.muted}>{quote ? '(empty: 14 days)' : '(empty: their terms)'}</span><input className={ui.input} type="date" value={form.dueOn} min={form.issuedOn} onChange={e => setForm({ ...form, dueOn: e.target.value })} /></label>
        </div>
        )}
        <label className={ui.fieldLabel}>Their order number <span className={ui.muted}>(optional)</span><input className={ui.input} value={form.reference} maxLength={60} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
        <div className={s.pick}>
          <label className={ui.fieldLabel}>Add a product <span className={ui.muted}>(optional: at {who ? 'this customer\'s' : 'the shop\'s'} price)</span><input className={ui.input} type="search" value={productQuery} onChange={e => { setProductQuery(e.target.value); if (e.target.value.trim().length < 2) setProductHits(null) }} placeholder="Product name or SKU" maxLength={60} /></label>
          {productHits?.list && <p className={ui.muted}>Prices from the <strong>{productHits.list.name}</strong> list.</p>}
          {productHits && productHits.products.length > 0 && <ul className={s.pickList} aria-label="Matching products">{productHits.products.map(h => (
            <li key={`${h.productId}:${h.variantId ?? ''}`}><button type="button" className={s.pickItem} onClick={() => addProduct(h)}><strong>{h.name}</strong><span className={ui.muted}>{h.sku ? `${h.sku} · ` : ''}{money(h.price, currency)}{h.fromList && h.price !== h.own ? ` (usually ${money(h.own, currency)})` : ''}</span></button></li>
          ))}</ul>}
          {productHits && productQuery.trim().length >= 2 && !productHits.products.length && <p className={ui.muted}>No product matches.</p>}
        </div>
        <fieldset className={s.lines}>
          <legend className={ui.fieldLabel}>Lines</legend>
          {lines.map((l, i) => (
            <div key={i} className={s.line}>
              <input className={ui.input} aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} maxLength={200} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} quantity`} inputMode="numeric" value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value.replace(/[^0-9]/g, '').slice(0, 7) } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} price each`} placeholder="Price" inputMode="decimal" value={l.unitPrice} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, unitPrice: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) } : x))} />
              <button type="button" className={ui.iconBtn} aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden="true" /></button>
            </div>
          ))}
          <button type="button" className={ui.textLink} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '' }])} disabled={lines.length >= 200}><Plus size={14} aria-hidden="true" /> Add a line</button>
        </fieldset>
        <label className={ui.fieldLabel}>{quote ? 'Note on the quote' : 'Note on the invoice'} <span className={ui.muted}>(optional)</span><textarea className={ui.textarea} value={form.notes} maxLength={500} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
        <label className={ui.fieldLabel}>VAT % <span className={ui.muted}>(optional, added to the lines, like 11)</span><input className={ui.input} inputMode="decimal" placeholder="0" value={vatPercent} onChange={e => setVatPercent(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} /></label>
        {vat > 0 && <div className={ui.summaryLine}><span>Subtotal</span><strong>{money(subtotal, currency)}</strong></div>}
        {vat > 0 && <div className={ui.summaryLine}><span>VAT {vatPercent}%</span><strong>{money(vat, currency)}</strong></div>}
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Total</span><strong>{money(total, currency)}</strong></div>
        {!quote && lbpRate !== undefined && (lbpRate ? <>
          <label className={s.check}><input type="checkbox" checked={inLbp} onChange={e => setInLbp(e.target.checked)} /> {repeat ? 'Each invoice in Lebanese pounds, at the rate on its day' : `In Lebanese pounds, at today's rate of ${lbpRate.toLocaleString('en-US')} LBP per ${currency}`}</label>
          {inLbp && !repeat && <div className={ui.summaryLine}><span>Total in pounds</span><strong>{lbpText(lbpOf(subtotal, lbpRate) + lbpOf(vat, lbpRate))}</strong></div>}
        </> : <p className={ui.muted}>To invoice in Lebanese pounds, set the exchange rate first (POS, Exchange rate).</p>)}
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : repeat ? 'Set up' : quote ? 'Save quote' : 'Save invoice'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

// Monthly statements by email (docs/monthly-statements-2026-12.md): off until the owner turns them on.
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
function MonthlyStatements({ value, canManage, onSaved }: { value: { on: boolean; day: number }; canManage: boolean; onSaved: (message: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(value)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setSaving(true); setError('')
    try {
      await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'statement-settings', ...form }) })
      setEditing(false)
      await onSaved(form.on ? `Monthly statements are on. They go out from the ${ordinal(form.day)} of each month, with the morning run.` : 'Monthly statements are off.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') } finally { setSaving(false) }
  }
  return (
    <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="statements-title">
      <div className={s.remind}>
        <div><strong id="statements-title">Monthly statements</strong><p className={ui.muted}>{value.on ? `On: from the ${ordinal(value.day)} of each month, every customer who owes something gets their statement by email: what they owe, what is overdue, and each open invoice with its pay link. Once a month each.` : 'Off. Customers get a statement only when you print or send one.'}</p></div>
        {canManage && !editing && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => { setForm(value); setEditing(true) }}>Change</button>}
      </div>
      {editing && <div className={s.form}>
        {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}
        <label className={s.check}><input type="checkbox" checked={form.on} onChange={e => setForm({ ...form, on: e.target.checked })} /> Email every customer who owes something their statement each month</label>
        <div className={ui.fieldLabel}><label htmlFor="ms-day">From this day of the month <span className={ui.muted}>(1 to 28)</span></label>
          <NumInput id="ms-day" className={ui.input} min={1} max={28} value={form.day} empty={null} onValue={v => setForm(f => ({ ...f, day: v ?? 1 }))} />
        </div>
        <p className={ui.muted}>Customers without an email address, or with statements off on their page, are left out. If the morning run misses the day, the statements go the next morning.</p>
        <div className={s.dialogActions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
          <button className={ui.btn} onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>}
    </section>
  )
}

// Automatic overdue reminders (docs/receivables-reminders-2026-12.md): off until the owner turns them on.
function AutoReminders({ value, canManage, onSaved }: { value: Reminders; canManage: boolean; onSaved: (message: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(value)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const summary = value.on
    ? `On: emailed ${value.afterDays} day${value.afterDays === 1 ? '' : 's'} after a due date, then every ${value.everyDays} days, at most ${value.max} times for the same overdue amount. Each lists the overdue invoices with their pay links.`
    : 'Off. Customers who owe are reminded only when you press Remind on their statement.'
  const save = async () => {
    setSaving(true); setError('')
    try {
      await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'reminder-settings', ...form }) })
      setEditing(false)
      await onSaved(form.on ? 'Automatic reminders are on. They go out with the morning run.' : 'Automatic reminders are off.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') } finally { setSaving(false) }
  }
  const num = (key: 'afterDays' | 'everyDays' | 'max', label: string, min: number, max: number) => (
    <label className={ui.fieldLabel}>{label}
      <NumInput className={ui.input} min={min} max={max} value={form[key]} empty={null} onValue={v => setForm(f => ({ ...f, [key]: v ?? 0 }))} />
    </label>
  )
  return (
    <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="auto-rem-title">
      <div className={s.remind}>
        <div><strong id="auto-rem-title">Automatic reminders</strong><p className={ui.muted}>{summary}</p></div>
        {canManage && !editing && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => { setForm(value); setEditing(true) }}>Change</button>}
      </div>
      {editing && <div className={s.form}>
        {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}
        <label className={s.check}><input type="checkbox" checked={form.on} onChange={e => setForm({ ...form, on: e.target.checked })} /> Email customers with overdue amounts automatically</label>
        <div className={s.twoUp}>
          {num('afterDays', 'First reminder, days after the due date', 1, 60)}
          {num('everyDays', 'Then every (days)', 3, 60)}
        </div>
        {num('max', 'At most, for the same overdue amount', 1, 10)}
        <p className={ui.muted}>Customers without an email address, or with automatic reminders off on their statement, are left out. A reminder you send by hand counts too.</p>
        <div className={s.dialogActions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
          <button className={ui.btn} onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>}
    </section>
  )
}

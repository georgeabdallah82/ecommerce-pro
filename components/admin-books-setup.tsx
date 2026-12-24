'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, CheckCircle2, Circle } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Books > Set up the books (docs/books-setup-2026-12.md): the few things the books need once, so the
// bank reconciles on the first try and the balance sheet shows what the shop really has.

type Data = {
  currency: string; canManage: boolean
  opening: { date: string; bank: number; cash: number; stock: number; savedAt: string } | null
  firstEntry: string | null; stockSuggestion: number | null; stockValue: number | null; stockBooks: number; bankBooks: number
  assets: number; reconciledThrough: string | null; statementLines: number
}

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const today = () => new Date().toISOString().slice(0, 10)
const cents = (v: string) => { const t = String(v).replace(/,/g, '').trim(); if (!t) return 0; const n = Number(t); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const show = (c: number) => (c / 100).toFixed(2)

function Step({ done, title, children }: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <section className={`${ui.card} ${s.setupStep}`} aria-label={title}>
      <div className={s.setupHead}>{done ? <CheckCircle2 size={20} className={s.paid} aria-hidden="true" /> : <Circle size={20} className={ui.muted} aria-hidden="true" />}<h2 className={s.sectionTitleFlat}>{title}</h2><span className={`${ui.statusPill} ${done ? ui.statusPillSuccess : ''}`}>{done ? 'Done' : 'To do'}</span></div>
      {children}
    </section>
  )
}

export default function AdminBooksSetup() {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ date: today(), bank: '', cash: '', stock: '' })
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState('')
  const fill = (d: Data) => { setData(d); if (d.opening) setForm({ date: d.opening.date, bank: show(d.opening.bank), cash: show(d.opening.cash), stock: show(d.opening.stock) }); else if (d.firstEntry) setForm(f => ({ ...f, date: d.firstEntry! })) }
  const load = useCallback(async () => { try { fill(await api('/api/admin/books/setup')); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/books/setup').then(d => { if (live) fill(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading…</p></div>
  const cur = data.currency
  const amounts = { bank: cents(form.bank), cash: cents(form.cash), stock: cents(form.stock) }
  const valid = Object.values(amounts).every(Number.isFinite) && amounts.cash >= 0 && amounts.stock >= 0
  const equity = valid ? amounts.bank + amounts.cash + amounts.stock : 0
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setSaveError(''); setNotice('')
    try {
      if (!valid) throw new Error('Enter amounts as numbers (the bank below 0 if it was overdrawn).')
      const d = await runReauthed(askForConfirmation, () => api('/api/admin/books/setup', { method: 'POST', body: JSON.stringify({ date: form.date, ...amounts }) }))
      await load(); setNotice(d.entry ? `Saved. The books record it as ${d.entry}.` : 'Saved. Nothing changed in the books.')
    } catch (err) { setSaveError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }

  return (
    <div className={s.page}>
      <Link className={ui.textLink} href="/admin/books"><ArrowLeft size={14} aria-hidden="true" /> Books</Link>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Set up the books</h1>
          <p className={ui.muted}>The books started empty, but the shop didn&apos;t: the bank had money, the drawers had cash, the shelves had stock and you owned equipment. Enter them once, so the bank reconciles on the first try and the balance sheet shows what the shop really has.</p>
        </div>
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <Step done={!!data.opening} title="1. What the shop had on its first day">
        <form onSubmit={save} className={s.setupForm}>
          <label className={ui.fieldLabel}>The day you started keeping these books<input className={ui.input} type="date" value={form.date} max={today()} onChange={e => setForm({ ...form, date: e.target.value })} disabled={!data.canManage} required />
            <span className={`${ui.muted} ${s.note}`}>{data.firstEntry ? `The books' first entry is dated ${data.firstEntry}.` : 'The books have no entries yet.'}</span></label>
          <label className={ui.fieldLabel}>Bank balance that day ({cur})<input className={ui.input} inputMode="decimal" value={form.bank} onChange={e => setForm({ ...form, bank: e.target.value.replace(/[^0-9.,-]/g, '').slice(0, 15) })} disabled={!data.canManage} placeholder="From the bank statement" />
            <span className={`${ui.muted} ${s.note}`}>As the statement shows at the end of that day; below 0 if overdrawn.</span></label>
          <label className={ui.fieldLabel}>Cash on hand that day ({cur})<input className={ui.input} inputMode="decimal" value={form.cash} onChange={e => setForm({ ...form, cash: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 15) })} disabled={!data.canManage} placeholder="In the drawers and the safe" /></label>
          <label className={ui.fieldLabel}>Stock on the shelves ({cur}, at cost)<input className={ui.input} inputMode="decimal" value={form.stock} onChange={e => setForm({ ...form, stock: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 15) })} disabled={!data.canManage} />
            {data.stockSuggestion !== null && <span className={`${ui.muted} ${s.note}`}>
              Suggested {money(data.stockSuggestion, cur)}: the stock on hand today at average cost ({money(data.stockValue ?? 0, cur)}) less what the books already hold ({money(data.stockBooks - (data.opening?.stock ?? 0), cur)}).
              {data.canManage && <> <button type="button" className={ui.textLink} onClick={() => setForm({ ...form, stock: show(data.stockSuggestion!) })}>Use it</button></>}
            </span>}
          </label>
          <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Owner&apos;s equity at the start</span><strong>{valid ? money(equity, cur) : '-'}</strong></div>
          <DialogError error={saveError} />
          {data.canManage && <div className={s.dialogActions}><button className={ui.btn} disabled={busy || !valid}>{busy ? 'Saving…' : data.opening ? 'Save changes' : 'Save opening balances'}</button></div>}
          {data.opening && <p className={`${ui.muted} ${s.note}`}>Saved {new Date(data.opening.savedAt).toLocaleString()}. Saving again posts only the difference; a new day moves the whole entry.</p>}
        </form>
      </Step>

      <Step done={data.assets > 0} title="2. Equipment you already own">
        <p className={ui.muted}>Fridges, shelving, the till, a delivery bike. Add each one, choosing <strong>&quot;The owner&apos;s, or owned before the books&quot;</strong> for where the money came from, so it isn&apos;t counted as spending from the bank.</p>
        <p>{data.assets ? `${data.assets} asset${data.assets === 1 ? '' : 's'} entered.` : 'None entered yet.'} <Link className={ui.textLink} href="/admin/fixed-assets">Fixed assets</Link></p>
      </Step>

      <Step done={!!data.reconciledThrough} title="3. Reconcile the bank once">
        <p className={ui.muted}>Import the bank statement from your start day and match it. With the opening balance above, the books and the bank should agree to the cent.</p>
        <p>{data.reconciledThrough ? `Reconciled up to ${data.reconciledThrough}.` : data.statementLines ? `${data.statementLines} statement line${data.statementLines === 1 ? '' : 's'} imported, not reconciled yet.` : 'No statement imported yet.'} <Link className={ui.textLink} href="/admin/bank">Bank reconciliation</Link></p>
      </Step>

      <section className={`${ui.card} ${s.setupStep}`} aria-label="Also worth entering">
        <h2 className={s.sectionTitleFlat}>Also worth entering</h2>
        <ul className={s.setupList}>
          <li>Supplier bills you still owe from before: <Link className={ui.textLink} href="/admin/payables">Supplier bills</Link> (enter them dated when they were issued).</li>
          <li>What customers already owed you: <Link className={ui.textLink} href="/admin/receivables">Customer accounts</Link> (an invoice for each, dated when it was due).</li>
        </ul>
      </section>
    </div>
  )
}

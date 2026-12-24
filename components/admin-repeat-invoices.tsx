'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Plus } from 'lucide-react'
import { money } from '@/lib/config'
import { api, InvoiceDialog } from './admin-receivables'
import { useConfirm } from './admin-confirm'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Repeat invoices (docs/repeat-invoices-2026-12.md): everyone's (Customer accounts > Repeat invoices), or one
// customer's on their statement (userId). Set one up, pause, resume or end it.
type Repeat = { id: string; userId: string; customer: string; total: number; currency: string; everyMonths: number; dayOfMonth: number; nextOn: string; endOn: string | null; status: 'active' | 'paused' | 'ended'; sendEmail: boolean; issuedCount: number; lastError: string | null; lastInvoice: { id: string; number: string } | null; summary: string }
const EVERY: Record<number, string> = { 1: 'Every month', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Every year' }
const STATUS: Record<Repeat['status'], string> = { active: 'Active', paused: 'Paused', ended: 'Ended' }
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export default function AdminRepeatInvoices({ userId, customerName }: { userId?: string; customerName?: string }) {
  const [data, setData] = useState<{ repeats: Repeat[]; currency: string; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const confirm = useConfirm()
  const path = `/api/admin/receivables/repeat${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`
  const load = useCallback(async () => { try { setData(await api(path)); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [path])
  useEffect(() => {
    let live = true
    api(path).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])
  const change = async (r: Repeat, action: 'pause' | 'resume' | 'end') => {
    if (action === 'end' && !(await confirm({ title: 'End this repeat invoice?', message: 'No more invoices are made from it. Invoices already made stay as they are.', confirmLabel: 'End it' }))) return
    setBusy(true); setNotice('')
    try { await api('/api/admin/receivables/repeat', { method: 'POST', body: JSON.stringify({ action, id: r.id }) }); await load(); setNotice(action === 'pause' ? 'Paused. No invoices until you resume it.' : action === 'resume' ? 'Resumed. The next invoice is on its next scheduled day.' : 'Ended.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const embedded = !!userId
  if (error && !data) return <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div>
  if (!data) return <p className={ui.muted}>Loading repeat invoices…</p>
  if (embedded && !data.repeats.length && !data.canManage) return null
  const table = data.repeats.length === 0 ? <p className={ui.empty}>{embedded ? 'No repeat invoices for this customer.' : 'No repeat invoices yet.'}</p> : (
    <div tabIndex={0} role="region" aria-label="Repeat invoices">
      <table className={ui.table}>
        <thead><tr>{!embedded && <th>Customer</th>}<th>For</th><th className={s.num}>Amount</th><th>How often</th><th>Next</th><th>Status</th><th><span className={ui.srOnly}>Actions</span></th></tr></thead>
        <tbody>{data.repeats.map(r => (
          <tr key={r.id}>
            {!embedded && <td data-label="Customer"><Link className={ui.textLink} href={`/admin/receivables/${encodeURIComponent(r.userId)}`}>{r.customer}</Link></td>}
            <td data-label="For" className={s.noteCell}>{r.summary}{r.lastInvoice && <div className={`${ui.muted} ${s.note}`}>Last: <Link className={ui.textLink} href={`/admin/receivables/invoice/${encodeURIComponent(r.lastInvoice.id)}`}>{r.lastInvoice.number}</Link> ({r.issuedCount} made)</div>}</td>
            <td data-label="Amount" className={s.num}>{money(r.total, r.currency)}</td>
            <td data-label="How often">{EVERY[r.everyMonths]}, on the {nth(r.dayOfMonth)}{r.endOn ? <div className={`${ui.muted} ${s.note}`}>Until {day(r.endOn)}</div> : null}</td>
            <td data-label="Next">{r.status === 'ended' ? '-' : day(r.nextOn)}{r.sendEmail && r.status !== 'ended' ? <div className={`${ui.muted} ${s.note}`}>Emailed</div> : null}</td>
            <td data-label="Status" className={r.lastError ? s.late : undefined}>{STATUS[r.status]}{r.lastError && <div className={s.note}>Last try: {r.lastError}</div>}</td>
            <td>{data.canManage && r.status !== 'ended' && <div className={s.rowActions}>
              {r.status === 'active' ? <button className={ui.textLink} disabled={busy} onClick={() => void change(r, 'pause')}>Pause</button> : <button className={ui.textLink} disabled={busy} onClick={() => void change(r, 'resume')}>Resume</button>}
              <button className={ui.textButtonDanger} disabled={busy} onClick={() => void change(r, 'end')}>End</button>
            </div>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
  const dialog = creating && <InvoiceDialog kind="repeat" preset={userId ? { userId, name: customerName } : {}} currency={data.currency} onClose={() => setCreating(false)} onDone={async () => { setCreating(false); await load(); setNotice('Repeat invoice set up. The first one is made on its day in the morning run.') }} />
  if (embedded) return (
    <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="repeat-title">
      <div className={s.remind}><h2 id="repeat-title" className={s.sectionTitleFlat}>Repeat invoices</h2>{data.canManage && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" /> Repeat invoice</button>}</div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {table}
      {dialog}
    </section>
  )
  return (
    <div className={s.page}>
      <Link className={ui.textLink} href="/admin/receivables"><ArrowLeft size={14} aria-hidden="true" /> Customer accounts</Link>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Repeat invoices</h1>
          <p className={ui.muted}>Invoices made on a schedule: every month, 3 months, 6 months or year. Each is an ordinary invoice, made on its day in the morning run.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" /> New repeat invoice</button></div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      <div className={ui.card}>{table}</div>
      {dialog}
    </div>
  )
}

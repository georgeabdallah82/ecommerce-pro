'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { Plus } from 'lucide-react'
import { money } from '@/lib/config'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Payables > Repeat bills (docs/repeat-bills-2026-12.md): rent and other regular supplier bills, made as ordinary bills
// on their day by the morning run. Set one up, pause, resume or end it.
type Repeat = { id: string; supplierName: string; supplierKey: string; description: string; total: number; vatAmount: number; currency: string; everyMonths: number; dayOfMonth: number; nextOn: string; endOn: string | null; status: 'active' | 'paused' | 'ended'; issuedCount: number; lastError: string | null; lastBill: { id: string; number: string } | null }
const EVERY: Record<number, string> = { 1: 'Every month', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Every year' }
const STATUS: Record<Repeat['status'], string> = { active: 'Active', paused: 'Paused', ended: 'Ended' }
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const PATH = '/api/admin/payables/repeat'

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json' }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Something went wrong.')
  return d
}

export default function AdminRepeatBills({ suppliersKnown = [] }: { suppliersKnown?: string[] }) {
  const [data, setData] = useState<{ repeats: Repeat[]; currency: string; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const confirm = useConfirm()
  const load = useCallback(async () => { try { setData(await api(PATH)); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useEffect(() => {
    let live = true
    api(PATH).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  const change = async (r: Repeat, to: 'active' | 'paused' | 'ended') => {
    if (to === 'ended' && !(await confirm({ title: `End the repeat bill for ${r.description}?`, message: 'No more bills are made from it. Bills already made stay as they are.', confirmLabel: 'End it' }))) return
    setBusy(true); setNotice('')
    try { await api(PATH, { method: 'POST', body: JSON.stringify({ action: 'status', id: r.id, to }) }); await load(); setNotice(to === 'paused' ? 'Paused. No bills until you resume it.' : to === 'active' ? 'Resumed. The next bill is on its next scheduled day.' : 'Ended.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  if (error && !data) return <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div>
  if (!data) return <p className={ui.muted}>Loading repeat bills…</p>
  if (!data.repeats.length && !data.canManage) return null
  return (
    <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="repeat-bills-title">
      <div className={s.remind}><h2 id="repeat-bills-title" className={s.sectionTitleFlat}>Repeat bills</h2>{data.canManage && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" /> Repeat bill</button>}</div>
      <p className={`${ui.muted} ${s.sectionNote}`}>Rent and other regular bills, made as ordinary bills on their day in the morning run. Until then the cash forecast counts each one coming.</p>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {data.repeats.length === 0 ? <p className={`${ui.empty} ${s.sectionNote}`}>No repeat bills yet.</p> : (
        <div tabIndex={0} role="region" aria-label="Repeat bills">
          <table className={ui.table}>
            <caption className={ui.srOnly}>Repeat bills</caption>
            <thead><tr><th scope="col">Supplier</th><th scope="col">For</th><th scope="col" className={s.num}>Amount</th><th scope="col">How often</th><th scope="col">Next</th><th scope="col">Status</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{data.repeats.map(r => (
              <tr key={r.id}>
                <th scope="row" className={s.rowHead}><Link className={ui.textLink} href={`/admin/payables/statement?supplier=${encodeURIComponent(r.supplierName)}&currency=${r.currency}`}>{r.supplierName}</Link></th>
                <td className={s.noteCell}>{r.description}{r.lastBill && <div className={`${ui.muted} ${s.note}`}>Last: {r.lastBill.number} ({r.issuedCount} made)</div>}</td>
                <td className={s.num}>{money(r.total, r.currency)}{r.vatAmount > 0 && <div className={`${ui.muted} ${s.note}`}>incl. VAT {money(r.vatAmount, r.currency)}</div>}</td>
                <td>{EVERY[r.everyMonths]}, on the {nth(r.dayOfMonth)}{r.endOn ? <div className={`${ui.muted} ${s.note}`}>Until {day(r.endOn)}</div> : null}</td>
                <td>{r.status === 'ended' ? '-' : day(r.nextOn)}</td>
                <td className={r.lastError ? s.late : undefined}>{STATUS[r.status]}{r.lastError && <div className={s.note}>Last try: {r.lastError}</div>}</td>
                <td>{data.canManage && r.status !== 'ended' && <div className={s.rowActions}>
                  {r.status === 'active' ? <button className={ui.textLink} disabled={busy} onClick={() => void change(r, 'paused')}>Pause</button> : <button className={ui.textLink} disabled={busy} onClick={() => void change(r, 'active')}>Resume</button>}
                  <button className={ui.textButtonDanger} disabled={busy} onClick={() => void change(r, 'ended')}>End</button>
                </div>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {creating && <RepeatBillDialog currency={data.currency} suppliersKnown={suppliersKnown} onClose={() => setCreating(false)} onDone={async () => { setCreating(false); await load(); setNotice('Repeat bill set up. The first bill is made on its day in the morning run.') }} />}
    </section>
  )
}

const todayPlus = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const toCents = (v: string) => Math.round(Number(v.replace(',', '.')) * 100)

function RepeatBillDialog({ currency, suppliersKnown, onClose, onDone }: { currency: string; suppliersKnown: string[]; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ supplierName: '', description: '', total: '', vat: '', startOn: todayPlus(1), everyMonths: '1', endOn: '', reference: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(() => `rb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [k]: e.target.value }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('')
    const total = toCents(form.total), vat = form.vat.trim() ? toCents(form.vat) : 0
    if (!Number.isFinite(total) || total < 1) { setError('Enter the amount of each bill.'); return }
    if (!Number.isFinite(vat) || vat < 0) { setError('Enter the VAT as an amount, or leave it empty.'); return }
    setBusy(true)
    try { await api(PATH, { method: 'POST', body: JSON.stringify({ action: 'create', supplierName: form.supplierName, description: form.description, total, vatAmount: vat, startOn: form.startOn, everyMonths: Number(form.everyMonths), endOn: form.endOn || null, reference: form.reference, clientRef }) }); onDone() }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PAYABLES" title="New repeat bill" description={`A supplier bill made on a schedule, like the shop's rent. Amounts in ${currency}, VAT included.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel} htmlFor="rb-supplier">Supplier</label>
        <input id="rb-supplier" className={ui.input} value={form.supplierName} onChange={set('supplierName')} list="rb-suppliers" maxLength={80} required data-autofocus />
        <datalist id="rb-suppliers">{suppliersKnown.map(n => <option key={n} value={n}>{n}</option>)}</datalist>
        <label className={ui.fieldLabel} htmlFor="rb-desc">What it is for</label>
        <input id="rb-desc" className={ui.input} value={form.description} onChange={set('description')} maxLength={200} placeholder="Shop rent" required />
        <div className={s.twoUp}>
          <div><label className={ui.fieldLabel} htmlFor="rb-total">Amount of each bill</label><input id="rb-total" className={ui.input} inputMode="decimal" value={form.total} onChange={e => setForm(f => ({ ...f, total: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) }))} placeholder="0.00" required /></div>
          <div><label className={ui.fieldLabel} htmlFor="rb-vat">Of which VAT (optional)</label><input id="rb-vat" className={ui.input} inputMode="decimal" value={form.vat} onChange={e => setForm(f => ({ ...f, vat: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) }))} placeholder="0.00" /></div>
        </div>
        <div className={s.twoUp}>
          <div><label className={ui.fieldLabel} htmlFor="rb-start">First bill date</label><input id="rb-start" className={ui.input} type="date" value={form.startOn} min={todayPlus(0)} onChange={set('startOn')} required /></div>
          <div><label className={ui.fieldLabel} htmlFor="rb-every">How often</label><select id="rb-every" className={ui.input} value={form.everyMonths} onChange={set('everyMonths')}>{[1, 3, 6, 12].map(n => <option key={n} value={n}>{EVERY[n]}</option>)}</select></div>
        </div>
        <div className={s.twoUp}>
          <div><label className={ui.fieldLabel} htmlFor="rb-end">Last date (optional)</label><input id="rb-end" className={ui.input} type="date" value={form.endOn} min={form.startOn} onChange={set('endOn')} /></div>
          <div><label className={ui.fieldLabel} htmlFor="rb-ref">Contract or reference (optional)</label><input id="rb-ref" className={ui.input} value={form.reference} onChange={set('reference')} maxLength={60} /></div>
        </div>
        <p className={ui.muted}>Each bill is dated its day and due by the supplier&apos;s payment terms. Pick a day from the 1st to the 28th, so every month has it.</p>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Set up repeat bill'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

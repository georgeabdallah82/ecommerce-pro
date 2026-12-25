'use client'

import { useCallback, useEffect, useState } from 'react'
import { clearOpenParam, openedFromSearch } from '@/lib/admin-open'
import Link from '@/components/admin-link'
import { ArrowLeft, Ban, Download, FileText, Mail, Plus, Wallet } from 'lucide-react'
import { money as fmt } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { csvOf } from '@/lib/pos-report-sheets'
import { PAY_METHODS, PAY_METHOD_LABELS } from '@/lib/payroll-math'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Payroll (docs/payroll-2026-12.md): what each staff member is paid, advances, and each month's
// payroll, prepared from Staff time and paid once.

type Person = { id: string; name: string; active: boolean; pay: { kind: string; amount: number; includeCommission: boolean } | null; owes: number }
type Advance = { id: string; userId: string; name: string; amount: number; method: string; paidOn: string; note: string | null; voidedAt: string | null; voidReason: string | null }
type Run = { id: string; month: string; label: string; status: string; total: number; people: number; paidOn: string | null; method: string | null }
type Data = { people: Person[]; advances: Advance[]; runs: Run[]; thisMonth: string; currency: string; canManage: boolean }
type Line = { id: string; userId: string; name: string; kind: string; base: number; minutes: number; rate: number; commission: number; bonus: number; deductions: number; advance: number; net: number; note: string | null }
type RunDetail = { id: string; month: string; label: string; status: string; total: number; method: string | null; paidOn: string | null; lines: Line[] }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const today = () => new Date().toISOString().slice(0, 10)
const ref = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
const hours = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const lastMonths = (from: string, n: number) => Array.from({ length: n }, (_, i) => { const d = new Date(`${from}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 7) })

export default function AdminPayroll() {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [month, setMonth] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<null | { kind: 'pay'; person: Person } | { kind: 'advance' } | { kind: 'void'; advance: Advance }>(() => openedFromSearch('advance') ? { kind: 'advance' } : null)
  useEffect(() => { clearOpenParam() }, [])
  const load = useCallback(async () => { try { setData(await api('/api/admin/payroll')); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/payroll').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading payroll…</p></div>
  const m = (c: number) => fmt(c, data.currency)
  const paidMonths = new Set(data.runs.filter(r => r.status === 'PAID').map(r => r.month))
  const choices = lastMonths(data.thisMonth, 6).filter(x => !paidMonths.has(x))
  const chosen = month && choices.includes(month) ? month : choices[0] ?? ''
  const done = async (message: string) => { setDialog(null); await load(); setNotice(message) }
  const prepare = async () => {
    setBusy(true); setNotice('')
    try { const d = await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'prepare', month: chosen }) }); location.assign(`/admin/payroll/${d.run.id}`) }
    catch (e) { setNotice(e instanceof Error ? e.message : 'Could not prepare.'); setBusy(false) }
  }
  const withPay = data.people.filter(p => p.pay)
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Payroll</h1>
          <p className={ui.muted}>What each person is paid, advances, and each month&apos;s payroll. A payroll is prepared from Staff time (hours and till commission), less advances, and is final once paid. It goes to the books and the cash forecast.</p>
        </div>
        {data.canManage && <div className={s.actions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'advance' })}><Wallet size={15} aria-hidden="true" /> Record an advance</button>
          {choices.length > 0 && <span className={s.plPrepare}>
            <label className={ui.srOnly} htmlFor="pr-month">Month to pay</label>
            <select id="pr-month" className={ui.input} value={chosen} onChange={e => setMonth(e.target.value)}>{choices.map(x => <option key={x} value={x}>{monthName(x)}</option>)}</select>
            <button className={ui.btn} onClick={() => void prepare()} disabled={busy || !withPay.length} title={withPay.length ? undefined : 'Set what someone is paid first'}><Plus size={15} aria-hidden="true" /> {busy ? 'Preparing…' : data.runs.some(r => r.month === chosen) ? 'Open the draft' : 'Prepare payroll'}</button>
          </span>}
        </div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Payrolls">
        <h2 className={s.plTitle} style={{ padding: '14px 16px 0' }}>Payrolls</h2>
        {data.runs.length === 0 ? <p className={ui.empty}>No payroll yet. Set what people are paid below, then prepare this month&apos;s.</p> : (
          <table className={ui.table}>
            <thead><tr><th scope="col">Month</th><th scope="col">Status</th><th scope="col" className={s.num}>People</th><th scope="col" className={s.num}>Paid out</th><th scope="col">Paid on</th></tr></thead>
            <tbody>{data.runs.map(r => <tr key={r.id}>
              <th scope="row" className={s.rowHead}><Link className={ui.textLink} href={`/admin/payroll/${r.id}`}>{r.label}</Link></th>
              <td><span className={`${ui.statusPill} ${r.status === 'PAID' ? ui.statusPillSuccess : ui.statusPillWarning}`}>{r.status === 'PAID' ? 'Paid' : 'Draft'}</span></td>
              <td className={s.num}>{r.people}</td>
              <td className={s.num}>{m(r.total)}</td>
              <td>{r.paidOn ? `${r.paidOn}${r.method ? ` · ${PAY_METHOD_LABELS[r.method as 'CASH'] ?? r.method}` : ''}` : '-'}</td>
            </tr>)}</tbody>
          </table>
        )}
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Pay">
        <h2 className={s.plTitle} style={{ padding: '14px 16px 0' }}>Pay</h2>
        <table className={ui.table}>
          <thead><tr><th scope="col">Staff member</th><th scope="col">Paid</th><th scope="col">Till commission</th><th scope="col" className={s.num}>Owes from advances</th>{data.canManage && <th scope="col"><span className={ui.srOnly}>Actions</span></th>}</tr></thead>
          <tbody>{data.people.map(p => <tr key={p.id}>
            <th scope="row" className={s.rowHead}>{p.name}{!p.active && <div className={`${ui.muted} ${s.note}`}>No longer active</div>}</th>
            <td>{p.pay ? (p.pay.kind === 'MONTHLY' ? `${m(p.pay.amount)} a month` : `${m(p.pay.amount)} an hour`) : <span className={ui.muted}>Not set</span>}</td>
            <td>{p.pay ? (p.pay.includeCommission ? 'Added' : 'Not added') : '-'}</td>
            <td className={s.num}>{p.owes ? m(p.owes) : '-'}</td>
            {data.canManage && <td className={s.rowActions}><button className={ui.textLink} onClick={() => setDialog({ kind: 'pay', person: p })}>{p.pay ? 'Change' : 'Set pay'}</button></td>}
          </tr>)}</tbody>
        </table>
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Advances">
        <h2 className={s.plTitle} style={{ padding: '14px 16px 0' }}>Advances</h2>
        {data.advances.length === 0 ? <p className={ui.empty}>No advances.</p> : (
          <table className={ui.table}>
            <thead><tr><th scope="col">Date</th><th scope="col">Staff member</th><th scope="col">How</th><th scope="col" className={s.num}>Amount</th>{data.canManage && <th scope="col"><span className={ui.srOnly}>Actions</span></th>}</tr></thead>
            <tbody>{data.advances.map(a => <tr key={a.id} className={a.voidedAt ? s.voided : undefined}>
              <th scope="row" className={s.rowHead}>{a.paidOn}{a.note && <div className={`${ui.muted} ${s.note}`}>{a.note}</div>}</th>
              <td>{a.name}</td>
              <td>{PAY_METHOD_LABELS[a.method as 'CASH'] ?? a.method}</td>
              <td className={s.num}>{m(a.amount)}{a.voidedAt && <div className={`${s.note} ${s.late}`}>Voided: {a.voidReason}</div>}</td>
              {data.canManage && <td className={s.rowActions}>{!a.voidedAt && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'void', advance: a })}>Void</button>}</td>}
            </tr>)}</tbody>
          </table>
        )}
      </div>

      {dialog?.kind === 'pay' && <PayDialog person={dialog.person} currency={data.currency} onClose={() => setDialog(null)} onDone={msg => done(msg)} />}
      {dialog?.kind === 'advance' && <AdvanceDialog people={data.people} currency={data.currency} onClose={() => setDialog(null)} onDone={msg => done(msg)} />}
      {dialog?.kind === 'void' && <VoidAdvanceDialog advance={dialog.advance} currency={data.currency} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={msg => done(msg)} />}
    </div>
  )
}

function PayDialog({ person, currency, onClose, onDone }: { person: Person; currency: string; onClose: () => void; onDone: (message: string) => void }) {
  const [kind, setKind] = useState(person.pay?.kind ?? 'MONTHLY')
  const [amount, setAmount] = useState(person.pay ? (person.pay.amount / 100).toFixed(2) : '')
  const [commission, setCommission] = useState(person.pay?.includeCommission ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent, remove = false) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const cents = toCents(amount)
      if (!remove && (!Number.isFinite(cents) || cents <= 0)) throw new Error('Enter the amount.')
      await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'pay-settings', userId: person.id, kind: remove ? null : kind, amount: cents, includeCommission: commission }) })
      onDone(remove ? `${person.name} is no longer on the payroll.` : `${person.name}'s pay is saved.`)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PAY" title={`What ${person.name} is paid`} description="Used by payrolls prepared from now on. Hours come from Staff time, where everyone clocks in and out." busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className={s.form}>
        <fieldset className={s.lines}>
          <legend className={ui.fieldLabel}>Paid by</legend>
          <label className={s.check}><input type="radio" name="kind" checked={kind === 'MONTHLY'} onChange={() => setKind('MONTHLY')} /> A monthly salary</label>
          <label className={s.check}><input type="radio" name="kind" checked={kind === 'HOURLY'} onChange={() => setKind('HOURLY')} /> An hourly rate, on the hours they clock</label>
        </fieldset>
        <label className={ui.fieldLabel}>{kind === 'MONTHLY' ? `Salary a month (${currency})` : `Pay for one hour (${currency})`}<input className={ui.input} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12))} required data-autofocus /></label>
        <label className={s.check}><input type="checkbox" checked={commission} onChange={e => setCommission(e.target.checked)} /> Add their till commission (Staff time, commission rates)</label>
        <DialogError error={error} />
        <div className={s.dialogActions}>
          {person.pay && <button type="button" className={ui.textButtonDanger} onClick={e => void save(e as unknown as React.FormEvent, true)} disabled={busy}>Take off the payroll</button>}
          <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </AdminFormDialog>
  )
}

function AdvanceDialog({ people, currency, onClose, onDone }: { people: Person[]; currency: string; onClose: () => void; onDone: (message: string) => void }) {
  const active = people.filter(p => p.active)
  const [form, setForm] = useState({ userId: active[0]?.id ?? '', amount: '', method: 'CASH', paidOn: today(), note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const amount = toCents(form.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter the amount.')
      await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'advance', ...form, amount, clientRef }) })
      onDone(`Advance of ${fmt(amount, currency)} to ${active.find(p => p.id === form.userId)?.name ?? 'staff'} recorded. The next payroll takes it back.`)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="ADVANCE" title="Record an advance" description="Money paid to a staff member ahead of payday. The next payroll takes it back from their pay." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Staff member<select className={ui.input} value={form.userId} onChange={e => setForm({ ...form, userId: e.target.value })} required data-autofocus>{active.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Amount ({currency})<input className={ui.input} inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) })} required /></label>
          <label className={ui.fieldLabel}>Date<input className={ui.input} type="date" value={form.paidOn} max={today()} onChange={e => setForm({ ...form, paidOn: e.target.value })} required /></label>
        </div>
        <label className={ui.fieldLabel}>Paid by<select className={ui.input} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{PAY_METHODS.map(x => <option key={x} value={x}>{PAY_METHOD_LABELS[x]}</option>)}</select></label>
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>(optional)</span><input className={ui.input} value={form.note} maxLength={300} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Record advance'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function VoidAdvanceDialog({ advance, currency, askForConfirmation, onClose, onDone }: { advance: Advance; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await runReauthed(askForConfirmation, () => api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'void-advance', id: advance.id, reason }) })); onDone('Advance voided.') }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not void.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="VOID" title="Void this advance?" description={`${fmt(advance.amount, currency)} to ${advance.name} on ${advance.paidOn}. It stops counting, stays listed with your reason, and comes off the books. One a payroll already took back cannot be voided.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={300} required data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}><Ban size={15} aria-hidden="true" /> {busy ? 'Voiding…' : 'Void advance'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

export function AdminPayrollRun({ id }: { id: string }) {
  const confirm = useConfirm()
  const askForConfirmation = useReauth()
  const [data, setData] = useState<{ run: RunDetail; currency: string; canManage: boolean; emailed?: Record<string, string> } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [edits, setEdits] = useState<Record<string, { bonus: string; deductions: string; note: string }>>({})
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { try { setData(await api(`/api/admin/payroll?run=${encodeURIComponent(id)}`)); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') } }, [id])
  useEffect(() => {
    let live = true
    api(`/api/admin/payroll?run=${encodeURIComponent(id)}`).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [id])
  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the payroll…</p></div>
  const { run, canManage } = data
  const m = (c: number) => fmt(c, data.currency)
  const draft = run.status !== 'PAID'
  const editOf = (l: Line) => edits[l.id] ?? { bonus: l.bonus ? (l.bonus / 100).toFixed(2) : '', deductions: l.deductions ? (l.deductions / 100).toFixed(2) : '', note: l.note ?? '' }
  const act = async (body: Record<string, unknown>, message: string) => {
    setBusy(true)
    try { await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify(body) }); await load(); setNotice(message) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  // Payslips by email (docs/payslips-2026-12.md): one person's, or everyone's on a paid payroll.
  const emailSlips = async (line?: Line) => {
    if (!line && !(await confirm({ title: `Email everyone their payslip for ${run.label}?`, message: 'Each staff member with an email address gets their own payslip. Sending again sends another copy.', confirmLabel: 'Email payslips', tone: 'default' }))) return
    setBusy(true); setNotice('')
    try {
      const r = await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'email-payslips', runId: run.id, lineId: line?.id }) })
      await load()
      const parts = [r.sent ? `${r.sent} payslip${r.sent === 1 ? '' : 's'} emailed.` : 'No payslip was emailed.']
      if (r.noEmail?.length) parts.push(`No email address for ${r.noEmail.join(', ')}.`)
      if (r.skipped) parts.push('Email is not set up for the shop yet.')
      if (r.failed) parts.push(`${r.failed} could not be sent; try again.`)
      setNotice(parts.join(' '))
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  const emailedOn = (id: string) => data.emailed?.[id] ? new Date(data.emailed[id]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  const saveLine = async (l: Line) => {
    const e = editOf(l), bonus = e.bonus.trim() ? toCents(e.bonus) : 0, deductions = e.deductions.trim() ? toCents(e.deductions) : 0
    if (!Number.isFinite(bonus) || !Number.isFinite(deductions)) { setNotice(`Enter amounts for ${l.name}.`); return }
    await act({ action: 'line', lineId: l.id, bonus, deductions, note: e.note }, `${l.name}'s line saved.`)
    setEdits(x => { const n = { ...x }; delete n[l.id]; return n })
  }
  const totals = run.lines.reduce((t, l) => ({ base: t.base + l.base, commission: t.commission + l.commission, bonus: t.bonus + l.bonus, deductions: t.deductions + l.deductions, advance: t.advance + l.advance, net: t.net + l.net }), { base: 0, commission: 0, bonus: 0, deductions: 0, advance: 0, net: 0 })
  const download = () => {
    const url = URL.createObjectURL(new Blob([csvOf([['Staff member', 'Paid by', 'Hours', 'Rate', 'Base', 'Commission', 'Bonus', 'Deductions', 'Advance taken back', 'Net pay', 'Note'], ...run.lines.map(l => [l.name, l.kind === 'MONTHLY' ? 'Salary' : 'Hourly', l.minutes ? hours(l.minutes) : '', l.rate ? l.rate / 100 : '', l.base / 100, l.commission / 100, l.bonus / 100, l.deductions / 100, l.advance / 100, l.net / 100, l.note ?? ''])])], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `payroll-${run.month}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <Link className={ui.textLink} href="/admin/payroll"><ArrowLeft size={15} aria-hidden="true" /> Payroll</Link>
          <h1 className={ui.heading}>Payroll for {run.label}</h1>
          <p className={ui.muted}>{draft ? 'Draft: add bonuses, deductions and notes, then mark it paid. Preparing it again picks up new hours, commission and advances and keeps what you added.' : `Paid on ${run.paidOn} by ${PAY_METHOD_LABELS[run.method as 'CASH'] ?? run.method}. Final: it is in the books.`}</p>
        </div>
        <div className={s.actions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={download}><Download size={15} aria-hidden="true" /> CSV</button>
          {canManage && !draft && run.lines.length > 0 && <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => void emailSlips()}><Mail size={15} aria-hidden="true" /> Email payslips</button>}
          {canManage && draft && <>
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => void act({ action: 'prepare', month: run.month }, 'Prepared again from the latest hours, commission and advances.')}>Prepare again</button>
            <button className={`${ui.btn} ${ui.btnDanger}`} disabled={busy} onClick={async () => { if (await confirm({ title: `Delete the draft payroll for ${run.label}?`, message: 'Nothing is paid or posted yet; you can prepare it again.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it' })) { try { await api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'delete-draft', id: run.id }) }); location.assign('/admin/payroll') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not delete.') } } }}>Delete draft</button>
            <button className={ui.btn} disabled={busy || !run.lines.length} onClick={() => setPaying(true)}><Wallet size={15} aria-hidden="true" /> Mark paid</button>
          </>}
        </div>
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      <div className={s.cards}><div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Pay before advances</span><strong>{m(totals.base + totals.commission + totals.bonus - totals.deductions)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Advances taken back</span><strong>{m(totals.advance)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>To pay out</span><strong>{m(totals.net)}</strong></div>
      </div></div>
      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label={`Payroll lines for ${run.label}`}>
        <table className={ui.table}>
          <thead><tr><th scope="col">Staff member</th><th scope="col" className={s.num}>Pay</th><th scope="col" className={s.num}>Commission</th><th scope="col" className={s.num}>Bonus</th><th scope="col" className={s.num}>Deductions</th><th scope="col" className={s.num}>Advance back</th><th scope="col" className={s.num}>Net pay</th><th scope="col"><span className={ui.srOnly}>Payslip</span></th>{canManage && draft && <th scope="col"><span className={ui.srOnly}>Actions</span></th>}</tr></thead>
          <tbody>{run.lines.map(l => {
            const e = editOf(l), changed = !!edits[l.id]
            return <tr key={l.id}>
              <th scope="row" className={s.rowHead}>{l.name}<div className={`${ui.muted} ${s.note}`}>{l.kind === 'MONTHLY' ? `Salary${l.minutes ? ` · ${hours(l.minutes)} clocked` : ''}` : `${hours(l.minutes)} x ${m(l.rate)}`}</div>
                {canManage && draft ? <input className={`${ui.input} ${s.prNote}`} aria-label={`Note for ${l.name}`} placeholder="Note (optional)" value={e.note} maxLength={300} onChange={ev => setEdits({ ...edits, [l.id]: { ...e, note: ev.target.value } })} /> : l.note && <div className={`${ui.muted} ${s.note}`}>{l.note}</div>}</th>
              <td className={s.num}>{m(l.base)}</td>
              <td className={s.num}>{l.commission ? m(l.commission) : '-'}</td>
              <td className={`${s.num} ${s.plCell}`}>{canManage && draft ? <input className={`${ui.input} ${s.plPrice}`} aria-label={`Bonus for ${l.name}`} inputMode="decimal" placeholder="0.00" value={e.bonus} onChange={ev => setEdits({ ...edits, [l.id]: { ...e, bonus: ev.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) } })} /> : l.bonus ? m(l.bonus) : '-'}</td>
              <td className={`${s.num} ${s.plCell}`}>{canManage && draft ? <input className={`${ui.input} ${s.plPrice}`} aria-label={`Deductions for ${l.name}`} inputMode="decimal" placeholder="0.00" value={e.deductions} onChange={ev => setEdits({ ...edits, [l.id]: { ...e, deductions: ev.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) } })} /> : l.deductions ? `-${m(l.deductions)}` : '-'}</td>
              <td className={s.num}>{l.advance ? `-${m(l.advance)}` : '-'}</td>
              <td className={s.num}><strong>{m(l.net)}</strong></td>
              <td className={s.rowActions}><Link className={ui.textLink} href={`/admin/payslips/${l.id}`} aria-label={`Payslip for ${l.name}`}><FileText size={14} aria-hidden="true" /> Payslip</Link>
                {canManage && !draft && <button className={ui.textLink} disabled={busy} onClick={() => void emailSlips(l)} aria-label={`Email ${l.name} their payslip`}><Mail size={14} aria-hidden="true" /> Email</button>}
                {emailedOn(l.id) && <div className={`${ui.muted} ${s.note}`}>Emailed {emailedOn(l.id)}</div>}</td>
              {canManage && draft && <td className={s.rowActions}>{changed && <button className={ui.textLink} disabled={busy} onClick={() => void saveLine(l)}>Save</button>}</td>}
            </tr>
          })}</tbody>
        </table>
      </div>
      {paying && <PayRunDialog run={run} total={totals.net} currency={data.currency} askForConfirmation={askForConfirmation} onClose={() => setPaying(false)} onDone={async () => { setPaying(false); await load(); setNotice(`The payroll for ${run.label} is paid and in the books.`) }} />}
    </div>
  )
}

function PayRunDialog({ run, total, currency, askForConfirmation, onClose, onDone }: { run: RunDetail; total: number; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState('BANK_TRANSFER')
  const [paidOn, setPaidOn] = useState(today())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await runReauthed(askForConfirmation, () => api('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ action: 'pay', id: run.id, method, paidOn }) })); onDone() }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PAY" title={`Mark the ${run.label} payroll paid?`} description={`${fmt(total, currency)} to ${run.lines.length} ${run.lines.length === 1 ? 'person' : 'people'}. Once paid it cannot change, and it goes to the books: wages, advances taken back, and the money out.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Paid by<select className={ui.input} value={method} onChange={e => setMethod(e.target.value)} data-autofocus>{PAY_METHODS.map(x => <option key={x} value={x}>{PAY_METHOD_LABELS[x]}</option>)}</select></label>
          <label className={ui.fieldLabel}>Paid on<input className={ui.input} type="date" value={paidOn} max={today()} onChange={e => setPaidOn(e.target.value)} required /></label>
        </div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Mark paid'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

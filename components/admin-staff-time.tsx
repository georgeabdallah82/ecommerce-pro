'use client'

import { useEffect, useState } from 'react'
import { Clock, LogIn, LogOut, Pencil, Plus } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { hoursLabel, LONG_STINT_MINUTES } from '@/lib/staff-time-math'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Home > Staff time (docs/erp-approvals-staff-time-2026-12.md): clock yourself in and out; managers see everyone's
// hours, till sales and commission, correct a forgotten clock-out and set commission rates.

type Person = { id: string; name: string; minutes: number; days: number; long: number; open: boolean; sales: number; refunds: number; rateBps: number; commission: number }
type Stint = { id: string; userId: string; name: string; clockIn: string; clockOut: string | null; note: string | null; editedAt: string | null }
type Data = { from: string; to: string; currency: string; me: { id: string; open: { clockIn: string } | null }; canManage: boolean; people: Person[]; stints: Stint[] }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const local = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }
const minutesBetween = (a: string, b: string | null, now: number) => Math.max(0, Math.floor(((b ? Date.parse(b) : now) - Date.parse(a)) / 60_000))

export default function AdminStaffTime() {
  const askForConfirmation = useReauth()
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const [now, setNow] = useState(() => Date.now())
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<null | { stint: Stint } | { add: true } | { rates: true }>(null)
  const query = `from=${from}&to=${to}`

  useEffect(() => {
    let live = true
    api(`/api/admin/staff-time?${query}`).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [query])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const reload = async (message: string) => { setDialog(null); setData(await api(`/api/admin/staff-time?${query}`)); setNotice(message) }

  const clock = async (action: 'clock-in' | 'clock-out') => {
    setBusy(true); setError(''); setNotice('')
    try { await api('/api/admin/staff-time', { method: 'POST', body: JSON.stringify({ action }) }); await reload(action === 'clock-in' ? 'Clocked in. Have a good shift.' : 'Clocked out.') } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }

  if (!data) return <div className={s.page}>{error ? <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div> : <p className={ui.muted}>Loading…</p>}</div>
  const open = data.me.open
  const anyCommission = data.people.some(p => p.rateBps > 0)

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>TEAM</span>
          <h1 className={ui.heading}>Staff time</h1>
          <p className={ui.muted}>Clock in when you start and out when you finish.{data.canManage ? ' Everyone\'s hours, till sales and commission are below.' : ''}</p>
        </div>
        {data.canManage && <div className={s.actions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ rates: true })}>Commission rates</button>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ add: true })}><Plus size={15} aria-hidden="true" /> Add hours</button>
        </div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}

      <div className={`${ui.card} ${s.clockCard}`}>
        <Clock size={28} aria-hidden="true" />
        <div>
          <strong>{open ? `Clocked in since ${new Date(open.clockIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'You are not clocked in'}</strong>
          {open && <div className={ui.muted}>{hoursLabel(minutesBetween(open.clockIn, null, now))} so far</div>}
        </div>
        {open
          ? <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => clock('clock-out')}><LogOut size={15} aria-hidden="true" /> Clock out</button>
          : <button className={ui.btn} disabled={busy} onClick={() => clock('clock-in')}><LogIn size={15} aria-hidden="true" /> Clock in</button>}
      </div>

      <div className={`${ui.card} ${s.statementHead}`}>
        <label>From<input className={ui.inputCompact} type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
        <label>To<input className={ui.inputCompact} type="date" value={to} min={from} max={today} onChange={e => setTo(e.target.value)} /></label>
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Hours by person">
        <table className={ui.table}>
          <caption className={s.caption}>{data.canManage ? 'Everyone' : 'Your hours'}, {data.from} to {data.to}</caption>
          <thead><tr><th scope="col">Person</th><th scope="col" className={s.num}>Hours</th><th scope="col" className={s.num}>Days</th><th scope="col" className={s.num}>Till sales</th>{anyCommission && <><th scope="col" className={s.num}>Rate</th><th scope="col" className={s.num}>Commission</th></>}</tr></thead>
          <tbody>
            {data.people.length === 0 && <tr><td colSpan={6} className={ui.muted}>No hours in these dates.</td></tr>}
            {data.people.map(p => (
              <tr key={p.id}>
                <th scope="row" className={s.rowHead}>{p.name}{p.open && <span className={`${ui.statusPill} ${ui.statusPillSuccess}`} style={{ marginLeft: 8 }}>In now</span>}{p.long > 0 && <div className={`${s.note} ${s.late}`}>{p.long} very long stint{p.long === 1 ? '' : 's'}: a forgotten clock-out?</div>}</th>
                <td className={s.num}>{hoursLabel(p.minutes)}</td>
                <td className={s.num}>{p.days}</td>
                <td className={s.num}>{money(p.sales - p.refunds, data.currency)}</td>
                {anyCommission && <><td className={s.num}>{p.rateBps ? `${(p.rateBps / 100).toFixed(2)}%` : '-'}</td><td className={s.num}>{p.rateBps ? money(p.commission, data.currency) : '-'}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Clock-ins">
        <table className={`${ui.table} ${s.stack}`}>
          <caption className={s.caption}>Clock-ins</caption>
          <thead><tr>{data.canManage && <th scope="col">Person</th>}<th scope="col">In</th><th scope="col">Out</th><th scope="col" className={s.num}>Length</th>{data.canManage && <th scope="col"><span className={ui.srOnly}>Correct</span></th>}</tr></thead>
          <tbody>
            {data.stints.length === 0 && <tr><td colSpan={5} className={ui.muted}>None in these dates.</td></tr>}
            {data.stints.map(st => {
              const m = minutesBetween(st.clockIn, st.clockOut, now)
              return (
                <tr key={st.id}>
                  {data.canManage && <th scope="row" className={s.rowHead}>{st.name}</th>}
                  <td data-label="In">{new Date(st.clockIn).toLocaleString()}</td>
                  <td data-label="Out">{st.clockOut ? new Date(st.clockOut).toLocaleString() : <span className={ui.muted}>Still in</span>}{st.editedAt && <div className={`${ui.muted} ${s.note}`}>Corrected: {st.note}</div>}</td>
                  <td data-label="Length" className={`${s.num} ${m > LONG_STINT_MINUTES ? s.late : ''}`}>{hoursLabel(m)}</td>
                  {data.canManage && <td className={s.rowActions}>{st.userId !== data.me.id && <button className={ui.textLink} onClick={() => setDialog({ stint: st })}><Pencil size={13} aria-hidden="true" /> Correct</button>}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {dialog && 'stint' in dialog && <TimesDialog title={`Correct ${dialog.stint.name}'s times`} initial={dialog.stint} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onSave={body => api('/api/admin/staff-time', { method: 'POST', body: JSON.stringify({ action: 'correct', id: dialog.stint.id, ...body }) })} onDone={() => reload('Times corrected.')} />}
      {dialog && 'add' in dialog && <TimesDialog title="Add hours someone forgot to clock" people={data.people.filter(p => p.id !== data.me.id)} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onSave={body => api('/api/admin/staff-time', { method: 'POST', body: JSON.stringify({ action: 'add', ...body }) })} onDone={() => reload('Hours added.')} />}
      {dialog && 'rates' in dialog && <RatesDialog people={data.people} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => reload('Commission rates saved.')} />}
    </div>
  )
}

function TimesDialog({ title, initial, people, askForConfirmation, onClose, onSave, onDone }: { title: string; initial?: Stint; people?: Person[]; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onSave: (body: object) => Promise<unknown>; onDone: () => void }) {
  const [userId, setUserId] = useState(people?.[0]?.id || '')
  const [clockIn, setClockIn] = useState(local(initial?.clockIn ?? null))
  const [clockOut, setClockOut] = useState(local(initial?.clockOut ?? null))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await runReauthed(askForConfirmation, () => onSave({ userId, clockIn: new Date(clockIn).toISOString(), clockOut: clockOut ? new Date(clockOut).toISOString() : null, note }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="STAFF TIME" title={title} description="Corrections are logged with the times before and after." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        {people && <label className={ui.fieldLabel}>Who<select className={ui.input} value={userId} onChange={e => setUserId(e.target.value)} required>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>In<input className={ui.input} type="datetime-local" value={clockIn} onChange={e => setClockIn(e.target.value)} required /></label>
          <label className={ui.fieldLabel}>Out<input className={ui.input} type="datetime-local" value={clockOut} min={clockIn} onChange={e => setClockOut(e.target.value)} required={!!people} /></label>
        </div>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={note} onChange={e => setNote(e.target.value)} minLength={3} maxLength={200} required data-autofocus placeholder="Forgot to clock out" /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function RatesDialog({ people, askForConfirmation, onClose, onDone }: { people: Person[]; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [rates, setRates] = useState<Record<string, string>>(Object.fromEntries(people.map(p => [p.id, p.rateBps ? String(p.rateBps / 100) : ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await runReauthed(askForConfirmation, () => api('/api/admin/staff-time', { method: 'POST', body: JSON.stringify({ action: 'rates', rates: Object.fromEntries(Object.entries(rates).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)])) }) }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="COMMISSION" title="Commission on till sales" description="A percent of what each person rings up at the till, without tax, less refunds on those sales. Empty means none." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.termsList}>{people.map(p => (
          <label key={p.id} className={s.termsRow}><span>{p.name}</span><input className={ui.inputCompact} inputMode="decimal" aria-label={`${p.name}: commission percent`} placeholder="0" value={rates[p.id] || ''} onChange={e => setRates({ ...rates, [p.id]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 5) })} /></label>
        ))}</div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save rates'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

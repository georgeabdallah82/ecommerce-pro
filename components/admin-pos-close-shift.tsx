'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useDialogFocus } from '@/components/use-dialog-focus'
import ui from '@/components/admin-ui.module.css'
import p from '@/components/admin-pos.module.css'

// Admin › POS: a manager ends a shift a cashier left open (POST /api/admin/pos/shifts). The manager counts the drawer
// and says why; the result is the usual end-of-shift report, recorded as closed by this manager.
export type OpenShift = { id: string; register: string; cashier: string; status: string; openedAt: string; lastActivityAt: string }
const when = (d: string) => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const lbpInput = (text: string) => { const digits = text.replace(/[^0-9]/g, '').slice(0, 10); return digits ? Number(digits).toLocaleString('en-US') : '' }

export default function CloseShiftDialog({ shift, onClose, onDone }: { shift: OpenShift; onClose: () => void; onDone: (report: any) => void }) {
  const ref = useRef<HTMLFormElement>(null)
  useDialogFocus(true, ref)
  const [usd, setUsd] = useState(''), [lbp, setLbp] = useState(''), [note, setNote] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const dollars = Number(usd || 0), pounds = Number(lbp.replace(/,/g, '') || 0)
  const valid = usd.trim() !== '' && Number.isFinite(dollars) && dollars >= 0 && note.trim().length >= 3
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!valid || busy) return
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/admin/pos/shifts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: shift.id, countedUsd: Math.round(dollars * 100), countedLbp: pounds, note: note.trim() }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'The shift could not be ended. Try again.'); return }
      onDone(data.report)
    } catch { setError('No connection. Try again.') } finally { setBusy(false) }
  }
  return (
    <div className={ui.modalOverlay} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose() } }}>
      <form ref={ref} className={`${ui.card} ${p.card} ${p.dialog}`} role="dialog" aria-modal="true" aria-labelledby="close-shift-title" onSubmit={submit}>
        <h2 id="close-shift-title" className={p.heading}>End {shift.cashier}&apos;s shift on {shift.register}</h2>
        <p className={ui.muted}>Open since {when(shift.openedAt)} · last used {when(shift.lastActivityAt)}{shift.status === 'SUSPENDED' ? ' · stepped away' : ''}.</p>
        <p>Count everything in the drawer. You see what was expected after you end the shift. From then on, nothing more can be sold on this shift, and a sale the cashier is making right now is refused.</p>
        <div className={p.twoCols}>
          <div className={p.field}><label className={ui.fieldLabel} htmlFor="close-usd">Dollars counted</label><input id="close-usd" className={ui.input} inputMode="decimal" placeholder="0.00" value={usd} onChange={e => setUsd(e.target.value.replace(/[^0-9.]/g, ''))} data-autofocus/></div>
          <div className={p.field}><label className={ui.fieldLabel} htmlFor="close-lbp">Pounds counted</label><input id="close-lbp" className={ui.input} inputMode="numeric" placeholder="0" value={lbp} onChange={e => setLbp(lbpInput(e.target.value))}/></div>
        </div>
        <div className={p.field}><label className={ui.fieldLabel} htmlFor="close-note">Why you are ending it</label><input id="close-note" className={ui.input} maxLength={500} placeholder="e.g. Cashier left at 4 pm without ending the shift" value={note} onChange={e => setNote(e.target.value)} aria-describedby="close-note-help"/>
          <p id="close-note-help" className={ui.fieldHelp}>Kept with the shift and shown in its report and the day report.</p></div>
        {error ? <p className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</p> : null}
        <div className={p.actions}>
          <button type="submit" className={ui.btn} disabled={!valid || busy}>{busy ? 'Ending the shift…' : 'End the shift'}</button>
          <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </div>
  )
}

'use client'

import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound, Printer, X } from 'lucide-react'
import { useDialogFocus } from '@/components/use-dialog-focus'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import s from './pos-till.module.css'

// The POS's register screens (docs/pos-registers-2026-12.md): open a register with a counted float, cash in and out,
// the blind close, a manager's PIN, and the shift report. Money: USD in cents, LBP in whole pounds.

export type Approver = { id: string; name: string }
export type Approval = { managerId: string; pin: string }
export const lbpText = (n: number | null | undefined) => `${(n ?? 0) < 0 ? '−' : ''}${Math.abs(Math.round(n ?? 0)).toLocaleString('en-US')} LBP`
export const usdText = (cents: number | null | undefined) => `${(cents ?? 0) < 0 ? '−' : ''}$${(Math.abs(cents ?? 0) / 100).toFixed(2)}`
const toCents = (text: string) => { const n = Number(String(text).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0 }
const toLbp = (text: string) => { const n = Number(String(text).replace(/[^0-9]/g, '')); return Number.isFinite(n) ? n : 0 }
const lbpInput = (text: string) => { const digits = text.replace(/[^0-9]/g, '').slice(0, 10); return digits ? Number(digits).toLocaleString('en-US') : '' }

export function Modal({ title, onClose, children, wide, print, role = 'dialog' }: { title: string; onClose?: () => void; children: ReactNode; wide?: boolean; print?: boolean; role?: 'dialog' | 'alertdialog' }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(true, ref)
  const id = `pos-modal-${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`
  return (
    <div className={s.backdrop} role="presentation" onMouseDown={e => { if (onClose && e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`${s.dialog} ${wide ? s.wideDialog : ''} ${print ? s.printOnly : ''}`} role={role} aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <div className={s.dialogHead}><h2 id={id}>{title}</h2>{onClose ? <button type="button" className={s.iconButton} onClick={onClose} aria-label="Close"><X size={20}/></button> : null}</div>
        {children}
      </div>
    </div>
  )
}

// ---- Manager approval ----
export function ApprovalDialog({ reason, approvers, error, busy, onSubmit, onCancel }: { reason: string; approvers: Approver[]; error: string; busy: boolean; onSubmit: (a: Approval) => void; onCancel: () => void }) {
  const [managerId, setManagerId] = useState(approvers[0]?.id ?? '')
  const [pin, setPin] = useState('')
  const submit = (e: FormEvent) => { e.preventDefault(); if (managerId && pin) onSubmit({ managerId, pin }) }
  return (
    <Modal title="Manager approval" onClose={busy ? undefined : onCancel} role="alertdialog">
      <form className={s.form} onSubmit={submit}>
        <p className={s.doneDetail}><KeyRound size={16} aria-hidden="true"/> {reason}</p>
        {approvers.length ? (<>
          <label className={s.field}>Manager<select value={managerId} onChange={e => setManagerId(e.target.value)}>{approvers.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className={s.field}>PIN<input type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/[^0-9]/g, ''))}/></label>
        </>) : <p className={s.payError}>No manager has set a PIN yet. A manager sets one in Admin › POS.</p>}
        <p className={s.payError} role="alert">{error}</p>
        <div className={s.confirmRow}>
          <button type="button" className={s.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className={s.primarySmall} disabled={busy || !managerId || pin.length < 4}>{busy ? 'Checking…' : 'Approve'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ---- Opening a register ----
export function OpenRegister({ registers, cashierName, onOpen, busy, error, onSignOut, ended = null }: { ended?: { register: string; at: string; by: string } | null; registers: { id: string; name: string; busy: boolean }[]; cashierName: string; onOpen: (r: { registerId: string; openingUsd: number; openingLbp: number }) => void; busy: boolean; error: string; onSignOut: () => void }) {
  const free = registers.filter(r => !r.busy)
  const [registerId, setRegisterId] = useState(free[0]?.id ?? '')
  const [usd, setUsd] = useState('')
  const [lbp, setLbp] = useState('')
  const submit = (e: FormEvent) => { e.preventDefault(); if (registerId) onOpen({ registerId, openingUsd: toCents(usd), openingLbp: toLbp(lbp) }) }
  return (
    <main className={s.gate}>
      <form className={s.gateCard} onSubmit={submit}>
        <h1>Open a register</h1>
        {ended ? <p className={s.noticeInfo} role="status">Your shift on {ended.register} was ended by {ended.by} at {new Date(ended.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, who counted the drawer. Open a register to sell again.</p> : null}
        <p className={s.doneDetail}>{cashierName}, count the cash in the drawer before you start.</p>
        {registers.length ? (
          <fieldset className={s.registerChoice}>
            <legend>Register</legend>
            {registers.map(r => <label key={r.id} className={s.radioRow}><input type="radio" name="register" value={r.id} checked={registerId === r.id} disabled={r.busy} onChange={() => setRegisterId(r.id)}/>{r.name}{r.busy ? <span className={s.stock}> · in use</span> : null}</label>)}
          </fieldset>
        ) : <p className={s.payError}>No register is set up yet. The owner adds one in Admin › POS.</p>}
        <div className={s.twoFields}>
          <label className={s.field}>Dollars in the drawer<input inputMode="decimal" placeholder="0.00" value={usd} onChange={e => setUsd(e.target.value.replace(/[^0-9.]/g, ''))}/></label>
          <label className={s.field}>Pounds in the drawer<input inputMode="numeric" placeholder="0" value={lbp} onChange={e => setLbp(lbpInput(e.target.value))}/></label>
        </div>
        <p className={s.payError} role="alert">{error}</p>
        <button type="submit" className={s.charge} disabled={busy || !registerId || !free.length}>{busy ? 'Opening…' : 'Open register'}</button>
        <button type="button" className={s.textButton} onClick={onSignOut}>Sign out</button>
      </form>
    </main>
  )
}

// ---- Cash in / out ----
const MOVEMENTS: { type: string; label: string; out: boolean }[] = [
  { type: 'CASH_IN', label: 'Cash in', out: false },
  { type: 'CASH_OUT', label: 'Cash out', out: true },
  { type: 'PETTY_CASH', label: 'Petty cash (expense)', out: true },
  { type: 'DEPOSIT', label: 'Deposit to the bank', out: true },
  { type: 'WITHDRAWAL', label: 'Withdrawal (owner)', out: true },
  { type: 'ADJUSTMENT', label: 'Adjustment', out: true },
]
export function MovementDialog({ onSubmit, onClose, busy, error, canApprove }: { onSubmit: (m: { type: string; currency: 'USD' | 'LBP'; amount: number; direction: 'in' | 'out'; reason: string }) => void; onClose: () => void; busy: boolean; error: string; canApprove: boolean }) {
  const [type, setType] = useState('CASH_IN')
  const [currency, setCurrency] = useState<'USD' | 'LBP'>('USD')
  const [amount, setAmount] = useState('')
  const [direction, setDirection] = useState<'in' | 'out'>('in')
  const [reason, setReason] = useState('')
  const value = currency === 'USD' ? toCents(amount) : toLbp(amount)
  const needsApproval = type !== 'CASH_IN' && !canApprove
  const submit = (e: FormEvent) => { e.preventDefault(); if (value > 0 && reason.trim().length >= 3) onSubmit({ type, currency, amount: value, direction, reason: reason.trim() }) }
  return (
    <Modal title="Cash in or out" onClose={busy ? undefined : onClose}>
      <form className={s.form} onSubmit={submit}>
        <label className={s.field}>What<select value={type} onChange={e => setType(e.target.value)}>{MOVEMENTS.map(m => <option key={m.type} value={m.type}>{m.label}</option>)}</select></label>
        {type === 'ADJUSTMENT' ? <div className={s.segment} role="group" aria-label="Direction"><button type="button" aria-pressed={direction === 'in'} onClick={() => setDirection('in')}>Into the drawer</button><button type="button" aria-pressed={direction === 'out'} onClick={() => setDirection('out')}>Out of the drawer</button></div> : null}
        <div className={s.segment} role="group" aria-label="Currency"><button type="button" aria-pressed={currency === 'USD'} onClick={() => { setCurrency('USD'); setAmount('') }}>Dollars</button><button type="button" aria-pressed={currency === 'LBP'} onClick={() => { setCurrency('LBP'); setAmount('') }}>Pounds</button></div>
        <label className={s.field}>Amount ({currency === 'USD' ? '$' : 'LBP'})<input inputMode={currency === 'USD' ? 'decimal' : 'numeric'} value={amount} onChange={e => setAmount(currency === 'USD' ? e.target.value.replace(/[^0-9.]/g, '') : lbpInput(e.target.value))}/></label>
        <label className={s.field}>Reason<input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder="e.g. change from the bank, cleaning supplies"/></label>
        {needsApproval ? <p className={s.hint}>Money going out needs a manager&apos;s PIN.</p> : null}
        <p className={s.payError} role="alert">{error}</p>
        <button type="submit" className={s.charge} disabled={busy || value <= 0 || reason.trim().length < 3}>{busy ? 'Recording…' : 'Record'}</button>
      </form>
    </Modal>
  )
}

// ---- Closing (blind count) ----
export function CloseDialog({ onSubmit, onClose, busy, error }: { onSubmit: (c: { countedUsd: number; countedLbp: number; note: string }) => void; onClose: () => void; busy: boolean; error: string }) {
  const [usd, setUsd] = useState('')
  const [lbp, setLbp] = useState('')
  const [note, setNote] = useState('')
  const submit = (e: FormEvent) => { e.preventDefault(); if (usd !== '' && lbp !== '') onSubmit({ countedUsd: toCents(usd), countedLbp: toLbp(lbp), note }) }
  return (
    <Modal title="Close the register" onClose={busy ? undefined : onClose}>
      <form className={s.form} onSubmit={submit}>
        <p className={s.doneDetail}>Count everything in the drawer. You see what was expected after you submit.</p>
        <div className={s.twoFields}>
          <label className={s.field}>Dollars counted<input inputMode="decimal" placeholder="0.00" value={usd} onChange={e => setUsd(e.target.value.replace(/[^0-9.]/g, ''))}/></label>
          <label className={s.field}>Pounds counted<input inputMode="numeric" placeholder="0" value={lbp} onChange={e => setLbp(lbpInput(e.target.value))}/></label>
        </div>
        <label className={s.field}>Note (optional)<input value={note} maxLength={500} onChange={e => setNote(e.target.value)}/></label>
        <p className={s.payError} role="alert">{error}</p>
        <button type="submit" className={s.charge} disabled={busy || usd === '' || lbp === ''}>{busy ? 'Closing…' : 'Close register'}</button>
      </form>
    </Modal>
  )
}

// ---- The shift report (on screen and printed) ----
export function ShiftReport({ report, onDone }: { report: any; onDone: () => void }) {
  const r = report
  const when = (d: string | null) => d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—'
  const signed = (n: number, f: (x: number) => string) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${f(Math.abs(n))}`
  const diffClass = (n: number | null | undefined) => (n ?? 0) === 0 ? s.ok : (n ?? 0) > 0 ? s.over : s.short
  return (
    <Modal title={`Shift report · ${r.shift.register}`} wide print>
      <div className={s.report} id="pos-shift-report">
        <dl className={s.reportGrid}>
          <div><dt>Cashier</dt><dd>{r.shift.cashier}</dd></div>
          <div><dt>Opened</dt><dd>{when(r.shift.openedAt)}</dd></div>
          <div><dt>Closed</dt><dd>{when(r.shift.closedAt)}</dd></div>
          {r.shift.closedBy && r.shift.closedBy !== r.shift.cashier ? <div><dt>Ended by</dt><dd>{r.shift.closedBy} (manager)</dd></div> : null}
          {r.shift.approvedBy ? <div><dt>Difference approved by</dt><dd>{r.shift.approvedBy}</dd></div> : null}
          <div><dt>Rate at close</dt><dd>{r.shift.closeRate ? `${r.shift.closeRate.toLocaleString('en-US')} LBP/$` : '—'}</dd></div>
        </dl>
        <h3>Sales</h3>
        <dl className={s.reportGrid}>
          <div><dt>Transactions</dt><dd>{r.sales.count}</dd></div>
          <div><dt>Total sales</dt><dd>{usdText(r.sales.total)}</dd></div>
          <div><dt>Average sale</dt><dd>{usdText(r.sales.average)}</dd></div>
          <div><dt>Discounts given</dt><dd>{usdText(r.sales.discounts)}</dd></div>
          <div><dt>Cash (USD)</dt><dd>{usdText(r.sales.byMethod.CASH)}</dd></div>
          <div><dt>Cash (LBP, in $)</dt><dd>{usdText(r.sales.byMethod.CASH_LBP)} · {lbpText(r.sales.lbpReceived)} taken</dd></div>
          <div><dt>Card</dt><dd>{usdText(r.sales.byMethod.CARD)}</dd></div>
          <div><dt>Bank transfer</dt><dd>{usdText(r.sales.byMethod.BANK_TRANSFER)}</dd></div>
          {r.sales.byMethod.GIFT_CARD ? <div><dt>Gift card</dt><dd>{usdText(r.sales.byMethod.GIFT_CARD)}</dd></div> : null}
          {r.sales.byMethod.STORE_CREDIT ? <div><dt>Store credit</dt><dd>{usdText(r.sales.byMethod.STORE_CREDIT)}</dd></div> : null}
          {r.sales.byMethod.ON_ACCOUNT ? <div><dt>On account (to be paid later)</dt><dd>{usdText(r.sales.byMethod.ON_ACCOUNT)}</dd></div> : null}
          {r.sales.byMethod.EXCHANGE ? <div><dt>Paid by exchange credit</dt><dd>{usdText(r.sales.byMethod.EXCHANGE)}</dd></div> : null}
          <div><dt>Refunds{r.sales.refundCount ? ` (${r.sales.refundCount})` : ''}</dt><dd>{r.sales.refunds ? `−${usdText(r.sales.refunds)}` : usdText(0)}</dd></div>
          {Object.entries(r.sales.refundsByMethod ?? {}).map(([m, v]) => <div key={m}><dt>Refunded · {MONEY_LABEL[m] ?? m}</dt><dd>{usdText(v as number)}</dd></div>)}
          <div><dt>Net sales</dt><dd>{usdText(r.sales.net ?? r.sales.total)}</dd></div>
          {Object.entries(r.accountPayments?.byMethod ?? {}).filter(([, v]) => v).map(([m, v]) => <div key={`acct-${m}`}><dt>Account payment · {MONEY_LABEL[m] ?? m}</dt><dd>{usdText(v as number)}</dd></div>)}
        </dl>
        <h3>Cash in and out</h3>
        {r.movements.list.length ? <ul className={s.moveList}>{r.movements.list.map((m: any) => <li key={m.id}><span>{m.label}: {m.reason}{m.approvedBy ? ` (approved by ${m.approvedBy})` : ''}</span><strong>{m.currency === 'USD' ? signed(m.amount, usdText) : signed(m.amount, lbpText)}</strong></li>)}</ul> : <p className={s.doneDetail}>None.</p>}
        <h3>Drawer</h3>
        <table className={s.drawerTable}>
          <thead><tr><th scope="col"><span className={s.srOnly}>Item</span></th><th scope="col">Dollars</th><th scope="col">Pounds</th></tr></thead>
          <tbody>
            <tr><th scope="row">Opening float</th><td>{usdText(r.opening.usd)}</td><td>{lbpText(r.opening.lbp)}</td></tr>
            <tr><th scope="row">Cash sales (less change)</th><td>{signed(r.sales.cashUsdNet, usdText)}</td><td>{signed(r.sales.cashLbpNet, lbpText)}</td></tr>
            {r.sales.refundCash?.usd || r.sales.refundCash?.lbp ? <tr><th scope="row">Cash refunds</th><td>{signed(-r.sales.refundCash.usd, usdText)}</td><td>{signed(-r.sales.refundCash.lbp, lbpText)}</td></tr> : null}
            {r.accountPayments?.cash?.usd || r.accountPayments?.cash?.lbp ? <tr><th scope="row">Account payments (cash)</th><td>{signed(r.accountPayments.cash.usd, usdText)}</td><td>{signed(r.accountPayments.cash.lbp, lbpText)}</td></tr> : null}
            <tr><th scope="row">Cash in / out</th><td>{signed(r.movements.usd, usdText)}</td><td>{signed(r.movements.lbp, lbpText)}</td></tr>
            <tr><th scope="row">Expected</th><td>{usdText(r.expected.usd)}</td><td>{lbpText(r.expected.lbp)}</td></tr>
            {r.counted ? <tr><th scope="row">Counted</th><td>{usdText(r.counted.usd)}</td><td>{lbpText(r.counted.lbp)}</td></tr> : null}
            {r.difference ? <tr className={s.diffRow}><th scope="row">Difference</th><td className={diffClass(r.difference.usd)}>{signed(r.difference.usd, usdText)}</td><td className={diffClass(r.difference.lbp)}>{signed(r.difference.lbp, lbpText)}</td></tr> : null}
          </tbody>
        </table>
        {r.difference ? <p className={`${s.diffSummary} ${diffClass(r.difference.cents)}`}>{r.difference.cents === 0 ? 'The drawer matches.' : `${r.difference.cents > 0 ? 'Over' : 'Short'} by ${usdText(Math.abs(r.difference.cents))} in all${r.difference.rate ? ` (pounds at ${r.difference.rate.toLocaleString('en-US')} LBP/$)` : ''}.`}{r.shift.approvedBy ? ` Approved by ${r.shift.approvedBy}.` : ''}</p> : null}
        {r.shift.note ? <p className={s.doneDetail}>Note: {r.shift.note}</p> : null}
      </div>
      <div className={s.confirmRow}>
        <button type="button" className={s.secondary} onClick={() => window.print()}><Printer size={16} aria-hidden="true"/> Print</button>
        <button type="button" className={s.primarySmall} onClick={onDone}>Done</button>
      </div>
    </Modal>
  )
}

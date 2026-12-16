'use client'

import { useState, type FormEvent } from 'react'
import { Modal, lbpText, usdText } from '@/components/pos-register'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import s from './pos-till.module.css'

// "Take an account payment" at the POS (POST /api/pos/account-payment, docs/pos-on-account-2026-12.md): a customer who
// bought on account pays some or all of what they owe. Cash goes into this register's drawer and is counted at the end
// of the shift. Never more than they owe.
type Found = { id: string; name: string; phone: string; email: string; account?: { limit: number; balance: number; available: number; enabled: boolean } | null }
const METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER'] as const
const newRef = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
const lbpInput = (text: string) => { const digits = text.replace(/[^0-9]/g, '').slice(0, 12); return digits ? Number(digits).toLocaleString('en-US') : '' }

export default function AccountPayment({ terminalId, rate, cashierName, storeName, onClose }: { terminalId: string; rate: number | null; cashierName: string; storeName: string; onClose: () => void }) {
  const [q, setQ] = useState(''), [found, setFound] = useState<Found[] | null>(null), [who, setWho] = useState<Found | null>(null)
  const [method, setMethod] = useState<typeof METHODS[number]>('CASH'), [amount, setAmount] = useState(''), [lbp, setLbp] = useState('')
  const [ref] = useState(newRef), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [done, setDone] = useState<{ amount: number; method: string; lbp: number | null; at: string; owes: number } | null>(null)

  const find = async (e: FormEvent) => {
    e.preventDefault(); if (q.trim().length < 3) return
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/pos/customers?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'The customer could not be found.'); return }
      const list: Found[] = data.customers ?? []
      if (!list.length) { setError('No customer account has that phone number or email.'); return }
      if (list.length === 1) setWho(list[0]); else setFound(list)
    } catch { setError('No connection. Try again.') } finally { setBusy(false) }
  }
  const owes = who?.account?.balance ?? 0
  const pounds = Number(lbp.replace(/,/g, '') || 0)
  const cents = method === 'CASH_LBP' ? (rate ? Math.floor(pounds * 100 / rate) : 0) : Math.round(Number(amount || 0) * 100)
  const tooMuch = cents > owes
  const valid = !!who && owes > 0 && cents > 0 && !tooMuch && (method !== 'CASH_LBP' || !!rate)
  const take = async (e: FormEvent) => {
    e.preventDefault(); if (!valid || busy || !who) return
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/pos/account-payment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ customerId: who.id, method, amount: method === 'CASH_LBP' ? undefined : cents, lbp: method === 'CASH_LBP' ? pounds : undefined, rate, terminalId, clientRef: ref }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'The payment was not recorded. Try again.'); return }
      setDone({ ...data.payment, owes: data.account?.balance ?? 0 })
    } catch { setError('No answer from the server: the payment MAY have been recorded. Press Take payment again: it is never recorded twice.') } finally { setBusy(false) }
  }

  if (done && who) return (
    <Modal title="Account payment received" onClose={onClose} print>
      <div className={s.report} id="pos-account-receipt">
        <p className={s.doneDetail}><strong>{storeName}</strong> · {new Date(done.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
        <dl className={s.reportGrid}>
          <div><dt>Customer</dt><dd>{who.name}</dd></div>
          <div><dt>Received</dt><dd>{done.method === 'CASH_LBP' ? `${lbpText(done.lbp)} (${usdText(done.amount)})` : usdText(done.amount)}</dd></div>
          <div><dt>Paid by</dt><dd>{MONEY_LABEL[done.method] ?? done.method}</dd></div>
          <div><dt>Still owed</dt><dd>{usdText(done.owes)}</dd></div>
          <div><dt>Taken by</dt><dd>{cashierName}</dd></div>
        </dl>
      </div>
      <div className={s.confirmRow}>
        <button type="button" className={s.secondary} onClick={() => window.print()}>Print</button>
        <button type="button" className={s.charge} onClick={onClose}>Done</button>
      </div>
    </Modal>
  )

  return (
    <Modal title="Take an account payment" onClose={busy ? undefined : onClose}>
      {!who ? (
        <form className={s.form} onSubmit={find}>
          <label className={s.field}>Customer&apos;s phone or email<input value={q} onChange={e => setQ(e.target.value)} autoComplete="off" placeholder="Their whole phone number or email"/></label>
          {found ? <div className={s.options}>{found.map(c => <button key={c.id} type="button" className={s.option} onClick={() => { setWho(c); setFound(null) }}><span>{c.name}</span><span><small>{c.phone || c.email}</small><small>{c.account ? `owes ${usdText(c.account.balance)}` : 'no account'}</small></span></button>)}</div> : null}
          <p className={s.payError} role="alert">{error}</p>
          <button type="submit" className={s.charge} disabled={busy || q.trim().length < 3}>{busy ? 'Finding…' : 'Find the customer'}</button>
        </form>
      ) : (
        <form className={s.form} onSubmit={take}>
          <p className={s.doneDetail}><strong>{who.name}</strong>{who.phone ? ` · ${who.phone}` : ''} · {owes > 0 ? <>owes <strong>{usdText(owes)}</strong>{who.account?.limit ? ` of a ${usdText(who.account.limit)} limit` : ''}</> : 'owes nothing'}</p>
          {owes > 0 ? (<>
            <div className={s.segment} role="group" aria-label="Paid by">{METHODS.filter(m => m !== 'CASH_LBP' || rate).map(m => <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}>{MONEY_LABEL[m]}</button>)}</div>
            {method === 'CASH_LBP'
              ? <label className={s.field}>Pounds received<input inputMode="numeric" value={lbp} onChange={e => setLbp(lbpInput(e.target.value))} placeholder="0"/></label>
              : <label className={s.field}>Amount received ($)<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0.00"/></label>}
            <div className={s.confirmRow}>
              <button type="button" className={s.secondary} onClick={() => { setAmount((owes / 100).toFixed(2)); setMethod(method === 'CASH_LBP' ? 'CASH' : method) }}>All of it: {usdText(owes)}</button>
            </div>
            {method === 'CASH_LBP' && rate && pounds ? <p className={s.hint}>{lbpText(pounds)} at {rate.toLocaleString('en-US')} LBP/$ = {usdText(cents)}.</p> : null}
            {tooMuch ? <p className={s.fieldError} role="alert">That is more than the {usdText(owes)} owed.</p> : null}
            {method === 'CASH' || method === 'CASH_LBP' ? <p className={s.hint}>The cash goes into this register&apos;s drawer.</p> : null}
          </>) : null}
          <p className={s.payError} role="alert">{error}</p>
          <div className={s.confirmRow}>
            <button type="button" className={s.secondary} onClick={() => { setWho(null); setError('') }} disabled={busy}>Another customer</button>
            <button type="submit" className={s.charge} disabled={!valid || busy}>{busy ? 'Recording…' : `Take payment${cents > 0 ? ` · ${usdText(cents)}` : ''}`}</button>
          </div>
        </form>
      )}
    </Modal>
  )
}

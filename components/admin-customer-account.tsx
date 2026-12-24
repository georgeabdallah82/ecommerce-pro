'use client'

import { useEffect, useState } from 'react'
import { BookUser } from 'lucide-react'
import Link from '@/components/admin-link'
import { money } from '@/lib/config'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import { fetchRead } from '@/lib/retry-fetch'
import { runReauthed, useReauth } from './admin-reauth'
import s from './admin-customer-detail.module.css'
import ui from './admin-ui.module.css'

// Admin › Customers › a customer: paying later (GET/POST /api/admin/customers/[id]/account,
// docs/pos-on-account-2026-12.md). The limit (0 = off), what they owe and how old it is, the latest entries, and for
// staff who manage customers: change the limit, record a payment made outside the POS, or correct the balance.
const TYPE: Record<string, string> = { CHARGE: 'Sale on account', PAYMENT: 'Payment', REFUND: 'Return', ADJUSTMENT: 'Correction', WRITE_OFF: 'Written off' }
const newRef = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')

export default function CustomerAccountCard({ customerId, canManage }: { customerId: string; canManage: boolean }) {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState('')
  const [limit, setLimit] = useState(''), [note, setNote] = useState('')
  const [payAmount, setPayAmount] = useState(''), [payMethod, setPayMethod] = useState('BANK_TRANSFER'), [payNote, setPayNote] = useState(''), [payRef, setPayRef] = useState(newRef)
  const [fixAmount, setFixAmount] = useState(''), [fixReason, setFixReason] = useState('')
  const [open, setOpen] = useState<'' | 'limit' | 'pay' | 'fix'>('')

  const show = (d: any) => { setData(d); setLimit(d?.summary ? (d.summary.limit / 100).toFixed(2) : '') }
  useEffect(() => {
    let live = true
    fetchRead(`/api/admin/customers/${encodeURIComponent(customerId)}/account`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Unable to load the account'); return d })
      .then(d => { if (live) show(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Unable to load the account') })
    return () => { live = false }
  }, [customerId])

  const send = async (key: string, body: object, done: string) => {
    setBusy(key); setError(''); setMessage('')
    // A correction changes what the customer owes: the server asks for the password (or a 2-step code) again.
    const post = async () => {
      let res: Response
      try { res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}/account`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }
      catch { throw new Error('No connection. Try again.') }
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw Object.assign(new Error(d.error || 'Not saved.'), { code: d.code })
      return d
    }
    try {
      show(await runReauthed(askForConfirmation, post)); setMessage(done); setOpen(''); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Not saved.'); return false } finally { setBusy('') }
  }
  const sum = data?.summary, aging = data?.aging
  const owes = sum?.balance ?? 0
  const toCents = (v: string) => Math.round(Number(v) * 100)

  return (
    <section className={s.card} id="account" aria-labelledby="account-title">
      <div className={s.cardHead}>
        <div><h3 id="account-title">Pays later (account)</h3><p>Buy now at the shop, pay later. 0 limit = off.</p></div>
        <span className={s.cardHeadIcon}><BookUser size={18}/></span>
      </div>
      <div className={s.cardBody}>
        {error ? <p className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</p> : null}
        {message ? <p className={ui.alert} role="status">{message}</p> : null}
        {!data && !error ? <span className={ui.muted}>Loading…</span> : null}
        {data ? (<>
          <div className={s.balance}>{money(owes)}<span>{sum?.enabled ? `owed · limit ${money(sum.limit)} · ${money(sum.available)} left` : owes ? 'owed · paying later is off' : 'paying later is off'}</span></div>
          {owes > 0 && aging ? <p className={ui.muted} style={{ margin: 0, fontSize: 12.5 }}>Up to 30 days {money(aging.d30)} · 31–60 {money(aging.d60)} · 61–90 {money(aging.d90)} · over 90 {money(aging.over90)}</p> : null}
          {canManage ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} aria-expanded={open === 'limit'} onClick={() => setOpen(open === 'limit' ? '' : 'limit')}>{sum?.enabled ? 'Change limit' : 'Switch on'}</button>
            {owes > 0 ? <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} aria-expanded={open === 'pay'} onClick={() => setOpen(open === 'pay' ? '' : 'pay')}>Record a payment</button> : null}
            {data.count ? <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSmall}`} aria-expanded={open === 'fix'} onClick={() => setOpen(open === 'fix' ? '' : 'fix')}>Correct</button> : null}
          </div> : null}
          {open === 'limit' ? <form className={s.history} style={{ gap: 10 }} onSubmit={e => { e.preventDefault(); send('limit', { action: 'limit', limit: toCents(limit || '0'), note }, Number(limit) > 0 ? 'Limit saved.' : 'Paying later switched off.') }}>
            <label className={s.field}>Credit limit ($)<input className={ui.input} inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 500"/></label>
            <label className={s.field}>Note (optional)<input className={ui.input} value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="e.g. Builder, pays monthly"/></label>
            <p className={ui.fieldHelp} style={{ margin: 0 }}>The POS can sell to this customer on account up to the limit; above it, a manager approves with their PIN. 0 switches it off (what is owed stays).</p>
            <button type="submit" className={ui.btn} disabled={busy === 'limit'}>{busy === 'limit' ? 'Saving…' : 'Save limit'}</button>
          </form> : null}
          {open === 'pay' ? <form className={s.history} style={{ gap: 10 }} onSubmit={async e => { e.preventDefault(); if (await send('pay', { action: 'payment', amount: toCents(payAmount), method: payMethod, note: payNote, clientRef: payRef }, 'Payment recorded.')) { setPayAmount(''); setPayNote(''); setPayRef(newRef()) } }}>
            <div className={s.twoCol}>
              <label className={s.field}>Amount ($)<input className={ui.input} inputMode="decimal" value={payAmount} onChange={e => setPayAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={(owes / 100).toFixed(2)}/></label>
              <label className={s.field}>Paid by<select className={ui.input} value={payMethod} onChange={e => setPayMethod(e.target.value)}>{['BANK_TRANSFER', 'CARD', 'CASH'].map(m => <option key={m} value={m}>{MONEY_LABEL[m]}</option>)}</select></label>
            </div>
            <label className={s.field}>Reference or note<input className={ui.input} value={payNote} maxLength={300} onChange={e => setPayNote(e.target.value)} placeholder="e.g. Transfer ref 7781"/></label>
            <p className={ui.fieldHelp} style={{ margin: 0 }}>For money received outside the POS. Cash taken at the counter is recorded on the POS, so it counts in that register&apos;s drawer.</p>
            <button type="submit" className={ui.btn} disabled={busy === 'pay' || !(Number(payAmount) > 0)}>{busy === 'pay' ? 'Recording…' : 'Record payment'}</button>
          </form> : null}
          {open === 'fix' ? <form className={s.history} style={{ gap: 10 }} onSubmit={async e => { e.preventDefault(); if (await send('fix', { action: 'adjust', amount: toCents(fixAmount), reason: fixReason }, 'Correction saved.')) { setFixAmount(''); setFixReason('') } }}>
            <div className={s.twoCol}>
              <label className={s.field}>Correction ($)<input className={ui.input} inputMode="decimal" value={fixAmount} onChange={e => setFixAmount(e.target.value.replace(/[^0-9.-]/g, ''))} placeholder="-5 or +10"/></label>
              <label className={s.field}>Why<input className={ui.input} value={fixReason} maxLength={300} onChange={e => setFixReason(e.target.value)} placeholder="e.g. Rounding written off"/></label>
            </div>
            <p className={ui.fieldHelp} style={{ margin: 0 }}>Minus takes off what is owed; plus adds to it. Kept in the statement and the activity log.</p>
            <button type="submit" className={ui.btn} disabled={busy === 'fix' || !Number(fixAmount) || fixReason.trim().length < 3}>{busy === 'fix' ? 'Saving…' : 'Save correction'}</button>
          </form> : null}
          <div className={s.history}>
            {data.rows.slice(0, 8).map((r: any) => <div className={s.historyRow} key={r.id}>
              <span>{TYPE[r.type] ?? r.type}{r.orderNumber ? ` · #${r.orderNumber}` : ''}{r.method ? ` · ${MONEY_LABEL[r.method] ?? r.method}` : ''}<small>{new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}{r.note && !/^(Sale|Return on sale) #/.test(r.note) ? ` · ${r.note}` : ''}</small></span>
              <strong>{r.amount > 0 ? '+' : '−'}{money(Math.abs(r.amount))}</strong>
            </div>)}
            {!data.count ? <span className={ui.muted}>Nothing on the account yet.</span> : null}
          </div>
          {data.count ? <Link className={ui.textLink} href={`/admin/customers/${encodeURIComponent(customerId)}/statement`}>Full statement ({data.count})</Link> : null}
        </>) : null}
      </div>
    </section>
  )
}

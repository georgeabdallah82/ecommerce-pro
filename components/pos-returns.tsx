'use client'

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Award, BookUser, ArrowLeftRight, Banknote, Check, Coins, CreditCard, Gift, Landmark, PauseCircle, PiggyBank, Minus, Plus, Receipt as ReceiptIcon, Trash2, Undo2 } from 'lucide-react'
import { centsToLbp } from '@/lib/pos-math'
import { CONDITION_LABEL, MONEY_LABEL, REFUND_METHODS, RETURN_REASONS, unitsRefund, type RefundMethod, type ReturnCondition } from '@/lib/pos-returns-shared'
import { Modal, lbpText, usdText, type Approval } from '@/components/pos-register'
import s from './pos-till.module.css'

// Returns and exchanges at the POS (docs/pos-returns-2026-12.md). Find the sale (receipt number, or the customer's
// phone), choose what comes back and whether it can be sold again, then give the money back or use it as credit
// toward new items. The refund shown is worked out the same way the server records it.

type SaleLine = { orderItemId: string; name: string; sku: string; quantity: number; unitPrice: number; lineNet: number; returned: number }
type Sale = { id: string; number: string; createdAt: string; total: number; currency: string; paymentStatus: string; refundable: number; hasAccount: boolean; phone: string; paidBy: { method: string; label: string; amount: number }[]; lines: SaleLine[]; returns: { id: string; at: string; amount: number; reason: string; refund: any; items: { name: string; quantity: number; condition: string | null }[] }[] }
type Found = { number: string; createdAt: string; total: number; lines: number; paymentStatus: string }
export type ReturnLine = { orderItemId: string; quantity: number; condition: ReturnCondition }
export type ExchangeCredit = { orderNumber: string; items: ReturnLine[]; reason: string; note: string; value: number; summary: string; approval: Approval | null; hasAccount?: boolean }
type Post = (url: string, body: object) => Promise<{ res: Response; data: any }>
type WithApproval = (reason: string, send: (a?: Approval) => Promise<{ res: Response; data: any }>) => Promise<{ res: Response; data: any } | null>

const METHOD_ICON = { CASH: Banknote, CASH_LBP: Coins, CARD: CreditCard, BANK_TRANSFER: Landmark, GIFT_CARD: Gift, STORE_CREDIT: PiggyBank, ON_ACCOUNT: BookUser, COINS: Award } as const
const newRef = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
// Held returns (docs/pos-staff-voids-2026-12.md): a return started and put aside (the customer went to fetch the other
// item, a manager is busy). Kept in this browser, per cashier, for a day, at most 10: the sale number and what was
// chosen, never customer details. Nothing is refunded until it is finished; the sale is looked up again on resume.
type HeldReturn = { id: string; number: string; counts: Record<string, { quantity: number; condition: ReturnCondition }>; reason: string; other: string; method: RefundMethod; summary: string; value: number; savedAt: number }
const heldReturnsKey = (cashierId: string) => `pos.heldReturns.v1:${cashierId}`
const MAX_HELD_RETURNS = 10, HELD_RETURN_MS = 24 * 60 * 60 * 1000
const readHeld = (cashierId: string): HeldReturn[] => { try { const v = JSON.parse(localStorage.getItem(heldReturnsKey(cashierId)) || '[]'); return Array.isArray(v) ? v.filter((h: HeldReturn) => h && typeof h.number === 'string' && Date.now() - h.savedAt < HELD_RETURN_MS).slice(0, MAX_HELD_RETURNS) : [] } catch { return [] } }
const writeHeld = (cashierId: string, list: HeldReturn[]) => { try { if (list.length) localStorage.setItem(heldReturnsKey(cashierId), JSON.stringify(list)); else localStorage.removeItem(heldReturnsKey(cashierId)) } catch {} }
const when = (d: string) => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

export default function ReturnDialog({ cashierId, terminalId, rate, lbpStep, approvalCents, canApprove, hasExchange, post, withApproval, askApproval, onExchange, onShowReceipt, onClose, onDone }: {
  cashierId: string; terminalId: string; rate: number | null; lbpStep: number; approvalCents: number; canApprove: boolean; hasExchange: boolean
  post: Post; withApproval: WithApproval
  // Asks a manager's PIN for an exchange and checks it with the server before the credit goes into the cart.
  askApproval: (reason: string, check: (a: Approval) => Promise<string | null>) => void
  onExchange: (credit: ExchangeCredit) => void; onShowReceipt: (number: string) => void; onClose: () => void; onDone: () => void
}) {
  const [query, setQuery] = useState('')
  const [finding, setFinding] = useState(false)
  const [error, setError] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [sale, setSale] = useState<Sale | null>(null)
  const [counts, setCounts] = useState<Record<string, { quantity: number; condition: ReturnCondition }>>({})
  const [reason, setReason] = useState<string>(RETURN_REASONS[0])
  const [other, setOther] = useState('')
  const [method, setMethod] = useState<RefundMethod>('CASH')
  const [busy, setBusy] = useState(false)
  const [ref, setRef] = useState('')
  const [unsure, setUnsure] = useState(false)
  const [result, setResult] = useState<{ value: number; parts: { method: string; amount: number; lbp?: number }[] } | null>(null)
  const [held, setHeld] = useState<HeldReturn[]>([])
  const [resumed, setResumed] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => { setHeld(readHeld(cashierId)) }, [cashierId])
  const saveHeld = (list: HeldReturn[]) => { setHeld(list); writeHeld(cashierId, list) }

  const load = async (number: string): Promise<Sale | null> => {
    setFinding(true); setError(''); setNotice('')
    try {
      const res = await fetch(`/api/pos/returns?number=${encodeURIComponent(number)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'Could not find the sale.'); return null }
      setSale(data.sale); setFound(null); setCounts({}); setRef(newRef()); setUnsure(false); setResumed('')
      // A sale paid on account: what was not paid goes back on the account (docs/pos-on-account-2026-12.md).
      if (data.sale?.paidBy?.some((p: { method: string }) => p.method === 'ON_ACCOUNT')) setMethod('ON_ACCOUNT')
      return data.sale as Sale
    } catch { setError('No connection. Try again.'); return null } finally { setFinding(false) }
  }
  // Picks up a held return: the sale is looked up again (something may have been returned since), and what was chosen
  // is put back, never more than is left to return.
  const resume = async (h: HeldReturn) => {
    const fresh = await load(h.number)
    if (!fresh) return
    const next: typeof counts = {}
    for (const l of fresh.lines) {
      const c = h.counts[l.orderItemId]
      if (c) next[l.orderItemId] = { quantity: Math.max(0, Math.min(c.quantity, l.quantity - l.returned)), condition: c.condition }
    }
    setCounts(next); setReason(h.reason); setOther(h.other); setMethod(h.method); setResumed(h.id)
  }
  const dropHeld = (id: string) => saveHeld(held.filter(h => h.id !== id))
  const find = async (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim().replace(/^#/, '')
    if (!q) return
    // A phone number has 7 or more digits (with spaces or a +); a receipt number is shorter.
    const digits = q.replace(/\D/g, '')
    if (/^[+0-9 ()-]+$/.test(q) && digits.length >= 7) {
      setFinding(true); setError('')
      try {
        const res = await fetch(`/api/pos/returns?phone=${encodeURIComponent(q)}`, { cache: 'no-store' })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) { setError(data.error || 'Could not search.'); return }
        if (!data.sales.length) { setError('No POS sale in the last 6 months has that phone number.'); setFound(null); return }
        if (data.sales.length === 1) { await load(data.sales[0].number); return }
        setFound(data.sales)
      } catch { setError('No connection. Try again.') } finally { setFinding(false) }
      return
    }
    await load(q)
  }

  const chosen = useMemo(() => sale ? sale.lines.map(l => ({ line: l, ...(counts[l.orderItemId] ?? { quantity: 0, condition: 'SELLABLE' as ReturnCondition }) })).filter(x => x.quantity > 0) : [], [sale, counts])
  const value = useMemo(() => sale ? Math.min(sale.refundable, chosen.reduce((sum, x) => sum + unitsRefund(x.line.lineNet, x.line.quantity, x.line.returned, x.quantity), 0)) : 0, [sale, chosen])
  const reasonText = reason === 'Other' ? other.trim() : reason
  const items: ReturnLine[] = chosen.map(x => ({ orderItemId: x.line.orderItemId, quantity: x.quantity, condition: x.condition }))
  const needsManager = value > 0 && value >= approvalCents && !canApprove
  const ready = !!sale && value > 0 && reasonText.length >= 3 && !busy
  const setCount = (id: string, patch: Partial<{ quantity: number; condition: ReturnCondition }>) => setCounts(c => ({ ...c, [id]: { ...(c[id] ?? { quantity: 0, condition: 'SELLABLE' as ReturnCondition }), ...patch } }))
  const refundLbp = rate ? centsToLbp(value, rate, lbpStep) : 0
  const methods = REFUND_METHODS.filter(m => m !== 'CASH_LBP' || rate)
  const paidCard = sale?.paidBy.some(p => p.method === 'CARD'), paidTransfer = sale?.paidBy.some(p => p.method === 'BANK_TRANSFER'), paidGift = sale?.paidBy.some(p => p.method === 'GIFT_CARD'), paidAccount = sale?.paidBy.some(p => p.method === 'ON_ACCOUNT'), paidCoins = sale?.paidBy.some(p => p.method === 'COINS')
  const summary = chosen.map(x => `${x.quantity} × ${x.line.name}`).join(', ')

  const hold = () => {
    if (!sale || !chosen.length || busy || unsure) return
    const rest = held.filter(h => h.id !== resumed)
    if (rest.length >= MAX_HELD_RETURNS) { setError(`At most ${MAX_HELD_RETURNS} returns can be held. Finish or delete one first.`); return }
    saveHeld([{ id: resumed || newRef(), number: sale.number, counts, reason, other, method, summary, value, savedAt: Date.now() }, ...rest])
    setSale(null); setResumed(''); setCounts({}); setError(''); setQuery(''); setNotice(`Return on sale #${sale.number} held. Nothing was refunded.`)
  }

  const refund = async () => {
    if (!ready || !sale) return
    setBusy(true); setError('')
    const body = (a?: Approval) => ({ clientRef: ref, terminalId, orderNumber: sale.number, items, reason: reasonText, expectedValue: value, refundMethod: method, rate, approval: a })
    try {
      const out = await withApproval(`Return of ${usdText(value)} on sale #${sale.number}: ${summary}.`, a => post('/api/pos/returns', body(a)))
      if (!out) { setBusy(false); return }
      const { res, data } = out
      if (res.status === 401) { setError('You were signed out. Sign in again, then look the sale up again.'); return }
      if (data.code === 'REF_TAKEN') { setRef(newRef()); setError('This return needed a new reference. Nothing was refunded: press Refund again.'); return }
      if (data.code === 'RETURN_CHANGED' || data.code === 'RATE_CHANGED') { setError(data.error); await load(sale.number); return }
      if (!res.ok) { setError(data.error || 'The return was not recorded. Nothing was refunded in the system.'); return }
      setResult({ value: data.return.value, parts: data.refund?.parts ?? [] }); setUnsure(false)
      if (resumed) dropHeld(resumed)
    } catch {
      // The answer was lost: the same reference is kept, so pressing Refund again can never refund twice.
      setUnsure(true); setError('No answer from the server: the return MAY have gone through. Press Refund again: it will not be refunded twice.')
    } finally { setBusy(false) }
  }

  const exchange = () => {
    if (!ready || !sale) return
    const credit = (approval: Approval | null): ExchangeCredit => ({ orderNumber: sale.number, items, reason: reasonText, note: '', value, summary, approval, hasAccount: sale.hasAccount })
    if (!needsManager) { if (resumed) dropHeld(resumed); onExchange(credit(null)); return }
    askApproval(`Exchange of ${usdText(value)} from sale #${sale.number}: ${summary}.`, async a => {
      const { res, data } = await post('/api/pos/returns', { check: true, terminalId, orderNumber: sale.number, items, reason: reasonText, expectedValue: value, approval: a })
      if (!res.ok) return data.error || 'Not approved.'
      if (resumed) dropHeld(resumed); onExchange(credit(a)); return null
    })
  }

  if (result && sale) {
    return (
      <Modal title="Return recorded" onClose={onDone}>
        <div className={s.form}>
          {/* One line per way the money goes back: a sale paid partly with coins or on account gives those back there. */}
          {result.parts.map((p: any, n: number) => <p key={n} className={s.doneChange}>{p.method === 'CASH_LBP' ? <>Give the customer <strong>{lbpText(p.lbp)}</strong></> : p.method === 'CASH' ? <>Give the customer <strong>{usdText(p.amount)}</strong></> : p.method === 'CARD' ? <>Refund <strong>{usdText(p.amount)}</strong> to the card on the bank&apos;s machine</> : p.method === 'STORE_CREDIT' ? <><strong>{usdText(p.amount)}</strong> added to the customer&apos;s store credit</> : p.method === 'GIFT_CARD' ? <><strong>{usdText(p.amount)}</strong> put back on the gift card</> : p.method === 'ON_ACCOUNT' ? <><strong>{usdText(p.amount)}</strong> taken off what the customer owes</> : p.method === 'COINS' ? <><strong>{p.amount.toLocaleString('en-US')} coins</strong> given back to the customer</> : <>Send <strong>{usdText(p.amount)}</strong> back by bank transfer</>}</p>)}
          <p className={s.doneDetail}>Sale #{sale.number}: {summary}. {chosen.some(x => x.condition === 'DAMAGED') ? 'Damaged items were recorded and not put back on the shelf.' : 'The items are back in stock.'}</p>
          <div className={s.confirmRow}>
            <button type="button" className={s.secondary} onClick={() => onShowReceipt(sale.number)}><ReceiptIcon size={16} aria-hidden="true"/> Receipt</button>
            <button type="button" className={s.primarySmall} onClick={onDone}><Check size={16} aria-hidden="true"/> Done</button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={sale ? `Return · sale #${sale.number}` : 'Return or exchange'} onClose={busy ? undefined : onClose} wide>
      {!sale ? (
        <form className={s.form} onSubmit={find}>
          <label className={s.field}>Receipt number, or the customer&apos;s phone<input autoComplete="off" value={query} onChange={e => setQuery(e.target.value)} placeholder="e.g. 1042 or 70 123 456"/></label>
          {notice ? <p className={s.hint} role="status">{notice}</p> : null}
          <p className={s.payError} role="alert">{error}</p>
          <button type="submit" className={s.charge} disabled={!query.trim() || finding}>{finding ? 'Looking…' : 'Find the sale'}</button>
          {held.length ? (<>
            <h3 className={s.field} style={{ margin: '8px 0 0' }}>Held returns ({held.length})</h3>
            <div className={s.options} role="group" aria-label="Held returns">{held.map(h => <div key={h.id} className={s.heldRow}>
              <button type="button" className={s.option} onClick={() => resume(h)} disabled={finding}><span>#{h.number} · {h.summary || 'nothing chosen'}</span><span><strong>{usdText(h.value)}</strong><small className={s.stock}>held {when(new Date(h.savedAt).toISOString())}</small></span></button>
              <button type="button" className={s.remove} onClick={() => dropHeld(h.id)} aria-label={`Delete held return on sale #${h.number}`}><Trash2 size={16}/></button>
            </div>)}</div>
          </>) : null}
          {found ? (
            <div className={s.options} aria-label="Sales with this phone number">
              {found.map(f => <button key={f.number} type="button" className={s.option} onClick={() => load(f.number)}><span>#{f.number} · {when(f.createdAt)}</span><span><strong>{usdText(f.total)}</strong><small className={s.stock}>{f.lines} line{f.lines === 1 ? '' : 's'}{f.paymentStatus === 'REFUNDED' ? ' · refunded' : f.paymentStatus === 'PARTIALLY_REFUNDED' ? ' · partly refunded' : ''}</small></span></button>)}
            </div>
          ) : null}
        </form>
      ) : (
        <div className={s.form}>
          <p className={s.doneDetail}>{when(sale.createdAt)} · {usdText(sale.total)} paid by {sale.paidBy.map(p => p.label).join(' + ') || '—'}{sale.phone ? ` · ${sale.phone}` : ''}. Left to refund: {usdText(sale.refundable)}.</p>
          {sale.returns.length ? <ul className={s.moveList} aria-label="Earlier returns">{sale.returns.map(r => <li key={r.id}><span>Returned {when(r.at)}: {r.items.map(i => `${i.quantity} × ${i.name}${i.condition === 'DAMAGED' ? ' (damaged)' : ''}`).join(', ')}</span><strong>−{usdText(r.amount)}</strong></li>)}</ul> : null}
          <ul className={s.lines} aria-label="Items on the sale">
            {sale.lines.map(l => {
              const left = l.quantity - l.returned
              const c = counts[l.orderItemId] ?? { quantity: 0, condition: 'SELLABLE' as ReturnCondition }
              return (
                <li key={l.orderItemId} className={s.returnLine}>
                  <div className={s.lineText}><span className={s.lineName}>{l.name}</span><span className={s.linePrice}>{l.quantity} bought{l.returned ? ` · ${l.returned} returned` : ''} · {usdText(Math.round(l.lineNet / l.quantity))} each, after discount</span></div>
                  {left > 0 ? (<>
                    <div className={s.qty} role="group" aria-label={`${l.name}: how many come back`}>
                      <button type="button" onClick={() => setCount(l.orderItemId, { quantity: Math.max(0, c.quantity - 1) })} aria-label="One fewer" disabled={c.quantity <= 0}><Minus size={16}/></button>
                      <output aria-live="polite" className={s.qtyOut}>{c.quantity}</output>
                      <button type="button" onClick={() => setCount(l.orderItemId, { quantity: Math.min(left, c.quantity + 1) })} aria-label="One more" disabled={c.quantity >= left}><Plus size={16}/></button>
                    </div>
                    <label className={s.srOnly} htmlFor={`ret-cond-${l.orderItemId}`}>{l.name}: condition</label>
                    <select id={`ret-cond-${l.orderItemId}`} value={c.condition} onChange={e => setCount(l.orderItemId, { condition: e.target.value as ReturnCondition })} disabled={c.quantity === 0}>{(Object.keys(CONDITION_LABEL) as ReturnCondition[]).map(k => <option key={k} value={k}>{CONDITION_LABEL[k]}</option>)}</select>
                  </>) : <span className={s.stock}>All returned</span>}
                </li>
              )
            })}
          </ul>
          <div className={s.twoFields}>
            <label className={s.field}>Reason<select value={reason} onChange={e => setReason(e.target.value)}>{RETURN_REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
            {reason === 'Other' ? <label className={s.field}>Write the reason<input value={other} maxLength={300} onChange={e => setOther(e.target.value)} autoComplete="off"/></label> : null}
          </div>
          <dl className={s.payTotals}><div className={s.changeDue}><dt>Refund value</dt><dd>{usdText(value)}</dd></div></dl>
          {needsManager ? <p className={s.hint}>Worth {usdText(approvalCents)} or more: a manager approves it with their PIN.</p> : null}
          {value > 0 ? (<>
            <div className={s.methods} role="group" aria-label="Give the money back by">
              {methods.map(m => { const Icon = METHOD_ICON[m]; const off = (m === 'CARD' && !paidCard) || (m === 'BANK_TRANSFER' && !paidTransfer) || (m === 'GIFT_CARD' && !paidGift) || (m === 'STORE_CREDIT' && !sale?.hasAccount) || (m === 'ON_ACCOUNT' && !paidAccount) || (m === 'COINS' && !paidCoins); return <button key={m} type="button" className={s.method} aria-pressed={method === m} disabled={off} title={off ? (m === 'STORE_CREDIT' ? 'This sale has no customer account' : `This sale was not paid by ${MONEY_LABEL[m].toLowerCase()}`) : undefined} onClick={() => setMethod(m)}><Icon size={22} aria-hidden="true"/>{MONEY_LABEL[m]}</button> })}
            </div>
            {method === 'CASH_LBP' && rate ? <p className={s.hint}>{lbpText(refundLbp)} at {rate.toLocaleString('en-US')} LBP/$ (rounded down to {lbpText(lbpStep)}).</p> : null}
          </>) : null}
          <p className={s.payError} role="alert">{error}</p>
          <div className={s.confirmRow}>
            <button type="button" className={s.secondary} onClick={() => { setSale(null); setResumed(''); setError('') }} disabled={busy}>Another sale</button>
            <button type="button" className={s.secondary} onClick={hold} disabled={busy || unsure || !chosen.length} title={!chosen.length ? 'Choose what comes back first' : undefined}><PauseCircle size={16} aria-hidden="true"/> Hold</button>
            <button type="button" className={s.secondary} onClick={exchange} disabled={!ready || unsure || hasExchange} title={hasExchange ? 'The cart already has an exchange' : undefined}><ArrowLeftRight size={16} aria-hidden="true"/> Exchange for new items</button>
          </div>
          <button type="button" className={s.charge} onClick={refund} disabled={!ready}><Undo2 size={18} aria-hidden="true"/> {busy ? 'Recording…' : `Refund ${method === 'CASH_LBP' && rate ? lbpText(refundLbp) : usdText(value)} · ${MONEY_LABEL[method]}`}</button>
        </div>
      )}
    </Modal>
  )
}

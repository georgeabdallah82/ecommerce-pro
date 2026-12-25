'use client'

import { useEffect, useState } from 'react'

type Checkout = { type: 'mpgs'; merchantId: string; sessionId: string; scriptUrl: string }
declare global { interface Window { Checkout?: { configure: (options: unknown) => void; showPaymentPage: () => void } } }

export type BalancePayText = {
  payCard: string; starting: string; opening: string; cardNote: string; startFailed: string; pageFailed: string
  transferToggle: string; file: string; fileHint: string; amount: string; amountHint: string; note: string; noteHint: string
  send: string; sending: string; sent: string; sendFailed: string
}

// "Pay your balance" on the account's invoices page (app/account/invoices, docs/balance-payment-2026-12.md): the card
// gateway's secure page for the whole balance, and/or a transfer receipt. Texts come translated from the page.
export default function AccountBalancePay({ card, transfer, txt }: { card: boolean; transfer: boolean; txt: BalancePayText }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checkout, setCheckout] = useState<Checkout | null>(null)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [sent, setSent] = useState(false)

  useEffect(() => {
    if (!checkout) return
    const launch = () => {
      if (!window.Checkout) return
      window.Checkout.configure({ merchant: checkout.merchantId, session: { id: checkout.sessionId } })
      window.Checkout.showPaymentPage()
    }
    if (window.Checkout) { launch(); return }
    const script = document.createElement('script')
    script.src = checkout.scriptUrl
    script.async = true
    script.onload = launch
    script.onerror = () => { setError(txt.pageFailed); setCheckout(null); setBusy(false) }
    document.body.appendChild(script)
    return () => { script.onload = null }
  }, [checkout, txt.pageFailed])

  async function pay() {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/account/balance/pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || txt.startFailed)
      if (d.checkout?.type !== 'mpgs') throw new Error(txt.startFailed)
      setCheckout(d.checkout as Checkout)
    } catch (e) { setError(e instanceof Error ? e.message : txt.startFailed); setBusy(false) }
  }

  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setSending(true); setSendError('')
    try {
      const r = await fetch('/api/account/balance/proof', { method: 'POST', body: new FormData(e.currentTarget) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || txt.sendFailed)
      setSent(true)
    } catch (err) { setSendError(err instanceof Error ? err.message : txt.sendFailed) } finally { setSending(false) }
  }

  return <div style={{ display: 'grid', gap: 14 }}>
    {card && (checkout && !error
      ? <div className="alert" role="status">{txt.opening}</div>
      : <div style={{ display: 'grid', gap: 8 }}>
        {error && <div className="alert danger" role="alert">{error}</div>}
        <button type="button" className="btn" onClick={() => void pay()} disabled={busy} aria-busy={busy}>{busy ? txt.starting : txt.payCard}</button>
        <p className="muted small" style={{ margin: 0 }}>{txt.cardNote}</p>
      </div>)}
    {transfer && (sent
      ? <div className="alert" role="status">{txt.sent}</div>
      : <details open={!card}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, minHeight: 44, display: 'flex', alignItems: 'center' }}>{txt.transferToggle}</summary>
        <form onSubmit={send} style={{ display: 'grid', gap: 12, marginTop: 8 }}>
          {sendError && <div className="alert danger" role="alert">{sendError}</div>}
          <label style={{ display: 'grid', gap: 6 }}><span className="fieldLabel" style={{ margin: 0 }}>{txt.file} <span className="muted" style={{ fontWeight: 400 }}>{txt.fileHint}</span></span>
            <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required />
          </label>
          <label style={{ display: 'grid', gap: 6 }}><span className="fieldLabel" style={{ margin: 0 }}>{txt.amount} <span className="muted" style={{ fontWeight: 400 }}>{txt.amountHint}</span></span>
            <input className="input" type="text" name="amount" inputMode="decimal" placeholder="0.00" maxLength={12} dir="ltr" />
          </label>
          <label style={{ display: 'grid', gap: 6 }}><span className="fieldLabel" style={{ margin: 0 }}>{txt.note} <span className="muted" style={{ fontWeight: 400 }}>{txt.noteHint}</span></span>
            <input className="input" type="text" name="note" maxLength={300} />
          </label>
          <button type="submit" className={card ? 'btn secondary' : 'btn'} disabled={sending} aria-busy={sending}>{sending ? txt.sending : txt.send}</button>
        </form>
      </details>)}
  </div>
}

'use client'

import { useEffect, useState } from 'react'

type Checkout = { type: 'mpgs'; merchantId: string; sessionId: string; scriptUrl: string }
declare global { interface Window { Checkout?: { configure: (options: unknown) => void; showPaymentPage: () => void } } }

// "Pay by card" for an invoice sent by its private link (app/bill/[id]/[token]/pay, docs/invoice-online-payment-2026-12.md):
// starts an attempt for what is open on the invoice and opens the card gateway's secure page.
export default function BillPayClient({ id, token, label, buttonClassName }: { id: string; token: string; label: string; buttonClassName: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checkout, setCheckout] = useState<Checkout | null>(null)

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
    script.onerror = () => { setError('The secure payment page could not load. Please try again.'); setCheckout(null); setBusy(false) }
    document.body.appendChild(script)
    return () => { script.onload = null }
  }, [checkout])

  async function pay() {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/payments/invoice-pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, token }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Unable to start the payment right now. Please try again.')
      if (d.checkout?.type !== 'mpgs') throw new Error('Unable to start the payment right now. Please try again.')
      setCheckout(d.checkout as Checkout)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to start the payment right now. Please try again.'); setBusy(false) }
  }

  if (checkout && !error) return <div className="alert" role="status">Opening the secure payment page…</div>
  return <div style={{ display: 'grid', gap: 12 }}>
    {error && <div className="alert danger" role="alert">{error}</div>}
    <button type="button" className={buttonClassName} onClick={() => void pay()} disabled={busy} aria-busy={busy}>{busy ? 'Starting payment…' : label}</button>
  </div>
}

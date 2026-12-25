'use client'

import { useState } from 'react'

// "Paid by transfer? Send the receipt" on an invoice's pay page (docs/invoice-transfer-proof-2026-12.md): a screenshot
// of the transfer and, if they like, the amount sent and a note. Staff check it and confirm the payment.
export default function BillTransferClient({ id, token, due, buttonClassName }: { id: string; token: string; due: string; buttonClassName: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const form = new FormData(e.currentTarget)
      form.set('id', id); form.set('token', token)
      const r = await fetch('/api/payments/invoice-proof', { method: 'POST', body: form })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'We could not save your receipt right now. Please try again.')
      setDone(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'We could not save your receipt right now. Please try again.') } finally { setBusy(false) }
  }
  if (done) return <div className="alert" role="status">Thank you! We have your receipt and will confirm the payment soon.</div>
  return (
    <form onSubmit={send} style={{ display: 'grid', gap: 12 }}>
      {error && <div className="alert danger" role="alert">{error}</div>}
      <label style={{ display: 'grid', gap: 6 }}>Screenshot of the transfer <span style={{ fontSize: 13, opacity: 0.75 }}>(JPG, PNG or WebP, up to 5 MB)</span>
        <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required />
      </label>
      <label style={{ display: 'grid', gap: 6 }}>Amount you sent <span style={{ fontSize: 13, opacity: 0.75 }}>(optional, due: {due})</span>
        <input type="text" name="amount" inputMode="decimal" placeholder="0.00" maxLength={12} style={{ minHeight: 44 }} />
      </label>
      <label style={{ display: 'grid', gap: 6 }}>Note <span style={{ fontSize: 13, opacity: 0.75 }}>(optional, like the transfer reference)</span>
        <input type="text" name="note" maxLength={300} style={{ minHeight: 44 }} />
      </label>
      <button type="submit" className={buttonClassName} disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Send the receipt'}</button>
    </form>
  )
}

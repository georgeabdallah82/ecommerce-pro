'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Link2, Mail, MessageCircle, Printer } from 'lucide-react'
import Receipt from '@/components/pos-receipt'
import { Modal } from '@/components/pos-register'
import { internationalPhone } from '@/lib/phone'
import type { ReceiptData, ReceiptPaper } from '@/lib/pos-receipt-shared'
import s from './pos-till.module.css'

// The till's receipt panel (docs/pos-receipts-2026-12.md): after a sale, or found by its number. Print (every print
// after the first is marked COPY), email it, send it on WhatsApp from the shop's own WhatsApp, or copy the customer's
// link. Nothing here changes the sale.
export default function ReceiptDialog({ number, email: initialEmail = '', phone: initialPhone = '', onClose }: { number: string; email?: string; phone?: string; onClose: () => void }) {
  const [receipt, setReceipt] = useState<ReceiptData | null>(null)
  const [text, setText] = useState('')
  const [prints, setPrints] = useState(0)
  const [paper, setPaper] = useState<ReceiptPaper>('80')
  const [copy, setCopy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState('')
  const [email, setEmail] = useState(initialEmail)
  const [phone, setPhone] = useState(initialPhone)

  useEffect(() => {
    let live = true
    fetch(`/api/pos/receipt?number=${encodeURIComponent(number)}`, { cache: 'no-store' })
      .then(async res => ({ res, data: await res.json().catch(() => ({})) }))
      .then(({ res, data }) => {
        if (!live) return
        if (!res.ok) { setError(data.error || 'Could not load the receipt.'); return }
        setReceipt(data.receipt); setText(data.text); setPrints(data.prints); setPaper(data.receipt.paper); setCopy(data.prints > 0)
      })
      .catch(() => { if (live) setError('No connection. Try again.') })
    return () => { live = false }
  }, [number])

  const print = async () => {
    if (!receipt || busy) return
    setBusy('print'); setError('')
    try {
      const res = await fetch('/api/pos/receipt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'printed', number: receipt.number, paper }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'Could not print.'); return }
      setCopy(data.copy); setPrints(data.prints)
      // Let the COPY mark render before the print dialog takes the page.
      setTimeout(() => window.print(), 50)
    } catch { setError('No connection: the receipt was not printed.') } finally { setBusy('') }
  }
  const sendEmail = async (e: FormEvent) => {
    e.preventDefault()
    if (!receipt || busy) return
    setBusy('email'); setError(''); setInfo('')
    try {
      const res = await fetch('/api/pos/receipt/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ number: receipt.number, email }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'The receipt was not emailed.'); return }
      setInfo(`Receipt emailed to ${email}.`)
    } catch { setError('No connection: the receipt was not emailed.') } finally { setBusy('') }
  }
  const whatsappTo = internationalPhone(phone)
  const whatsappHref = whatsappTo ? `https://wa.me/${whatsappTo}?text=${encodeURIComponent(text)}` : ''
  const copyLink = async () => {
    if (!receipt) return
    try { await navigator.clipboard.writeText(receipt.link); setInfo('The receipt link is copied.') } catch { setInfo(receipt.link) }
  }

  return (
    <Modal title={receipt ? `Receipt #${receipt.number}` : 'Receipt'} onClose={onClose} wide>
      {!receipt ? <p className={error ? s.payError : s.doneDetail} role={error ? 'alert' : 'status'}>{error || 'Loading the receipt…'}</p> : (
        <div className={s.receiptPanel}>
          <div className={s.receiptPreview}><Receipt data={receipt} paper={paper} copy={copy} printable/></div>
          <div className={s.form}>
            <div className={s.segment} role="group" aria-label="Paper">
              {(['80', '58', 'A4'] as ReceiptPaper[]).map(p => <button key={p} type="button" aria-pressed={paper === p} onClick={() => setPaper(p)}>{p === 'A4' ? 'A4' : `${p} mm`}</button>)}
            </div>
            <button type="button" className={s.charge} onClick={print} disabled={!!busy}><Printer size={18} aria-hidden="true"/> {prints > 0 ? 'Reprint (marked COPY)' : 'Print receipt'}</button>
            <p className={s.hint}>{prints === 0 ? 'Not printed yet.' : `Printed ${prints} time${prints > 1 ? 's' : ''}. A reprint never makes a new sale.`}</p>
            <form className={s.inlineForm} onSubmit={sendEmail}>
              <label className={s.field}>Email the receipt<input type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} placeholder="customer@example.com"/></label>
              <button type="submit" className={s.secondary} disabled={!email || !!busy}><Mail size={16} aria-hidden="true"/> {busy === 'email' ? 'Sending…' : 'Send'}</button>
            </form>
            <div className={s.inlineForm}>
              <label className={s.field}>WhatsApp number<input type="tel" autoComplete="off" value={phone} onChange={e => setPhone(e.target.value)} placeholder="70 123 456"/></label>
              <a className={`${s.secondary} ${whatsappHref ? '' : s.disabledLink}`} href={whatsappHref || undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!whatsappHref}><MessageCircle size={16} aria-hidden="true"/> WhatsApp</a>
            </div>
            <button type="button" className={s.textButton} onClick={copyLink}><Link2 size={14} aria-hidden="true"/> Copy the customer&apos;s link (view, print or save as PDF)</button>
            <p className={s.payError} role="alert">{error}</p>
            <p className={s.hint} role="status">{info}</p>
          </div>
        </div>
      )}
    </Modal>
  )
}

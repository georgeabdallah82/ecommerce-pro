'use client'

import { useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Link2, Mail, MessageCircle, Printer } from 'lucide-react'
import { fetchRead } from '@/lib/retry-fetch'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// A customer invoice as the customer gets it (docs/customer-invoices-print-2026-12.md): the A4 page in a frame, with
// Print (or Save as PDF from the print dialog), Email to the customer, WhatsApp, and the customer's private link
// (docs/customer-invoices-print-2026-12.md).

type Data = { doc: { id: string; number: string; voided: boolean; customer: { id: string; name: string; email: string | null } }; html: string; link: string; whatsapp: string | null; canManage: boolean }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}

export default function AdminInvoiceDocument({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const path = `/api/admin/receivables/invoice/${encodeURIComponent(id)}`
  useEffect(() => {
    let live = true
    api(path).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the invoice…</p></div>
  const email = async () => {
    setSending(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'email' }) }); setNotice(r.sent ? `Emailed to ${r.to}.` : 'Not sent: email is not set up for the shop yet.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not send.') } finally { setSending(false) }
  }
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(data.link); setNotice('Link copied. Anyone with it can view this invoice.') } catch { setNotice(`Copy this link: ${data.link}`) }
  }
  return (
    <div className={s.page}>
      <Link className={`${ui.textLink} ${s.noPrint}`} href={`/admin/receivables/${encodeURIComponent(data.doc.customer.id)}`}><ArrowLeft size={14} aria-hidden="true" /> {data.doc.customer.name}</Link>
      <div className={s.head}>
        <div><span className={`${ui.muted} ${ui.tiny}`}>INVOICE</span><h1 className={ui.heading}>{data.doc.number}</h1></div>
        <div className={s.actions}>
          <button className={ui.btn} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} aria-hidden="true" /> Print or save as PDF</button>
          {data.canManage && !data.doc.voided && data.doc.customer.email && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void email()} disabled={sending}><Mail size={15} aria-hidden="true" /> {sending ? 'Sending…' : 'Email to customer'}</button>}
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void copyLink()}><Link2 size={15} aria-hidden="true" /> Copy customer link</button>
          {data.whatsapp && <a className={`${ui.btn} ${ui.btnSecondary}`} href={data.whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} aria-hidden="true" /> WhatsApp</a>}
        </div>
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {data.whatsapp && <p className={`${ui.muted} ${s.note}`}>The WhatsApp message carries the totals and the customer's private link to this invoice.</p>}
      <iframe ref={frame} className={s.invoiceFrame} title={`Invoice ${data.doc.number}`} srcDoc={data.html} sandbox="allow-same-origin allow-modals" />
    </div>
  )
}

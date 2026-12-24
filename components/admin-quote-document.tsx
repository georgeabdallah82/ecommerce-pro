'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, FileCheck2, Link2, Mail, MessageCircle, Printer } from 'lucide-react'
import { api } from './admin-receivables'
import { useConfirm } from './admin-confirm'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// One quote (docs/customer-quotes-2026-12.md): the A4 page in a frame, with Print, the customer's link (copy, WhatsApp,
// email), Turn into invoice and Cancel.
type Data = { doc: { id: string; number: string; state: 'open' | 'expired' | 'accepted' | 'declined' | 'cancelled'; total: number; currency: string; declineReason: string | null; respondedAt: string | null; invoice: { id: string; number: string } | null; customer: { id: string; name: string; email: string | null } }; html: string; link: string; whatsapp: string | null; canManage: boolean }
const STATE: Record<Data['doc']['state'], string> = { open: 'Open: waiting for the customer.', expired: 'Expired: the customer can no longer accept it. You can still turn it into an invoice.', accepted: 'Accepted.', declined: 'Declined by the customer.', cancelled: 'Cancelled.' }

export default function AdminQuoteDocument({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelError, setCancelError] = useState('')
  const confirm = useConfirm()
  const frame = useRef<HTMLIFrameElement>(null)
  const path = `/api/admin/receivables/quotes/${encodeURIComponent(id)}`
  const load = useCallback(() => api(path).then((d: Data) => setData(d)), [path])
  useEffect(() => {
    let live = true
    api(path).then((d: Data) => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the quote…</p></div>
  const d = data.doc
  const answerable = d.state === 'open' || d.state === 'expired'
  const email = async () => {
    setBusy(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'email' }) }); setNotice(r.sent ? `Emailed to ${r.to}.` : 'Not sent: email is not set up for the shop yet.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(data.link); setNotice('Link copied. The customer can view and accept the quote from it.') } catch { setNotice(`Copy this link: ${data.link}`) }
  }
  const toInvoice = async () => {
    if (!(await confirm({ title: `Turn ${d.number} into an invoice?`, message: 'The customer will owe it from today, due by their payment terms.', confirmLabel: 'Make the invoice', tone: 'default' }))) return
    setBusy(true); setNotice('')
    try { const r = await api('/api/admin/receivables/quotes', { method: 'POST', body: JSON.stringify({ action: 'invoice', id: d.id }) }); await load(); setNotice(`Invoice ${r.invoice.number} made from this quote.`) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not make the invoice.') } finally { setBusy(false) }
  }
  const cancel = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setCancelError('')
    try { await api('/api/admin/receivables/quotes', { method: 'POST', body: JSON.stringify({ action: 'cancel', id: d.id, reason }) }); setCancelling(false); await load(); setNotice('Quote cancelled. Its link now shows it as cancelled.') } catch (err) { setCancelError(err instanceof Error ? err.message : 'Could not cancel.') } finally { setBusy(false) }
  }
  return (
    <div className={s.page}>
      <Link className={`${ui.textLink} ${s.noPrint}`} href="/admin/receivables/quotes"><ArrowLeft size={14} aria-hidden="true" /> Quotes</Link>
      <div className={s.head}>
        <div><span className={`${ui.muted} ${ui.tiny}`}>QUOTE</span><h1 className={ui.heading}>{d.number}</h1><p className={ui.muted}>For <Link className={ui.textLink} href={`/admin/receivables/${encodeURIComponent(d.customer.id)}`}>{d.customer.name}</Link>. {STATE[d.state]}{d.declineReason ? ` Reason: ${d.declineReason}` : ''}{d.invoice && <> Invoice <Link className={ui.textLink} href={`/admin/receivables/invoice/${encodeURIComponent(d.invoice.id)}`}>{d.invoice.number}</Link>.</>}</p></div>
        <div className={s.actions}>
          <button className={ui.btn} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} aria-hidden="true" /> Print or save as PDF</button>
          {d.state === 'open' && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void copy()}><Link2 size={15} aria-hidden="true" /> Copy customer link</button>}
          {data.canManage && d.state === 'open' && d.customer.email && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void email()} disabled={busy}><Mail size={15} aria-hidden="true" /> Email to customer</button>}
          {data.whatsapp && <a className={`${ui.btn} ${ui.btnSecondary}`} href={data.whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} aria-hidden="true" /> WhatsApp</a>}
          {data.canManage && answerable && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void toInvoice()} disabled={busy}><FileCheck2 size={15} aria-hidden="true" /> Turn into invoice</button>}
          {data.canManage && answerable && <button className={ui.textButtonDanger} onClick={() => { setReason(''); setCancelError(''); setCancelling(true) }} disabled={busy}>Cancel quote</button>}
        </div>
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      <iframe ref={frame} className={s.invoiceFrame} title={`Quote ${d.number}`} srcDoc={data.html} sandbox="allow-same-origin allow-modals" />
      {cancelling && <AdminFormDialog open eyebrow="CANCEL QUOTE" title={`Cancel ${d.number}?`} description="The customer can no longer accept it. It stays on record." busy={busy} onClose={() => setCancelling(false)}>
        <form onSubmit={cancel} className={s.form}>
          <label className={ui.fieldLabel}>Why<textarea className={ui.textarea} value={reason} maxLength={300} onChange={e => setReason(e.target.value)} required /></label>
          <DialogError error={cancelError} />
          <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setCancelling(false)} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDanger}`} disabled={busy}>Cancel quote</button></div>
        </form>
      </AdminFormDialog>}
    </div>
  )
}

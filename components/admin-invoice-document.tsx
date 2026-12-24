'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Link2, Mail, MessageCircle, Printer } from 'lucide-react'
import { fetchRead } from '@/lib/retry-fetch'
import { useConfirm } from './admin-confirm'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// A customer invoice as the customer gets it (docs/customer-invoices-print-2026-12.md): the A4 page in a frame, with
// Print (or Save as PDF from the print dialog), Email to the customer, WhatsApp, the customer's private link and its
// controls, and the card payments made from it (docs/customer-invoices-print-2026-12.md,
// docs/invoice-online-payment-2026-12.md).

type Payment = { id: string; ref: string; amount: number; currency: string; status: 'pending' | 'paid' | 'failed' | 'review'; reviewReason: string | null; at: string; paidAt: string | null }
type Data = { doc: { id: string; number: string; voided: boolean; customer: { id: string; name: string; email: string | null }; link: { version: number; offAt: string | null; expiresOn: string | null } }; html: string; link: string; linkState: 'on' | 'off' | 'expired'; payments: Payment[]; whatsapp: string | null; canManage: boolean }
const STATUS: Record<Payment['status'], string> = { pending: 'Waiting for the bank', paid: 'Paid', failed: 'Not paid', review: 'Needs checking' }
const fmt = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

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
  const [busy, setBusy] = useState(false)
  const [lastDay, setLastDay] = useState('')
  const confirm = useConfirm()
  const frame = useRef<HTMLIFrameElement>(null)
  const path = `/api/admin/receivables/invoice/${encodeURIComponent(id)}`
  const load = useCallback(() => api(path).then((d: Data) => { setData(d); setLastDay(d.doc.link.expiresOn ?? '') }), [path])
  useEffect(() => {
    let live = true
    api(path).then((d: Data) => { if (live) { setData(d); setLastDay(d.doc.link.expiresOn ?? '') } }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the invoice…</p></div>
  const email = async () => {
    setSending(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'email' }) }); setNotice(r.sent ? `Emailed to ${r.to}.` : 'Not sent: email is not set up for the shop yet.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not send.') } finally { setSending(false) }
  }
  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setNotice('')
    try { await api(path, { method: 'POST', body: JSON.stringify(body) }); await load(); setNotice(done) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const newLink = async () => {
    if (!(await confirm({ title: 'Make a new link?', message: 'The link you sent before stops working at once. Send the customer the new one.', confirmLabel: 'Make a new link' }))) return
    await act({ action: 'new-link' }, 'New link made. The old one no longer opens.')
  }
  const turnOff = async () => {
    if (!(await confirm({ title: 'Turn off the customer link?', message: 'Anyone who opens it will see that it is no longer active. You can turn it back on.', confirmLabel: 'Turn off' }))) return
    await act({ action: 'link', on: false, expiresOn: lastDay || null }, 'The customer link is off.')
  }
  const check = async (p: Payment) => {
    setBusy(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'check-payment', paymentId: p.id }) }); await load(); setNotice(`The bank says: ${STATUS[(r.status as Payment['status']) ?? p.status] ?? 'no answer yet'}.`) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not check.') } finally { setBusy(false) }
  }
  const linkOn = data.linkState === 'on'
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
          {linkOn && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void copyLink()}><Link2 size={15} aria-hidden="true" /> Copy customer link</button>}
          {data.whatsapp && <a className={`${ui.btn} ${ui.btnSecondary}`} href={data.whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} aria-hidden="true" /> WhatsApp</a>}
        </div>
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {data.whatsapp && <p className={`${ui.muted} ${s.note}`}>The WhatsApp message carries the totals and, while it is on, the customer's private link to this invoice.</p>}
      <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="link-title">
        <h2 id="link-title" className={s.sectionTitle}>Customer link</h2>
        <div className={s.form}>
          <p className={ui.muted}>{data.linkState === 'on' ? `On${data.doc.link.expiresOn ? `, until the end of ${data.doc.link.expiresOn}` : ''}. The customer can view this invoice${data.doc.voided ? '' : ' and pay it by card'} from the link.` : data.linkState === 'off' ? 'Off. The link shows "no longer active".' : `Ended on ${data.doc.link.expiresOn}. The link shows "no longer active".`}</p>
          {data.canManage && <div className={s.linkRow}>
            <label className={ui.fieldLabel}>Last day (optional)
              <input className={ui.input} type="date" value={lastDay} onChange={e => setLastDay(e.target.value)} />
            </label>
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => void act({ action: 'link', on: true, expiresOn: lastDay || null }, lastDay ? `The link works until the end of ${lastDay}.` : 'The link is on, with no last day.')}>{linkOn ? 'Save last day' : 'Turn on'}</button>
            {linkOn && <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => void turnOff()}>Turn off</button>}
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => void newLink()}>New link</button>
          </div>}
        </div>
      </section>
      {data.payments.length > 0 && <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="pay-title">
        <h2 id="pay-title" className={s.sectionTitle}>Card payments from the link</h2>
        <div tabIndex={0} role="region" aria-labelledby="pay-title">
          <table className={ui.table}>
            <thead><tr><th>Started</th><th>Reference</th><th className={s.num}>Amount</th><th>Status</th><th><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{data.payments.map(p => <tr key={p.id}>
              <td>{when(p.at)}</td><td>{p.ref}</td><td className={s.num}>{fmt(p.amount, p.currency)}</td>
              <td className={p.status === 'paid' ? s.paid : p.status === 'review' ? s.late : undefined}>{STATUS[p.status]}{p.paidAt ? `, ${when(p.paidAt)}` : ''}{p.reviewReason ? <div className={s.note}>{p.reviewReason}</div> : null}</td>
              <td>{data.canManage && (p.status === 'pending' || p.status === 'review') && <button className={ui.textLink} disabled={busy} onClick={() => void check(p)}>Check with the bank</button>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
      <iframe ref={frame} className={s.invoiceFrame} title={`Invoice ${data.doc.number}`} srcDoc={data.html} sandbox="allow-same-origin allow-modals" />
    </div>
  )
}

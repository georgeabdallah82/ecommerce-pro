'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Link2, Mail, MessageCircle, Printer } from 'lucide-react'
import { fetchRead } from '@/lib/retry-fetch'
import { useConfirm } from './admin-confirm'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import { ref, toCents } from './admin-receivables'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// A customer invoice as the customer gets it (docs/customer-invoices-print-2026-12.md): the A4 page in a frame, with
// Print (or Save as PDF from the print dialog), Email to the customer, WhatsApp, the customer's private link and its
// controls, and the card payments made from it (docs/customer-invoices-print-2026-12.md,
// docs/invoice-online-payment-2026-12.md).

type Payment = { id: string; ref: string; amount: number; currency: string; status: 'pending' | 'paid' | 'failed' | 'review'; reviewReason: string | null; at: string; paidAt: string | null }
type Proof = { id: string; at: string; statedAmount: number | null; note: string | null; status: 'waiting' | 'approved' | 'rejected'; amount: number | null; rejectReason: string | null; reviewedAt: string | null }
type CreditNoteRow = { id: string; number: string; total: number; vatAmount: number; reason: string; issuedOn: string; payoutMethod: string | null; payoutAmount: number }
type Data = { creditNotes: CreditNoteRow[]; creditable: number; proofs: Proof[]; doc: { id: string; number: string; voided: boolean; currency: string; due: number; vatBps: number; customer: { id: string; name: string; email: string | null }; link: { version: number; offAt: string | null; expiresOn: string | null } }; html: string; link: string; linkState: 'on' | 'off' | 'expired'; payments: Payment[]; whatsapp: string | null; canManage: boolean }
const STATUS: Record<Payment['status'], string> = { pending: 'Waiting for the bank', paid: 'Paid', failed: 'Not paid', review: 'Needs checking' }
const PAYOUT: Record<string, string> = { CASH: 'in cash', BANK_TRANSFER: 'by bank transfer', CARD: 'to the card' }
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
  const [crediting, setCrediting] = useState(false)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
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
  const approve = async (p: Proof) => {
    const typed = (amounts[p.id] ?? (p.statedAmount ? (p.statedAmount / 100).toFixed(2) : '')).trim()
    const cents = Math.round(Number(typed) * 100)
    if (!typed || !Number.isSafeInteger(cents) || cents < 1) { setNotice('Enter the amount that arrived.'); return }
    if (!(await confirm({ title: `Record ${fmt(cents, data.doc.currency)} received by transfer?`, message: 'It is added to the customer\'s account as a payment for this invoice, and they are emailed a receipt.', confirmLabel: 'Record payment', tone: 'default' }))) return
    setBusy(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'approve-proof', proofId: p.id, amount: cents }) }); await load(); setNotice(`Payment of ${fmt(r.amount, data.doc.currency)} recorded.${r.overpaid ? ` ${fmt(r.overpaid, data.doc.currency)} is more than they owed and stays as their credit.` : ''}`) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const reject = async (p: Proof) => {
    const reason = (reasons[p.id] ?? '').trim()
    if (reason.length < 3) { setNotice('Say why the receipt is not accepted.'); return }
    setBusy(true); setNotice('')
    try { await api(path, { method: 'POST', body: JSON.stringify({ action: 'reject-proof', proofId: p.id, reason }) }); await load(); setNotice('Receipt not accepted.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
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
      {(data.creditNotes.length > 0 || (data.canManage && !data.doc.voided && data.creditable > 0)) && <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="cn-title">
        <div className={s.remind}><h2 id="cn-title" className={s.sectionTitleFlat}>Credit notes</h2>{data.canManage && !data.doc.voided && data.creditable > 0 && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setCrediting(true)}>Credit note</button>}</div>
        {data.creditNotes.length === 0 ? <p className={`${ui.muted} ${s.sectionNote}`}>None. A credit note takes part or all of this invoice back (a price corrected, goods returned), up to {fmt(data.creditable, data.doc.currency)}.</p> : (
          <div tabIndex={0} role="region" aria-labelledby="cn-title">
            <table data-keep-table className={ui.table}>
              <thead><tr><th>Credit note</th><th>Date</th><th>Why</th><th className={s.num}>Amount</th><th>Money back</th></tr></thead>
              <tbody>{data.creditNotes.map(c => <tr key={c.id}>
                <td><Link className={ui.textLink} href={`/admin/receivables/credit-note/${encodeURIComponent(c.id)}`}>{c.number}</Link></td>
                <td>{c.issuedOn}</td><td className={s.noteCell}>{c.reason}</td><td className={s.num}>{fmt(c.total, data.doc.currency)}</td>
                <td>{c.payoutAmount ? `${fmt(c.payoutAmount, data.doc.currency)} ${PAYOUT[c.payoutMethod ?? ''] ?? ''}` : 'Kept as credit'}</td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </section>}
      {crediting && <CreditNoteDialog invoiceId={data.doc.id} number={data.doc.number} currency={data.doc.currency} vatBps={data.doc.vatBps} creditable={data.creditable} onClose={() => setCrediting(false)} onDone={async (n, back) => { setCrediting(false); await load(); setNotice(`Credit note ${n} saved.${back ? ` ${back} given back.` : ''}`) }} />}
      {data.proofs.length > 0 && <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="proof-title">
        <h2 id="proof-title" className={s.sectionTitle}>Transfer receipts from the customer</h2>
        <div tabIndex={0} role="region" aria-labelledby="proof-title">
          <table data-keep-table className={ui.table}>
            <thead><tr><th>Sent</th><th>Receipt</th><th className={s.num}>They say</th><th>Status</th><th><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{data.proofs.map(p => <tr key={p.id}>
              <td>{when(p.at)}{p.note && <div className={`${ui.muted} ${s.note}`}>{p.note}</div>}</td>
              <td><a className={ui.textLink} href={`${path}/proof/${encodeURIComponent(p.id)}`} target="_blank" rel="noopener noreferrer">View picture</a></td>
              <td className={s.num}>{p.statedAmount ? fmt(p.statedAmount, data.doc.currency) : '-'}</td>
              <td className={p.status === 'approved' ? s.paid : p.status === 'rejected' ? s.late : undefined}>{p.status === 'waiting' ? 'To check' : p.status === 'approved' ? `Recorded ${fmt(p.amount ?? 0, data.doc.currency)}` : 'Not accepted'}{p.rejectReason && <div className={s.note}>{p.rejectReason}</div>}</td>
              <td>{data.canManage && p.status === 'waiting' && <div className={s.linkRow}>
                <label className={ui.fieldLabel}>Amount that arrived<input className={ui.input} inputMode="decimal" value={amounts[p.id] ?? (p.statedAmount ? (p.statedAmount / 100).toFixed(2) : '')} onChange={e => setAmounts({ ...amounts, [p.id]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 12) })} /></label>
                <button className={ui.btn} disabled={busy} onClick={() => void approve(p)}>Approve</button>
                <label className={ui.fieldLabel}>Or, why not<input className={ui.input} value={reasons[p.id] ?? ''} maxLength={300} onChange={e => setReasons({ ...reasons, [p.id]: e.target.value })} /></label>
                <button className={ui.textButtonDanger} disabled={busy} onClick={() => void reject(p)}>Reject</button>
              </div>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
      {data.payments.length > 0 && <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="pay-title">
        <h2 id="pay-title" className={s.sectionTitle}>Card payments from the link</h2>
        <div tabIndex={0} role="region" aria-labelledby="pay-title">
          <table data-keep-table className={ui.table}>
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

// A credit note on this invoice (docs/credit-notes-2026-12.md): lines at the invoice's VAT rate, a reason, and whether
// the money is given back now or kept as credit off what the customer owes. Needs a recent sign-in.
function CreditNoteDialog({ invoiceId, number, currency, vatBps, creditable, onClose, onDone }: { invoiceId: string; number: string; currency: string; vatBps: number; creditable: number; onClose: () => void; onDone: (number: string, back: string) => void }) {
  const askForConfirmation = useReauth()
  const [lines, setLines] = useState([{ description: '', quantity: '1', unitPrice: '' }])
  const [reason, setReason] = useState('')
  const [payout, setPayout] = useState('')
  const [payoutAmount, setPayoutAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const subtotal = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * (toCents(l.unitPrice) || 0), 0)
  const vat = Math.round(subtotal * vatBps / 10000)
  const total = subtotal + vat
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const bad = lines.findIndex(l => !l.description.trim() || !Number.isFinite(toCents(l.unitPrice)))
      if (bad >= 0) throw new Error(`Line ${bad + 1} needs a description and an amount.`)
      if (total > creditable) throw new Error(`At most ${fmt(creditable, currency)} can still be credited on ${number}.`)
      const back = payout && payoutAmount.trim() ? toCents(payoutAmount) : undefined
      const d = await runReauthed(askForConfirmation, () => api(`/api/admin/receivables/invoice/${encodeURIComponent(invoiceId)}`, { method: 'POST', body: JSON.stringify({ action: 'credit-note', reason, clientRef, payoutMethod: payout || null, payoutAmount: back, lines: lines.map(l => ({ description: l.description, quantity: Number(l.quantity), unitPrice: toCents(l.unitPrice) })) }) }))
      onDone(d.creditNote.number, d.creditNote.payoutAmount ? fmt(d.creditNote.payoutAmount, currency) : '')
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="CREDIT NOTE" title={`Credit note on ${number}`} description={`Takes part or all of the invoice back. Up to ${fmt(creditable, currency)} can still be credited.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <fieldset className={s.lines}>
          <legend className={ui.fieldLabel}>What is credited</legend>
          {lines.map((l, i) => (
            <div key={i} className={s.line}>
              <input className={ui.input} aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} maxLength={200} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} quantity`} inputMode="numeric" value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value.replace(/[^0-9]/g, '').slice(0, 7) } : x))} />
              <input className={ui.input} aria-label={`Line ${i + 1} amount each`} placeholder="Amount" inputMode="decimal" value={l.unitPrice} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, unitPrice: e.target.value.replace(/[^0-9.]/g, '').slice(0, 12) } : x))} />
              <button type="button" className={ui.textButtonDanger} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove<span className={ui.srOnly}> line {i + 1}</span></button>
            </div>
          ))}
          <button type="button" className={ui.textLink} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '' }])} disabled={lines.length >= 50}>Add a line</button>
        </fieldset>
        <label className={ui.fieldLabel}>Why<textarea className={ui.textarea} value={reason} maxLength={300} onChange={e => setReason(e.target.value)} required /></label>
        <label className={ui.fieldLabel}>The money
          <select className={ui.select} value={payout} onChange={e => setPayout(e.target.value)}>
            <option value="">Keep it as credit off what they owe</option>
            <option value="CASH">Given back now in cash</option>
            <option value="BANK_TRANSFER">Given back now by bank transfer</option>
            <option value="CARD">Given back now to their card</option>
          </select>
        </label>
        {payout && <label className={ui.fieldLabel}>Amount given back <span className={ui.muted}>(empty: all of their credit)</span><input className={ui.input} inputMode="decimal" value={payoutAmount} onChange={e => setPayoutAmount(e.target.value.replace(/[^0-9.]/g, '').slice(0, 12))} /></label>}
        {vat > 0 && <div className={ui.summaryLine}><span>Subtotal</span><strong>{fmt(subtotal, currency)}</strong></div>}
        {vat > 0 && <div className={ui.summaryLine}><span>VAT {vatBps / 100}%</span><strong>{fmt(vat, currency)}</strong></div>}
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Credited</span><strong>{fmt(total, currency)}</strong></div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save credit note'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

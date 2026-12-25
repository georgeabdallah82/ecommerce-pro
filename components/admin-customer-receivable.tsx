'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Ban, Download, Mail, MessageCircle, Plus, Printer, Settings2, Wallet } from 'lucide-react'
import { money } from '@/lib/config'
import type { Buckets } from '@/lib/receivables'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import { BUCKETS, InvoiceDialog, api, day, ref, toCents } from './admin-receivables'
import { centsOfLbp, lbpOf, lbpText } from '@/lib/lbp-invoice'
import AdminRepeatInvoices from './admin-repeat-invoices'
import AdminBalancePayments from './admin-balance-payments'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Customer accounts > one customer (docs/erp-receivables-2026-12.md): what they owe and since when,
// their invoices, every entry with the balance after it; take a payment, invoice, set terms, remind, write off. Prints
// as a statement to hand over.

type Open = { entryId: string; at: string; dueOn: string; amount: number; open: number; overdueDays: number; invoiceNumber: string | null; orderNumber: string | null }
type Invoice = { id: string; number: string; total: number; issuedOn: string; dueOn: string; reference: string | null; notes: string | null; voidedAt: string | null; voidReason: string | null; open: number; lbpRate: number | null; lines: { description: string; quantity: number; unitPrice: number; total: number }[] }
type Entry = { id: string; at: string; type: string; amount: number; balance: number; method: string | null; note: string | null; orderNumber: string | null; invoiceNumber: string | null }
type Data = {
  currency: string; shop: string; canManage: boolean
  customer: { id: string; name: string; email: string; phone: string | null }
  account: { termsDays: number; limit: number; balance: number }
  owed: number; credit: number; overdue: number; buckets: Buckets; oldestDue: string | null; maxOverdueDays: number
  open: Open[]; invoices: Invoice[]; ledger: Entry[]
  reminder: { text: string; whatsapp: string | null; canEmail: boolean; lastSent: string | null }
  monthlyStatements: { settingsOn: boolean; day: number; off: boolean; lastSent: string | null }
  autoReminders: { settingsOn: boolean; off: boolean; last: { at: string; auto: boolean } | null; next: string }
}

const TYPE: Record<string, string> = { CHARGE: 'Charge', PAYMENT: 'Payment', REFUND: 'Return', ADJUSTMENT: 'Correction', WRITE_OFF: 'Written off', CREDIT_NOTE: 'Credit note', PAYOUT: 'Money given back' }
const METHOD: Record<string, string> = { CASH: 'Cash', CASH_LBP: 'Cash (LBP)', CARD: 'Card', BANK_TRANSFER: 'Bank transfer' }
const what = (x: { invoiceNumber: string | null; orderNumber: string | null }) => x.invoiceNumber ? `Invoice ${x.invoiceNumber}` : x.orderNumber ? `Sale #${x.orderNumber}` : 'Correction'
const invoiceStatus = (i: Invoice) => i.voidedAt ? { label: 'Voided', cls: ui.statusPillDanger } : i.open === 0 ? { label: 'Paid', cls: ui.statusPillSuccess } : i.open < i.total ? { label: 'Part paid', cls: ui.statusPillWarning } : { label: 'Unpaid', cls: '' }

type Dialog = null | { kind: 'payment' } | { kind: 'invoice' } | { kind: 'terms' } | { kind: 'writeoff' } | { kind: 'void'; invoice: Invoice }

export default function AdminCustomerReceivable({ userId }: { userId: string }) {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [reminding, setReminding] = useState(false)
  // "As of" on the printed statement: when the page was opened.
  const [asOf] = useState(() => new Date().toISOString())
  const path = `/api/admin/receivables/${encodeURIComponent(userId)}`

  const load = useCallback(async () => {
    try { setData(await api(path)); setLoadError('') } catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load.') }
  }, [path])
  useEffect(() => {
    let live = true
    api(path).then(d => { if (live) setData(d) }, e => { if (live) setLoadError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])

  if (loadError) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{loadError} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the statement…</p></div>
  const cur = data.currency
  const done = async (message: string) => { setDialog(null); await load(); setNotice(message) }
  const remind = async () => {
    setReminding(true); setNotice('')
    try {
      const r = await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'remind', userId }) })
      await load(); setNotice(r.sent ? `Reminder emailed to ${data.customer.email}.` : 'The reminder was not sent: email is not set up for the shop yet.')
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not send.') } finally { setReminding(false) }
  }
  const switchAuto = async (off: boolean) => {
    setReminding(true); setNotice('')
    try { await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'reminders-off', userId, off }) }); await load(); setNotice(off ? 'No automatic reminders for this customer.' : 'Automatic reminders are back on for this customer.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setReminding(false) }
  }
  const switchStatements = async (off: boolean) => {
    setReminding(true)
    try { await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'statements-off', userId, off }) }); await load(); setNotice(off ? 'No monthly statement for this customer.' : 'Monthly statements are back on for this customer.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setReminding(false) }
  }
  const noteWhatsapp = () => { void api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'remind-whatsapp', userId }) }).then(load, () => undefined) }

  return (
    <div className={s.page}>
      <Link className={`${ui.textLink} ${s.noPrint}`} href="/admin/receivables"><ArrowLeft size={14} aria-hidden="true" /> Customer accounts</Link>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>STATEMENT · {data.shop}</span>
          <h1 className={ui.heading}>{data.customer.name}</h1>
          <p className={ui.muted}>{[data.customer.phone, data.customer.email].filter(Boolean).join(' · ')} · terms {data.account.termsDays ? `${data.account.termsDays} days` : 'on receipt'}{data.account.limit ? ` · credit limit ${money(data.account.limit, cur)}` : ''} · as of {day(asOf)}</p>
        </div>
        <div className={s.actions}>
          {data.canManage && <>
            <button className={ui.btn} onClick={() => setDialog({ kind: 'payment' })} disabled={data.owed <= 0}><Wallet size={15} aria-hidden="true" /> Record payment</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'invoice' })}><Plus size={15} aria-hidden="true" /> New invoice</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'terms' })}><Settings2 size={15} aria-hidden="true" /> Terms</button>
          </>}
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => window.print()}><Printer size={15} aria-hidden="true" /> Print</button>
          <a className={`${ui.btn} ${ui.btnSecondary}`} href={`${path}?format=csv`} download><Download size={15} aria-hidden="true" /> CSV</a>
        </div>
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Owes</span><strong>{money(data.owed, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat} ${data.overdue ? s.statLate : ''}`}><span>Overdue</span><strong>{money(data.overdue, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat} ${data.maxOverdueDays ? s.statLate : ''}`}><span>Oldest overdue</span><strong>{data.maxOverdueDays ? `${data.maxOverdueDays} days` : '-'}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Paid ahead</span><strong>{money(data.credit, cur)}</strong></div>
      </div>

      {data.canManage && data.owed > 0 && (
        <div className={`${ui.card} ${s.remind} ${s.noPrint}`}>
          <div><strong>Remind them</strong><p className={ui.muted}>{data.reminder.lastSent ? `Last reminded ${day(data.reminder.lastSent)}${data.autoReminders.last?.auto ? ' (automatic)' : ''}.` : 'Not reminded yet.'} At most one email a day.</p>
            {data.autoReminders.settingsOn && <p className={ui.muted}>Automatic reminders: {data.autoReminders.off ? 'off for this customer.' : `${data.autoReminders.next}.`}{' '}
              <button className={ui.textLink} onClick={() => void switchAuto(!data.autoReminders.off)} disabled={reminding}>{data.autoReminders.off ? 'Turn back on' : 'Stop for this customer'}</button></p>}
            {data.monthlyStatements.settingsOn && <p className={ui.muted}>Monthly statement: {data.monthlyStatements.off ? 'off for this customer.' : `by email from the ${data.monthlyStatements.day}${['th', 'st', 'nd', 'rd'][data.monthlyStatements.day % 10 > 3 || [11, 12, 13].includes(data.monthlyStatements.day) ? 0 : data.monthlyStatements.day % 10]} of each month${data.monthlyStatements.lastSent ? `, last sent ${day(data.monthlyStatements.lastSent)}` : ''}.`}{' '}
              <button className={ui.textLink} onClick={() => void switchStatements(!data.monthlyStatements.off)} disabled={reminding}>{data.monthlyStatements.off ? 'Turn back on' : 'Stop for this customer'}</button></p>}
          </div>
          <div className={s.actions}>
            {data.reminder.canEmail && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void remind()} disabled={reminding}><Mail size={15} aria-hidden="true" /> {reminding ? 'Sending…' : 'Email reminder'}</button>}
            {data.reminder.whatsapp && <a className={`${ui.btn} ${ui.btnSecondary}`} href={data.reminder.whatsapp} target="_blank" rel="noopener noreferrer" onClick={noteWhatsapp}><MessageCircle size={15} aria-hidden="true" /> WhatsApp</a>}
            <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'writeoff' })}>Write off</button>
          </div>
        </div>
      )}

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="ar-open">
        <h2 id="ar-open" className={s.sectionTitle}>Still owed</h2>
        {data.open.length === 0 ? <p className={ui.empty}>Nothing is owed.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">For</th><th scope="col">Date</th><th scope="col">Due</th><th scope="col" className={s.num}>Amount</th><th scope="col" className={s.num}>Still owed</th></tr></thead>
            <tbody>
              {data.open.map(o => (
                <tr key={o.entryId}>
                  <th scope="row" className={s.rowHead}>{what(o)}</th>
                  <td data-label="Date">{day(o.at)}</td>
                  <td data-label="Due" className={o.overdueDays ? s.late : undefined}>{day(o.dueOn)}{o.overdueDays > 0 && <div className={s.note}>{o.overdueDays} day{o.overdueDays === 1 ? '' : 's'} overdue</div>}</td>
                  <td data-label="Amount" className={s.num}>{money(o.amount, cur)}</td>
                  <td data-label="Still owed" className={s.num}><strong>{money(o.open, cur)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className={s.totalsLine}>{BUCKETS.map(b => <span key={b.key} className={b.key !== 'current' && data.buckets[b.key] ? s.late : undefined}>{b.label}: <strong>{money(data.buckets[b.key], cur)}</strong></span>)}</div>
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="ar-invoices">
        <h2 id="ar-invoices" className={s.sectionTitle}>Invoices</h2>
        {data.invoices.length === 0 ? <p className={ui.empty}>No invoices yet.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Due</th><th scope="col" className={s.num}>Total</th><th scope="col" className={s.num}>Still owed</th><th scope="col">Status</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>
              {data.invoices.map(i => { const st = invoiceStatus(i); return (
                <tr key={i.id} className={i.voidedAt ? s.voided : undefined}>
                  <th scope="row" className={s.rowHead}>
                    <details className={s.invoiceLines}><summary>{i.number}{i.reference ? ` · their no. ${i.reference}` : ''}{i.lbpRate ? ` · in pounds at ${i.lbpRate.toLocaleString('en-US')}` : ''}</summary>
                      <ul>{i.lines.map((l, n) => <li key={n}>{l.quantity} × {l.description} @ {money(l.unitPrice, cur)} = {money(l.total, cur)}</li>)}</ul>
                      {i.notes && <p className={ui.muted}>{i.notes}</p>}
                    </details>
                  </th>
                  <td data-label="Date">{day(i.issuedOn)}</td>
                  <td data-label="Due">{day(i.dueOn)}</td>
                  <td data-label="Total" className={s.num}>{money(i.total, cur)}</td>
                  <td data-label="Still owed" className={s.num}>{i.voidedAt ? '-' : money(i.open, cur)}</td>
                  <td data-label="Status"><span className={`${ui.statusPill} ${st.cls}`}>{st.label}</span>{i.voidReason && <div className={`${ui.muted} ${s.note}`}>{i.voidReason}</div>}</td>
                  <td className={s.rowActions}>
                    <Link className={ui.textLink} href={`/admin/receivables/invoice/${encodeURIComponent(i.id)}`}>View / print</Link>
                    {data.canManage && !i.voidedAt && i.open === i.total && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'void', invoice: i })}>Void</button>}
                  </td>
                </tr>
              )})}
            </tbody>
          </table>
        )}
      </div>

      <AdminBalancePayments userId={userId} currency={cur} onChange={load} />
      <AdminRepeatInvoices userId={userId} customerName={data.customer.name} />

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="ar-ledger">
        <h2 id="ar-ledger" className={s.sectionTitle}>Every entry</h2>
        {data.ledger.length === 0 ? <p className={ui.empty}>No entries yet.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col">For</th><th scope="col">Note</th><th scope="col" className={s.num}>Amount</th><th scope="col" className={s.num}>Balance</th></tr></thead>
            <tbody>
              {data.ledger.map(e => (
                <tr key={e.id}>
                  <th scope="row" className={s.rowHead}>{day(e.at)}</th>
                  <td data-label="Entry">{TYPE[e.type] || e.type}{e.method ? ` (${METHOD[e.method] || e.method})` : ''}</td>
                  <td data-label="For">{e.invoiceNumber || e.orderNumber ? what(e) : '-'}</td>
                  <td data-label="Note" className={s.noteCell}>{e.note || '-'}</td>
                  <td data-label="Amount" className={`${s.num} ${e.amount < 0 ? s.paid : ''}`}>{e.amount < 0 ? `\u2212${money(-e.amount, cur)}` : money(e.amount, cur)}</td>
                  <td data-label="Balance" className={s.num}>{money(e.balance, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {dialog?.kind === 'invoice' && <InvoiceDialog preset={{ userId, name: data.customer.name }} currency={cur} onClose={() => setDialog(null)} onDone={(n, over) => done(`Invoice ${n} saved.${over ? ' It takes the customer above their credit limit.' : ''}`)} />}
      {dialog?.kind === 'payment' && <PaymentDialog userId={userId} owed={data.owed} currency={cur} invoices={data.invoices} onClose={() => setDialog(null)} onDone={() => done('Payment recorded.')} />}
      {dialog?.kind === 'terms' && <TermsDialog userId={userId} days={data.account.termsDays} onClose={() => setDialog(null)} onDone={() => done('Payment terms saved.')} />}
      {dialog?.kind === 'writeoff' && <WriteOffDialog userId={userId} owed={data.owed} currency={cur} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => done('Written off. It is in the books under Bad debts.')} />}
      {dialog?.kind === 'void' && <VoidDialog invoice={dialog.invoice} currency={cur} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => done(`Invoice ${dialog.invoice.number} voided.`)} />}
    </div>
  )
}

function Actions({ busy, onClose, label, danger }: { busy: boolean; onClose: () => void; label: string; danger?: boolean }) {
  return <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={danger ? `${ui.btn} ${ui.btnDangerSolid}` : ui.btn} disabled={busy}>{busy ? 'Saving…' : label}</button></div>
}

// Money received in the admin. Pounds (docs/lbp-invoices-2026-12.md): for an invoice in pounds at that invoice's own rate,
// so the pounds it shows pay it exactly; otherwise at today's rate.
function PaymentDialog({ userId, owed, currency, invoices, onClose, onDone }: { userId: string; owed: number; currency: string; invoices: Invoice[]; onClose: () => void; onDone: () => void }) {
  const lbpInvoices = invoices.filter(i => i.lbpRate && i.open > 0 && !i.voidedAt)
  const [form, setForm] = useState({ amount: (owed / 100).toFixed(2), method: lbpInvoices.length ? 'CASH_LBP' : 'BANK_TRANSFER', note: '' })
  const [lbp, setLbp] = useState(lbpInvoices[0] ? String(lbpOf(lbpInvoices[0].open, lbpInvoices[0].lbpRate!)) : '')
  const [forInvoice, setForInvoice] = useState(lbpInvoices[0]?.id ?? '')
  const [todayRate, setTodayRate] = useState<number | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [clientRef] = useState(ref)
  const pounds = form.method === 'CASH_LBP'
  useEffect(() => {
    if (!pounds) return
    let live = true
    api('/api/admin/receivables?rate=1').then(d => { if (live) setTodayRate(d.lbpRate ?? null) }, () => { if (live) setTodayRate(null) })
    return () => { live = false }
  }, [pounds])
  const chosen = lbpInvoices.find(i => i.id === forInvoice)
  const rate = chosen?.lbpRate ?? todayRate ?? null
  const lbpNumber = Number(lbp.replace(/[,\s]/g, '')) || 0
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (pounds) {
        if (!rate) throw new Error('No exchange rate is set yet (POS, Exchange rate), so pounds cannot be taken.')
        if (lbpNumber <= 0) throw new Error('Enter the pounds received.')
        await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'payment', method: 'CASH_LBP', userId, lbp: lbpNumber, invoiceId: chosen?.id ?? null, rate, note: form.note, clientRef }) })
      } else {
        const amount = toCents(form.amount)
        if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter the amount received.')
        await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'payment', userId, ...form, amount, clientRef }) })
      }
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PAYMENT" title="Record a payment received" description={`They owe ${money(owed, currency)}. It pays their oldest charges first${pounds && chosen ? `, starting with ${chosen.number}` : ''}. Cash at the till is taken at the POS instead, so it counts in the drawer.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>How<select className={ui.input} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option><option value="CASH">Cash (at the office)</option><option value="CASH_LBP">Cash in Lebanese pounds (at the office)</option></select></label>
        {pounds ? <>
          {lbpInvoices.length > 0 && <label className={ui.fieldLabel}>At the rate of<select className={ui.input} value={forInvoice} onChange={e => { setForInvoice(e.target.value); const inv = lbpInvoices.find(i => i.id === e.target.value); if (inv) setLbp(String(lbpOf(inv.open, inv.lbpRate!))) }}>
            {lbpInvoices.map(i => <option key={i.id} value={i.id}>{i.number}: {lbpText(lbpOf(i.open, i.lbpRate!))} left, at {i.lbpRate!.toLocaleString('en-US')}</option>)}
            <option value="">Today&apos;s rate{todayRate ? ` (${todayRate.toLocaleString('en-US')})` : ''}</option>
          </select></label>}
          <label className={ui.fieldLabel}>Pounds received (LBP)<input className={ui.input} inputMode="numeric" value={lbp} onChange={e => setLbp(e.target.value.replace(/[^0-9,]/g, '').slice(0, 16))} required data-autofocus /></label>
          {rate ? <p className={ui.muted}>{lbpText(lbpNumber)} at {rate.toLocaleString('en-US')} = <strong>{money(centsOfLbp(lbpNumber, rate), currency)}</strong></p> : todayRate === null && !chosen ? <p className={ui.muted}>No exchange rate is set yet (POS, Exchange rate).</p> : null}
        </> : (
          <label className={ui.fieldLabel}>Amount ({currency})<input className={ui.input} inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} required data-autofocus /></label>
        )}
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>{pounds ? '(optional)' : '(transfer reference)'}</span><input className={ui.input} value={form.note} maxLength={300} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        <DialogError error={error} />
        <Actions busy={busy} onClose={onClose} label="Record payment" />
      </form>
    </AdminFormDialog>
  )
}

function TermsDialog({ userId, days, onClose, onDone }: { userId: string; days: number; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(String(days))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'terms', userId, termsDays: Number(value) }) }); onDone() }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="TERMS" title="Payment terms" description="How many days this customer has to pay a sale on account or an invoice. 0 means on receipt. Invoices already saved keep their due date." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Days<input className={ui.input} inputMode="numeric" value={value} onChange={e => setValue(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} required data-autofocus /></label>
        <DialogError error={error} />
        <Actions busy={busy} onClose={onClose} label="Save" />
      </form>
    </AdminFormDialog>
  )
}

function WriteOffDialog({ userId, owed, currency, askForConfirmation, onClose, onDone }: { userId: string; owed: number; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState((owed / 100).toFixed(2))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const cents = toCents(amount)
      if (!Number.isFinite(cents) || cents <= 0) throw new Error('Enter the amount to write off.')
      await runReauthed(askForConfirmation, () => api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'write-off', userId, amount: cents, reason }) }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="WRITE OFF" title="Give up on money owed?" description={`They owe ${money(owed, currency)}. What you write off leaves their account and goes to Bad debts in the books. It stays on the statement with your reason.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Amount ({currency})<input className={ui.input} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14))} required data-autofocus /></label>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={300} required /></label>
        <DialogError error={error} />
        <Actions busy={busy} onClose={onClose} label="Write off" danger />
      </form>
    </AdminFormDialog>
  )
}

function VoidDialog({ invoice, currency, askForConfirmation, onClose, onDone }: { invoice: Invoice; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await runReauthed(askForConfirmation, () => api('/api/admin/receivables', { method: 'POST', body: JSON.stringify({ action: 'void-invoice', id: invoice.id, reason }) }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not void.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="VOID" title={`Void ${invoice.number}?`} description={`${money(invoice.total, currency)} comes off what the customer owes. The invoice stays on the statement with your reason.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={300} required data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}><Ban size={15} aria-hidden="true" /> {busy ? 'Voiding…' : 'Void invoice'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

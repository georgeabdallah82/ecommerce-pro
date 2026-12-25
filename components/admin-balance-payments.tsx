'use client'

import { useCallback, useEffect, useState } from 'react'
import { api } from './admin-receivables'
import { useConfirm } from './admin-confirm'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// On one customer's statement (Customer accounts): payments of their whole balance from their account page
// (docs/balance-payment-2026-12.md). Transfer receipts to check (approve with the amount that arrived, or reject with a
// reason) and card attempts (ask the bank again). Shown only when there are some.

type Proof = { id: string; at: string; statedAmount: number | null; note: string | null; status: 'waiting' | 'approved' | 'rejected'; amount: number | null; rejectReason: string | null }
type Payment = { id: string; ref: string; amount: number; currency: string; status: 'pending' | 'paid' | 'failed' | 'review'; reviewReason: string | null; at: string; paidAt: string | null }
type Data = { proofs: Proof[]; payments: Payment[]; canManage: boolean }

const fmt = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const STATUS: Record<Payment['status'], string> = { pending: 'Waiting for the bank', paid: 'Paid', failed: 'Did not go through', review: 'To look at: the bank\'s answer did not match' }

export default function AdminBalancePayments({ userId, currency, onChange }: { userId: string; currency: string; onChange: () => Promise<void> }) {
  const confirm = useConfirm()
  const path = `/api/admin/receivables/${encodeURIComponent(userId)}/balance-pay`
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const load = useCallback(async () => { setData(await api(path)) }, [path])
  useEffect(() => {
    let live = true
    api(path).then(d => { if (live) setData(d) }, () => undefined)
    return () => { live = false }
  }, [path])
  if (!data || (!data.proofs.length && !data.payments.length)) return null

  const approve = async (p: Proof) => {
    const typed = (amounts[p.id] ?? (p.statedAmount ? (p.statedAmount / 100).toFixed(2) : '')).trim()
    const cents = Math.round(Number(typed) * 100)
    if (!typed || !Number.isSafeInteger(cents) || cents < 1) { setNotice('Enter the amount that arrived.'); return }
    if (!(await confirm({ title: `Record ${fmt(cents, currency)} received by transfer?`, message: 'It is added to the customer\'s account as a payment toward their oldest charges, and they are emailed a receipt.', confirmLabel: 'Record payment', tone: 'default' }))) return
    setBusy(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'approve-proof', proofId: p.id, amount: cents }) }); await Promise.all([load(), onChange()]); setNotice(`Payment of ${fmt(r.amount, currency)} recorded.${r.overpaid ? ` ${fmt(r.overpaid, currency)} is more than they owed and stays as their credit.` : ''}`) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const reject = async (p: Proof) => {
    const reason = (reasons[p.id] ?? '').trim()
    if (reason.length < 3) { setNotice('Say why the receipt is not accepted.'); return }
    setBusy(true); setNotice('')
    try { await api(path, { method: 'POST', body: JSON.stringify({ action: 'reject-proof', proofId: p.id, reason }) }); await load(); setNotice('Receipt not accepted.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const check = async (p: Payment) => {
    setBusy(true); setNotice('')
    try { const r = await api(path, { method: 'POST', body: JSON.stringify({ action: 'check-payment', paymentId: p.id }) }); await Promise.all([load(), onChange()]); setNotice(`The bank says: ${STATUS[(r.status as Payment['status']) ?? p.status] ?? 'no answer yet'}.`) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not check.') } finally { setBusy(false) }
  }

  return (
    <section className={`${ui.card} ${s.noPrint}`} aria-labelledby="balance-pay-title">
      <h2 id="balance-pay-title" className={s.sectionTitle}>Balance payments from the account page</h2>
      <p className={`${ui.muted} ${s.sectionNote}`}>The customer paid what they owe in one go from their account. Payments go to their oldest charges first.</p>
      {notice && <p className={`${ui.muted} ${s.sectionNote}`} role="status">{notice}</p>}
      {data.proofs.length > 0 && <div tabIndex={0} role="region" aria-label="Transfer receipts for the balance">
        <table className={ui.table}>
          <caption className={ui.srOnly}>Transfer receipts for the balance</caption>
          <thead><tr><th>Sent</th><th>Receipt</th><th className={s.num}>They say</th><th>Status</th><th><span className={ui.srOnly}>Actions</span></th></tr></thead>
          <tbody>{data.proofs.map(p => <tr key={p.id}>
            <td>{when(p.at)}{p.note && <div className={`${ui.muted} ${s.note}`}>{p.note}</div>}</td>
            <td><a className={ui.textLink} href={`${path}/proof/${encodeURIComponent(p.id)}`} target="_blank" rel="noopener noreferrer">View picture</a></td>
            <td className={s.num}>{p.statedAmount ? fmt(p.statedAmount, currency) : '-'}</td>
            <td className={p.status === 'approved' ? s.paid : p.status === 'rejected' ? s.late : undefined}>{p.status === 'waiting' ? 'To check' : p.status === 'approved' ? `Recorded ${fmt(p.amount ?? 0, currency)}` : 'Not accepted'}{p.rejectReason && <div className={s.note}>{p.rejectReason}</div>}</td>
            <td>{data.canManage && p.status === 'waiting' && <div className={s.linkRow}>
              <label className={ui.fieldLabel} htmlFor={`bp-amt-${p.id}`}>Amount that arrived</label>
              <input id={`bp-amt-${p.id}`} className={ui.input} inputMode="decimal" value={amounts[p.id] ?? (p.statedAmount ? (p.statedAmount / 100).toFixed(2) : '')} onChange={e => setAmounts({ ...amounts, [p.id]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 12) })} />
              <button className={ui.btn} disabled={busy} onClick={() => void approve(p)}>Approve</button>
              <label className={ui.fieldLabel} htmlFor={`bp-why-${p.id}`}>Or, why not</label>
              <input id={`bp-why-${p.id}`} className={ui.input} value={reasons[p.id] ?? ''} maxLength={300} onChange={e => setReasons({ ...reasons, [p.id]: e.target.value })} />
              <button className={ui.textButtonDanger} disabled={busy} onClick={() => void reject(p)}>Reject</button>
            </div>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {data.payments.length > 0 && <div tabIndex={0} role="region" aria-label="Card payments for the balance">
        <table className={ui.table}>
          <caption className={ui.srOnly}>Card payments for the balance</caption>
          <thead><tr><th>Started</th><th>Reference</th><th className={s.num}>Amount</th><th>Status</th><th><span className={ui.srOnly}>Actions</span></th></tr></thead>
          <tbody>{data.payments.map(p => <tr key={p.id}>
            <td>{when(p.at)}</td>
            <td><code>{p.ref}</code></td>
            <td className={s.num}>{fmt(p.amount, p.currency)}</td>
            <td className={p.status === 'paid' ? s.paid : p.status === 'review' ? s.late : undefined}>{STATUS[p.status]}{p.reviewReason && <div className={s.note}>{p.reviewReason}</div>}</td>
            <td>{data.canManage && p.status !== 'paid' && <button className={ui.textLink} disabled={busy} onClick={() => void check(p)}>Ask the bank</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { Check, ShieldCheck, X } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Approvals (docs/erp-approvals-staff-time-2026-12.md): requests waiting for a second person, the
// ones decided, and (owner) the limits above which refunds, supplier payments, purchase orders and price cuts need one.

type Rule = { kind: 'refund' | 'supplier_payment' | 'purchase_order' | 'price_cut'; threshold: number; enabled: boolean }
type Request = { id: string; kind: Rule['kind']; amount: number; summary: string; status: string; requestedById: string; requestedBy: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string; expired: boolean }
type Data = { currency: string; rules: Rule[]; requests: Request[]; me: string; canDecide: boolean; canRules: boolean }

const KINDS: Record<Rule['kind'], { name: string; percent: boolean; help: string }> = {
  refund: { name: 'Refunds', percent: false, help: 'Refunds of this much or more, from the admin (the till keeps its manager PIN)' },
  supplier_payment: { name: 'Supplier payments', percent: false, help: 'Payments to a supplier of this much or more' },
  purchase_order: { name: 'Purchase orders', percent: false, help: 'Confirming a purchase order worth this much or more' },
  price_cut: { name: 'Price cuts', percent: true, help: 'Lowering a product\'s price by this percent or more' },
}
const STATUS: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Waiting', cls: ui.statusPillWarning }, APPROVED: { label: 'Approved', cls: ui.statusPillSuccess }, REJECTED: { label: 'Turned down', cls: ui.statusPillDanger },
  CANCELLED: { label: 'Withdrawn', cls: '' }, USED: { label: 'Done', cls: '' },
}

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}

export default function AdminApprovals() {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<null | { request: Request; approve: boolean } | { rules: true }>(null)

  useEffect(() => {
    let live = true
    api('/api/admin/approvals').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  const reload = async (message: string) => { setDialog(null); setData(await api('/api/admin/approvals')); setNotice(message) }

  if (!data) return <div className={s.page}>{error ? <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div> : <p className={ui.muted}>Loading…</p>}</div>
  const amount = (r: { kind: Rule['kind']; amount: number }) => money(r.amount, data.currency)
  const waiting = data.requests.filter(r => r.status === 'PENDING')
  const mine = data.requests.filter(r => r.requestedById === data.me && (r.status === 'PENDING' || r.status === 'APPROVED'))
  const decided = data.requests.filter(r => r.status !== 'PENDING')
  const on = data.rules.filter(r => r.enabled)

  const withdraw = async (r: Request) => {
    try { await api('/api/admin/approvals', { method: 'POST', body: JSON.stringify({ action: 'cancel', id: r.id }) }); await reload('Request withdrawn.') } catch (e) { setError(e instanceof Error ? e.message : 'Could not withdraw.') }
  }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Approvals</h1>
          <p className={ui.muted}>{on.length ? <>A second person approves {on.map(r => `${KINDS[r.kind].name.toLowerCase()} from ${KINDS[r.kind].percent ? `${r.threshold}%` : money(r.threshold, data.currency)}`).join(', ')}. Nobody approves their own; an approval is used once, within {7} days.</> : 'No limits are set, so nothing needs approval yet.'}</p>
        </div>
        {data.canRules && <div className={s.actions}><button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ rules: true })}><ShieldCheck size={15} aria-hidden="true" /> Limits</button></div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}

      {data.canDecide && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="waiting-title">
          <h2 id="waiting-title" className={s.caption}>Waiting for a decision ({waiting.length})</h2>
          {waiting.length === 0 ? <p className={ui.empty}>Nothing is waiting.</p> : (
            <table className={`${ui.table} ${s.stack}`}>
              <thead><tr><th scope="col">Request</th><th scope="col">Asked by</th><th scope="col">When</th><th scope="col"><span className={ui.srOnly}>Decide</span></th></tr></thead>
              <tbody>{waiting.map(r => (
                <tr key={r.id}>
                  <th scope="row" className={s.rowHead}>{r.summary}<div className={`${ui.muted} ${s.note}`}>{KINDS[r.kind].name}{KINDS[r.kind].percent ? ` · new price ${amount(r)}` : ''}</div></th>
                  <td data-label="Asked by">{r.requestedBy}</td>
                  <td data-label="When">{new Date(r.createdAt).toLocaleString()}</td>
                  <td className={s.rowActions}>{r.requestedById === data.me ? <span className={ui.muted}>Yours: someone else decides</span> : <>
                    <button className={ui.btn} onClick={() => setDialog({ request: r, approve: true })}><Check size={15} aria-hidden="true" /> Approve</button>
                    <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ request: r, approve: false })}><X size={15} aria-hidden="true" /> Turn down</button>
                  </>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {mine.length > 0 && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="mine-title">
          <h2 id="mine-title" className={s.caption}>Your requests</h2>
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">Request</th><th scope="col">State</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{mine.map(r => (
              <tr key={r.id}>
                <th scope="row" className={s.rowHead}>{r.summary}</th>
                <td data-label="State"><span className={`${ui.statusPill} ${STATUS[r.status].cls}`}>{r.expired ? 'Expired' : STATUS[r.status].label}</span>{r.status === 'APPROVED' && !r.expired && <div className={`${ui.muted} ${s.note}`}>Approved by {r.decidedBy}: do it again now</div>}</td>
                <td className={s.rowActions}><button className={ui.textButtonDanger} onClick={() => withdraw(r)}>Withdraw</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby="decided-title">
        <h2 id="decided-title" className={s.caption}>Decided</h2>
        {decided.length === 0 ? <p className={ui.empty}>Nothing decided yet.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">Request</th><th scope="col">Asked by</th><th scope="col">Decided by</th><th scope="col">State</th></tr></thead>
            <tbody>{decided.slice(0, 100).map(r => (
              <tr key={r.id}>
                <th scope="row" className={s.rowHead}>{r.summary}{r.decisionNote && <div className={`${ui.muted} ${s.note}`}>{r.decisionNote}</div>}</th>
                <td data-label="Asked by">{r.requestedBy}</td>
                <td data-label="Decided by">{r.decidedBy || '-'}{r.decidedAt && <div className={`${ui.muted} ${s.note}`}>{new Date(r.decidedAt).toLocaleString()}</div>}</td>
                <td data-label="State"><span className={`${ui.statusPill} ${STATUS[r.status]?.cls || ''}`}>{r.expired ? 'Expired' : STATUS[r.status]?.label || r.status}</span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>

      {dialog && 'request' in dialog && <DecideDialog request={dialog.request} approve={dialog.approve} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => reload(dialog.approve ? 'Approved. They can go ahead now.' : 'Turned down.')} />}
      {dialog && 'rules' in dialog && <RulesDialog rules={data.rules} currency={data.currency} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => reload('Limits saved.')} />}
    </div>
  )
}

function DecideDialog({ request, approve, askForConfirmation, onClose, onDone }: { request: Request; approve: boolean; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await runReauthed(askForConfirmation, () => api('/api/admin/approvals', { method: 'POST', body: JSON.stringify({ action: 'decide', id: request.id, approve, note }) })); onDone() } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow={approve ? 'APPROVE' : 'TURN DOWN'} title={approve ? 'Approve this request?' : 'Turn down this request?'} description={`${request.summary}. Asked by ${request.requestedBy}.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>{approve ? 'Note (optional)' : 'Why'}<input className={ui.input} value={note} onChange={e => setNote(e.target.value)} maxLength={300} required={!approve} data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={approve ? ui.btn : `${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}>{busy ? 'Saving…' : approve ? 'Approve' : 'Turn down'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function RulesDialog({ rules, currency, askForConfirmation, onClose, onDone }: { rules: Rule[]; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState(() => Object.fromEntries(rules.map(r => [r.kind, { enabled: r.enabled, value: r.threshold ? String(KINDS[r.kind].percent ? r.threshold : r.threshold / 100) : '' }])) as Record<Rule['kind'], { enabled: boolean; value: string }>)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const list = (Object.keys(KINDS) as Rule['kind'][]).map(kind => {
        const n = Number(String(form[kind].value).replace(/,/g, '')) || 0
        return { kind, enabled: form[kind].enabled, threshold: KINDS[kind].percent ? Math.round(n) : Math.round(n * 100) }
      })
      await runReauthed(askForConfirmation, () => api('/api/admin/approvals', { method: 'POST', body: JSON.stringify({ action: 'rules', rules: list }) }))
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="LIMITS" title="What needs a second person" description="Above these limits, the action waits until someone else approves it. The database enforces it, whichever screen or app it comes from." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        {(Object.keys(KINDS) as Rule['kind'][]).map(kind => (
          <fieldset key={kind} className={s.lines}>
            <legend className={ui.fieldLabel}>{KINDS[kind].name}</legend>
            <label className={s.check}><input type="checkbox" checked={form[kind].enabled} onChange={e => setForm({ ...form, [kind]: { ...form[kind], enabled: e.target.checked } })} /> {KINDS[kind].help}</label>
            <label className={s.termsRow}><span>{KINDS[kind].percent ? 'From (%)' : `From (${currency})`}</span><input className={ui.inputCompact} inputMode="decimal" aria-label={`${KINDS[kind].name}: from`} value={form[kind].value} disabled={!form[kind].enabled} onChange={e => setForm({ ...form, [kind]: { ...form[kind], value: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) } })} /></label>
          </fieldset>
        ))}
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save limits'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

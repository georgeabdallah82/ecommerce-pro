'use client'

import { useCallback, useEffect, useState } from 'react'
import { Copy, Pencil } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { MONTHS, fromActuals, spread, sumTo, variance } from '@/lib/budgets'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Budgets (docs/erp-budgets-assets-2026-12.md): the year's plan for each income and expense account,
// month by month, against what the books show so far.

type Row = { accountId: string; code: string; name: string; type: 'INCOME' | 'EXPENSE'; budget: number[]; actual: number[]; lastYear: number[] }
type Data = { year: number; currency: string; monthsDone: number; rows: Row[]; canManage: boolean }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const total = (a: number[]) => a.reduce((n, x) => n + x, 0)
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim() || 0); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN }
const signed = (c: number, cur: string) => c < 0 ? `\u2212${money(-c, cur)}` : money(c, cur)

export default function AdminBudgets() {
  const [current] = useState(() => new Date().getUTCFullYear())
  const [year, setYear] = useState(current)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<null | { kind: 'edit'; row: Row } | { kind: 'copy' }>(null)
  const load = useCallback(async (y: number) => {
    try { setData(await api(`/api/admin/budgets?year=${y}`)); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useEffect(() => {
    let live = true
    api(`/api/admin/budgets?year=${year}`).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [year])

  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the budget…</p></div>
  const cur = data.currency, done = data.monthsDone
  const income = data.rows.filter(r => r.type === 'INCOME'), expenses = data.rows.filter(r => r.type === 'EXPENSE')
  // Income accounts that reduce income (discounts, refunds) are planned and read as amounts, like the books show them.
  const sumRows = (rows: Row[], pick: (r: Row) => number) => rows.reduce((n, r) => n + pick(r), 0)
  const plannedProfit = sumRows(income, r => total(r.budget)) - sumRows(expenses, r => total(r.budget))
  const budgetToDate = (rows: Row[]) => sumRows(rows, r => sumTo(r.budget, done))
  const actualToDate = (rows: Row[]) => sumRows(rows, r => sumTo(r.actual, done))
  const hasBudget = data.rows.some(r => total(r.budget) > 0)
  const save = async (rows: { accountId: string; amounts: number[] }[], message: string) => {
    await api('/api/admin/budgets', { method: 'POST', body: JSON.stringify({ year: data.year, rows }) })
    setDialog(null); await load(data.year); setNotice(message)
  }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Budgets</h1>
          <p className={ui.muted}>Plan what each income and expense account should do this year, month by month, and see how the books compare so far{done && done < 12 ? ` (January to ${MONTHS[done - 1]})` : ''}.</p>
        </div>
        <div className={s.actions}>
          <label className={s.yearPick}>Year <select className={ui.selectCompact} value={year} onChange={e => setYear(Number(e.target.value))}>{[-2, -1, 0, 1].map(d => { const y = current + d; return <option key={y} value={y}>{y}</option> })}</select></label>
          {data.canManage && <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'copy' })}><Copy size={15} aria-hidden="true" /> Start from {data.year - 1}</button>}
        </div>
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        {([['Income', income], ['Expenses', expenses]] as const).map(([label, rows]) => {
          const b = budgetToDate(rows), a = actualToDate(rows), v = variance(label === 'Income' ? 'INCOME' : 'EXPENSE', b, a)
          return <div key={label} className={`${ui.card} ${s.stat} ${b && !v.good ? s.statLate : ''}`}><span>{label} so far</span><strong>{money(a, cur)}</strong><small className={ui.muted}>{b ? `Budget ${money(b, cur)}${v.used !== null ? ` · ${v.used}%` : ''}` : 'No budget set'}</small></div>
        })}
        <div className={`${ui.card} ${s.stat}`}><span>Profit so far</span><strong>{signed(actualToDate(income) - actualToDate(expenses), cur)}</strong><small className={ui.muted}>Budget {signed(budgetToDate(income) - budgetToDate(expenses), cur)}</small></div>
        <div className={`${ui.card} ${s.stat}`}><span>Planned profit for {data.year}</span><strong>{signed(plannedProfit, cur)}</strong></div>
      </div>

      {!hasBudget && <div className={ui.alert} role="note">No budget for {data.year} yet. {data.canManage ? `Start from ${data.year - 1}'s actual figures, or set each account with Edit.` : ''}</div>}

      {([['Income', income], ['Expenses', expenses]] as const).map(([label, rows]) => (
        <div key={label} className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby={`budget-${label}`}>
          <h2 id={`budget-${label}`} className={s.sectionTitle}>{label}</h2>
          <table className={`${ui.table} ${s.stack}`}>
            <thead><tr><th scope="col">Account</th><th scope="col" className={s.num}>Budget {data.year}</th><th scope="col" className={s.num}>Budget so far</th><th scope="col" className={s.num}>Actual so far</th><th scope="col" className={s.num}>Difference</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{rows.map(r => {
              const b = sumTo(r.budget, done), a = sumTo(r.actual, done), v = variance(r.type, b, a)
              return (
                <tr key={r.accountId}>
                  <th scope="row" className={s.rowHead}>{r.code} {r.name}</th>
                  <td data-label={`Budget ${data.year}`} className={s.num}>{total(r.budget) ? money(total(r.budget), cur) : '-'}</td>
                  <td data-label="Budget so far" className={s.num}>{b ? money(b, cur) : '-'}</td>
                  <td data-label="Actual so far" className={s.num}>{signed(a, cur)}</td>
                  <td data-label="Difference" className={`${s.num} ${b ? (v.good ? s.paid : s.late) : ''}`}>{b ? `${signed(v.diff, cur)}${v.used !== null ? ` (${v.used}%)` : ''}` : '-'}</td>
                  <td className={s.rowActions}>{data.canManage && <button className={ui.textLink} onClick={() => setDialog({ kind: 'edit', row: r })} aria-label={`Edit the budget for ${r.name}`}><Pencil size={14} aria-hidden="true" /> Edit</button>}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      ))}

      {dialog?.kind === 'edit' && <EditDialog row={dialog.row} year={data.year} currency={cur} onClose={() => setDialog(null)} onSave={amounts => save([{ accountId: dialog.row.accountId, amounts }], `Budget for ${dialog.row.name} saved.`)} />}
      {dialog?.kind === 'copy' && <CopyDialog data={data} onClose={() => setDialog(null)} onSave={(rows, pct) => save(rows, `Budget for ${data.year} set from ${data.year - 1}${pct ? ` ${pct > 0 ? '+' : ''}${pct}%` : ''}.`)} />}
    </div>
  )
}

function EditDialog({ row, year, currency, onClose, onSave }: { row: Row; year: number; currency: string; onClose: () => void; onSave: (amounts: number[]) => Promise<void> }) {
  const [months, setMonths] = useState(row.budget.map(c => c ? (c / 100).toFixed(2) : ''))
  const [annual, setAnnual] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cents = months.map(toCents)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { if (cents.some(c => !Number.isFinite(c))) throw new Error('Each month needs an amount (or empty).'); await onSave(cents) } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow={`BUDGET ${year}`} title={`${row.code} ${row.name}`} description={`${row.type === 'INCOME' ? 'What you plan to earn' : 'What you plan to spend'} each month. Last year: ${money(total(row.lastYear), currency)}.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.countSearch}>
          <label className={`${ui.fieldLabel} ${s.grow}`}>For the whole year ({currency})<input className={ui.input} inputMode="decimal" value={annual} onChange={e => setAnnual(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14))} placeholder="Spread evenly" data-autofocus /></label>
          <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} disabled={!Number.isFinite(toCents(annual)) || !annual} onClick={() => setMonths(spread(toCents(annual)).map(c => (c / 100).toFixed(2)))}>Spread over 12 months</button>
        </div>
        <fieldset className={s.monthGrid}>
          <legend className={ui.fieldLabel}>Month by month</legend>
          {MONTHS.map((m, i) => (
            <label key={m} className={ui.fieldLabel}>{m}<input className={ui.input} inputMode="decimal" value={months[i]} onChange={e => setMonths(months.map((x, j) => j === i ? e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) : x))} /></label>
          ))}
        </fieldset>
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Year</span><strong>{money(cents.reduce((n, c) => n + (Number.isFinite(c) ? c : 0), 0), currency)}</strong></div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function CopyDialog({ data, onClose, onSave }: { data: Data; onClose: () => void; onSave: (rows: { accountId: string; amounts: number[] }[], pct: number) => Promise<void> }) {
  const [pct, setPct] = useState('0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const p = Number(pct)
  const rows = data.rows.filter(r => total(r.lastYear) > 0).map(r => ({ accountId: r.accountId, amounts: fromActuals(r.lastYear.map(x => Math.max(0, x)), Number.isFinite(p) ? p : 0) }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { if (!Number.isFinite(p) || p < -90 || p > 500) throw new Error('A change from -90% to +500%.'); await onSave(rows, p) } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow={`BUDGET ${data.year}`} title={`Start from ${data.year - 1}`} description={`Each account's budget becomes what the books show for the same month of ${data.year - 1}, changed by the percentage you choose. Accounts with nothing last year are left as they are.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Change (%)<input className={ui.input} inputMode="numeric" value={pct} onChange={e => setPct(e.target.value.replace(/[^0-9-]/g, '').slice(0, 4))} data-autofocus /></label>
        <p className={ui.muted}>{rows.length ? `${rows.length} account${rows.length === 1 ? '' : 's'} will be set.` : `The books show nothing for ${data.year - 1}.`}</p>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy || !rows.length}>{busy ? 'Saving…' : 'Set the budget'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

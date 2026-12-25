'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, ListChecks, Lock, LockOpen, Plus, RefreshCw, Trash2, Undo2 } from 'lucide-react'
import Link from '@/components/admin-link'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Books (docs/erp-accounting-2026-12.md): profit and loss, balance sheet, the journal, any
// account's ledger, tax collected, and month close. Entries come from the shop's own records (lib/accounting-sync.ts);
// people add manual ones for what those records don't show.

type Account = { id: string; code: string; name: string; type: string; systemKey: string | null }
type Row = { accountId: string; code: string; name: string; amount: number }
type Summary = {
  from: string; to: string; currency: string; lastSync: { ranAt: string; entries: number } | null; accounts: Account[]
  months: { month: string; entries: number; closedAt: string | null }[]
  profitAndLoss: { income: Row[]; expenses: Row[]; totalIncome: number; cogs: number; grossProfit: number; totalExpenses: number; netProfit: number }
  balanceSheet: { assets: Row[]; liabilities: Row[]; equity: Row[]; profitToDate: number; totalAssets: number; totalLiabilities: number; totalEquity: number; balanced: boolean }
  canManage: boolean; canReopen: boolean
}
type Entry = { id: string; number: string; date: string; memo: string; source: string; documentKey: string; lines: { code: string; name: string; debit: number; credit: number }[] }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const SOURCES: Record<string, string> = { sale: 'Sales', payment: 'Paid ahead', refund: 'Refunds', restock: 'Returned to stock', bill: 'Supplier bills', supplier_payment: 'Supplier payments', expense: 'Running costs', cash_movement: 'Till cash', shift: 'Till closing', account_payment: 'Customer accounts', manual: 'Manual' }

export default function AdminBooks() {
  const askForConfirmation = useReauth()
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [tab, setTab] = useState<'report' | 'journal' | 'ledger' | 'tax' | 'vat' | 'forecast' | 'months'>('report')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [entryOpen, setEntryOpen] = useState(false)
  const range = `from=${from}&to=${to}`

  useEffect(() => {
    let live = true
    api(`/api/admin/books?view=summary&${range}`).then(d => { if (live) { setSummary(d); setError('') } }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [range, reload])

  const act = async (body: object, message: string) => {
    setBusy(true); setNotice(''); setError('')
    try {
      await runReauthed(askForConfirmation, () => api('/api/admin/books', { method: 'POST', body: JSON.stringify(body) }))
      // The new numbers first, then the notice: they appear together.
      setSummary(await api(`/api/admin/books?view=summary&${range}`))
      setReload(n => n + 1)
      setNotice(message)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }

  if (!summary) return <div className={s.page}>{error ? <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div> : <p className={ui.muted}>Bringing the books up to date…</p>}</div>
  const cur = summary.currency
  const p = summary.profitAndLoss, b = summary.balanceSheet

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Books</h1>
          <p className={ui.muted}>Kept from your orders, till sales, refunds, supplier bills and payments, running costs and the till&apos;s cash. {summary.lastSync && <>Up to date as of {new Date(summary.lastSync.ranAt).toLocaleString()}.</>}</p>
        </div>
        <div className={s.actions}>
          <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/books/setup"><ListChecks size={15} aria-hidden="true" /> Set up the books</Link>
          {summary.canManage && <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => act({ action: 'sync' }, 'The books are up to date.')}><RefreshCw size={15} aria-hidden="true" /> Bring up to date</button>}
          {summary.canManage && <button className={ui.btn} onClick={() => setEntryOpen(true)}><Plus size={15} aria-hidden="true" /> Manual entry</button>}
        </div>
      </div>

      <div className={`${ui.card} ${s.statementHead}`}>
        <label>From<input className={ui.inputCompact} type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
        <label>To<input className={ui.inputCompact} type="date" value={to} min={from} max={today} onChange={e => setTo(e.target.value)} /></label>
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}
      {error && <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>}

      <div className={s.tabs} role="tablist" aria-label="Books">
        {([['report', 'Profit & balance sheet'], ['journal', 'Journal'], ['ledger', 'Account ledger'], ['tax', 'Tax collected'], ['vat', 'VAT summary'], ['forecast', 'Cash forecast'], ['months', 'Months']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? s.tabOn : s.tab} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'report' && (
        <>
          <div className={s.cardRow}>
            <div className={`${ui.card} ${s.stat}`}><span>Income</span><strong>{money(p.totalIncome, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat}`}><span>Gross profit</span><strong>{money(p.grossProfit, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat} ${p.netProfit < 0 ? s.statLate : ''}`}><span>Net profit</span><strong>{money(p.netProfit, cur)}</strong></div>
            <div className={`${ui.card} ${s.stat}`}><span>Cash and bank on {to}</span><strong>{money(b.assets.filter(a => ['1000', '1010'].includes(a.code)).reduce((n, a) => n + a.amount, 0), cur)}</strong></div>
          </div>
          <div className={s.twoUp}>
            <Statement title={`Profit and loss, ${from} to ${to}`} cur={cur} groups={[
              { label: 'Income', rows: p.income, total: p.totalIncome },
              { label: 'Costs', rows: p.expenses, total: p.totalExpenses },
            ]} result={{ label: 'Net profit', amount: p.netProfit }} />
            <Statement title={`Balance sheet on ${to}`} cur={cur} groups={[
              { label: 'What the shop has', rows: b.assets, total: b.totalAssets },
              { label: 'What it owes', rows: b.liabilities, total: b.totalLiabilities },
              { label: 'Owner', rows: [...b.equity, { accountId: 'profit', code: '', name: 'Profit to date', amount: b.profitToDate }], total: b.totalEquity },
            ]} result={{ label: b.balanced ? 'Balanced: has = owes + owner' : 'Not balanced', amount: b.totalAssets - b.totalLiabilities - b.totalEquity }} />
          </div>
        </>
      )}
      {tab === 'journal' && <Journal range={range} cur={cur} canManage={summary.canManage} reload={reload} onReverse={(id, number) => act({ action: 'reverse', id }, `${number} reversed.`)} />}
      {tab === 'ledger' && <Ledger accounts={summary.accounts} range={range} cur={cur} reload={reload} />}
      {tab === 'tax' && <Tax range={range} cur={cur} reload={reload} />}
      {tab === 'vat' && <Vat cur={cur} reload={reload} today={today} />}
      {tab === 'forecast' && <Forecast cur={cur} reload={reload} />}
      {tab === 'months' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Months">
          <p className={ui.muted} style={{ marginTop: 0 }}>Closing a month that has ended brings the books up to date and locks it: nothing can be dated in it any more, not entries, supplier bills or payments. Anything that happens later lands on the first open day. Only the owner can reopen a month. <strong>Month-end pack</strong> downloads one Excel file for your accountant: profit and loss, balance sheet, trial balance, journal, VAT, and who owes what at the month&apos;s end.</p>
          <table className={ui.table}>
            <caption className={ui.srOnly}>Months of the books</caption>
            <thead><tr><th scope="col">Month</th><th scope="col" className={s.num}>Entries</th><th scope="col">State</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>
              {summary.months.length === 0 && <tr><td colSpan={4} className={ui.muted}>No entries yet.</td></tr>}
              {summary.months.map(m => (
                <tr key={m.month}>
                  <th scope="row" className={s.rowHead}>{m.month}</th>
                  <td className={s.num}>{m.entries}</td>
                  <td>{m.closedAt ? <span className={`${ui.statusPill} ${ui.statusPillSuccess}`}>Closed {new Date(m.closedAt).toLocaleDateString()}</span> : m.month >= today.slice(0, 7) ? 'This month' : 'Open'}</td>
                  <td className={s.rowActions}>
                    {m.month <= today.slice(0, 7) && <a className={ui.textLink} href={`/api/admin/books?view=pack&month=${m.month}`} download aria-label={`Download the month-end pack for ${m.month} (Excel)`}><Download size={14} aria-hidden="true" /> Month-end pack</a>}
                    {!m.closedAt && m.month < today.slice(0, 7) && summary.canManage && <button className={ui.textLink} disabled={busy} onClick={() => act({ action: 'close', month: m.month }, `${m.month} is closed.`)}><Lock size={14} aria-hidden="true" /> Close</button>}
                    {m.closedAt && summary.canReopen && <button className={ui.textButtonDanger} disabled={busy} onClick={() => act({ action: 'reopen', month: m.month }, `${m.month} is open again.`)}><LockOpen size={14} aria-hidden="true" /> Reopen</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {entryOpen && <ManualEntry accounts={summary.accounts} cur={cur} today={today} askForConfirmation={askForConfirmation} onClose={() => setEntryOpen(false)} onDone={n => { setEntryOpen(false); setReload(x => x + 1); setNotice(`Entry ${n} posted.`) }} />}
    </div>
  )
}

function Statement({ title, cur, groups, result }: { title: string; cur: string; groups: { label: string; rows: Row[]; total: number }[]; result: { label: string; amount: number } }) {
  return (
    <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Statement">
      <table className={ui.table}>
        <caption className={s.caption}>{title}</caption>
        {groups.map(g => (
          <tbody key={g.label}>
            <tr><th scope="rowgroup" colSpan={2} className={s.groupHead}>{g.label}</th></tr>
            {g.rows.filter(r => r.amount !== 0).map(r => <tr key={r.accountId}><th scope="row" className={s.rowHead}>{r.code && <span className={ui.muted}>{r.code} </span>}{r.name}</th><td className={s.num}>{money(r.amount, cur)}</td></tr>)}
            <tr className={s.totalRow}><th scope="row" className={s.rowHead}>Total {g.label.toLowerCase()}</th><td className={s.num}>{money(g.total, cur)}</td></tr>
          </tbody>
        ))}
        <tfoot><tr className={s.totalRow}><th scope="row" className={s.rowHead}>{result.label}</th><td className={s.num}><strong>{money(result.amount, cur)}</strong></td></tr></tfoot>
      </table>
    </div>
  )
}

function Journal({ range, cur, canManage, reload, onReverse }: { range: string; cur: string; canManage: boolean; reload: number; onReverse: (id: string, number: string) => void }) {
  const [source, setSource] = useState('')
  const [q, setQ] = useState('')
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const query = `view=journal&${range}${source ? `&source=${source}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`
  useEffect(() => {
    let live = true
    api(`/api/admin/books?${query}`).then(d => { if (live) setEntries(d.entries) }, () => { if (live) setEntries([]) })
    return () => { live = false }
  }, [query, reload])
  const reversed = useMemo(() => new Set((entries || []).filter(e => e.documentKey.endsWith(':reversal')).map(e => e.documentKey.slice(7, -9))), [entries])
  return (
    <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Journal">
      <div className={s.statementHead} style={{ marginBottom: 10 }}>
        <label>Kind<select className={ui.selectCompact} value={source} onChange={e => setSource(e.target.value)}><option value="">All</option>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Search entries<input className={ui.inputCompact} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Number or words" /></label>
      </div>
      {!entries ? <p className={ui.muted}>Loading…</p> : entries.length === 0 ? <p className={ui.empty}>No entries in these dates.</p> : (
        <table className={ui.table}>
          <caption className={ui.srOnly}>Journal entries</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Entry and account</th><th scope="col" className={s.num}>Debit</th><th scope="col" className={s.num}>Credit</th></tr></thead>
          {entries.map(e => (
            <tbody key={e.id} className={s.entry}>
              <tr>
                <td rowSpan={e.lines.length + 1}>{e.date}</td>
                <th scope="row" colSpan={3} className={s.rowHead}>{e.number} · {e.memo} <span className={`${ui.muted} ${s.note}`}>({SOURCES[e.source] || e.source})</span>
                  {canManage && e.source === 'manual' && e.documentKey === `manual:${e.number}` && !reversed.has(e.number) && <button className={ui.textLink} style={{ marginLeft: 10 }} onClick={() => onReverse(e.id, e.number)}><Undo2 size={13} aria-hidden="true" /> Reverse</button>}
                </th>
              </tr>
              {e.lines.map((l, i) => <tr key={i}><td className={l.credit ? s.creditLine : undefined}>{l.code} {l.name}</td><td className={s.num}>{l.debit ? money(l.debit, cur) : ''}</td><td className={s.num}>{l.credit ? money(l.credit, cur) : ''}</td></tr>)}
            </tbody>
          ))}
        </table>
      )}
    </div>
  )
}

function Ledger({ accounts, range, cur, reload }: { accounts: Account[]; range: string; cur: string; reload: number }) {
  const [account, setAccount] = useState(accounts.find(a => a.systemKey === 'cash')?.id || accounts[0]?.id || '')
  const [data, setData] = useState<{ opening: number; closing: number; rows: { date: string; number: string; memo: string; debit: number; credit: number; balance: number }[]; truncated: boolean } | null>(null)
  const query = `view=ledger&account=${account}&${range}`
  useEffect(() => {
    let live = true
    api(`/api/admin/books?${query}`).then(d => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [query, reload])
  return (
    <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Account ledger">
      <div className={s.statementHead} style={{ marginBottom: 10 }}>
        <label>Account<select className={ui.selectCompact} value={account} onChange={e => setAccount(e.target.value)}>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></label>
        <a className={`${ui.btn} ${ui.btnSecondary}`} href={`/api/admin/books?${query}&format=csv`} download><Download size={15} aria-hidden="true" /> CSV</a>
      </div>
      {data && (
        <table className={ui.table}>
          <caption className={ui.srOnly}>Account ledger</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col">What</th><th scope="col" className={s.num}>Debit</th><th scope="col" className={s.num}>Credit</th><th scope="col" className={s.num}>Balance</th></tr></thead>
          <tbody>
            <tr><td colSpan={5}><strong>Opening balance</strong></td><td className={s.num}><strong>{money(data.opening, cur)}</strong></td></tr>
            {data.rows.map((r, i) => <tr key={i}><td>{r.date}</td><td>{r.number}</td><td>{r.memo}</td><td className={s.num}>{r.debit ? money(r.debit, cur) : ''}</td><td className={s.num}>{r.credit ? money(r.credit, cur) : ''}</td><td className={s.num}>{money(r.balance, cur)}</td></tr>)}
            <tr className={s.totalRow}><td colSpan={5}><strong>Closing balance</strong></td><td className={s.num}><strong>{money(data.closing, cur)}</strong></td></tr>
          </tbody>
        </table>
      )}
      {data?.truncated && <p className={ui.muted}>Showing the first 5,000 lines: choose shorter dates to see the rest.</p>}
    </div>
  )
}

function Tax({ range, cur, reload }: { range: string; cur: string; reload: number }) {
  const [rows, setRows] = useState<{ month: string; collected: number; reversed: number; net: number }[] | null>(null)
  useEffect(() => {
    let live = true
    api(`/api/admin/books?view=tax&${range}`).then(d => { if (live) setRows(d.months) }, () => { if (live) setRows([]) })
    return () => { live = false }
  }, [range, reload])
  return (
    <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Tax collected">
      {!rows ? <p className={ui.muted}>Loading…</p> : rows.length === 0 ? <p className={ui.empty}>No tax collected in these dates.</p> : (
        <table className={ui.table}>
          <caption className={ui.srOnly}>Tax collected by month</caption>
          <thead><tr><th scope="col">Month</th><th scope="col" className={s.num}>Collected on sales</th><th scope="col" className={s.num}>Given back</th><th scope="col" className={s.num}>Net to declare</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.month}><th scope="row" className={s.rowHead}>{r.month}</th><td className={s.num}>{money(r.collected, cur)}</td><td className={s.num}>{money(r.reversed, cur)}</td><td className={s.num}><strong>{money(r.net, cur)}</strong></td></tr>)}</tbody>
        </table>
      )}
    </div>
  )
}

// The VAT summary for a quarter (docs/vat-summary-2026-12.md): VAT collected less VAT paid, by where it came from.
type VatPart = { source: string; name: string; amount: number }
type VatData = { collected: VatPart[]; paid: VatPart[]; totalCollected: number; totalPaid: number; toPay: number; from: string; to: string }
function quarters(today: string, count = 8) {
  const [y, m] = today.split('-').map(Number)
  let q = Math.floor((m - 1) / 3), year = y
  const out: { from: string; to: string; label: string }[] = []
  for (let i = 0; i < count; i++) {
    const last = new Date(Date.UTC(year, q * 3 + 3, 0)).getUTCDate()
    out.push({ from: `${year}-${String(q * 3 + 1).padStart(2, '0')}-01`, to: `${year}-${String(q * 3 + 3).padStart(2, '0')}-${last}`, label: `Q${q + 1} ${year}` })
    q -= 1; if (q < 0) { q = 3; year -= 1 }
  }
  return out
}
function Vat({ cur, reload, today }: { cur: string; reload: number; today: string }) {
  const options = useMemo(() => quarters(today), [today])
  const [pick, setPick] = useState(0)
  const [data, setData] = useState<VatData | null>(null)
  const q = options[pick]
  const range = `from=${q.from}&to=${q.to}`
  useEffect(() => {
    let live = true
    api(`/api/admin/books?view=vat&${range}`).then(d => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [range, reload])
  const part = (title: string, rows: VatPart[], total: number, id: string) => (
    <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-labelledby={id}>
      <h2 id={id} className={s.sectionTitle}>{title}</h2>
      {rows.length === 0 ? <p className={ui.empty}>None in this quarter.</p> : (
        <table className={ui.table}>
          <thead><tr><th scope="col">From</th><th scope="col" className={s.num}>Amount</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.source}><th scope="row" className={s.rowHead}>{r.name}</th><td className={s.num}>{money(r.amount, cur)}</td></tr>)}</tbody>
          <tfoot><tr><th scope="row" className={s.rowHead}>Total</th><td className={s.num}><strong>{money(total, cur)}</strong></td></tr></tfoot>
        </table>
      )}
    </div>
  )
  return (
    <div className={s.page}>
      <div className={s.filter}>
        <label>Quarter <select className={ui.selectCompact} value={pick} onChange={e => setPick(Number(e.target.value))}>{options.map((o, i) => <option key={o.label} value={i}>{o.label}</option>)}</select></label>
        <a className={`${ui.btn} ${ui.btnSecondary}`} href={`/api/admin/books?view=vat&${range}&format=csv`}><Download size={15} aria-hidden="true" /> CSV</a>
      </div>
      {!data ? <p className={ui.muted}>Loading…</p> : <>
        <div className={s.cardRow}>
          <div className={`${ui.card} ${s.stat}`}><span>VAT collected</span><strong>{money(data.totalCollected, cur)}</strong></div>
          <div className={`${ui.card} ${s.stat}`}><span>VAT paid</span><strong>{money(data.totalPaid, cur)}</strong></div>
          <div className={`${ui.card} ${s.stat}`}><span>{data.toPay >= 0 ? 'VAT to pay' : 'VAT to reclaim'}</span><strong>{money(Math.abs(data.toPay), cur)}</strong></div>
        </div>
        {part('VAT collected', data.collected, data.totalCollected, 'vat-collected')}
        {part('VAT paid (to reclaim)', data.paid, data.totalPaid, 'vat-paid')}
        <p className={ui.muted}>From the books for {q.label} ({q.from} to {q.to}). Press &quot;Bring up to date&quot; first so the latest sales, invoices and bills are in. VAT paid counts only bills where you entered the VAT.</p>
      </>}
    </div>
  )
}

// The cash forecast (docs/cash-forecast-2026-12.md): cash now, then week by week what is expected in and out.
type FlowItem = { date: string; amount: number; label: string; kind: 'customer' | 'repeat' | 'bill' | 'repeatBill' | 'cost' | 'payroll'; late?: boolean }
type ForecastData = { opening: number; totalIn: number; totalOut: number; lowest: { start: string; closing: number }; weeks: { start: string; end: string; in: number; out: number; net: number; closing: number; items: FlowItem[] }[] }
const KIND: Record<FlowItem['kind'], string> = { customer: 'Customer owes', repeat: 'Repeat invoice', bill: 'Supplier bill', repeatBill: 'Repeat bill', cost: 'Running cost', payroll: 'Salaries' }
function Forecast({ cur, reload }: { cur: string; reload: number }) {
  const [data, setData] = useState<ForecastData | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api('/api/admin/books?view=forecast').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [reload])
  if (error) return <div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div>
  if (!data) return <p className={ui.muted}>Loading…</p>
  const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return (
    <div className={s.page}>
      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Cash now</span><strong>{money(data.opening, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Coming in, 12 weeks</span><strong>{money(data.totalIn, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Going out, 12 weeks</span><strong>{money(data.totalOut, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Lowest point</span><strong className={data.lowest.closing < 0 ? s.late : undefined}>{money(data.lowest.closing, cur)}</strong><span className={ui.muted}>week of {short(data.lowest.start)}</span></div>
      </div>
      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Cash forecast by week">
        <table className={ui.table}>
          <caption className={ui.srOnly}>Cash expected in and out, week by week</caption>
          <thead><tr><th scope="col">Week of</th><th scope="col" className={s.num}>Coming in</th><th scope="col" className={s.num}>Going out</th><th scope="col" className={s.num}>Cash at the end</th><th scope="col">What</th></tr></thead>
          <tbody>{data.weeks.map(w => (
            <tr key={w.start}>
              <th scope="row" className={s.rowHead}>{short(w.start)}</th>
              <td className={s.num}>{w.in ? money(w.in, cur) : '-'}</td>
              <td className={s.num}>{w.out ? money(w.out, cur) : '-'}</td>
              <td className={`${s.num} ${w.closing < 0 ? s.late : ''}`}><strong>{money(w.closing, cur)}</strong></td>
              <td>{w.items.length === 0 ? <span className={ui.muted}>Nothing expected</span> : <details><summary>{w.items.length} item{w.items.length === 1 ? '' : 's'}{w.items.some(i => i.late) ? ', some late' : ''}</summary>
                <ul className={s.setupList}>{[...w.items].sort((a, b) => b.amount - a.amount).slice(0, 20).map((i, k) => <li key={k}>{KIND[i.kind]}: {i.label}, {i.kind === 'bill' || i.kind === 'repeatBill' || i.kind === 'cost' || i.kind === 'payroll' ? '−' : '+'}{money(i.amount, cur)}{i.late ? ` (late, was due ${short(i.date)})` : ` on ${short(i.date)}`}</li>)}{w.items.length > 20 && <li className={ui.muted}>And {w.items.length - 20} smaller ones</li>}</ul>
              </details>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className={ui.muted}>From what the records already say: what customers owe on their due dates, repeat invoices paid by each customer&apos;s terms, supplier bills on their due dates and running costs on their days. Late amounts are counted in this week. Sales not made yet are not included. Cash now is the till, the bank and card payments still to arrive, from the books.</p>
    </div>
  )
}

function ManualEntry({ accounts, cur, today, askForConfirmation, onClose, onDone }: { accounts: Account[]; cur: string; today: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: (number: string) => void }) {
  const [date, setDate] = useState(today)
  const [memo, setMemo] = useState('')
  const [lines, setLines] = useState([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const d = lines.reduce((n, l) => n + (toCents(l.debit) || 0), 0), c = lines.reduce((n, l) => n + (toCents(l.credit) || 0), 0)
  const set = (i: number, patch: object) => setLines(lines.map((l, j) => j === i ? { ...l, ...patch } : l))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const r = await runReauthed(askForConfirmation, () => api('/api/admin/books', { method: 'POST', body: JSON.stringify({ action: 'entry', date, memo, lines: lines.map(l => ({ accountId: l.accountId, debit: toCents(l.debit) || 0, credit: toCents(l.credit) || 0 })) }) }))
      onDone(r.entry.number)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not post.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="MANUAL ENTRY" title="Post a manual entry" description="For what the shop's records don't show: opening balances, the owner putting money in, a loan, a correction. Debits must equal credits." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Date<input className={ui.input} type="date" value={date} max={today} onChange={e => setDate(e.target.value)} required /></label>
          <label className={ui.fieldLabel}>What it is for<input className={ui.input} value={memo} onChange={e => setMemo(e.target.value)} minLength={3} maxLength={200} required data-autofocus /></label>
        </div>
        <fieldset className={s.lines}>
          <legend className={ui.fieldLabel}>Lines</legend>
          {lines.map((l, i) => (
            <div key={i} className={s.entryLine}>
              <select className={ui.input} aria-label={`Line ${i + 1} account`} value={l.accountId} onChange={e => set(i, { accountId: e.target.value })} required><option value="">Account…</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select>
              <input className={ui.input} aria-label={`Line ${i + 1} debit`} placeholder="Debit" inputMode="decimal" value={l.debit} onChange={e => set(i, { debit: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14), credit: '' })} />
              <input className={ui.input} aria-label={`Line ${i + 1} credit`} placeholder="Credit" inputMode="decimal" value={l.credit} onChange={e => set(i, { credit: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14), debit: '' })} />
              <button type="button" className={ui.iconBtn} aria-label={`Remove line ${i + 1}`} disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden="true" /></button>
            </div>
          ))}
          <button type="button" className={ui.textLink} disabled={lines.length >= 50} onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}><Plus size={14} aria-hidden="true" /> Add a line</button>
        </fieldset>
        <div className={s.totalsLine}><span>Debits {money(d, cur)}</span><span>Credits {money(c, cur)}</span><strong className={d !== c ? s.late : undefined}>{d === 0 && c === 0 ? 'Enter the amounts' : d === c ? 'Balanced' : `Off by ${money(Math.abs(d - c), cur)}`}</strong></div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy || d !== c || d === 0}>{busy ? 'Posting…' : 'Post entry'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

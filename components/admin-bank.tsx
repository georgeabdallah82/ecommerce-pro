'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCheck, FileUp, Landmark, Plus, Undo2, Wand2 } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Bank reconciliation (docs/erp-bank-reconciliation-2026-12.md): the bank's statement, line by line,
// matched to the books' Bank account; what the bank shows that the books don't (explained here: bank charges, card
// payouts, cash paid in), and what the books have that the bank hasn't shown yet. Then "reconciled up to" a day.

type Match = { journalLineId: string; amount: number; explained: boolean; date?: string; memo?: string; number?: string }
type Line = { id: string; date: string; description: string; reference: string | null; amount: number; matched: number; left: number; locked: boolean; matches: Match[] }
type Book = { id: string; date: string; amount: number; memo: string; number: string; source: string }
type Rec = { id?: string; throughDate: string | null; statementBalance: number; bookBalance: number; outstanding: number; at: string }
type Account = { id: string; code: string; name: string; systemKey: string | null }
type Data = { currency: string; accountName: string; bookBalance: number; open: Line[]; matched: Line[]; bookOpen: Book[]; bookOpenCount: number; bookOpenTotal: number; last: Rec | null; history: Rec[]; accounts: Account[]; canManage: boolean; canUndo: boolean }
type Dialog = null | { kind: 'import' } | { kind: 'add' } | { kind: 'match'; line: Line } | { kind: 'explain'; line: Line } | { kind: 'reconcile' } | { kind: 'undo' }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const post = (body: object) => api('/api/admin/bank', { method: 'POST', body: JSON.stringify(body) })
const today = () => new Date().toISOString().slice(0, 10)
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const signed = (c: number, cur: string) => c < 0 ? `\u2212${money(-c, cur)}` : money(c, cur)

// What a line the books don't have usually is, in the order a shop meets them.
const EXPLAIN_FIRST: { key: string; label: string }[] = [
  { key: 'bank_charges', label: 'Bank charges or fees' }, { key: 'card', label: 'Card payout (money from card sales)' }, { key: 'cash', label: 'Cash paid in, or taken out as cash' },
  { key: 'equity', label: 'The owner put money in' }, { key: 'drawings', label: 'The owner took money out' }, { key: 'running_costs', label: 'A running cost (rent, power, internet)' },
  { key: 'supplier_costs', label: 'Paid a supplier (no bill entered)' }, { key: 'sales', label: 'A sale not in the shop' },
]

export default function AdminBank() {
  const askForConfirmation = useReauth()
  const confirm = useConfirm()
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<'open' | 'books' | 'matched' | 'history'>('open')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try { setData(await api('/api/admin/bank')); setLoadError('') } catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/bank').then(d => { if (live) setData(d) }, e => { if (live) setLoadError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])

  if (loadError) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{loadError} <button className={ui.textLink} onClick={() => void load()}>Try again</button></div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the bank…</p></div>
  const cur = data.currency
  const done = async (message: string) => { setDialog(null); await load(); setNotice(message) }
  const quick = async (key: string, body: object, message: (d: any) => string) => {
    setBusy(key); setNotice('')
    try { const d = await runReauthed(askForConfirmation, () => post(body)); await load(); setNotice(message(d)) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy('') }
  }
  const openTotal = data.open.reduce((n, l) => n + l.left, 0)

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Bank reconciliation</h1>
          <p className={ui.muted}>Import the bank&apos;s statement and match each line to the books, so every dollar the books say came in or went out really did. Lines the books don&apos;t have (bank charges, card payouts) are explained here.</p>
        </div>
        {data.canManage && (
          <div className={s.actions}>
            <button className={ui.btn} onClick={() => setDialog({ kind: 'import' })}><FileUp size={15} aria-hidden="true" /> Import statement</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'add' })}><Plus size={15} aria-hidden="true" /> Add a line</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={!!busy || !data.open.length} onClick={() => void quick('auto', { action: 'auto-match' }, d => d.matched ? `${d.matched} line${d.matched === 1 ? '' : 's'} matched.` : 'No line has exactly one book entry for the same amount within a week. Match the rest by hand.')}><Wand2 size={15} aria-hidden="true" /> {busy === 'auto' ? 'Matching…' : 'Match automatically'}</button>
            <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setDialog({ kind: 'reconcile' })}><CheckCheck size={15} aria-hidden="true" /> Reconcile</button>
          </div>
        )}
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>{data.accountName} in the books</span><strong>{signed(data.bookBalance, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat} ${data.open.length ? s.statLate : ''}`}><span>Statement lines to match</span><strong>{data.open.length}</strong>{data.open.length > 0 && <small className={ui.muted}>{signed(openTotal, cur)}</small>}</div>
        <div className={`${ui.card} ${s.stat}`}><span>In the books, not on a statement</span><strong>{data.bookOpenCount}</strong>{data.bookOpenCount > 0 && <small className={ui.muted}>{signed(data.bookOpenTotal, cur)}</small>}</div>
        <div className={`${ui.card} ${s.stat}`}><span>Reconciled up to</span><strong>{data.last?.throughDate || 'Not yet'}</strong>{data.last && <small className={ui.muted}>Bank said {signed(data.last.statementBalance, cur)}</small>}</div>
      </div>

      <div className={s.tabs} role="tablist" aria-label="Bank reconciliation">
        {([['open', `To match (${data.open.length})`], ['books', 'Not on the statement'], ['matched', 'Matched'], ['history', 'Reconciliations']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? s.tabOn : s.tab} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'open' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Statement lines to match">
          {data.open.length === 0 ? <p className={ui.empty}>{data.matched.length ? 'Every statement line is matched.' : 'No statement imported yet. Export a CSV from your online banking and import it.'}</p> : (
            <table className={`${ui.table} ${s.stack}`}>
              <caption className={ui.srOnly}>Statement lines not yet matched to the books</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">On the statement</th><th scope="col" className={s.num}>Amount</th><th scope="col" className={s.num}>Left to match</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>
                {data.open.map(l => (
                  <tr key={l.id}>
                    <th scope="row" className={s.rowHead}>{l.date}</th>
                    <td data-label="On the statement" className={s.noteCell}>{l.description}{l.reference && <div className={`${ui.muted} ${s.note}`}>Ref. {l.reference}</div>}</td>
                    <td data-label="Amount" className={`${s.num} ${l.amount > 0 ? s.paid : ''}`}>{signed(l.amount, cur)}</td>
                    <td data-label="Left to match" className={s.num}>{l.left !== l.amount ? signed(l.left, cur) : '-'}</td>
                    <td className={s.rowActions}>
                      {data.canManage && !l.locked && <>
                        <button className={ui.textLink} onClick={() => setDialog({ kind: 'match', line: l })}>Match</button>
                        <button className={ui.textLink} onClick={() => setDialog({ kind: 'explain', line: l })}>Explain</button>
                        {l.matches.length > 0
                          ? <button className={ui.textButtonDanger} disabled={!!busy} onClick={() => void quick(`u${l.id}`, { action: 'unmatch', statementLineId: l.id }, () => 'Unmatched.')}>Unmatch</button>
                          : <button className={ui.textButtonDanger} disabled={!!busy} onClick={async () => { if (await confirm({ title: 'Delete this statement line?', message: `${l.date}, ${signed(l.amount, cur)}: ${l.description}. Only for a line imported or typed by mistake.`, confirmLabel: 'Delete line' })) void quick(`d${l.id}`, { action: 'delete-line', id: l.id }, () => 'Line deleted.') }}>Delete</button>}
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'books' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Book entries not on a statement">
          <p className={`${ui.muted} ${s.sectionNote}`}>Money the books say came in or went out of the bank that no statement line shows yet: cheques not cashed, transfers on their way, or entries that are wrong. {data.bookOpenCount > data.bookOpen.length ? `The latest ${data.bookOpen.length} of ${data.bookOpenCount}.` : ''}</p>
          {data.bookOpen.length === 0 ? <p className={ui.empty}>Every book entry on the bank is on a statement.</p> : (
            <table className={`${ui.table} ${s.stack}`}>
              <caption className={ui.srOnly}>Book entries on the Bank account not matched to a statement line</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col" className={s.num}>Amount</th></tr></thead>
              <tbody>{data.bookOpen.map(b => (
                <tr key={b.id}><th scope="row" className={s.rowHead}>{b.date}</th><td data-label="Entry" className={s.noteCell}>{b.memo}<div className={`${ui.muted} ${s.note}`}>{b.number}</div></td><td data-label="Amount" className={`${s.num} ${b.amount > 0 ? s.paid : ''}`}>{signed(b.amount, cur)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'matched' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Matched statement lines">
          {data.matched.length === 0 ? <p className={ui.empty}>Nothing matched yet.</p> : (
            <table className={`${ui.table} ${s.stack}`}>
              <caption className={ui.srOnly}>Statement lines and the book entries they are</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">On the statement</th><th scope="col" className={s.num}>Amount</th><th scope="col">In the books</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>{data.matched.map(l => (
                <tr key={l.id}>
                  <th scope="row" className={s.rowHead}>{l.date}</th>
                  <td data-label="On the statement" className={s.noteCell}>{l.description}</td>
                  <td data-label="Amount" className={`${s.num} ${l.amount > 0 ? s.paid : ''}`}>{signed(l.amount, cur)}</td>
                  <td data-label="In the books" className={s.noteCell}>{l.matches.map(m => <div key={m.journalLineId}>{m.number} · {m.date}{m.explained ? ' · explained here' : ''}<div className={`${ui.muted} ${s.note}`}>{m.memo}</div></div>)}</td>
                  <td className={s.rowActions}>{l.locked ? <span className={`${ui.muted} ${s.note}`}>Reconciled</span> : data.canManage && <button className={ui.textButtonDanger} disabled={!!busy} onClick={() => void quick(`u${l.id}`, { action: 'unmatch', statementLineId: l.id }, () => 'Unmatched.')}>Unmatch</button>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Reconciliations">
          {data.history.length === 0 ? <p className={ui.empty}>The bank has not been reconciled yet.</p> : (
            <table className={`${ui.table} ${s.stack}`}>
              <caption className={ui.srOnly}>Days the bank and the books were agreed</caption>
              <thead><tr><th scope="col">Up to</th><th scope="col" className={s.num}>Statement said</th><th scope="col" className={s.num}>Books</th><th scope="col" className={s.num}>Not yet at the bank</th><th scope="col">Done</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
              <tbody>{data.history.map((h, i) => (
                <tr key={h.id}>
                  <th scope="row" className={s.rowHead}>{h.throughDate}</th>
                  <td data-label="Statement said" className={s.num}>{signed(h.statementBalance, cur)}</td>
                  <td data-label="Books" className={s.num}>{signed(h.bookBalance, cur)}</td>
                  <td data-label="Not yet at the bank" className={s.num}>{signed(h.outstanding, cur)}</td>
                  <td data-label="Done">{new Date(h.at).toLocaleString()}</td>
                  <td className={s.rowActions}>{i === 0 && data.canUndo && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'undo' })}><Undo2 size={14} aria-hidden="true" /> Take back</button>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {dialog?.kind === 'import' && <ImportDialog currency={cur} onClose={() => setDialog(null)} onDone={n => done(`${n} line${n === 1 ? '' : 's'} imported. Now match them (try "Match automatically" first).`)} />}
      {dialog?.kind === 'add' && <AddDialog currency={cur} onClose={() => setDialog(null)} onDone={() => done('Line added.')} />}
      {dialog?.kind === 'match' && <MatchDialog line={dialog.line} currency={cur} onClose={() => setDialog(null)} onDone={left => done(left ? `Matched. ${signed(left, cur)} is left to match.` : 'Matched.')} />}
      {dialog?.kind === 'explain' && <ExplainDialog line={dialog.line} accounts={data.accounts} currency={cur} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={n => done(`Entered in the books as ${n} and matched.`)} />}
      {dialog?.kind === 'reconcile' && <ReconcileDialog last={data.last} currency={cur} onClose={() => setDialog(null)} onDone={d => done(`Reconciled up to ${d}.`)} />}
      {dialog?.kind === 'undo' && data.last && <UndoDialog last={data.last} askForConfirmation={askForConfirmation} onClose={() => setDialog(null)} onDone={() => done('Reconciliation taken back. Its lines can be changed again.')} />}
    </div>
  )
}

function Buttons({ busy, onClose, label, disabled }: { busy: boolean; onClose: () => void; label: string; disabled?: boolean }) {
  return <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy || disabled}>{busy ? 'Working…' : label}</button></div>
}

type Summary = { rows: number; added: number; already: number; beforeReconciled: number; errors: string[]; errorCount: number; moneyIn: number; moneyOut: number; from: string | null; to: string | null; preview: { date: string; description: string; amount: number }[] }

function ImportDialog({ currency, onClose, onDone }: { currency: string; onClose: () => void; onDone: (added: number) => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [order, setOrder] = useState<'dmy' | 'mdy' | 'ymd'>('dmy')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const preview = async (f = file, o = order) => {
    if (!f) return
    setBusy(true); setError(''); setSummary(null)
    try { setSummary(await post({ action: 'import', text: f.text, fileName: f.name, dateOrder: o, dryRun: true })) } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file.') } finally { setBusy(false) }
  }
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    if (f.size > 1_000_000) { setError('The file is larger than 1 MB. Export a shorter period.'); return }
    const next = { name: f.name, text: await f.text() }
    setFile(next); void preview(next)
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return
    setBusy(true); setError('')
    try { const d = await post({ action: 'import', text: file.text, fileName: file.name, dateOrder: order }); onDone(d.added) } catch (err) { setError(err instanceof Error ? err.message : 'Could not import.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="IMPORT" title="Import the bank's statement" description="A CSV file from your online banking. Lines already imported are skipped, so an overlapping period is fine." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>CSV file<input className={ui.input} type="file" accept=".csv,text/csv,text/plain" onChange={e => void pick(e)} data-autofocus /></label>
        <label className={ui.fieldLabel}>The bank writes dates as<select className={ui.input} value={order} onChange={e => { const o = e.target.value as typeof order; setOrder(o); void preview(file, o) }}>
          <option value="dmy">Day/month/year (24/12/2026)</option><option value="mdy">Month/day/year (12/24/2026)</option><option value="ymd">Year-month-day (2026-12-24)</option>
        </select></label>
        {summary && (
          <div className={`${ui.card} ${s.importSummary}`} role="status">
            <p><strong>{summary.added}</strong> new line{summary.added === 1 ? '' : 's'}{summary.from ? `, ${summary.from} to ${summary.to}` : ''}: in {money(summary.moneyIn, currency)}, out {money(summary.moneyOut, currency)}.</p>
            {summary.already > 0 && <p className={ui.muted}>{summary.already} already imported (skipped).</p>}
            {summary.beforeReconciled > 0 && <p className={ui.muted}>{summary.beforeReconciled} on or before the reconciled day (skipped).</p>}
            {summary.errorCount > 0 && <p className={s.late}>{summary.errorCount} row{summary.errorCount === 1 ? '' : 's'} could not be read: {summary.errors.slice(0, 3).join(' ')}</p>}
            {summary.preview.length > 0 && <ul className={s.previewList}>{summary.preview.map((l, i) => <li key={i}><span>{l.date}</span><span className={s.noteCell}>{l.description}</span><span className={s.num}>{signed(l.amount, currency)}</span></li>)}</ul>}
          </div>
        )}
        <DialogError error={error} />
        <Buttons busy={busy} onClose={onClose} label={summary ? `Import ${summary.added} line${summary.added === 1 ? '' : 's'}` : 'Import'} disabled={!summary || !summary.added} />
      </form>
    </AdminFormDialog>
  )
}

function AddDialog({ currency, onClose, onDone }: { currency: string; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ date: today(), description: '', reference: '', direction: 'out', amount: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const c = toCents(form.amount)
      if (!Number.isFinite(c) || c <= 0) throw new Error('Enter the amount.')
      await post({ action: 'add-line', date: form.date, description: form.description, reference: form.reference, amount: form.direction === 'out' ? -c : c })
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="STATEMENT LINE" title="Add a line from the statement" description="For a bank that gives no CSV, or a line missing from it. Type it as the statement shows it." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Date<input className={ui.input} type="date" value={form.date} max={today()} onChange={e => setForm({ ...form, date: e.target.value })} required data-autofocus /></label>
          <label className={ui.fieldLabel}>Money<select className={ui.input} value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })}><option value="out">Went out</option><option value="in">Came in</option></select></label>
        </div>
        <label className={ui.fieldLabel}>Description<input className={ui.input} value={form.description} maxLength={200} onChange={e => setForm({ ...form, description: e.target.value })} required /></label>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Amount ({currency})<input className={ui.input} inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} required /></label>
          <label className={ui.fieldLabel}>Reference <span className={ui.muted}>(optional)</span><input className={ui.input} value={form.reference} maxLength={60} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
        </div>
        <DialogError error={error} />
        <Buttons busy={busy} onClose={onClose} label="Add line" />
      </form>
    </AdminFormDialog>
  )
}

function MatchDialog({ line, currency, onClose, onDone }: { line: Line; currency: string; onClose: () => void; onDone: (left: number) => void }) {
  const [cands, setCands] = useState<Book[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api(`/api/admin/bank?candidates=${encodeURIComponent(line.id)}`).then(d => { if (live) setCands(d.candidates) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [line.id])
  const total = useMemo(() => (cands || []).filter(c => chosen.includes(c.id)).reduce((n, c) => n + c.amount, 0), [cands, chosen])
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const d = await post({ action: 'match', statementLineId: line.id, journalLineIds: chosen }); onDone(d.left) } catch (err) { setError(err instanceof Error ? err.message : 'Could not match.') } finally { setBusy(false) }
  }
  const over = Math.abs(total) > Math.abs(line.left)
  return (
    <AdminFormDialog open eyebrow="MATCH" title="Which book entries is this line?" description={`${line.date} · ${line.description} · ${signed(line.left, currency)} to match. Book entries on the bank within 45 days, same direction, nearest amount first.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        {!cands && !error && <p className={ui.muted}>Looking…</p>}
        {cands && cands.length === 0 && <p className={ui.muted}>No book entry fits. If the books don&apos;t have it (a bank charge, a card payout), use Explain instead.</p>}
        {cands && cands.length > 0 && (
          <fieldset className={s.candList}>
            <legend className={ui.srOnly}>Book entries</legend>
            {cands.map(c => (
              <label key={c.id} className={s.cand}>
                <input type="checkbox" checked={chosen.includes(c.id)} onChange={e => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter(x => x !== c.id))} />
                <span className={s.candText}><strong>{signed(c.amount, currency)}</strong> · {c.date}<span className={ui.muted}>{c.number} · {c.memo}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Chosen</span><strong className={over ? s.late : undefined}>{signed(total, currency)} of {signed(line.left, currency)}</strong></div>
        <DialogError error={error} />
        <Buttons busy={busy} onClose={onClose} label="Match" disabled={!chosen.length || over} />
      </form>
    </AdminFormDialog>
  )
}

function ExplainDialog({ line, accounts, currency, askForConfirmation, onClose, onDone }: { line: Line; accounts: Account[]; currency: string; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: (entry: string) => void }) {
  const first = EXPLAIN_FIRST.map(p => ({ ...p, account: accounts.find(a => a.systemKey === p.key) })).filter(p => p.account)
  const [accountId, setAccountId] = useState(first[0]?.account?.id || '')
  const [memo, setMemo] = useState(line.description)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const d = await runReauthed(askForConfirmation, () => post({ action: 'explain', statementLineId: line.id, accountId, memo })); onDone(d.entry) } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="EXPLAIN" title="What was this money?" description={`${line.date} · ${line.description} · ${signed(line.left, currency)}. It is entered in the books on that day, against the account you choose, and matched.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>It was<select className={ui.input} value={accountId} onChange={e => setAccountId(e.target.value)} required data-autofocus>
          <optgroup label="Usual">{first.map(p => <option key={p.key} value={p.account!.id}>{p.label}</option>)}</optgroup>
          <optgroup label="Any account">{accounts.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</optgroup>
        </select></label>
        <label className={ui.fieldLabel}>Note for the books<input className={ui.input} value={memo} maxLength={160} onChange={e => setMemo(e.target.value)} /></label>
        <DialogError error={error} />
        <Buttons busy={busy} onClose={onClose} label="Enter and match" disabled={!accountId} />
      </form>
    </AdminFormDialog>
  )
}

type Check = { bookBalance: number; outstanding: number; expected: number; difference: number; unmatchedStatementLines: number; ok: boolean }

function ReconcileDialog({ last, currency, onClose, onDone }: { last: Rec | null; currency: string; onClose: () => void; onDone: (through: string) => void }) {
  const [through, setThrough] = useState(today())
  const [balance, setBalance] = useState('')
  const [result, setResult] = useState<Check | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const body = () => { const c = toCents(balance); if (!Number.isFinite(c) || balance.trim() === '') throw new Error('Enter the closing balance the statement shows.'); return { throughDate: through, statementBalance: c } }
  const run = async () => {
    setBusy(true); setError(''); setResult(null)
    try { setResult(await post({ action: 'check', ...body() })) } catch (e) { setError(e instanceof Error ? e.message : 'Could not check.') } finally { setBusy(false) }
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await post({ action: 'reconcile', ...body() }); onDone(through) } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="RECONCILE" title="Agree the bank and the books" description={`Take the statement's last day and its closing balance. ${last?.throughDate ? `Last reconciled up to ${last.throughDate}.` : 'This is the first time: the books need the bank\'s opening balance (an entry in Books against Owner\'s equity) for the numbers to meet.'}`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Statement&apos;s last day<input className={ui.input} type="date" value={through} min={last?.throughDate || undefined} max={today()} onChange={e => { setThrough(e.target.value); setResult(null) }} required data-autofocus /></label>
          <label className={ui.fieldLabel}>Closing balance ({currency})<input className={ui.input} inputMode="decimal" value={balance} onChange={e => { setBalance(e.target.value.replace(/[^0-9.,-]/g, '').slice(0, 15)); setResult(null) }} placeholder="As the statement shows" required /></label>
        </div>
        <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void run()} disabled={busy || !balance}><Landmark size={15} aria-hidden="true" /> Check</button>
        {result && (
          <div className={`${ui.card} ${s.importSummary}`} role="status">
            <p>Bank in the books on {through}: <strong>{signed(result.bookBalance, currency)}</strong></p>
            <p>Less what the bank had not shown by then: <strong>{signed(result.outstanding, currency)}</strong></p>
            <p>The statement should say: <strong>{signed(result.expected, currency)}</strong></p>
            {result.unmatchedStatementLines > 0 && <p className={s.late}>{result.unmatchedStatementLines} statement line{result.unmatchedStatementLines === 1 ? ' is' : 's are'} not matched up to that day. Match or explain them first.</p>}
            {result.difference !== 0 ? <p className={s.late}>Difference: <strong>{signed(result.difference, currency)}</strong>. Look for a missing or wrong entry.</p> : result.ok && <p className={s.paid}>They agree to the cent.</p>}
          </div>
        )}
        <DialogError error={error} />
        <Buttons busy={busy} onClose={onClose} label="Reconcile" disabled={!result?.ok} />
      </form>
    </AdminFormDialog>
  )
}

function UndoDialog({ last, askForConfirmation, onClose, onDone }: { last: Rec; askForConfirmation: ReturnType<typeof useReauth>; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await runReauthed(askForConfirmation, () => post({ action: 'undo-reconcile' })); onDone() } catch (err) { setError(err instanceof Error ? err.message : 'Could not take it back.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="TAKE BACK" title={`Take back the reconciliation up to ${last.throughDate}?`} description="Its statement lines and matches can be changed again. It stays in the activity log." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}>{busy ? 'Working…' : 'Take it back'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

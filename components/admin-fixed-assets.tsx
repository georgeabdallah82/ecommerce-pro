'use client'

import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import { PAID_FROM, PAID_FROM_LABEL, type PaidFrom } from '@/lib/fixed-assets'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Finance > Fixed assets (docs/erp-budgets-assets-2026-12.md): equipment the shop owns and uses for years, its
// cost spread over its useful life (straight line), what it is worth now, and when it is sold or scrapped. The books
// follow on their next update.

type Sched = { month: string; amount: number; accumulated: number; bookValue: number }
type Asset = { id: string; number: string; name: string; category: string | null; purchasedOn: string; cost: number; salvageValue: number; usefulLifeMonths: number; paidFrom: PaidFrom; notes: string | null; disposedOn: string | null; disposalProceeds: number | null; disposalTo: string | null; voidedAt: string | null; voidReason: string | null; accumulated: number; bookValue: number; monthly: number; monthsLeft: number; fullyDepreciated: boolean; thisYear: number; status: 'IN_USE' | 'DISPOSED' | 'VOID'; schedule: Sched[] }
type Data = { currency: string; rows: Asset[]; totals: { cost: number; accumulated: number; bookValue: number; thisYear: number; monthly: number }; canManage: boolean }
type Dialog = null | { kind: 'add' } | { kind: 'edit'; asset: Asset } | { kind: 'dispose'; asset: Asset } | { kind: 'void'; asset: Asset } | { kind: 'schedule'; asset: Asset }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const today = () => new Date().toISOString().slice(0, 10)
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim() || 0); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const life = (m: number) => m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} months`
const STATUS = { IN_USE: { label: 'In use', cls: ui.statusPillSuccess }, DISPOSED: { label: 'Sold or scrapped', cls: '' }, VOID: { label: 'Voided', cls: ui.statusPillDanger } }

export default function AdminFixedAssets() {
  const askForConfirmation = useReauth()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/fixed-assets')); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/fixed-assets').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading fixed assets…</p></div>
  const cur = data.currency, t = data.totals
  const rows = data.rows.filter(a => showAll || a.status === 'IN_USE')
  const send = (body: object) => runReauthed(askForConfirmation, () => api('/api/admin/fixed-assets', { method: 'POST', body: JSON.stringify(body) }))
  const done = async (message: string) => { setDialog(null); await load(); setNotice(`${message} The books follow on their next update (daily, or Books > Update now).`) }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>FINANCE</span>
          <h1 className={ui.heading}>Fixed assets</h1>
          <p className={ui.muted}>Equipment you own and use for years: fridges, shelving, the till, a delivery bike. Its cost is spread over its useful life, a share each month, so profit isn&apos;t hit all at once and the books show what it is still worth.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setDialog({ kind: 'add' })}><Plus size={15} aria-hidden="true" /> Add an asset</button></div>}
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Cost of assets in use</span><strong>{money(t.cost, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Depreciated so far</span><strong>{money(t.accumulated, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Worth now (book value)</span><strong>{money(t.bookValue, cur)}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Depreciation this year</span><strong>{money(t.thisYear, cur)}</strong><small className={ui.muted}>{money(t.monthly, cur)} a month now</small></div>
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Fixed assets">
        <div className={s.statementHead}><label className={s.check}><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} /> Show sold, scrapped and voided</label></div>
        {rows.length === 0 ? <p className={ui.empty}>{data.rows.length ? 'No assets in use.' : 'No fixed assets yet.'}</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <caption className={ui.srOnly}>Fixed assets, their depreciation and what they are worth</caption>
            <thead><tr><th scope="col">Asset</th><th scope="col">Bought</th><th scope="col" className={s.num}>Cost</th><th scope="col" className={s.num}>Worth now</th><th scope="col" className={s.num}>A month</th><th scope="col">Life left</th><th scope="col">Status</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{rows.map(a => (
              <tr key={a.id} className={a.status === 'VOID' ? s.voided : undefined}>
                <th scope="row" className={s.rowHead}>{a.name}<div className={`${ui.muted} ${s.note}`}>{a.number}{a.category ? ` · ${a.category}` : ''}</div></th>
                <td data-label="Bought">{a.purchasedOn}</td>
                <td data-label="Cost" className={s.num}>{money(a.cost, cur)}</td>
                <td data-label="Worth now" className={s.num}>{money(a.bookValue, cur)}</td>
                <td data-label="A month" className={s.num}>{a.status === 'IN_USE' && a.monthsLeft ? money(a.monthly, cur) : '-'}</td>
                <td data-label="Life left">{a.status !== 'IN_USE' ? '-' : a.monthsLeft ? `${life(a.monthsLeft)} of ${life(a.usefulLifeMonths)}` : 'Fully depreciated'}</td>
                <td data-label="Status"><span className={`${ui.statusPill} ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span>{a.disposedOn && <div className={`${ui.muted} ${s.note}`}>{a.disposedOn}{a.disposalProceeds ? `, sold for ${money(a.disposalProceeds, cur)}` : ''}</div>}{a.voidReason && <div className={`${ui.muted} ${s.note}`}>{a.voidReason}</div>}</td>
                <td className={s.rowActions}>
                  <button className={ui.textLink} onClick={() => setDialog({ kind: 'schedule', asset: a })}>Schedule</button>
                  {data.canManage && a.status === 'IN_USE' && <>
                    <button className={ui.textLink} onClick={() => setDialog({ kind: 'edit', asset: a })}>Edit</button>
                    <button className={ui.textLink} onClick={() => setDialog({ kind: 'dispose', asset: a })}>Sold or scrapped</button>
                  </>}
                  {data.canManage && a.status !== 'VOID' && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'void', asset: a })}>Void</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && <AssetDialog asset={dialog.kind === 'edit' ? dialog.asset : null} currency={cur} onClose={() => setDialog(null)} onSave={async body => { const d = await send(body); await done(dialog.kind === 'edit' ? `${d.asset.number} saved.` : `${d.asset.number} added.`) }} />}
      {dialog?.kind === 'dispose' && <DisposeDialog asset={dialog.asset} currency={cur} onClose={() => setDialog(null)} onSave={async body => { await send(body); await done(`${dialog.asset.number} recorded as ${Number(body.proceeds) > 0 ? 'sold' : 'scrapped'}.`) }} />}
      {dialog?.kind === 'void' && <VoidDialog asset={dialog.asset} onClose={() => setDialog(null)} onSave={async reason => { await send({ action: 'void', id: dialog.asset.id, reason }); await done(`${dialog.asset.number} voided.`) }} />}
      {dialog?.kind === 'schedule' && <ScheduleDialog asset={dialog.asset} currency={cur} onClose={() => setDialog(null)} />}
    </div>
  )
}

function useSave(onSave: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await onSave() } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); setBusy(false) } }
  return { busy, error, run }
}

function AssetDialog({ asset, currency, onClose, onSave }: { asset: Asset | null; currency: string; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<void> }) {
  const [f, setF] = useState({ name: asset?.name ?? '', category: asset?.category ?? '', purchasedOn: asset?.purchasedOn ?? today(), cost: asset ? (asset.cost / 100).toFixed(2) : '', salvage: asset ? (asset.salvageValue / 100).toFixed(2) : '0', years: asset ? String(asset.usefulLifeMonths / 12) : '5', paidFrom: (asset?.paidFrom ?? 'bank') as PaidFrom, notes: asset?.notes ?? '' })
  const months = Math.round(Number(f.years) * 12)
  const cost = toCents(f.cost), salvage = toCents(f.salvage)
  const monthly = Number.isFinite(cost) && Number.isFinite(salvage) && months > 0 && cost > salvage ? Math.floor((cost - salvage) / months) : 0
  const { busy, error, run } = useSave(() => onSave({ action: asset ? 'update' : 'create', id: asset?.id, name: f.name, category: f.category, purchasedOn: f.purchasedOn, cost, salvageValue: salvage, usefulLifeMonths: months, paidFrom: f.paidFrom, notes: f.notes }))
  return (
    <AdminFormDialog open eyebrow={asset ? asset.number : 'NEW ASSET'} title={asset ? 'Correct this asset' : 'Add an asset'} description={asset ? 'The books post the difference on their next update.' : 'Something the shop will use for more than a year. Stock for sale is not an asset here.'} busy={busy} onClose={onClose}>
      <form onSubmit={run} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Name<input className={ui.input} value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} required data-autofocus /></label>
          <label className={ui.fieldLabel}>Kind <span className={ui.muted}>(optional)</span><input className={ui.input} value={f.category} maxLength={60} list="asset-kinds" onChange={e => setF({ ...f, category: e.target.value })} /></label>
        </div>
        <datalist id="asset-kinds">{['Fridges and freezers', 'Shelving and fixtures', 'Computers and tills', 'Vehicles', 'Furniture'].map(k => <option key={k} value={k}>{k}</option>)}</datalist>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Bought on<input className={ui.input} type="date" value={f.purchasedOn} max={today()} onChange={e => setF({ ...f, purchasedOn: e.target.value })} required /></label>
          <label className={ui.fieldLabel}>Cost ({currency})<input className={ui.input} inputMode="decimal" value={f.cost} onChange={e => setF({ ...f, cost: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} required /></label>
        </div>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Useful life (years)<input className={ui.input} inputMode="decimal" value={f.years} onChange={e => setF({ ...f, years: e.target.value.replace(/[^0-9.]/g, '').slice(0, 5) })} required /></label>
          <label className={ui.fieldLabel}>Worth at the end ({currency})<input className={ui.input} inputMode="decimal" value={f.salvage} onChange={e => setF({ ...f, salvage: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} /></label>
        </div>
        <label className={ui.fieldLabel}>Where the money came from<select className={ui.input} value={f.paidFrom} onChange={e => setF({ ...f, paidFrom: e.target.value as PaidFrom })}>{PAID_FROM.map(p => <option key={p} value={p}>{PAID_FROM_LABEL[p]}</option>)}</select></label>
        {f.paidFrom === 'supplier_costs' && <p className={ui.muted}>The supplier bill already booked it as a cost; this moves it from that cost to the asset, so it isn&apos;t counted twice.</p>}
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>(optional: serial number, supplier)</span><input className={ui.input} value={f.notes} maxLength={500} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
        <div className={`${ui.summaryLine} ${ui.summaryLineTotal}`}><span>Depreciation a month</span><strong>{money(monthly, currency)}</strong></div>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : asset ? 'Save' : 'Add asset'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function DisposeDialog({ asset, currency, onClose, onSave }: { asset: Asset; currency: string; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<void> }) {
  const [f, setF] = useState({ disposedOn: today(), proceeds: '0', to: 'cash' })
  const proceeds = toCents(f.proceeds)
  const { busy, error, run } = useSave(() => onSave({ action: 'dispose', id: asset.id, disposedOn: f.disposedOn, proceeds, to: f.to }))
  const gap = Number.isFinite(proceeds) ? proceeds - asset.bookValue : 0
  return (
    <AdminFormDialog open eyebrow={asset.number} title={`${asset.name}: sold or scrapped`} description={`It is worth ${money(asset.bookValue, currency)} in the books. Depreciation stops the month it goes.`} busy={busy} onClose={onClose}>
      <form onSubmit={run} className={s.form}>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Date it went<input className={ui.input} type="date" value={f.disposedOn} min={asset.purchasedOn} max={today()} onChange={e => setF({ ...f, disposedOn: e.target.value })} required data-autofocus /></label>
          <label className={ui.fieldLabel}>Sold for ({currency}, 0 if scrapped)<input className={ui.input} inputMode="decimal" value={f.proceeds} onChange={e => setF({ ...f, proceeds: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 14) })} required /></label>
        </div>
        {proceeds > 0 && <label className={ui.fieldLabel}>The money went to<select className={ui.input} value={f.to} onChange={e => setF({ ...f, to: e.target.value })}><option value="cash">Cash</option><option value="bank">The bank</option></select></label>}
        {Number.isFinite(proceeds) && <p className={gap < 0 ? s.late : s.paid}>{gap === 0 ? 'No gain or loss.' : gap > 0 ? `A gain of about ${money(gap, currency)}.` : `A loss of about ${money(-gap, currency)}.`} The books work it out to the day it went.</p>}
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : 'Record it'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function VoidDialog({ asset, onClose, onSave }: { asset: Asset; onClose: () => void; onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  const { busy, error, run } = useSave(() => onSave(reason))
  return (
    <AdminFormDialog open eyebrow="VOID" title={`Void ${asset.number}?`} description={`Only for an asset entered by mistake. Everything it posted to the books is reversed. To record one sold or thrown away, use "Sold or scrapped" instead.`} busy={busy} onClose={onClose}>
      <form onSubmit={run} className={s.form}>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={200} required data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}>{busy ? 'Voiding…' : 'Void asset'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function ScheduleDialog({ asset, currency, onClose }: { asset: Asset; currency: string; onClose: () => void }) {
  return (
    <AdminFormDialog open eyebrow={asset.number} title={`${asset.name}: depreciation`} description={`${money(asset.cost, currency)} less ${money(asset.salvageValue, currency)} at the end, over ${life(asset.usefulLifeMonths)}, from the month after it was bought.`} onClose={onClose}>
      <div className={s.form}>
        <div className={`${ui.tableWrap} ${s.scheduleBox}`} tabIndex={0} role="region" aria-label="Depreciation month by month">
          <table className={ui.table}>
            <thead><tr><th scope="col">Month</th><th scope="col" className={s.num}>Depreciation</th><th scope="col" className={s.num}>So far</th><th scope="col" className={s.num}>Worth</th></tr></thead>
            <tbody>{asset.schedule.map(r => <tr key={r.month}><th scope="row" className={s.rowHead}>{r.month}</th><td className={s.num}>{money(r.amount, currency)}</td><td className={s.num}>{money(r.accumulated, currency)}</td><td className={s.num}>{money(r.bookValue, currency)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className={s.dialogActions}><button type="button" className={ui.btn} onClick={onClose}>Close</button></div>
      </div>
    </AdminFormDialog>
  )
}

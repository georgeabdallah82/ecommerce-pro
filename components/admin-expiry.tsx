'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { money } from '@/lib/config'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import { api, itemLabel, type Item } from './admin-stock-takes'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Inventory > Batches & expiry (docs/erp-stock-control-2026-12.md): lots received with their expiry dates, what is left
// of each (worked out from the stock on hand, earliest-expiring sold first), what has expired or soon will and what it
// is worth; write off what can't be sold.

type Bucket = 'expired' | 'd30' | 'd60' | 'd90' | 'later' | 'none'
type Batch = Item & { id: string; lot: string; expiresOn: string | null; receivedOn: string; receivedQty: number; note: string | null; remaining: number; daysLeft: number | null; bucket: Bucket; value: number; noCost: boolean; withoutBatch: number }
type Data = { rows: Batch[]; totals: { bucket: Bucket; batches: number; units: number; value: number }[]; canManage: boolean }
const post = (body: object) => api('/api/admin/stock-control', { method: 'POST', body: JSON.stringify(body) })
const today = () => new Date().toISOString().slice(0, 10)
const LABEL: Record<Bucket, string> = { expired: 'Expired', d30: 'Within 30 days', d60: 'In 31-60 days', d90: 'In 61-90 days', later: 'Later', none: 'No expiry date' }
const left = (b: Batch) => b.daysLeft === null ? 'No date' : b.daysLeft < 0 ? `Expired ${-b.daysLeft} day${b.daysLeft === -1 ? '' : 's'} ago` : b.daysLeft === 0 ? 'Expires today' : `${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'} left`

export default function AdminExpiry() {
  const confirm = useConfirm()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState<'soon' | 'expired' | 'all'>('soon')
  const [dialog, setDialog] = useState<null | { kind: 'record' } | { kind: 'writeoff'; batch: Batch }>(null)
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/stock-control?view=batches')); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') }
  }, [])
  useEffect(() => {
    let live = true
    api('/api/admin/stock-control?view=batches').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  const rows = useMemo(() => (data?.rows ?? []).filter(b => filter === 'all' ? true : filter === 'expired' ? b.bucket === 'expired' && b.remaining > 0 : ['expired', 'd30', 'd60', 'd90'].includes(b.bucket) && b.remaining > 0), [data, filter])

  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading batches…</p></div>
  const total = (b: Bucket) => data.totals.find(x => x.bucket === b) ?? { batches: 0, units: 0, value: 0 }
  const done = async (message: string) => { setDialog(null); await load(); setNotice(message) }
  const remove = async (b: Batch) => {
    if (!(await confirm({ title: `Delete lot ${b.lot}?`, message: 'Only for a batch recorded by mistake. Stock does not change.', confirmLabel: 'Delete batch' }))) return
    try { await post({ action: 'delete-batch', id: b.id }); await done('Batch deleted.') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not delete.') }
  }

  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>INVENTORY</span>
          <h1 className={ui.heading}>Batches &amp; expiry</h1>
          <p className={ui.muted}>Record each lot with its expiry date when it arrives. What is left of each lot comes from the stock on hand, taking the earliest-expiring as sold first. Write off what has expired: stock goes down and the books record the loss.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setDialog({ kind: 'record' })}><Plus size={15} aria-hidden="true" /> Record a batch</button></div>}
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        {(['expired', 'd30', 'd60', 'd90'] as Bucket[]).map(b => { const x = total(b); return (
          <div key={b} className={`${ui.card} ${s.stat} ${b === 'expired' && x.units ? s.statLate : ''}`}><span>{LABEL[b]}</span><strong>{money(x.value)}</strong><small className={ui.muted}>{x.units} unit{x.units === 1 ? '' : 's'} in {x.batches} batch{x.batches === 1 ? '' : 'es'}</small></div>
        ) })}
      </div>

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Batches">
        <div className={s.statementHead}>
          <label>Show <select className={ui.selectCompact} value={filter} onChange={e => setFilter(e.target.value as never)}><option value="soon">Expired or within 90 days</option><option value="expired">Expired only</option><option value="all">Every open batch</option></select></label>
        </div>
        {rows.length === 0 ? <p className={ui.empty}>{filter === 'all' ? 'No batches recorded yet.' : 'Nothing has expired or expires within 90 days.'}</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <caption className={ui.srOnly}>Batches and when they expire</caption>
            <thead><tr><th scope="col">Product</th><th scope="col">Lot</th><th scope="col">Expires</th><th scope="col" className={s.num}>Left</th><th scope="col" className={s.num}>Value</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{rows.map(b => (
              <tr key={b.id}>
                <th scope="row" className={s.rowHead}>{itemLabel(b)}<div className={`${ui.muted} ${s.note}`}>{b.location}{b.sku ? ` · ${b.sku}` : ''}</div></th>
                <td data-label="Lot">{b.lot}<div className={`${ui.muted} ${s.note}`}>{b.receivedQty} received {b.receivedOn}</div></td>
                <td data-label="Expires" className={b.bucket === 'expired' ? s.late : undefined}>{b.expiresOn ?? '-'}<div className={s.note}>{left(b)}</div></td>
                <td data-label="Left" className={s.num}>{b.remaining}</td>
                <td data-label="Value" className={s.num}>{b.noCost ? 'No cost price' : money(b.value)}</td>
                <td className={s.rowActions}>{data.canManage && <>
                  {b.remaining > 0 && <button className={ui.textButtonDanger} onClick={() => setDialog({ kind: 'writeoff', batch: b })}>Write off</button>}
                  <button className={ui.textLink} onClick={() => void remove(b)}>Delete</button>
                </>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>

      {dialog?.kind === 'record' && <RecordDialog onClose={() => setDialog(null)} onDone={lot => done(`Lot ${lot} recorded.`)} />}
      {dialog?.kind === 'writeoff' && <WriteOffDialog batch={dialog.batch} onClose={() => setDialog(null)} onDone={n => done(`${n} unit${n === 1 ? '' : 's'} written off and the batch closed.`)} />}
    </div>
  )
}

function RecordDialog({ onClose, onDone }: { onClose: () => void; onDone: (lot: string) => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Item[] | null>(null)
  const [item, setItem] = useState<Item | null>(null)
  const [form, setForm] = useState({ lot: '', expiresOn: '', receivedQty: '', receivedOn: today(), note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const find = async () => {
    setError('')
    try { const d = await api(`/api/admin/stock-control?view=find&q=${encodeURIComponent(query)}`); setFound(d.items); if (d.items.length === 1) { setItem(d.items[0]); setFound(null) } } catch (e) { setError(e instanceof Error ? e.message : 'Could not search.') }
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      if (!item) throw new Error('Choose the product.')
      const d = await post({ action: 'batch', inventoryId: item.inventoryId, ...form, receivedQty: Number(form.receivedQty) })
      onDone(d.batch.lot)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="BATCH" title="Record a batch" description="The lot code and expiry date printed on the box. This only describes stock already received (by purchase order or adjustment); it does not add stock." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        {item ? (
          <div className={s.chosen}><span>Product: <strong>{itemLabel(item)}</strong> · {item.location}</span><button type="button" className={ui.textLink} onClick={() => setItem(null)}>Change</button></div>
        ) : (
          <div className={s.pick}>
            <div className={s.countSearch}>
              <label className={`${ui.fieldLabel} ${s.grow}`}>Product<input className={ui.input} type="search" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void find() } }} placeholder="Barcode, SKU or name" maxLength={80} data-autofocus /></label>
              <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => void find()} disabled={query.trim().length < 2}><Search size={15} aria-hidden="true" /> Find</button>
            </div>
            {found && found.length === 0 && <p className={ui.muted}>No product that tracks stock matches.</p>}
            {found && found.length > 1 && <ul className={s.pickList} aria-label="Matching products">{found.map(i => (
              <li key={i.inventoryId}><button type="button" className={s.pickItem} onClick={() => { setItem(i); setFound(null) }}><strong>{itemLabel(i)}</strong><span className={ui.muted}>{i.location} · {i.onHand} on hand</span></button></li>
            ))}</ul>}
          </div>
        )}
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Lot or batch code<input className={ui.input} value={form.lot} maxLength={60} onChange={e => setForm({ ...form, lot: e.target.value })} required /></label>
          <label className={ui.fieldLabel}>Expiry date <span className={ui.muted}>(empty: none)</span><input className={ui.input} type="date" value={form.expiresOn} onChange={e => setForm({ ...form, expiresOn: e.target.value })} /></label>
        </div>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>How many came<input className={ui.input} inputMode="numeric" value={form.receivedQty} onChange={e => setForm({ ...form, receivedQty: e.target.value.replace(/[^0-9]/g, '').slice(0, 8) })} required /></label>
          <label className={ui.fieldLabel}>Received on<input className={ui.input} type="date" value={form.receivedOn} max={today()} onChange={e => setForm({ ...form, receivedOn: e.target.value })} required /></label>
        </div>
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>(optional)</span><input className={ui.input} value={form.note} maxLength={200} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy || !item}>{busy ? 'Saving…' : 'Record batch'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

function WriteOffDialog({ batch, onClose, onDone }: { batch: Batch; onClose: () => void; onDone: (units: number) => void }) {
  const [reason, setReason] = useState(batch.bucket === 'expired' ? 'Expired' : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const d = await post({ action: 'write-off', id: batch.id, reason }); onDone(d.units) } catch (err) { setError(err instanceof Error ? err.message : 'Could not write off.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="WRITE OFF" title={`Write off lot ${batch.lot}?`} description={`${itemLabel(batch)}: ${batch.remaining} left${batch.noCost ? '' : `, worth ${money(batch.value)}`}. Stock goes down by that much, the books record the loss, and the batch is closed.`} busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Why<input className={ui.input} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={200} required data-autofocus /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Keep it</button><button className={`${ui.btn} ${ui.btnDangerSolid}`} disabled={busy}>{busy ? 'Writing off…' : 'Write off'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

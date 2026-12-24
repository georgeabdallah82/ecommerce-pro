'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, ClipboardCheck, Plus, Search, Trash2 } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import { runReauthed, useReauth } from './admin-reauth'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Inventory > Stock takes (docs/erp-stock-control-2026-12.md): count a location's stock while the shop keeps selling,
// review what is found or missing and what it is worth, then post it all at once (stock and books together).

export type Item = { inventoryId: string; name: string; variant: string; sku: string; location: string; locationId: string | null; onHand: number; reserved: number; unitCost: number | null }
type TakeRow = { id: string; number: string; location: string; status: string; note: string | null; lines: number; createdAt: string; postedAt: string | null; valueGain: number | null; valueLoss: number | null }
type Line = Item & { id: string; expected: number; counted: number; difference: number; countedAt: string }
type Totals = { lines: number; changed: number; unitsUp: number; unitsDown: number; gain: number; loss: number; net: number; noCost: number }
type Take = { id: string; number: string; status: string; note: string | null; location: string; locationId: string | null; createdAt: string; postedAt: string | null; lines: Line[]; totals: Totals }

export async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code: d.code })
  return d
}
const post = (body: object) => api('/api/admin/stock-control', { method: 'POST', body: JSON.stringify(body) })
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const signed = (c: number) => c < 0 ? `\u2212${money(-c)}` : c > 0 ? `+${money(c)}` : money(0)
export const itemLabel = (i: Pick<Item, 'name' | 'variant' | 'sku'>) => `${i.name}${i.variant ? ` (${i.variant})` : ''}`
const STATUS: Record<string, { label: string; cls: string }> = { OPEN: { label: 'Counting', cls: ui.statusPillWarning }, POSTED: { label: 'Posted', cls: ui.statusPillSuccess }, CANCELLED: { label: 'Cancelled', cls: ui.statusPillDanger } }

export default function AdminStockTakes() {
  const [data, setData] = useState<{ takes: TakeRow[]; locations: { id: string; name: string }[]; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    let live = true
    api('/api/admin/stock-control').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading stock takes…</p></div>
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>INVENTORY</span>
          <h1 className={ui.heading}>Stock takes</h1>
          <p className={ui.muted}>Count a location&apos;s stock, even over several days while you keep selling. Nothing changes until you post it: then every difference is applied at once, and the books record the stock found or missing at average cost.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setStarting(true)}><Plus size={15} aria-hidden="true" /> Start a stock take</button></div>}
      </div>
      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Stock takes">
        {data.takes.length === 0 ? <p className={ui.empty}>No stock takes yet.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <caption className={ui.srOnly}>Stock takes, newest first</caption>
            <thead><tr><th scope="col">Stock take</th><th scope="col">Location</th><th scope="col">Started</th><th scope="col" className={s.num}>Items counted</th><th scope="col" className={s.num}>Found</th><th scope="col" className={s.num}>Missing</th><th scope="col">Status</th></tr></thead>
            <tbody>{data.takes.map(t => (
              <tr key={t.id}>
                <th scope="row" className={s.rowHead}><Link className={ui.textLink} href={`/admin/inventory/stock-takes/${t.id}`}>{t.number}</Link>{t.note && <div className={`${ui.muted} ${s.note}`}>{t.note}</div>}</th>
                <td data-label="Location">{t.location}</td>
                <td data-label="Started">{when(t.createdAt)}</td>
                <td data-label="Items counted" className={s.num}>{t.lines}</td>
                <td data-label="Found" className={`${s.num} ${s.paid}`}>{t.valueGain != null ? money(t.valueGain) : '-'}</td>
                <td data-label="Missing" className={`${s.num} ${t.valueLoss ? s.late : ''}`}>{t.valueLoss != null ? money(t.valueLoss) : '-'}</td>
                <td data-label="Status"><span className={`${ui.statusPill} ${STATUS[t.status]?.cls ?? ''}`}>{STATUS[t.status]?.label ?? t.status}</span>{t.postedAt && <div className={`${ui.muted} ${s.note}`}>{when(t.postedAt)}</div>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {starting && <StartDialog locations={data.locations} onClose={() => setStarting(false)} />}
    </div>
  )
}

function StartDialog({ locations, onClose }: { locations: { id: string; name: string }[]; onClose: () => void }) {
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const d = await post({ action: 'start', locationId, note }); window.location.assign(`/admin/inventory/stock-takes/${d.take.id}`) } catch (err) { setError(err instanceof Error ? err.message : 'Could not start.'); setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="STOCK TAKE" title="Start a stock take" description="One location at a time. You can count over several days; selling goes on as usual." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Location<select className={ui.input} value={locationId} onChange={e => setLocationId(e.target.value)} data-autofocus>{locations.map(l => <option key={l.id || 'main'} value={l.id}>{l.name}</option>)}</select></label>
        <label className={ui.fieldLabel}>Note <span className={ui.muted}>(optional, e.g. year-end count)</span><input className={ui.input} value={note} maxLength={200} onChange={e => setNote(e.target.value)} /></label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy || !locations.length}>{busy ? 'Starting…' : 'Start counting'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

export function AdminStockTake({ id }: { id: string }) {
  const askForConfirmation = useReauth()
  const confirm = useConfirm()
  const [data, setData] = useState<{ take: Take; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Item[] | null>(null)
  const [picked, setPicked] = useState<Item | null>(null)
  const [count, setCount] = useState('')
  const countRef = useRef<HTMLInputElement>(null)
  const path = `/api/admin/stock-control?view=take&id=${encodeURIComponent(id)}`

  const load = useCallback(async () => {
    try { setData(await api(path)); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') }
  }, [path])
  useEffect(() => {
    let live = true
    api(path).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [path])

  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the stock take…</p></div>
  const { take, canManage } = data
  const open = take.status === 'OPEN' && canManage
  const t = take.totals

  const search = async (e: React.FormEvent) => {
    e.preventDefault(); setNotice(''); setPicked(null)
    try {
      const d = await api(`/api/admin/stock-control?view=find&q=${encodeURIComponent(query)}&location=${encodeURIComponent(take.locationId ?? '')}`)
      setFound(d.items)
      // A scanner types the code and Enter: one match goes straight to its count.
      if (d.items.length === 1) choose(d.items[0])
    } catch (err) { setNotice(err instanceof Error ? err.message : 'Could not search.') }
  }
  const choose = (item: Item) => {
    setPicked(item); setFound(null)
    const already = take.lines.find(l => l.inventoryId === item.inventoryId)
    setCount(already ? String(already.counted) : '')
    setTimeout(() => countRef.current?.focus(), 0)
  }
  const saveCount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!picked) return
    setBusy(true); setNotice('')
    try {
      const d = await post({ action: 'count', takeId: take.id, inventoryId: picked.inventoryId, counted: Number(count) })
      setNotice(`${itemLabel(picked)}: ${d.line.counted} counted, ${d.line.difference === 0 ? 'as expected' : d.line.difference > 0 ? `${d.line.difference} more than the system showed` : `${-d.line.difference} fewer than the system showed`}.`)
      setPicked(null); setQuery(''); setCount(''); await load()
    } catch (err) { setNotice(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  const remove = async (line: Line) => {
    if (!(await confirm({ title: 'Remove this count?', message: `${itemLabel(line)} is left as it is when the stock take is posted.`, confirmLabel: 'Remove count' }))) return
    try { await post({ action: 'remove-line', takeId: take.id, lineId: line.id }); await load() } catch (err) { setNotice(err instanceof Error ? err.message : 'Could not remove.') }
  }
  const postTake = async () => {
    if (!(await confirm({ title: `Post ${take.number}?`, message: `${t.changed} item${t.changed === 1 ? '' : 's'} change: ${t.unitsUp} found (${money(t.gain)}), ${t.unitsDown} missing (${money(t.loss)}). Stock and the books change at once; this cannot be undone.`, confirmLabel: 'Post stock take', tone: 'default' }))) return
    setBusy(true); setNotice('')
    try { await runReauthed(askForConfirmation, () => post({ action: 'post', id: take.id })); await load(); setNotice('Posted. Stock is updated and the books record the difference.') } catch (err) { setNotice(err instanceof Error ? err.message : 'Could not post.') } finally { setBusy(false) }
  }
  const cancel = async () => {
    if (!(await confirm({ title: `Cancel ${take.number}?`, message: 'The counts are kept for the record; nothing changes in stock.', confirmLabel: 'Cancel stock take' }))) return
    try { await post({ action: 'cancel', id: take.id }); await load() } catch (err) { setNotice(err instanceof Error ? err.message : 'Could not cancel.') }
  }

  return (
    <div className={s.page}>
      <Link className={ui.textLink} href="/admin/inventory/stock-takes"><ArrowLeft size={14} aria-hidden="true" /> Stock takes</Link>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>STOCK TAKE · {take.location}</span>
          <h1 className={ui.heading}>{take.number} <span className={`${ui.statusPill} ${STATUS[take.status]?.cls ?? ''}`}>{STATUS[take.status]?.label ?? take.status}</span></h1>
          <p className={ui.muted}>Started {when(take.createdAt)}{take.postedAt ? `, posted ${when(take.postedAt)}` : ''}{take.note ? ` · ${take.note}` : ''}. Each count is compared with what the system showed at that moment, so sales while you count don&apos;t show as missing.</p>
        </div>
        {open && <div className={s.actions}>
          <button className={ui.btn} onClick={() => void postTake()} disabled={busy || !take.lines.length}><ClipboardCheck size={15} aria-hidden="true" /> Post stock take</button>
          <button className={ui.textButtonDanger} onClick={() => void cancel()} disabled={busy}>Cancel it</button>
        </div>}
      </div>

      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <div className={s.cardRow}>
        <div className={`${ui.card} ${s.stat}`}><span>Items counted</span><strong>{t.lines}</strong></div>
        <div className={`${ui.card} ${s.stat}`}><span>Found (more than expected)</span><strong className={s.paid}>{money(t.gain)}</strong><small className={ui.muted}>{t.unitsUp} units</small></div>
        <div className={`${ui.card} ${s.stat} ${t.loss ? s.statLate : ''}`}><span>Missing</span><strong>{money(t.loss)}</strong><small className={ui.muted}>{t.unitsDown} units</small></div>
        <div className={`${ui.card} ${s.stat}`}><span>Net</span><strong>{signed(t.net)}</strong>{t.noCost > 0 && <small className={s.late}>{t.noCost} with no cost price</small>}</div>
      </div>

      {open && (
        <div className={`${ui.card} ${s.countBox}`}>
          <form onSubmit={search} className={s.countSearch} role="search">
            <label className={s.searchBox}><span className={ui.srOnly}>Scan or search a product</span><Search size={15} aria-hidden="true" /><input className={ui.input} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Scan a barcode, or type a SKU or name" maxLength={80} autoComplete="off" /></label>
            <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={query.trim().length < 2}>Find</button>
          </form>
          {found && found.length === 0 && <p className={ui.muted}>Nothing in {take.location} matches. Products must track stock in this location.</p>}
          {found && found.length > 1 && <ul className={s.pickList} aria-label="Matching products">{found.map(i => (
            <li key={i.inventoryId}><button type="button" className={s.pickItem} onClick={() => choose(i)}><strong>{itemLabel(i)}</strong><span className={ui.muted}>{i.sku || 'No SKU'} · {i.onHand} in the system</span></button></li>
          ))}</ul>}
          {picked && (
            <form onSubmit={saveCount} className={s.countForm}>
              <div><strong>{itemLabel(picked)}</strong><div className={`${ui.muted} ${s.note}`}>{picked.sku || 'No SKU'}</div></div>
              <label className={ui.fieldLabel}>Counted on the shelf<input ref={countRef} className={ui.input} inputMode="numeric" value={count} onChange={e => setCount(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))} required /></label>
              <button className={ui.btn} disabled={busy || count === ''}>{busy ? 'Saving…' : 'Save count'}</button>
            </form>
          )}
        </div>
      )}

      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Counted items">
        {take.lines.length === 0 ? <p className={ui.empty}>Nothing counted yet.</p> : (
          <table className={`${ui.table} ${s.stack}`}>
            <caption className={ui.srOnly}>Counted items and the differences found</caption>
            <thead><tr><th scope="col">Product</th><th scope="col" className={s.num}>System showed</th><th scope="col" className={s.num}>Counted</th><th scope="col" className={s.num}>Difference</th><th scope="col" className={s.num}>Value</th><th scope="col"><span className={ui.srOnly}>Actions</span></th></tr></thead>
            <tbody>{take.lines.map(l => (
              <tr key={l.id}>
                <th scope="row" className={s.rowHead}>{itemLabel(l)}<div className={`${ui.muted} ${s.note}`}>{l.sku || 'No SKU'}{l.unitCost == null ? ' · no cost price' : ''}</div></th>
                <td data-label="System showed" className={s.num}>{l.expected}</td>
                <td data-label="Counted" className={s.num}>{l.counted}</td>
                <td data-label="Difference" className={`${s.num} ${l.difference < 0 ? s.late : l.difference > 0 ? s.paid : ''}`}>{l.difference > 0 ? `+${l.difference}` : l.difference}</td>
                <td data-label="Value" className={s.num}>{l.difference ? signed(l.difference * (l.unitCost ?? 0)) : '-'}</td>
                <td className={s.rowActions}>{open && <>
                  <button className={ui.textLink} onClick={() => choose(l)}>Recount</button>
                  <button className={ui.iconBtnDanger} title="Remove count" aria-label={`Remove the count for ${itemLabel(l)}`} onClick={() => void remove(l)}><Trash2 size={14} aria-hidden="true" /></button>
                </>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  )
}

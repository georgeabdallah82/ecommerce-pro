'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { money } from '@/lib/config'
import { fetchRead } from '@/lib/retry-fetch'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useConfirm } from './admin-confirm'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// Admin > Customers > Price lists (docs/price-lists-2026-12.md): special prices for chosen customers or every customer
// with a tag. The till, invoices and quotes use them for that customer.

type Tag = { id: string; value: string; customers: number }
type ListRow = { id: string; name: string; discountBps: number; customerTagId: string | null; tag: string | null; tagCustomers: number; active: boolean; items: number; customers: number }
type Item = { id: string; productId: string; variantKey: string; name: string; sku: string; ownPrice: number | null; price: number }
type Member = { userId: string; name: string; email: string; phone: string | null }
type ListDetail = { id: string; name: string; discountBps: number; customerTagId: string | null; active: boolean; items: Item[]; customers: Member[] }
type Hit = { productId: string; variantId: string | null; name: string; sku: string; own: number }

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }, cache: 'no-store' })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.')
  return d
}
const toCents = (v: string) => { const n = Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? Math.round(n * 100) : NaN }
const pct = (bps: number) => `${(bps / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`

export default function AdminPriceLists() {
  const [data, setData] = useState<{ lists: ListRow[]; tags: Tag[]; canManage: boolean } | null>(null)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    let live = true
    api('/api/admin/price-lists').then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [])
  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading price lists…</p></div>
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <span className={`${ui.muted} ${ui.tiny}`}>CUSTOMERS</span>
          <h1 className={ui.heading}>Price lists</h1>
          <p className={ui.muted}>Special prices for chosen customers, or for every customer with a tag: wholesale buyers, resellers, staff. The POS uses them when the customer is on the sale, and invoices and quotes when you add a product.</p>
        </div>
        {data.canManage && <div className={s.actions}><button className={ui.btn} onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" /> New price list</button></div>}
      </div>
      <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="Price lists">
        {data.lists.length === 0 ? <p className={ui.empty}>No price lists yet. Make one, give it prices, then choose who gets it.</p> : (
          <table className={ui.table}>
            <thead><tr><th scope="col">List</th><th scope="col">Off everything else</th><th scope="col" className={s.num}>Prices set</th><th scope="col">Who gets it</th><th scope="col">Status</th></tr></thead>
            <tbody>{data.lists.map(l => (
              <tr key={l.id}>
                <th scope="row" className={s.rowHead}><Link className={ui.textLink} href={`/admin/price-lists/${l.id}`}>{l.name}</Link></th>
                <td>{l.discountBps ? pct(l.discountBps) : '-'}</td>
                <td className={s.num}>{l.items}</td>
                <td>{[l.customers ? `${l.customers} chosen customer${l.customers === 1 ? '' : 's'}` : '', l.tag ? `tag "${l.tag}" (${l.tagCustomers})` : ''].filter(Boolean).join(' + ') || <span className={ui.muted}>Nobody yet</span>}</td>
                <td><span className={`${ui.statusPill} ${l.active ? ui.statusPillSuccess : ''}`}>{l.active ? 'On' : 'Off'}</span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {creating && <ListDialog tags={data.tags} onClose={() => setCreating(false)} onDone={id => { location.assign(`/admin/price-lists/${id}`) }} />}
    </div>
  )
}

function ListDialog({ tags, list, onClose, onDone }: { tags: Tag[]; list?: ListDetail; onClose: () => void; onDone: (id: string) => void }) {
  const [form, setForm] = useState({ name: list?.name ?? '', discountPercent: list?.discountBps ? String(list.discountBps / 100) : '', customerTagId: list?.customerTagId ?? '', active: list?.active ?? true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const d = await api('/api/admin/price-lists', { method: 'POST', body: JSON.stringify({ action: 'save', id: list?.id, ...form, customerTagId: form.customerTagId || null }) }); onDone(d.list.id) }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save.') } finally { setBusy(false) }
  }
  return (
    <AdminFormDialog open eyebrow="PRICE LIST" title={list ? 'Change this price list' : 'New price list'} description="Products you give a price use that price. Everything else gets the percentage off, if you set one, or its usual price." busy={busy} onClose={onClose}>
      <form onSubmit={save} className={s.form}>
        <label className={ui.fieldLabel}>Name<input className={ui.input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} minLength={2} maxLength={80} required placeholder="Wholesale" data-autofocus /></label>
        <div className={s.twoUp}>
          <label className={ui.fieldLabel}>Off everything else <span className={ui.muted}>(%, optional)</span><input className={ui.input} inputMode="decimal" placeholder="0" value={form.discountPercent} onChange={e => setForm({ ...form, discountPercent: e.target.value.replace(/[^0-9.]/g, '').slice(0, 5) })} /></label>
          <label className={ui.fieldLabel}>Also every customer tagged<select className={ui.input} value={form.customerTagId} onChange={e => setForm({ ...form, customerTagId: e.target.value })}><option value="">No tag (chosen customers only)</option>{tags.map(t => <option key={t.id} value={t.id}>{t.value} ({t.customers})</option>)}</select></label>
        </div>
        <label className={s.check}><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /> On (the POS, invoices and quotes use it)</label>
        <DialogError error={error} />
        <div className={s.dialogActions}><button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={onClose} disabled={busy}>Cancel</button><button className={ui.btn} disabled={busy}>{busy ? 'Saving…' : list ? 'Save' : 'Make the list'}</button></div>
      </form>
    </AdminFormDialog>
  )
}

export function AdminPriceList({ id }: { id: string }) {
  const confirm = useConfirm()
  const [data, setData] = useState<{ list: ListDetail; canManage: boolean } | null>(null)
  const [tags, setTags] = useState<Tag[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [productQuery, setProductQuery] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [customerQuery, setCustomerQuery] = useState('')
  const [people, setPeople] = useState<{ id: string; name: string | null; email: string; phone: string | null }[] | null>(null)
  const load = useCallback(async () => {
    try { const [d, all] = await Promise.all([api(`/api/admin/price-lists?id=${encodeURIComponent(id)}`), api('/api/admin/price-lists')]); setData(d); setTags(all.tags); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load.') }
  }, [id])
  useEffect(() => {
    let live = true
    Promise.all([api(`/api/admin/price-lists?id=${encodeURIComponent(id)}`), api('/api/admin/price-lists')]).then(([d, all]) => { if (live) { setData(d); setTags(all.tags) } }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [id])
  useEffect(() => {
    const q = productQuery.trim()
    if (q.length < 2) return
    let live = true
    const t = setTimeout(() => { api(`/api/admin/price-lists?search=${encodeURIComponent(q)}`).then(d => { if (live) setHits(d.products) }, () => { if (live) setHits([]) }) }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [productQuery])
  useEffect(() => {
    const q = customerQuery.trim()
    if (q.length < 2) return
    let live = true
    const t = setTimeout(() => { api(`/api/admin/customers?q=${encodeURIComponent(q)}&pageSize=10`).then(d => { if (live) setPeople(Array.isArray(d.rows) ? d.rows : []) }, () => { if (live) setPeople([]) }) }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [customerQuery])

  if (error) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the price list…</p></div>
  const { list, canManage } = data
  const tag = tags.find(t => t.id === list.customerTagId)
  const act = async (body: Record<string, unknown>, message: string) => {
    try { await api('/api/admin/price-lists', { method: 'POST', body: JSON.stringify(body) }); await load(); setNotice(message) } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save.') }
  }
  const savePrice = async (productId: string, variantId: string | null, name: string, raw: string) => {
    const cents = toCents(raw)
    if (!Number.isFinite(cents) || cents < 0) { setNotice(`Enter a price for ${name}.`); return }
    await act({ action: 'price', listId: list.id, productId, variantId, price: cents }, `${name}: ${money(cents)} on this list.`)
    setDrafts(d => { const n = { ...d }; delete n[`${productId}:${variantId ?? ''}`]; return n })
  }
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <Link className={ui.textLink} href="/admin/price-lists"><ArrowLeft size={15} aria-hidden="true" /> Price lists</Link>
          <h1 className={ui.heading}>{list.name}</h1>
          <p className={ui.muted}>{list.active ? 'On.' : 'Off: nobody gets these prices until it is turned back on.'} {list.discountBps ? `${pct(list.discountBps)} off everything without its own price below.` : 'Products without a price below sell at their usual price.'} {tag ? `Every customer tagged "${tag.value}" gets it, unless they have a list of their own.` : ''}</p>
        </div>
        {canManage && <div className={s.actions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setEditing(true)}>Change</button>
          <button className={`${ui.btn} ${ui.btnDanger}`} onClick={async () => { if (await confirm({ title: `Delete the ${list.name} price list?`, message: 'Its prices go, and its customers go back to the usual prices. Sales and invoices already made keep their prices.', confirmLabel: 'Delete list', cancelLabel: 'Keep it', tone: 'danger' })) { try { await api('/api/admin/price-lists', { method: 'POST', body: JSON.stringify({ action: 'delete', id: list.id }) }); location.assign('/admin/price-lists') } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not delete.') } } }}><Trash2 size={15} aria-hidden="true" /> Delete</button>
        </div>}
      </div>
      {notice && <div className={ui.alert} role="status">{notice}</div>}

      <section className={`${ui.card} ${s.form}`} aria-labelledby="pl-prices">
        <h2 id="pl-prices" className={s.plTitle}>Prices</h2>
        {canManage && <div className={s.pick}>
          <label className={ui.fieldLabel}>Add a product<input className={ui.input} type="search" value={productQuery} onChange={e => { setProductQuery(e.target.value); if (e.target.value.trim().length < 2) setHits(null) }} placeholder="Product name or SKU" maxLength={60} /></label>
          {hits && hits.length > 0 && <ul className={s.pickList} aria-label="Matching products">{hits.map(h => {
            const key = `${h.productId}:${h.variantId ?? ''}`
            return <li key={key} className={s.plHit}><span><strong>{h.name}</strong><br /><span className={ui.muted}>{h.sku ? `${h.sku} · ` : ''}usually {money(h.own)}</span></span>
              <input className={ui.input} aria-label={`Price for ${h.name} on this list`} inputMode="decimal" placeholder="Price" value={drafts[key] ?? ''} onChange={e => setDrafts({ ...drafts, [key]: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) })} />
              <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={!drafts[key]} onClick={async () => { await savePrice(h.productId, h.variantId, h.name, drafts[key] ?? ''); setProductQuery(''); setHits(null) }}>Add</button></li>
          })}</ul>}
          {hits && productQuery.trim().length >= 2 && !hits.length && <p className={ui.muted}>No product matches.</p>}
        </div>}
        {list.items.length === 0 ? <p className={ui.muted}>No prices of its own yet.</p> : (
          <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Prices on this list">
            <table className={ui.table}>
              <thead><tr><th scope="col">Product</th><th scope="col" className={s.num}>Usual price</th><th scope="col" className={s.num}>On this list</th>{canManage && <th scope="col"><span className={ui.srOnly}>Actions</span></th>}</tr></thead>
              <tbody>{list.items.map(i => {
                const key = `${i.productId}:${i.variantKey}`
                const off = i.ownPrice ? Math.round((1 - i.price / i.ownPrice) * 100) : null
                return <tr key={i.id}>
                  <th scope="row" className={s.rowHead}>{i.name}{i.sku && <div className={`${ui.muted} ${s.note}`}>{i.sku}</div>}</th>
                  <td className={s.num}>{i.ownPrice === null ? '-' : money(i.ownPrice)}</td>
                  <td className={`${s.num} ${s.plCell}`}>{canManage ? <input className={`${ui.input} ${s.plPrice}`} aria-label={`Price for ${i.name} on this list`} inputMode="decimal" value={drafts[key] ?? (i.price / 100).toFixed(2)} onChange={e => setDrafts({ ...drafts, [key]: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12) })} /> : money(i.price)}{off !== null && off !== 0 && <div className={`${ui.muted} ${s.note}`}>{off > 0 ? `${off}% off` : `${-off}% above`}</div>}</td>
                  {canManage && <td className={s.rowActions}>
                    {drafts[key] !== undefined && <button type="button" className={ui.textLink} onClick={() => savePrice(i.productId, i.variantKey || null, i.name, drafts[key])}>Save</button>}
                    <button type="button" className={ui.textButtonDanger} onClick={() => act({ action: 'price', listId: list.id, productId: i.productId, variantId: i.variantKey || null, price: null }, `${i.name} taken off this list.`)}>Remove</button>
                  </td>}
                </tr>
              })}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${ui.card} ${s.form}`} aria-labelledby="pl-customers">
        <h2 id="pl-customers" className={s.plTitle}>Chosen customers</h2>
        <p className={ui.muted}>A customer has one list of their own; choosing them here moves them from any other.{tag ? ` Customers tagged "${tag.value}" (${tag.customers}) get this list without being listed here.` : ''}</p>
        {canManage && <div className={s.pick}>
          <label className={ui.fieldLabel}>Add a customer<input className={ui.input} type="search" value={customerQuery} onChange={e => { setCustomerQuery(e.target.value); if (e.target.value.trim().length < 2) setPeople(null) }} placeholder="Name, email or phone" maxLength={80} /></label>
          {people && people.length > 0 && <ul className={s.pickList} aria-label="Matching customers">{people.map(c => (
            <li key={c.id}><button type="button" className={s.pickItem} onClick={async () => { await act({ action: 'assign', userId: c.id, listId: list.id }, `${c.name?.trim() || c.email} now gets the ${list.name} prices.`); setCustomerQuery(''); setPeople(null) }}><strong>{c.name?.trim() || c.email}</strong><span className={ui.muted}>{c.phone || c.email}</span></button></li>
          ))}</ul>}
        </div>}
        {list.customers.length === 0 ? <p className={ui.muted}>Nobody chosen yet.</p> : (
          <ul className={s.plMembers}>{list.customers.map(c => (
            <li key={c.userId}><span><strong>{c.name}</strong> <span className={ui.muted}>{c.phone || c.email}</span></span>{canManage && <button type="button" className={ui.textButtonDanger} onClick={() => act({ action: 'assign', userId: c.userId, listId: null }, `${c.name} is back to the usual prices${tag ? ' (or their tag\'s list)' : ''}.`)}>Remove</button>}</li>
          ))}</ul>
        )}
      </section>
      {editing && <ListDialog tags={tags} list={list} onClose={() => setEditing(false)} onDone={async () => { setEditing(false); await load(); setNotice('Price list saved.') }} />}
    </div>
  )
}

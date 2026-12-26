'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ChevronLeft, ChevronRight, MessageCircle, Plus, Search, ShieldOff, Tag, Trash2, UserCheck, UserX, X } from 'lucide-react'
import { money } from '@/lib/config'
import ui from './admin-ui.module.css'
import cs from './admin-customers-list.module.css'
import type { CustomerSummary } from '@/lib/customers-list'
import { useToast } from './admin-toast'
import { useConfirm } from './admin-confirm'
import { fetchRead } from '@/lib/retry-fetch'
import { useModalFocus } from './use-modal-focus'
import { SavedViewsBar } from './admin-saved-views'

async function api(path: string, init?: RequestInit) {
  const r = await fetchRead(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || 'Request failed')
  return data
}

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(x => x[0]?.toUpperCase() || '').join('') || '?'

// "Today", "3 days ago", "2 weeks ago": when the last order came in.
function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.round(days / 7)} weeks ago`
  return `${Math.round(days / 30)} months ago`
}

export default function CustomersAdmin({ initial, filters = {}, summary = null }: { initial: any; filters?: Record<string, string>; summary?: CustomerSummary | null }) {
  const confirm = useConfirm()
  const toast = useToast()
  const [rows, setRows] = useState<any[]>(initial?.rows || [])
  // The filters start from the address (?status=…&tag=…&q=…: a saved view or a shared link).
  const [q, setQ] = useState(filters.q || '')
  const [status, setStatus] = useState(filters.status || 'ALL')
  const [tag, setTag] = useState(filters.tag || '')
  const [availableTags, setAvailableTags] = useState<any[]>(initial?.availableTags || [])
  const [page, setPage] = useState(Number(initial?.page || 1))
  const [pages, setPages] = useState(Number(initial?.pages || 1))
  const [total, setTotal] = useState(Number(initial?.total || 0))
  const [activeCount, setActiveCount] = useState(Number(initial?.active || 0))
  const [disabledCount, setDisabledCount] = useState(Number(initial?.disabled || 0))
  const [pageSize, setPageSize] = useState(Number(initial?.pageSize || 25))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  // Add customer is a modal dialog: focus moves in, Tab stays inside, Escape closes it and focus goes back to the button.
  const createRef = useRef<HTMLDivElement>(null)
  useModalFocus(createRef, showCreate, () => setShowCreate(false))
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' })
  const [selected, setSelected] = useState<string[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)

  async function load(nextPage = 1) {
    setLoading(true); setError(''); setSelected([])
    try {
      const params = new URLSearchParams({ q, status, page: String(nextPage), pageSize: String(pageSize) })
      if (tag) params.set('tag', tag)
      const data = await api('/api/admin/customers?' + params.toString())
      setRows(data.rows || []); setPage(data.page || nextPage); setPages(data.pages || 1); setTotal(data.total || 0)
      setActiveCount(data.active || 0); setDisabledCount(data.disabled || 0)
      if (data.availableTags) setAvailableTags(data.availableTags)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load customers') }
    finally { setLoading(false) }
  }

  function toggleRow(id: string) { setSelected(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id]) }
  function toggleAll() { setSelected(current => current.length === rows.length ? [] : rows.map(r => r.id)) }

  async function bulk(bulkAction: 'ACTIVATE' | 'DISABLE' | 'DELETE') {
    if (!selected.length) return
    if (bulkAction === 'DELETE' && !(await confirm({ title: `Delete ${selected.length} customer${selected.length === 1 ? '' : 's'}?`, message: 'This permanently removes their accounts, addresses, reviews and loyalty history. Their past orders are kept but no longer linked to an account.', confirmLabel: 'Delete' }))) return
    const count = selected.length
    setBulkBusy(true)
    try {
      await api('/api/admin/customers', { method: 'POST', body: JSON.stringify({ action: 'bulk', ids: selected, bulkAction }) })
      await load(page)
      const verb = bulkAction === 'ACTIVATE' ? 'activated' : bulkAction === 'DISABLE' ? 'disabled' : 'deleted'
      toast(`${count} customer${count === 1 ? '' : 's'} ${verb}`)
    } catch (e) { toast(e instanceof Error ? e.message : 'Unable to update customers', 'error') }
    finally { setBulkBusy(false) }
  }

  async function bulkTag() {
    if (!selected.length) return
    const value = window.prompt(`Tag ${selected.length} customer${selected.length === 1 ? '' : 's'} with:`)?.trim()
    if (!value) return
    const count = selected.length
    setBulkBusy(true)
    try {
      await api('/api/admin/customers/tags', { method: 'POST', body: JSON.stringify({ value, customerIds: selected }) })
      await load(page)
      toast(`Tagged ${count} customer${count === 1 ? '' : 's'} "${value}"`)
    } catch (e) { toast(e instanceof Error ? e.message : 'Unable to tag customers', 'error') }
    finally { setBulkBusy(false) }
  }

  // Live filtering: typing (debounced), status, tag and page size reload the list.
  useEffect(() => {
    const timer = setTimeout(() => { void load(1) }, q.trim() ? 300 : 0)
    return () => clearTimeout(timer)
  }, [q, status, pageSize, tag]) // eslint-disable-line react-hooks/exhaustive-deps

  // Active/disabled come straight from the server so the tiles always reflect the true
  // totals for the current search, not just whichever page of rows happens to be loaded.
  const stats = useMemo(() => ({
    active: activeCount,
    disabled: disabledCount,
    repeat: rows.filter(x => x._count?.orders > 1).length,
  }), [rows, activeCount, disabledCount])

  async function createCustomer() {
    setLoading(true)
    try {
      await api('/api/admin/customers', { method: 'POST', body: JSON.stringify(form) })
      setShowCreate(false); setForm({ name: '', email: '', phone: '', password: '' }); await load(1)
      toast('Customer created')
    } catch (e) { toast(e instanceof Error ? e.message : 'Unable to create customer', 'error') }
    finally { setLoading(false) }
  }

  async function deleteCustomer(customer: { id: string; name: string }) {
    if (!(await confirm({ title: `Delete ${customer.name}?`, message: 'This permanently removes their account, addresses, reviews and loyalty history. Their past orders are kept but no longer linked to an account.', confirmLabel: 'Delete customer' }))) return
    try {
      await api(`/api/admin/customers/${customer.id}`, { method: 'DELETE' })
      await load(page)
      toast('Customer deleted')
    } catch (e) { toast(e instanceof Error ? e.message : 'Unable to delete customer', 'error') }
  }

  return <div className="customersPage">
    <div className={ui.sectionHead}>
      <div><h1 className={cs.title}>Customers</h1><p className={ui.muted}>{total.toLocaleString()} customer{total === 1 ? '' : 's'}{summary ? ` · ${summary.repeat.toLocaleString()} bought more than once` : ''}</p></div>
      <div className="inline" style={{ gap: 8 }}>
        <Link className={`${ui.btn} ${ui.btnSecondary}`} href="/admin/customers/whatsapp"><MessageCircle size={15}/> WhatsApp list</Link>
        <button className={ui.btn} onClick={() => setShowCreate(true)}><Plus size={16}/> Add customer</button>
      </div>
    </div>

    {error && <div className={`${ui.alert} ${ui.alertDanger}`}>{error}</div>}

    <SavedViewsBar path="/admin/customers" filters={{ status, tag, q: q.trim() }} />

    {summary && <div className={cs.summary}>
      <div className={cs.card}><span>Customers</span><strong>{summary.total.toLocaleString()}</strong></div>
      <div className={cs.card}><span>New this month</span><span className={cs.row}><strong>{summary.newThisMonth.toLocaleString()}</strong>{(() => { const g = summary.newLastMonth ? Math.round(((summary.newThisMonth - summary.newLastMonth) / summary.newLastMonth) * 100) : null; return g == null ? null : <em className={g >= 0 ? cs.good : cs.mutedNote}>{g >= 0 ? '+' : ''}{g}% vs last month</em> })()}</span></div>
      <div className={cs.card}><span>Bought again</span><span className={cs.row}><strong>{summary.repeat.toLocaleString()}</strong>{summary.total > 0 && <em className={cs.mutedNote}>{((summary.repeat / summary.total) * 100).toFixed(1)}% of all</em>}</span></div>
      <Link className={cs.card} href="/admin/receivables"><span>Owe money</span><span className={cs.row}><strong>{summary.owing.toLocaleString()}</strong>{summary.owing > 0 && <em className={cs.warn}>{money(summary.owedTotal)} in all</em>}</span></Link>
    </div>}

    <div className={cs.toolbar}>
      <div className={cs.tabs} role="tablist" aria-label="Customer views">{([['ALL', 'All', total], ['ACTIVE', 'Active', stats.active], ['DISABLED', 'Disabled', stats.disabled]] as const).map(([value, label, n]) => <button key={value} type="button" role="tab" aria-selected={status === value} className={status === value ? cs.tabOn : cs.tab} onClick={() => setStatus(value)}>{label}<span>{Number(n).toLocaleString()}</span></button>)}</div>
      <div className={cs.tools}>
        <label className={cs.search}><Search size={16} aria-hidden="true"/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, phone or email" aria-label="Search customers" data-bare/>{q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X size={14}/></button>}</label>
        <select aria-label="Filter by tag" className={`${ui.input} ${cs.tagSelect}`} value={tag} onChange={e => setTag(e.target.value)}><option value="">All tags</option>{availableTags.map((t: any) => <option key={t.id} value={t.value}>{t.value}</option>)}</select>
      </div>
    </div>

    {selected.length > 0 && (
      <div className={ui.bulkBar}>
        <div className={ui.bulkCount}><strong>{selected.length}</strong><span> selected</span></div>
        <div className={ui.bulkActions}>
          <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={bulkBusy} onClick={() => bulkTag()}><Tag size={15} /> Tag</button>
          <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={bulkBusy} onClick={() => bulk('ACTIVATE')}><UserCheck size={15} /> Activate</button>
          <button className={`${ui.btn} ${ui.btnSecondary}`} disabled={bulkBusy} onClick={() => bulk('DISABLE')}><ShieldOff size={15} /> Disable</button>
          <button className={`${ui.btn} ${ui.btnDanger}`} disabled={bulkBusy} onClick={() => bulk('DELETE')}><Trash2 size={15} /> Delete</button>
        </div>
      </div>
    )}

    <div className={`${ui.card} productTableCard`}>
      <div className="tableTopline"><span className={ui.muted}>{total.toLocaleString()} customers</span><label className={ui.muted}>Rows <select className={`${ui.input} ${ui.inputCompact}`} aria-label="Rows per page" value={pageSize} onChange={e => setPageSize(Number(e.target.value))}><option>25</option><option>50</option><option>100</option></select></label></div>
      <div className={ui.tableWrap} tabIndex={0} role="region" aria-label="Customers"><table className={`${ui.table} ${ui.cardTable}`}><thead><tr><th><input type="checkbox" checked={rows.length > 0 && selected.length === rows.length} onChange={toggleAll} aria-label="Select all customers" /></th><th>Customer</th><th className={cs.num}>Orders</th><th className={cs.num}>Spent</th><th>Last order</th><th>Tags</th><th>Status</th><th style={{ position: 'relative' }}><span className={ui.srOnly}>Actions</span></th></tr></thead><tbody>{rows.map(c => <tr key={c.id}>
        <td data-cell="check"><input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggleRow(c.id)} aria-label={`Select ${c.name}`} /></td>
        <td data-cell="primary"><Link className="productListName" href={`/admin/customers/${c.id}`}><div className="customerAvatar">{initials(c.name)}</div><div><strong>{c.name}</strong><div className={ui.muted}>{c.phone || c.email}</div></div></Link></td>
        <td data-label="Orders" className={cs.num}>{c._count?.orders || 0}</td>
        <td data-label="Spent" className={cs.num}><strong>{money(c.totalSpent || 0)}</strong></td>
        <td data-label="Last order">{c.lastOrderAt ? <time dateTime={c.lastOrderAt} title={new Date(c.lastOrderAt).toLocaleString()}>{ago(c.lastOrderAt)}</time> : <span className={ui.muted}>—</span>}</td>
        <td data-label="Tags"><div className="inline" style={{ flexWrap: 'wrap', gap: 4 }}>{(c.tags || []).map((t: any) => <span className={ui.statusPill} key={t.id}>{t.value}</span>)}{!(c.tags || []).length && <span className={ui.muted}>—</span>}</div></td>
        <td data-label="Status"><div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}><span className={c.isActive ? `${ui.statusPill} ${ui.statusPillSuccess}` : ui.statusPill}>{c.isActive ? <UserCheck size={13}/> : <UserX size={13}/>} {c.isActive ? 'Active' : 'Disabled'}</span>{c.owes > 0 && <span className={cs.owes}>Owes {money(c.owes)}</span>}</div></td>
        <td data-cell="actions"><div className="inline">
          {c.phone && <a className={ui.iconBtn} href={`https://wa.me/${String(c.phone).replace(/[^0-9]/g, '')}`} target="_blank" rel="noreferrer" title="WhatsApp" aria-label={`WhatsApp ${c.name}`}><MessageCircle size={16}/></a>}
          <Link className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} href={`/admin/customers/${c.id}`} aria-label={`Open ${c.name}`}>Open</Link>
          <button className={`${ui.iconBtn} ${ui.iconBtnDanger}`} title="Delete customer" aria-label={`Delete ${c.name}`} onClick={() => deleteCustomer(c)}><Trash2 size={16}/></button>
        </div></td>
      </tr>)}</tbody></table></div>
      {!rows.length && <div className={ui.empty}>No customers match your search.</div>}
      <div className="catalogPagination"><span className={ui.muted}>Page {page} of {pages}</span><div className="inline"><button className={ui.iconBtn} aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => load(page - 1)}><ChevronLeft size={16}/></button><button className={ui.iconBtn} aria-label="Next page" disabled={page >= pages || loading} onClick={() => load(page + 1)}><ChevronRight size={16}/></button></div></div>
    </div>

    {showCreate && <div className={ui.modalOverlay} onClick={() => setShowCreate(false)}><div ref={createRef} role="dialog" aria-modal="true" aria-labelledby="add-customer-title" className={ui.card} style={{ width: 'min(520px, 92vw)', padding: 24 }} onClick={e => e.stopPropagation()}>
      <div className={`${ui.sectionHead} ${ui.sectionHeadSmall}`}><div><h2 id="add-customer-title" className="h3">Add customer</h2><p className={ui.muted}>Create a customer profile without leaving the catalog.</p></div><button className={ui.iconBtn} aria-label="Close" onClick={() => setShowCreate(false)}><X size={16}/></button></div>
      <div className={ui.twoCol}><label className={ui.fieldLabel}>Name<input className={ui.input} data-autofocus required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></label><label className={ui.fieldLabel}>Email<input className={ui.input} type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}/></label><label className={ui.fieldLabel}>Phone<input className={ui.input} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}/></label><label className={ui.fieldLabel}>Password <span className={ui.fieldHelp}>Optional; can be added later.</span><input className={ui.input} type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}/></label></div>
      <div className="inline" style={{ justifyContent: 'flex-end', marginTop: 18 }}><button className={`${ui.btn} ${ui.btnSecondary}`} onClick={() => setShowCreate(false)}>Cancel</button><button className={ui.btn} onClick={createCustomer} disabled={loading || !form.name.trim() || !form.email.trim()}>{loading ? 'Creating…' : 'Create customer'}</button></div>
    </div></div>}
  </div>
}

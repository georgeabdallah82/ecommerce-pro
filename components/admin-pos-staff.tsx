'use client'

import { useState } from 'react'
import ui from './admin-ui.module.css'
import s from './admin-pos-day.module.css'

// Admin › POS › Employees (POST /api/admin/pos/staff, docs/pos-staff-voids-2026-12.md): one row per person who can
// sell; "Change" opens their discount limit and registers. Empty limit = the shop's; no register ticked = all of them.
type Register = { id: string; name: string; status: string }
type Person = { id: string; name: string; email: string; role: string; canDiscount: boolean; canApprove: boolean; owner: boolean; discountLimit: number | null; registers: string[] }
type Data = { registers: Register[]; staff: Person[]; shopLimit: number }

export default function AdminPosStaff({ initial, canManage }: { initial: Data; canManage: boolean }) {
  const [data, setData] = useState<Data>(initial)
  const [editing, setEditing] = useState(''), [limit, setLimit] = useState(''), [regs, setRegs] = useState<string[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const regName = (id: string) => data.registers.find(r => r.id === id)?.name ?? 'Removed register'

  const start = (p: Person) => { setEditing(p.id); setLimit(p.discountLimit === null ? '' : String(p.discountLimit)); setRegs(p.registers); setError(''); setMessage('') }
  const save = async (p: Person) => {
    setBusy(true); setError(''); setMessage('')
    try {
      const res = await fetch('/api/admin/pos/staff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: p.id, discountLimit: limit.trim() === '' ? null : Number(limit), registers: regs }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error || 'Not saved.'); return }
      setData(d); setEditing(''); setMessage(`Saved for ${p.name}.`)
    } catch { setError('No connection. Try again.') } finally { setBusy(false) }
  }

  return (
    // minmax(0, 1fr): the table scrolls inside its box on a phone instead of widening the page.
    <section className={`${ui.card} ${s.card}`} style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <h2 className={s.h2}>Employees ({data.staff.length})</h2>
      {error ? <p className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</p> : null}
      {message ? <p className={ui.alert} role="status">{message}</p> : null}
      {data.staff.length ? <div className={ui.tableWrap} style={{ position: 'relative' }} tabIndex={0} role="region" aria-label="Employees table"><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>POS employees</caption>
        <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Can</th><th scope="col">Discount limit</th><th scope="col">Registers</th>{canManage ? <th scope="col"><span className={ui.srOnly}>Change</span></th> : null}</tr></thead>
        <tbody>{data.staff.map(p => <tr key={p.id}>
          <td>{p.name}<br/><small className={ui.muted}>{p.email}</small></td>
          <td>{p.role}</td>
          <td>Sell{p.canDiscount ? ', discount' : ''}{p.canApprove ? ', approve' : ''}</td>
          {editing === p.id ? <>
            <td><label className={ui.fieldLabel} htmlFor={`lim-${p.id}`}>Limit (%)</label>
              <input id={`lim-${p.id}`} className={`${ui.input} ${ui.inputCompact}`} type="number" inputMode="numeric" min={0} max={100} step={1} value={limit} placeholder={`Shop: ${data.shopLimit}`} onChange={e => setLimit(e.target.value)} style={{ width: 110 }}/>
              <small className={ui.fieldHelp}>Empty = the shop&apos;s {data.shopLimit}%</small></td>
            <td><fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className={ui.fieldLabel}>May open</legend>
              {data.registers.filter(r => r.status === 'ACTIVE' || regs.includes(r.id)).map(r => <label key={r.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={regs.includes(r.id)} onChange={e => setRegs(e.target.checked ? [...regs, r.id] : regs.filter(x => x !== r.id))}/>{r.name}</label>)}
              <small className={ui.fieldHelp}>None ticked = all registers</small></fieldset></td>
            <td><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={busy} onClick={() => save(p)}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={busy} onClick={() => setEditing('')}>Cancel</button></div></td>
          </> : <>
            <td>{p.owner ? 'No limit (owner)' : !p.canDiscount ? <span className={ui.muted}>No discounts</span> : p.discountLimit === null ? <span className={ui.muted}>Shop&apos;s {data.shopLimit}%</span> : `${p.discountLimit}%`}</td>
            <td>{p.registers.length ? p.registers.map(regName).join(', ') : <span className={ui.muted}>All</span>}</td>
            {canManage ? <td>{p.owner ? null : <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => start(p)} aria-label={`Change ${p.name}`}>Change</button>}</td> : null}
          </>}
        </tr>)}</tbody>
      </table></div> : <p className={ui.muted}>No one can sell at the POS yet. Give a role the “POS (point of sale)” permission in Users &amp; roles.</p>}
    </section>
  )
}

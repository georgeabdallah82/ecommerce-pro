'use client'

import { useState, type FormEvent } from 'react'
import { useToast } from '@/components/admin-toast'
import ui from '@/components/admin-ui.module.css'

// Admin › Till: the till's settings (lib/pos.ts). Saved through the store's settings (owner only).
export default function TillSettings({ discountLimit, canEdit }: { discountLimit: number; canEdit: boolean }) {
  const toast = useToast()
  const [limit, setLimit] = useState(String(discountLimit))
  const [saving, setSaving] = useState(false)
  const value = Math.round(Number(limit))
  const invalid = limit.trim() === '' || !Number.isFinite(value) || value < 0 || value > 100

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (invalid || saving) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: { 'pos.discountLimitPercent': String(value) } }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { toast(data.error || 'Could not save', 'error'); return }
      toast('Till settings saved', 'success')
    } catch { toast('No connection. Try again.', 'error') } finally { setSaving(false) }
  }

  return (
    <form className={ui.card} onSubmit={save}>
      <h2 className={ui.heading}>Discounts at the till</h2>
      <label className={ui.fieldLabel} htmlFor="till-discount-limit">Largest discount a cashier may give (%)</label>
      <input id="till-discount-limit" className={ui.input} inputMode="numeric" value={limit} onChange={e => setLimit(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} disabled={!canEdit} aria-describedby="till-discount-help" aria-invalid={invalid}/>
      <p id="till-discount-help" className={ui.fieldHelp}>Applies to staff whose role has “Give discounts at the till”. The owner is not limited. 0 means no discounts at all.</p>
      {invalid ? <p className={ui.alertDanger} role="alert">Enter a number from 0 to 100.</p> : null}
      {canEdit ? <button type="submit" className={ui.btn} disabled={invalid || saving}>{saving ? 'Saving…' : 'Save'}</button> : <p className={ui.muted}>Only the owner can change till settings.</p>}
    </form>
  )
}

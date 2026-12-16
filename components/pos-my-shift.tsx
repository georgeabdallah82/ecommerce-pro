'use client'

import { useCallback, useEffect, useState } from 'react'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import { Modal, lbpText, usdText } from '@/components/pos-register'
import s from './pos-till.module.css'

// "My sales" at the POS (GET /api/pos/shift/activity): what this cashier has done in the shift that is open now, or in
// all their shifts today. Their own work only. It never shows the drawer's expected cash: that is counted blind when
// the shift ends, and shown in the end-of-shift report.
type Scope = 'shift' | 'today'
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const paidBy = (t: { method: string; amount: number; lbp: number | null }) => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${lbpText(t.lbp)}` : `${MONEY_LABEL[t.method] ?? t.method} ${usdText(t.amount)}`

export default function MyShift({ onClose, onReceipt, onShiftReport }: { onClose: () => void; onReceipt: (number: string) => void; onShiftReport: (shiftId: string) => void }) {
  const [scope, setScope] = useState<Scope>('shift')
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  // Sets state only after the answer arrives, so it can run from the opening effect as well as from the buttons.
  const fetchActivity = useCallback(async (which: Scope) => {
    try {
      const res = await fetch(`/api/pos/shift/activity?scope=${which}`, { cache: 'no-store' })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(out.error || 'Your sales could not be loaded. Try again.')
      setData(out); setError('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Your sales could not be loaded. Try again.'); setData(null) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    let alive = true
    fetch('/api/pos/shift/activity?scope=shift', { cache: 'no-store' })
      .then(async res => { const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || 'Your sales could not be loaded. Try again.'); return out })
      .then(out => { if (alive) { setData(out); setError('') } }, e => { if (alive) setError(e instanceof Error ? e.message : 'Your sales could not be loaded. Try again.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])
  const show = (which: Scope) => { setScope(which); setLoading(true); fetchActivity(which) }

  const t = data?.totals
  const methods = t ? Object.entries(t.byMethod as Record<string, number>).filter(([, v]) => v) : []
  return (
    <Modal title="My sales" onClose={onClose} wide>
      <div className={s.report} aria-busy={loading}>
        <div className={s.myShiftBar}>
          <div className={s.segment} role="group" aria-label="Show">
            <button type="button" aria-pressed={scope === 'shift'} onClick={() => show('shift')}>This shift</button>
            <button type="button" aria-pressed={scope === 'today'} onClick={() => show('today')}>Today</button>
          </div>
          <button type="button" className={s.secondary} onClick={() => show(scope)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
        </div>
        {error ? <p className={s.payError} role="alert">{error}</p> : null}
        {data ? (<>
          {data.shifts.length ? (
            <p className={s.hint}>{data.shifts.map((x: any) => `${x.register}: ${time(x.openedAt)} to ${x.closedAt ? time(x.closedAt) : 'now'}`).join(' · ')}</p>
          ) : <p className={s.hint}>{scope === 'shift' ? 'No shift is open for you on this POS.' : 'You have no shifts today.'}</p>}
          <h3>Totals</h3>
          <dl className={s.reportGrid}>
            <div><dt>Sales</dt><dd>{t.sales}</dd></div>
            <div><dt>Total sold</dt><dd>{usdText(t.gross)}</dd></div>
            <div><dt>Average sale</dt><dd>{usdText(t.average)}</dd></div>
            <div><dt>Items sold</dt><dd>{t.units}</dd></div>
            <div><dt>Discounts given</dt><dd>{usdText(t.discounts)}</dd></div>
            <div><dt>Returns{t.returns ? ` (${t.returns})` : ''}</dt><dd>{t.refunds ? `−${usdText(t.refunds)}` : usdText(0)}</dd></div>
            <div><dt>Net sales</dt><dd>{usdText(t.net)}</dd></div>
            {methods.map(([m, v]) => <div key={m}><dt>{MONEY_LABEL[m] ?? m}</dt><dd>{usdText(v)}{m === 'CASH_LBP' && t.lbpTaken ? ` · ${lbpText(t.lbpTaken)}` : ''}</dd></div>)}
          </dl>
          <p className={s.hint}>The cash the drawer should hold is shown when you end the shift and count it.</p>

          <h3>Sales ({data.sales.length})</h3>
          {data.sales.length ? (
            <ul className={s.activityList}>
              {[...data.sales].reverse().map((x: any) => (
                <li key={x.id}>
                  <div>
                    <strong>#{x.number}</strong> <span className={s.hint}>{time(x.at)}{scope === 'today' && x.register ? ` · ${x.register}` : ''}</span>
                    <span className={s.activityItems}>{x.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ')}</span>
                    <span className={s.hint}>{x.tenders.map(paidBy).join(' + ')}{x.discount ? ` · discount ${usdText(x.discount)}` : ''}{x.overrides.length ? ' · price changed' : ''}{x.customer ? ` · ${x.customer.name ?? 'customer account'}` : ''}</span>
                  </div>
                  <div className={s.activityEnd}>
                    <strong>{usdText(x.total)}</strong>
                    <button type="button" className={s.textButton} onClick={() => onReceipt(x.number)} aria-label={`Receipt for sale ${x.number}`}>Receipt</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className={s.hint}>No sales yet.</p>}

          {data.returns.length ? (<>
            <h3>Returns ({data.returns.length})</h3>
            <ul className={s.activityList}>
              {[...data.returns].reverse().map((r: any) => (
                <li key={r.id}>
                  <div>
                    <strong>Sale #{r.orderNumber ?? '?'}</strong> <span className={s.hint}>{time(r.at)} · {r.reason}</span>
                    <span className={s.activityItems}>{r.items.map((i: any) => `${i.quantity} × ${i.name}${i.condition === 'DAMAGED' ? ' (damaged)' : ''}`).join(', ')}</span>
                    <span className={s.hint}>{r.refund.map(paidBy).join(' + ')}{r.approvedBy ? ` · approved by ${r.approvedBy}` : ''}</span>
                  </div>
                  <div className={s.activityEnd}><strong>−{usdText(r.amount)}</strong></div>
                </li>
              ))}
            </ul>
          </>) : null}

          {data.movements.length ? (<>
            <h3>Cash in and out ({data.movements.length})</h3>
            <ul className={s.moveList}>
              {data.movements.map((m: any) => <li key={m.id}><span>{time(m.at)} · {m.label}: {m.reason}{m.approvedBy ? ` (approved by ${m.approvedBy})` : ''}</span><strong>{m.currency === 'USD' ? usdText(m.amount) : lbpText(m.amount)}</strong></li>)}
            </ul>
          </>) : null}

          {data.accountPayments?.length ? (<>
            <h3>Account payments taken ({data.accountPayments.length})</h3>
            <ul className={s.moveList}>
              {data.accountPayments.map((a: any) => <li key={a.id}><span>{time(a.at)} · {a.customer?.name ?? 'Customer'} · {MONEY_LABEL[a.method] ?? a.method}</span><strong>{a.method === 'CASH_LBP' ? lbpText(a.lbp) : usdText(a.amount)}</strong></li>)}
            </ul>
          </>) : null}

          {scope === 'today' && data.shifts.some((x: any) => x.status === 'CLOSED') ? (<>
            <h3>Shifts ended today</h3>
            <ul className={s.moveList}>
              {data.shifts.filter((x: any) => x.status === 'CLOSED').map((x: any) => <li key={x.id}><span>{x.register}: {time(x.openedAt)} to {x.closedAt ? time(x.closedAt) : ''}</span><button type="button" className={s.textButton} onClick={() => onShiftReport(x.id)}>End-of-shift report</button></li>)}
            </ul>
          </>) : null}
        </>) : null}
      </div>
    </Modal>
  )
}

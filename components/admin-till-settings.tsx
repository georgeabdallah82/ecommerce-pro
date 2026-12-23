'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/admin-toast'
import Link from '@/components/admin-link'
import { ShiftReport, lbpText, usdText } from '@/components/pos-register'
import Receipt from '@/components/pos-receipt'
import CloseShiftDialog, { type OpenShift } from '@/components/admin-pos-close-shift'
import { SHOP_LOCATION_KEY } from '@/lib/shop-stock-key'
import { RECEIPT_DEFAULT_FOOTER, RECEIPT_KEYS, type ReceiptData, type ReceiptPaper, type ReceiptSettings } from '@/lib/pos-receipt-shared'
import ui from '@/components/admin-ui.module.css'
import p from '@/components/admin-pos.module.css'
import till from '@/components/pos-till.module.css'

// Admin > Till (app/admin/pos): registers, the LBP rate, the signed-in manager's PIN, till settings and recent shifts.
type Props = {
  can: { settings: boolean; rates: boolean; approve: boolean; reports: boolean }
  settings: { discountLimit: number; lbpStep: number; closeTolerance: number; returnApproval: number; loyaltyRate: number }
  rate: { lbpPerUsd: number; effectiveAt: string } | null
  history: { id: string; lbpPerUsd: number; effectiveAt: string; by: string; note: string | null }[]
  registers: { id: string; name: string; status: string; open: string | null }[]
  // Shop stock apart from online stock (lib/shop-stock.ts): the chosen location, and every location with its units on the shelf.
  shopStock: { current: string | null; unassigned: number; locations: { id: string; name: string; units: number; active: boolean }[] }
  pinSetAt: string | null
  receipt: { raw: Record<string, string>; now: ReceiptSettings; store: { name: string; address: string; phone: string } }
  shifts: { id: string; register: string; cashier: string; status: string; openedAt: string; closedAt: string | null; lastActivityAt: string; closedBy: string | null; diffUsd: number | null; diffLbp: number | null }[]
}
const when = (d: string) => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

export default function TillSettings({ can, settings, rate, history, registers, pinSetAt, shifts, receipt, shopStock, view = 'all' }: Props & { view?: 'all' | 'setup' | 'sessions' }) {
  const toast = useToast()
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const send = async (key: string, url: string, method: string, body: object, done: string) => {
    setBusy(key)
    try {
      const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { toast(data.error || 'Could not save', 'error'); return false }
      toast(done, 'success'); router.refresh(); return true
    } catch { toast('No connection. Try again.', 'error'); return false } finally { setBusy('') }
  }

  // Settings
  const [limit, setLimit] = useState(String(settings.discountLimit))
  const [step, setStep] = useState(String(settings.lbpStep))
  const [tolerance, setTolerance] = useState((settings.closeTolerance / 100).toFixed(2))
  const [returnLimit, setReturnLimit] = useState((settings.returnApproval / 100).toFixed(2))
  const [coinRate, setCoinRate] = useState(String(settings.loyaltyRate))
  const limitN = Math.round(Number(limit)), stepN = Math.round(Number(step)), tolN = Math.round(Number(tolerance) * 100), retN = Math.round(Number(returnLimit) * 100), coinN = Number(coinRate || 0)
  const settingsInvalid = limit.trim() === '' || !(limitN >= 0 && limitN <= 100) || !(stepN >= 1) || !(tolN >= 0) || returnLimit.trim() === '' || !(retN >= 0) || !(coinN >= 0 && coinN <= 100)
  const saveSettings = (e: FormEvent) => { e.preventDefault(); if (!settingsInvalid) send('settings', '/api/admin/settings', 'PATCH', { settings: { 'pos.discountLimitPercent': String(limitN), 'pos.lbp.step': String(stepN), 'pos.close.toleranceCents': String(tolN), 'pos.returns.approvalCents': String(retN), 'loyalty.pos.coinsPerDollar': String(coinN) } }, 'POS settings saved') }

  // Shop stock: '' = shared with the website.
  const [shopLocation, setShopLocation] = useState(shopStock.current ?? '')
  const chosen = shopStock.locations.find(l => l.id === shopLocation)
  const elsewhere = shopStock.unassigned + shopStock.locations.filter(l => l.id !== shopLocation).reduce((sum, l) => sum + l.units, 0)
  const saveShopStock = (e: FormEvent) => { e.preventDefault(); send('shop-stock', '/api/admin/settings', 'PATCH', { settings: { [SHOP_LOCATION_KEY]: shopLocation } }, shopLocation ? 'The POS now sells only the shop\'s stock' : 'The POS and the website share stock again') }

  // Rate
  const [newRate, setNewRate] = useState('')
  const [rateNote, setRateNote] = useState('')
  const saveRate = async (e: FormEvent) => { e.preventDefault(); if (await send('rate', '/api/admin/pos/rates', 'POST', { lbpPerUsd: newRate.replace(/[^0-9]/g, ''), note: rateNote }, 'Exchange rate set')) { setNewRate(''); setRateNote('') } }

  // Registers
  const [registerName, setRegisterName] = useState('')
  const addRegister = async (e: FormEvent) => { e.preventDefault(); if (await send('register', '/api/admin/pos/registers', 'POST', { name: registerName }, 'Register added')) setRegisterName('') }

  // PIN
  const [pin, setPin] = useState(''), [pin2, setPin2] = useState(''), [password, setPassword] = useState('')
  const savePin = async (e: FormEvent) => { e.preventDefault(); if (pin !== pin2) { toast('The two PINs are not the same', 'error'); return } if (await send('pin', '/api/admin/pos/pin', 'POST', { pin, password }, 'Your PIN is saved')) { setPin(''); setPin2(''); setPassword('') } }

  // Receipt template (lib/pos-receipt.ts): empty fields use the store's own details.
  const [rc, setRc] = useState(() => ({
    name: receipt.raw[RECEIPT_KEYS.name] ?? '', address: receipt.raw[RECEIPT_KEYS.address] ?? '', phone: receipt.raw[RECEIPT_KEYS.phone] ?? '',
    taxId: receipt.raw[RECEIPT_KEYS.taxId] ?? '', header: receipt.raw[RECEIPT_KEYS.header] ?? '', footer: receipt.raw[RECEIPT_KEYS.footer] ?? RECEIPT_DEFAULT_FOOTER,
    policy: receipt.raw[RECEIPT_KEYS.policy] ?? '', paper: (receipt.raw[RECEIPT_KEYS.paper] as ReceiptPaper) || '80',
    showSku: receipt.raw[RECEIPT_KEYS.showSku] !== 'false', showLbpTotal: receipt.raw[RECEIPT_KEYS.showLbpTotal] !== 'false',
  }))
  const setR = (patch: Partial<typeof rc>) => setRc(current => ({ ...current, ...patch }))
  const saveReceipt = (e: FormEvent) => { e.preventDefault(); send('receipt', '/api/admin/settings', 'PATCH', { settings: { [RECEIPT_KEYS.name]: rc.name, [RECEIPT_KEYS.address]: rc.address, [RECEIPT_KEYS.phone]: rc.phone, [RECEIPT_KEYS.taxId]: rc.taxId, [RECEIPT_KEYS.header]: rc.header, [RECEIPT_KEYS.footer]: rc.footer, [RECEIPT_KEYS.policy]: rc.policy, [RECEIPT_KEYS.paper]: rc.paper, [RECEIPT_KEYS.showSku]: String(rc.showSku), [RECEIPT_KEYS.showLbpTotal]: String(rc.showLbpTotal) } }, 'Receipt saved') }
  // What a receipt looks like with these settings: a sample sale, shown only here.
  const sample: ReceiptData = {
    orderId: 'sample', number: '1042', createdAt: '2026-12-12T10:30:00.000Z', timezone: 'Asia/Beirut', cashier: 'Rana', register: 'Front counter',
    store: { name: rc.name || receipt.store.name, logoUrl: receipt.now.logoUrl, address: rc.address || receipt.store.address, phone: rc.phone || receipt.store.phone, taxId: rc.taxId, header: rc.header, footer: rc.footer, policy: rc.policy, showSku: rc.showSku, showLbpTotal: rc.showLbpTotal },
    paper: rc.paper, items: [{ name: 'Smart Organizer', sku: 'SKU-004', quantity: 2, unitPrice: 1000, total: 2000 }, { name: 'Daily Essentials Pack', sku: 'SKU-005', quantity: 1, unitPrice: 4500, total: 4500 }],
    subtotal: 6500, discount: 500, total: 6000, currency: 'USD', payments: [{ label: 'Cash USD', amount: 4000, lbp: null }, { label: 'Cash LBP', amount: 2000, lbp: 1_800_000 }],
    received: { usd: 5000, lbp: 1_800_000 }, change: { currency: 'USD', cents: 1000, lbp: 0 }, rate: rate?.lbpPerUsd ?? 90_000, lbpTotal: rc.showLbpTotal ? Math.ceil(6000 * (rate?.lbpPerUsd ?? 90_000) / 100 / 1000) * 1000 : null,
    customer: null, refunded: false, link: '', returns: [], exchangeFrom: null, giftCards: [],
  }

  // Shift report
  const [report, setReport] = useState<any>(null)
  const [closing, setClosing] = useState<OpenShift | null>(null)
  const openShifts = shifts.filter(s => s.status !== 'CLOSED')
  const openReport = async (id: string) => {
    try { const res = await fetch(`/api/pos/shift/report?id=${encodeURIComponent(id)}`); const data = await res.json(); if (!res.ok) { toast(data.error || 'Could not load the report', 'error'); return } setReport(data.report) } catch { toast('No connection. Try again.', 'error') }
  }

  return (
    <div className={p.page}>
      {view !== 'sessions' ? <>
      <form className={`${ui.card} ${p.card}`} onSubmit={saveRate} id="rate">
        <h2 className={p.heading}>Exchange rate (LBP per $1)</h2>
        <p className={ui.muted}>{rate ? <>Now: <strong>{rate.lbpPerUsd.toLocaleString('en-US')} LBP</strong> per dollar, since {when(rate.effectiveAt)}.</> : 'No rate yet: the POS takes dollars only until one is set.'} Each sale keeps the rate it used; a new rate never changes past sales.</p>
        {can.rates ? (<>
          <label className={ui.fieldLabel} htmlFor="till-rate">New rate</label>
          <input id="till-rate" className={`${ui.input} ${p.short}`} inputMode="numeric" placeholder="89,500" value={newRate} onChange={e => { const d = e.target.value.replace(/[^0-9]/g, '').slice(0, 8); setNewRate(d ? Number(d).toLocaleString('en-US') : '') }}/>
          <label className={ui.fieldLabel} htmlFor="till-rate-note">Note (optional)</label>
          <input id="till-rate-note" className={`${ui.input} ${p.short}`} maxLength={200} value={rateNote} onChange={e => setRateNote(e.target.value)}/>
          <button type="submit" className={ui.btn} disabled={!newRate || busy === 'rate'}>{busy === 'rate' ? 'Saving…' : 'Set rate'}</button>
        </>) : <p className={ui.muted}>Only the owner (or a role with “Set the LBP exchange rate”) can change it.</p>}
        {history.length ? <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Rate history</caption><thead><tr><th scope="col">Rate</th><th scope="col">From</th><th scope="col">Set by</th><th scope="col">Note</th></tr></thead><tbody>{history.map(h => <tr key={h.id}><td>{h.lbpPerUsd.toLocaleString('en-US')}</td><td>{when(h.effectiveAt)}</td><td>{h.by}</td><td>{h.note || ''}</td></tr>)}</tbody></table></div> : null}
      </form>

      <section className={`${ui.card} ${p.card}`} id="registers">
        <h2 className={p.heading}>Registers</h2>
        {registers.length ? <ul className={p.registers}>{registers.map(r => (
          <li key={r.id}>
            <span><strong>{r.name}</strong> <span className={`${ui.statusPill} ${r.status === 'RETIRED' ? '' : r.open === 'OPEN' ? ui.statusPillSuccess : r.open === 'SUSPENDED' ? ui.statusPillWarning : ''}`}>{r.status === 'RETIRED' ? 'Retired' : r.open === 'OPEN' ? 'Open' : r.open === 'SUSPENDED' ? 'Suspended' : 'Closed'}</span></span>
            {can.settings ? <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} disabled={!!r.open || busy === r.id} onClick={() => send(r.id, '/api/admin/pos/registers', 'PATCH', { id: r.id, status: r.status === 'RETIRED' ? 'ACTIVE' : 'RETIRED' }, r.status === 'RETIRED' ? 'Register back in use' : 'Register retired')}>{r.status === 'RETIRED' ? 'Use again' : 'Retire'}</button> : null}
          </li>))}</ul> : <p className={ui.muted}>No register yet. Add one for each cash drawer in the shop.</p>}
        {can.settings ? <form onSubmit={addRegister} className={p.addRow}>
          <label className={ui.srOnly} htmlFor="till-register-name">Register name</label>
          <input id="till-register-name" className={ui.input} placeholder="e.g. Front counter" maxLength={60} value={registerName} onChange={e => setRegisterName(e.target.value)}/>
          <button type="submit" className={ui.btn} disabled={registerName.trim().length < 2 || busy === 'register'}>Add register</button>
        </form> : null}
      </section>

      {can.approve ? (
        <form className={`${ui.card} ${p.card}`} onSubmit={savePin} id="pin">
          <h2 className={p.heading}>Your manager PIN</h2>
          <p className={ui.muted}>At the POS you approve cash going out, a larger discount, or a drawer that does not match, by choosing your name and typing this PIN. {pinSetAt ? `Last set ${when(pinSetAt)}.` : 'Not set yet.'} Use 6 digits if you can; five wrong tries lock it for 15 minutes.</p>
          <label className={ui.fieldLabel} htmlFor="till-pin">New PIN (4 to 8 digits)</label>
          <input id="till-pin" className={`${ui.input} ${p.short}`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/[^0-9]/g, ''))}/>
          <label className={ui.fieldLabel} htmlFor="till-pin2">The same PIN again</label>
          <input id="till-pin2" className={`${ui.input} ${p.short}`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin2} onChange={e => setPin2(e.target.value.replace(/[^0-9]/g, ''))}/>
          <label className={ui.fieldLabel} htmlFor="till-pin-password">Your account password</label>
          <input id="till-pin-password" className={`${ui.input} ${p.short}`} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)}/>
          <button type="submit" className={ui.btn} disabled={pin.length < 4 || !password || busy === 'pin'}>{busy === 'pin' ? 'Saving…' : 'Save PIN'}</button>
        </form>
      ) : null}

      <form className={`${ui.card} ${p.card}`} onSubmit={saveReceipt} id="receipt">
        <h2 className={p.heading}>Receipt</h2>
        <p className={ui.muted}>Printed at the POS (80 mm or 58 mm thermal paper, or A4), emailed, or sent on WhatsApp. Empty fields use the store&apos;s own details. Ask your accountant what a receipt must show in Lebanon (for example the VAT / Ministry of Finance number).</p>
        <div className={p.twoCols}>
          <div className={p.field}>
            <label className={ui.fieldLabel} htmlFor="rc-name">Business name</label><input id="rc-name" className={ui.input} maxLength={120} placeholder={receipt.store.name} value={rc.name} onChange={e => setR({ name: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-address">Address</label><input id="rc-address" className={ui.input} maxLength={300} placeholder={receipt.store.address || 'Street, area, city'} value={rc.address} onChange={e => setR({ address: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-phone">Phone</label><input id="rc-phone" className={ui.input} maxLength={60} placeholder={receipt.store.phone} value={rc.phone} onChange={e => setR({ phone: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-tax">VAT / Ministry of Finance number</label><input id="rc-tax" className={ui.input} maxLength={60} value={rc.taxId} onChange={e => setR({ taxId: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-header">Line under the store details (optional)</label><input id="rc-header" className={ui.input} maxLength={200} value={rc.header} onChange={e => setR({ header: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-policy">Returns policy (optional)</label><textarea id="rc-policy" className={ui.textarea} maxLength={500} rows={2} value={rc.policy} onChange={e => setR({ policy: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-footer">Thank-you line</label><input id="rc-footer" className={ui.input} maxLength={200} value={rc.footer} onChange={e => setR({ footer: e.target.value })} disabled={!can.settings}/>
            <label className={ui.fieldLabel} htmlFor="rc-paper">Usual paper at the POS</label>
            <select id="rc-paper" className={ui.input} value={rc.paper} onChange={e => setR({ paper: e.target.value as ReceiptPaper })} disabled={!can.settings}><option value="80">80 mm thermal</option><option value="58">58 mm thermal</option><option value="A4">A4</option></select>
            <label className={p.check}><input type="checkbox" checked={rc.showSku} onChange={e => setR({ showSku: e.target.checked })} disabled={!can.settings}/> Show each item&apos;s SKU</label>
            <label className={p.check}><input type="checkbox" checked={rc.showLbpTotal} onChange={e => setR({ showLbpTotal: e.target.checked })} disabled={!can.settings}/> Show the total in LBP (at the sale&apos;s rate)</label>
            {can.settings ? <button type="submit" className={ui.btn} disabled={busy === 'receipt'}>{busy === 'receipt' ? 'Saving…' : 'Save receipt'}</button> : <p className={ui.muted}>Only the owner can change the receipt.</p>}
          </div>
          <div aria-label="Receipt preview" className={p.preview}><Receipt data={sample} paper={rc.paper}/></div>
        </div>
      </form>

      <form className={`${ui.card} ${p.card}`} onSubmit={saveSettings} id="settings">
        <h2 className={p.heading}>POS settings</h2>
        <label className={ui.fieldLabel} htmlFor="till-discount-limit">Largest discount a cashier may give (%)</label>
        <input id="till-discount-limit" className={`${ui.input} ${p.short}`} inputMode="numeric" value={limit} onChange={e => setLimit(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} disabled={!can.settings} aria-describedby="till-discount-help"/>
        <p id="till-discount-help" className={ui.fieldHelp}>Above it, a manager approves with their PIN. The owner is not limited. 0 means every discount needs a manager.</p>
        <label className={ui.fieldLabel} htmlFor="till-lbp-step">Smallest pound note used for change (LBP)</label>
        <input id="till-lbp-step" className={`${ui.input} ${p.short}`} inputMode="numeric" value={step} onChange={e => setStep(e.target.value.replace(/[^0-9]/g, '').slice(0, 7))} disabled={!can.settings} aria-describedby="till-step-help"/>
        <p id="till-step-help" className={ui.fieldHelp}>Change in pounds is rounded down to this; a payment up to half of it short is accepted.</p>
        <label className={ui.fieldLabel} htmlFor="till-tolerance">Drawer difference allowed without a manager ($)</label>
        <input id="till-tolerance" className={`${ui.input} ${p.short}`} inputMode="decimal" value={tolerance} onChange={e => setTolerance(e.target.value.replace(/[^0-9.]/g, ''))} disabled={!can.settings}/>
        <label className={ui.fieldLabel} htmlFor="till-return-approval">Returns from this amount need a manager ($)</label>
        <input id="till-return-approval" className={`${ui.input} ${p.short}`} inputMode="decimal" value={returnLimit} onChange={e => setReturnLimit(e.target.value.replace(/[^0-9.]/g, ''))} disabled={!can.settings} aria-describedby="till-return-help"/>
        <p id="till-return-help" className={ui.fieldHelp}>A return or exchange worth this much or more needs a manager&apos;s PIN. 0 means every return needs a manager.</p>
        <label className={ui.fieldLabel} htmlFor="till-coins">Loyalty: coins a customer earns per $1 at the POS</label>
        <input id="till-coins" className={`${ui.input} ${p.short}`} inputMode="decimal" value={coinRate} onChange={e => setCoinRate(e.target.value.replace(/[^0-9.]/g, ''))} disabled={!can.settings} aria-describedby="till-coins-help"/>
        <p id="till-coins-help" className={ui.fieldHelp}>A customer whose account is on the sale earns this many coins for each $1 they pay with money (1 coin = $0.01 to spend, at the POS or online). 0 means no coins are earned. For example, 5 gives 5% back.</p>
        {settingsInvalid ? <p className={ui.alertDanger} role="alert">Check the values: discount 0 to 100, note at least 1, difference and return amount 0 or more, coins 0 to 100.</p> : null}
        {can.settings ? <button type="submit" className={ui.btn} disabled={settingsInvalid || busy === 'settings'}>{busy === 'settings' ? 'Saving…' : 'Save'}</button> : <p className={ui.muted}>Only the owner can change till settings.</p>}
      </form>

      <form className={`${ui.card} ${p.card}`} onSubmit={saveShopStock} id="shop-stock">
        <h2 className={p.heading}>Shop stock</h2>
        <label className={ui.fieldLabel} htmlFor="till-shop-location">The POS sells from</label>
        <select id="till-shop-location" className={ui.input} value={shopLocation} onChange={e => setShopLocation(e.target.value)} disabled={!can.settings} aria-describedby="till-shop-help">
          <option value="">All stock, shared with the website</option>
          {shopStock.locations.filter(l => l.active || l.id === shopStock.current).map(l => <option key={l.id} value={l.id}>Only {l.name} ({l.units} on the shelf)</option>)}
        </select>
        <p id="till-shop-help" className={ui.fieldHelp}>
          {chosen
            ? <>The POS sells, shows and takes returns only at {chosen.name}. The website never sells {chosen.name}&apos;s stock; it sells the {elsewhere} items on shelves elsewhere. Move stock between them with <Link className={ui.textLink} href="/admin/inventory/transfers">Inventory › Transfers</Link>.</>
            : <>The POS and the website sell from the same stock, so nothing can sell twice. Choose a location to keep the shop&apos;s stock apart.</>}
        </p>
        {shopStock.locations.length === 0 ? <p className={ui.muted}>Add the shop as a location first (<Link className={ui.textLink} href="/admin/operations">Operations › Locations</Link>).</p> : null}
        {can.settings ? <button type="submit" className={ui.btn} disabled={busy === 'shop-stock' || shopLocation === (shopStock.current ?? '')}>{busy === 'shop-stock' ? 'Saving…' : 'Save'}</button> : <p className={ui.muted}>Only the owner can change this.</p>}
      </form>
      </> : null}

      {view !== 'setup' ? <>
      {(can.reports || can.approve) && openShifts.length ? (
        <section className={`${ui.card} ${p.card}`} id="open-shifts" aria-labelledby="open-shifts-title">
          <h2 id="open-shifts-title" className={p.heading}>Open now ({openShifts.length})</h2>
          <p className={ui.muted}>Shifts not ended yet. If a cashier left without ending theirs, a manager counts the drawer and ends it here; the register is then free again.</p>
          <ul className={p.openShifts}>{openShifts.map(s => (
            <li key={s.id}>
              <span><strong>{s.register}</strong> · {s.cashier} · since {when(s.openedAt)} · last used {when(s.lastActivityAt)}{s.status === 'SUSPENDED' ? ' · stepped away' : ''}</span>
              {can.approve ? <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => setClosing(s)}>End this shift</button> : <span className={ui.muted}>A manager can end it</span>}
            </li>
          ))}</ul>
        </section>
      ) : null}
      {can.reports ? (
        <section className={`${ui.card} ${p.card}`}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><h2 className={p.heading}>Recent shifts</h2><a className={ui.textLink} href="/admin/pos/day">Day report</a></div>
          {shifts.length ? <div className={ui.tableWrap}><table className={ui.table}><caption className={ui.srOnly}>Recent shifts</caption><thead><tr><th scope="col">Register</th><th scope="col">Cashier</th><th scope="col">Opened</th><th scope="col">Status</th><th scope="col">Difference</th><th scope="col"><span className={ui.srOnly}>Report</span></th></tr></thead><tbody>{shifts.map(s => (
            <tr key={s.id}><td>{s.register}</td><td>{s.cashier}</td><td>{when(s.openedAt)}</td><td>{s.status === 'CLOSED' ? `Closed ${s.closedAt ? when(s.closedAt) : ''}${s.closedBy ? ` by ${s.closedBy}` : ''}` : s.status === 'SUSPENDED' ? 'Suspended' : 'Open'}</td><td>{s.diffUsd === null ? '—' : `${usdText(s.diffUsd)} · ${lbpText(s.diffLbp)}`}</td><td><button type="button" className={ui.textLink} onClick={() => openReport(s.id)}>Report</button></td></tr>))}</tbody></table></div> : <p className={ui.muted}>No shift yet.</p>}
        </section>
      ) : null}
      </> : null}
      {closing ? <CloseShiftDialog shift={closing} onClose={() => setClosing(null)} onDone={r => { setClosing(null); setReport(r); toast(`${closing.cashier}'s shift on ${closing.register} is ended`); router.refresh() }}/> : null}
      {report ? <div className={till.tillVars}><ShiftReport report={report} onDone={() => setReport(null)}/></div> : null}
    </div>
  )
}

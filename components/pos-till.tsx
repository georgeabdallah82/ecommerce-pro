'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Banknote, Check, CreditCard, Landmark, LogOut, Minus, Plus, ScanLine, Search, Trash2, UserRound, X } from 'lucide-react'
import { useDialogFocus } from '@/components/use-dialog-focus'
import { TENDER_LABEL, TENDER_METHODS, discountAmount, type TenderMethod } from '@/lib/pos-math'
import s from './pos-till.module.css'

// The shop's till (docs/till-2026-12.md). One box takes typed text or a scanner's barcode (scanners type the code and
// press Enter); the cart is kept in this browser until the sale is done, so a reload or a dropped connection loses
// nothing; the sale is sent with its own reference, so sending it again never records it twice.

type Variant = { id: string; name: string; sku: string; barcode: string | null; price: number; stock: number | null }
type Product = { id: string; name: string; sku: string; barcode: string | null; price: number; image: string | null; stock: number | null; variants: Variant[] }
type Line = { key: string; productId: string; variantId: string | null; name: string; price: number; quantity: number; stock: number | null }
type TenderRow = { id: string; method: TenderMethod; amount: string }
type Done = { orderNumber: string; total: number; change: number; cashReceived: number; tenders: { method: TenderMethod; amount: number }[] }

const CART_KEY = 'pos.cart.v1'
const newRef = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
const METHOD_ICON = { CASH: Banknote, CARD: CreditCard, BANK_TRANSFER: Landmark } as const
const toCents = (text: string) => { const n = Number(String(text).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0 }
const fromCents = (cents: number) => (cents / 100).toFixed(2)

// The typed quantity is kept as typed until the box is left or Enter is pressed: clearing it to type a new number must
// not empty the line on the way. An empty or invalid entry goes back to the quantity it had.
function QtyInput({ quantity, label, onCommit }: { quantity: number; label: string; onCommit: (q: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => { if (draft !== null) { const n = Math.floor(Number(draft)); if (Number.isFinite(n) && n >= 0 && draft.trim() !== '') onCommit(n) } setDraft(null) }
  return <input type="text" inputMode="numeric" pattern="[0-9]*" value={draft ?? String(quantity)} onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } }} onFocus={e => e.target.select()} aria-label={label}/>
}

export default function PosTill({ cashierName, storeName, currency, canDiscount }: { cashierName: string; storeName: string; currency: string; canDiscount: boolean }) {
  const money = useCallback((cents: number) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100) } catch { return `${currency} ${fromCents(cents)}` } }, [currency])
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [discount, setDiscount] = useState<{ type: 'amount' | 'percent'; value: string }>({ type: 'amount', value: '' })
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '' })
  const [showCustomer, setShowCustomer] = useState(false)
  const [note, setNote] = useState('')
  const [saleRef, setSaleRef] = useState('')
  const [picker, setPicker] = useState<Product | null>(null)
  const [paying, setPaying] = useState(false)
  const [tenders, setTenders] = useState<TenderRow[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [payError, setPayError] = useState('')
  const [done, setDone] = useState<Done | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const payRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const searchSeq = useRef(0)
  useDialogFocus(!!picker, pickerRef)
  useDialogFocus(paying, payRef)
  useDialogFocus(!!done, doneRef)
  const finishDone = () => { setDone(null); setTimeout(() => searchRef.current?.focus(), 0) }

  // The cart survives a reload (this browser only).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_KEY) || 'null')
      if (saved && Array.isArray(saved.lines)) {
        setLines(saved.lines); setSaleRef(saved.saleRef || newRef())
        if (saved.discount) setDiscount(saved.discount)
        if (saved.customer) setCustomer(saved.customer)
        if (typeof saved.note === 'string') setNote(saved.note)
      } else setSaleRef(newRef())
    } catch { setSaleRef(newRef()) }
    restored.current = true
  }, [])
  useEffect(() => {
    if (!restored.current) return
    try { localStorage.setItem(CART_KEY, JSON.stringify({ lines, saleRef, discount, customer, note })) } catch {}
  }, [lines, saleRef, discount, customer, note])

  const subtotal = useMemo(() => lines.reduce((sum, l) => sum + l.price * l.quantity, 0), [lines])
  const discountValue = canDiscount ? discountAmount(subtotal, { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) || 0 : toCents(discount.value) }) : 0
  const total = subtotal - discountValue
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0)

  const addLine = useCallback((product: Product, variant: Variant | null) => {
    const key = `${product.id}:${variant?.id ?? ''}`
    const stock = variant ? variant.stock : product.stock
    setLines(current => {
      const existing = current.find(l => l.key === key)
      const nextQty = (existing?.quantity ?? 0) + 1
      if (stock !== null && nextQty > stock) { setNotice({ tone: 'error', text: stock <= 0 ? `${product.name} is out of stock.` : `Only ${stock} of ${product.name} on the shelf.` }); return current }
      setNotice(null)
      if (existing) return current.map(l => l.key === key ? { ...l, quantity: nextQty } : l)
      return [...current, { key, productId: product.id, variantId: variant?.id ?? null, name: product.name + (variant ? ` — ${variant.name}` : ''), price: variant ? variant.price : product.price, quantity: 1, stock }]
    })
  }, [])

  const choose = useCallback((product: Product) => {
    if (product.variants.length === 1) addLine(product, product.variants[0])
    else if (product.variants.length > 1) setPicker(product)
    else addLine(product, null)
  }, [addLine])

  const load = useCallback(async (text: string, fromEnter = false) => {
    const seq = ++searchSeq.current
    setLoading(true)
    try {
      const res = await fetch(`/api/pos/products?q=${encodeURIComponent(text)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (seq !== searchSeq.current) return
      if (res.status === 401) { location.assign('/admin/login'); return }
      if (!res.ok) { setNotice({ tone: 'error', text: data.error || 'Could not load products.' }); return }
      setProducts(data.products || [])
      if (fromEnter) {
        // A scan or an exact code: straight into the cart, box cleared for the next item.
        const exact = data.exact as { productId: string; variantId: string | null } | null
        const list: Product[] = data.products || []
        const match = exact ? list.find(p => p.id === exact.productId) : list.length === 1 ? list[0] : null
        if (match) {
          const variant = exact?.variantId ? match.variants.find(v => v.id === exact.variantId) ?? null : null
          if (variant) addLine(match, variant); else choose(match)
          // Clearing the box reloads the full list (the search effect below).
          setQuery('')
        } else if (!list.length) setNotice({ tone: 'error', text: `Nothing matches “${text}”.` })
      }
    } catch {
      if (seq === searchSeq.current) setNotice({ tone: 'error', text: 'No connection. Check the internet and try again.' })
    } finally { if (seq === searchSeq.current) setLoading(false) }
  }, [addLine, choose])

  // The search box drives the list, the full list included when it is empty (on opening and after each scan).
  useEffect(() => {
    const id = setTimeout(() => { if (query.trim().length !== 1) load(query.trim()) }, 250)
    return () => clearTimeout(id)
  }, [query, load])

  // The search box is ready for the scanner when the till opens.
  useEffect(() => { searchRef.current?.focus() }, [])

  // Keys: "/" or F2 goes back to the search box from anywhere (unless typing in another field); Escape closes the
  // open panel; Enter on the "sale complete" panel starts the next sale.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
      if (done && (e.key === 'Escape' || (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)))) { e.preventDefault(); finishDone(); return }
      if (e.key === 'Escape') { if (picker) { e.preventDefault(); setPicker(null) } else if (paying && !submitting) { e.preventDefault(); setPaying(false) } return }
      if ((e.key === '/' && !typing) || e.key === 'F2') { if (!picker && !paying && !done) { e.preventDefault(); searchRef.current?.focus() } }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onSearchSubmit = (e: FormEvent) => { e.preventDefault(); const text = query.trim(); if (text) load(text, true) }
  const setQty = (key: string, quantity: number) => setLines(current => current.flatMap(l => {
    if (l.key !== key) return [l]
    if (quantity <= 0) return []
    if (l.stock !== null && quantity > l.stock) { setNotice({ tone: 'error', text: `Only ${l.stock} of ${l.name} on the shelf.` }); return [{ ...l, quantity: l.stock }] }
    return [{ ...l, quantity: Math.min(999, quantity) }]
  }))
  const clearSale = () => {
    setLines([]); setDiscount({ type: 'amount', value: '' }); setCustomer({ name: '', phone: '', email: '' }); setNote(''); setShowCustomer(false)
    setSaleRef(newRef()); setNotice(null); setTenders([]); setPayError('')
    setTimeout(() => searchRef.current?.focus(), 0)
  }

  const openPay = () => { if (!lines.length || total <= 0) return; setTenders([{ id: newRef(), method: 'CASH', amount: fromCents(total) }]); setPayError(''); setPaying(true) }
  const tendered = tenders.reduce((sum, t) => sum + toCents(t.amount), 0)
  const nonCash = tenders.filter(t => t.method !== 'CASH').reduce((sum, t) => sum + toCents(t.amount), 0)
  const cashIn = tenders.filter(t => t.method === 'CASH').reduce((sum, t) => sum + toCents(t.amount), 0)
  const remaining = Math.max(0, total - tendered)
  const change = nonCash <= total ? Math.max(0, cashIn - (total - nonCash)) : 0
  const payProblem = nonCash > total ? 'Card and transfer are more than the total.' : remaining > 0 ? `${money(remaining)} still to pay.` : ''
  const quickCash = useMemo(() => {
    const owed = Math.max(0, total - nonCash)
    const steps = [100, 500, 1000, 2000, 5000, 10000]
    const options = new Set<number>([owed])
    for (const step of steps) { const up = Math.ceil(owed / step) * step; if (up > owed) options.add(up) }
    return [...options].filter(v => v > 0).sort((a, b) => a - b).slice(0, 5)
  }, [total, nonCash])

  const setTender = (id: string, patch: Partial<TenderRow>) => setTenders(list => list.map(t => t.id === id ? { ...t, ...patch } : t))
  const payOnly = (method: TenderMethod) => setTenders([{ id: newRef(), method, amount: fromCents(total) }])
  const addSplit = () => setTenders(list => {
    const used = new Set(list.map(t => t.method))
    const method = TENDER_METHODS.find(m => !used.has(m)) ?? 'CASH'
    return [...list, { id: newRef(), method, amount: fromCents(Math.max(0, total - list.reduce((sum, t) => sum + toCents(t.amount), 0))) }]
  })

  const completeSale = async () => {
    if (submitting || payProblem) return
    setSubmitting(true); setPayError('')
    try {
      const res = await fetch('/api/pos/sale', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clientRef: saleRef,
          lines: lines.map(l => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity })),
          discount: canDiscount && discountValue > 0 ? { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) : toCents(discount.value) } : null,
          tenders: tenders.map(t => ({ method: t.method, amount: toCents(t.amount) })).filter(t => t.amount > 0),
          customer, note,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { setPayError('You were signed out. Sign in again: the cart is kept.'); return }
      if (!res.ok) { setPayError(data.error || 'The sale could not be recorded. Try again.'); return }
      const o = data.order
      setDone({ orderNumber: o.orderNumber, total: o.grandTotal, change: o.change ?? 0, cashReceived: o.cashReceived ?? 0, tenders: o.tenders ?? [] })
      setPaying(false); setNotice(null)
      setLines([]); setDiscount({ type: 'amount', value: '' }); setCustomer({ name: '', phone: '', email: '' }); setNote(''); setShowCustomer(false); setSaleRef(newRef())
      load(query.trim())
    } catch {
      // Not known whether it arrived: the same reference is sent again on the next try, so it is recorded once.
      setPayError('No connection. Nothing is lost: press Complete sale again when the internet is back.')
    } finally { setSubmitting(false) }
  }

  const signOut = async () => { try { await fetch('/api/auth/logout', { method: 'POST' }) } catch {} location.assign('/admin/login') }

  return (
    <div className={s.till}>
      <header className={s.bar}>
        <div className={s.brand}><strong>{storeName}</strong><span>Till</span></div>
        <div className={s.barRight}>
          <span className={s.cashier}><UserRound size={16} aria-hidden="true"/> {cashierName}</span>
          <button type="button" className={s.ghost} onClick={signOut}><LogOut size={16} aria-hidden="true"/> Sign out</button>
        </div>
      </header>

      <main className={s.work}>
        <section className={s.catalog} aria-label="Products">
          <form className={s.searchRow} onSubmit={onSearchSubmit} role="search">
            <label htmlFor="pos-search" className={s.srOnly}>Search or scan a barcode</label>
            <Search size={20} className={s.searchIcon} aria-hidden="true"/>
            <input id="pos-search" ref={searchRef} className={s.search} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search or scan a barcode" autoComplete="off" inputMode="search" enterKeyHint="search"/>
            {query ? <button type="button" className={s.clearSearch} onClick={() => { setQuery(''); searchRef.current?.focus() }} aria-label="Clear search"><X size={18}/></button> : <ScanLine size={20} className={s.scanIcon} aria-hidden="true"/>}
          </form>
          <div className={s.notice} role="status" aria-live="polite">{notice ? <p className={notice.tone === 'error' ? s.noticeError : s.noticeInfo}>{notice.text}<button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={16}/></button></p> : null}</div>
          <div className={s.grid} aria-busy={loading}>
            {products.map(p => {
              const stock = p.variants.length ? (p.variants.every(v => v.stock !== null) ? p.variants.reduce((sum, v) => sum + (v.stock ?? 0), 0) : null) : p.stock
              const out = stock !== null && stock <= 0
              const prices = p.variants.length ? p.variants.map(v => v.price) : [p.price]
              const low = Math.min(...prices), high = Math.max(...prices)
              return (
                <button key={p.id} type="button" className={s.tile} onClick={() => choose(p)} disabled={out} aria-label={`${p.name}, ${low === high ? money(low) : `from ${money(low)}`}${out ? ', out of stock' : stock !== null ? `, ${stock} on the shelf` : ''}`}>
                  <span className={s.tileImage}>{p.image ? <img src={p.image} alt="" loading="lazy" decoding="async"/> : <span className={s.tileInitial} aria-hidden="true">{p.name.slice(0, 1)}</span>}</span>
                  <span className={s.tileName}>{p.name}</span>
                  <span className={s.tileMeta}><strong>{low === high ? money(low) : `from ${money(low)}`}</strong><span className={out ? s.stockOut : stock !== null && stock <= 3 ? s.stockLow : s.stock}>{out ? 'Out of stock' : stock === null ? '' : `${stock} left`}</span></span>
                </button>
              )
            })}
            {!loading && !products.length ? <p className={s.empty}>No products found.</p> : null}
          </div>
        </section>

        <aside className={s.cart} aria-label="Current sale">
          <div className={s.cartHead}>
            <h1>Current sale</h1>
            {lines.length ? <button type="button" className={s.textButton} onClick={clearSale}>Clear</button> : null}
          </div>
          {lines.length ? (
            <ul className={s.lines}>
              {lines.map(l => (
                <li key={l.key} className={s.line}>
                  <div className={s.lineText}><span className={s.lineName}>{l.name}</span><span className={s.linePrice}>{money(l.price)} each</span></div>
                  <div className={s.qty}>
                    <button type="button" onClick={() => setQty(l.key, l.quantity - 1)} aria-label={`One less ${l.name}`}><Minus size={16}/></button>
                    <QtyInput quantity={l.quantity} label={`Quantity of ${l.name}`} onCommit={q => setQty(l.key, q)}/>
                    <button type="button" onClick={() => setQty(l.key, l.quantity + 1)} aria-label={`One more ${l.name}`}><Plus size={16}/></button>
                  </div>
                  <strong className={s.lineTotal}>{money(l.price * l.quantity)}</strong>
                  <button type="button" className={s.remove} onClick={() => setQty(l.key, 0)} aria-label={`Remove ${l.name}`}><Trash2 size={16}/></button>
                </li>
              ))}
            </ul>
          ) : <p className={s.cartEmpty}>Scan a barcode or tap a product to start a sale.</p>}

          <div className={s.extras}>
            {canDiscount ? (
              <div className={s.discount}>
                <label htmlFor="pos-discount">Discount</label>
                <div className={s.discountRow}>
                  <input id="pos-discount" inputMode="decimal" value={discount.value} onChange={e => setDiscount(d => ({ ...d, value: e.target.value.replace(/[^0-9.]/g, '') }))} placeholder="0"/>
                  <div className={s.segment} role="group" aria-label="Discount type">
                    <button type="button" aria-pressed={discount.type === 'amount'} onClick={() => setDiscount(d => ({ ...d, type: 'amount' }))}>{currency}</button>
                    <button type="button" aria-pressed={discount.type === 'percent'} onClick={() => setDiscount(d => ({ ...d, type: 'percent' }))}>%</button>
                  </div>
                </div>
              </div>
            ) : null}
            <button type="button" className={s.textButton} aria-expanded={showCustomer} aria-controls="pos-customer" onClick={() => setShowCustomer(v => !v)}>{showCustomer ? 'Hide customer details' : customer.name || customer.phone || customer.email ? `Customer: ${customer.name || customer.phone || customer.email}` : 'Add customer (optional)'}</button>
            {showCustomer ? (
              <div id="pos-customer" className={s.customer}>
                <label>Name<input value={customer.name} onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))} autoComplete="off"/></label>
                <label>Phone<input type="tel" value={customer.phone} onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))} autoComplete="off"/></label>
                <label>Email<input type="email" value={customer.email} onChange={e => setCustomer(c => ({ ...c, email: e.target.value }))} autoComplete="off"/></label>
                <label>Note<input value={note} onChange={e => setNote(e.target.value)} autoComplete="off"/></label>
              </div>
            ) : null}
          </div>

          <dl className={s.totals}>
            <div><dt>Items</dt><dd>{itemCount}</dd></div>
            <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            {discountValue > 0 ? <div><dt>Discount</dt><dd>−{money(discountValue)}</dd></div> : null}
            <div className={s.grand}><dt>Total</dt><dd>{money(total)}</dd></div>
          </dl>
          <button type="button" className={s.charge} onClick={openPay} disabled={!lines.length || total <= 0}>Charge {money(total)}</button>
        </aside>
      </main>

      {picker ? (
        <div className={s.backdrop} role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setPicker(null) }}>
          <div ref={pickerRef} className={s.dialog} role="dialog" aria-modal="true" aria-labelledby="pos-picker-title" tabIndex={-1}>
            <div className={s.dialogHead}><h2 id="pos-picker-title">{picker.name}</h2><button type="button" className={s.iconButton} onClick={() => setPicker(null)} aria-label="Close"><X size={20}/></button></div>
            <div className={s.options}>
              {picker.variants.map(v => {
                const out = v.stock !== null && v.stock <= 0
                return <button key={v.id} type="button" className={s.option} disabled={out} onClick={() => { addLine(picker, v); setPicker(null); searchRef.current?.focus() }}><span>{v.name}</span><span><strong>{money(v.price)}</strong><small className={out ? s.stockOut : s.stock}>{out ? 'Out of stock' : v.stock === null ? '' : `${v.stock} left`}</small></span></button>
              })}
            </div>
          </div>
        </div>
      ) : null}

      {paying ? (
        <div className={s.backdrop} role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !submitting) setPaying(false) }}>
          <div ref={payRef} className={`${s.dialog} ${s.payDialog}`} role="dialog" aria-modal="true" aria-labelledby="pos-pay-title" tabIndex={-1}>
            <div className={s.dialogHead}><h2 id="pos-pay-title">Take payment · {money(total)}</h2><button type="button" className={s.iconButton} onClick={() => setPaying(false)} disabled={submitting} aria-label="Close"><X size={20}/></button></div>
            <div className={s.methods} role="group" aria-label="Paid by">
              {TENDER_METHODS.map(m => { const Icon = METHOD_ICON[m]; const only = tenders.length === 1 && tenders[0].method === m; return <button key={m} type="button" className={s.method} aria-pressed={only} onClick={() => payOnly(m)}><Icon size={22} aria-hidden="true"/>{TENDER_LABEL[m]}</button> })}
            </div>
            <div className={s.tenders}>
              {tenders.map((t, i) => (
                <div key={t.id} className={s.tenderRow}>
                  <label className={s.srOnly} htmlFor={`pos-tender-method-${t.id}`}>Payment {i + 1} method</label>
                  <select id={`pos-tender-method-${t.id}`} value={t.method} onChange={e => setTender(t.id, { method: e.target.value as TenderMethod })}>{TENDER_METHODS.map(m => <option key={m} value={m}>{TENDER_LABEL[m]}</option>)}</select>
                  <label className={s.srOnly} htmlFor={`pos-tender-amount-${t.id}`}>{t.method === 'CASH' ? 'Cash received' : `${TENDER_LABEL[t.method]} amount`}</label>
                  <input id={`pos-tender-amount-${t.id}`} inputMode="decimal" value={t.amount} onChange={e => setTender(t.id, { amount: e.target.value.replace(/[^0-9.]/g, '') })} onFocus={e => e.target.select()}/>
                  {tenders.length > 1 ? <button type="button" className={s.iconButton} onClick={() => setTenders(list => list.filter(x => x.id !== t.id))} aria-label={`Remove payment ${i + 1}`}><X size={18}/></button> : null}
                </div>
              ))}
              {tenders.some(t => t.method === 'CASH') ? (
                <div className={s.quick} role="group" aria-label="Cash received">
                  {quickCash.map(v => <button key={v} type="button" onClick={() => { const cash = tenders.find(t => t.method === 'CASH'); if (cash) setTender(cash.id, { amount: fromCents(v) }) }}>{money(v)}</button>)}
                </div>
              ) : null}
              {tenders.length < 3 ? <button type="button" className={s.textButton} onClick={addSplit}>+ Split payment</button> : null}
            </div>
            <dl className={s.payTotals}>
              <div><dt>Total</dt><dd>{money(total)}</dd></div>
              <div><dt>Received</dt><dd>{money(tendered)}</dd></div>
              <div className={s.changeDue}><dt>Change</dt><dd>{money(change)}</dd></div>
            </dl>
            <p className={s.payError} role="alert">{payError || payProblem}</p>
            <button type="button" className={s.charge} onClick={completeSale} disabled={submitting || !!payProblem}>{submitting ? 'Recording…' : 'Complete sale'}</button>
          </div>
        </div>
      ) : null}

      {done ? (
        <div className={s.backdrop}>
          <div ref={doneRef} className={`${s.dialog} ${s.doneDialog}`} role="dialog" aria-modal="true" aria-labelledby="pos-done-title" tabIndex={-1}>
            <span className={s.doneIcon} aria-hidden="true"><Check size={34}/></span>
            <h2 id="pos-done-title">Sale #{done.orderNumber} complete</h2>
            {done.change > 0 ? <p className={s.doneChange}>Change to give: <strong>{money(done.change)}</strong></p> : null}
            <p className={s.doneDetail}>{money(done.total)} · {done.tenders.map(t => `${TENDER_LABEL[t.method]} ${money(t.amount)}`).join(' + ')}{done.cashReceived > 0 ? ` · cash received ${money(done.cashReceived)}` : ''}</p>
            <button type="button" className={s.charge} onClick={finishDone}>New sale</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

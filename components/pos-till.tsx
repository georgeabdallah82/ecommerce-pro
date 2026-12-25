'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { ArrowLeftRight, Award, BookUser, Banknote, BadgePercent, CalendarDays, Check, Coins, FileText, Gift, History, LayoutGrid, MessageSquare, Monitor, Moon, MoreHorizontal, PauseCircle, PiggyBank, Sun, Receipt as ReceiptIcon, CreditCard, Landmark, Lock, LogOut, Tag, Wallet, Minus, Plus, ScanLine, Search, Trash2, Undo2, UserRound, X , WifiOff } from 'lucide-react'
import { useDialogFocus } from '@/components/use-dialog-focus'
import { OVERRIDE_REASONS, TENDER_LABEL, TENDER_METHODS, centsToLbp, discountAmount, lbpDue, settleTenders, type ChangeCurrency, type TenderMethod } from '@/lib/pos-math'
import { MONEY_LABEL, REFUND_METHODS, type RefundMethod } from '@/lib/pos-returns-shared'
import ReturnDialog, { type ExchangeCredit } from '@/components/pos-returns'
import { useAdminAppearance } from '@/components/admin-appearance'
import ReceiptDialog from '@/components/pos-receipt-dialog'
import MyShift from '@/components/pos-my-shift'
import AccountPayment from '@/components/pos-account-payment'
import { ApprovalDialog, CloseDialog, Modal, MovementDialog, OpenRegister, ShiftReport, lbpText, type Approval, type Approver } from '@/components/pos-register'
import Receipt from '@/components/pos-receipt'
import { catalogSnapshot, dismissFailed, exactInCatalog, failedSales, keepSale, networkOnline, offlineVersion, pendingReceipt, queuedSales, refreshCatalog, searchCatalog, sendKeptSales, subscribeNetwork, subscribeOffline, type Catalog, type QueuedSale } from '@/components/pos-offline'
import type { ReceiptData } from '@/lib/pos-receipt-shared'
import s from './pos-till.module.css'

// The shop's till (docs/till-2026-12.md). One box takes typed text or a scanner's barcode (scanners type the code and
// press Enter); the cart is kept in this browser until the sale is done, so a reload or a dropped connection loses
// nothing; the sale is sent with its own reference, so sending it again never records it twice.

type Variant = { id: string; name: string; sku: string; barcode: string | null; price: number; pool: string | null; stock: number | null }
type Product = { id: string; name: string; sku: string; barcode: string | null; price: number; image: string | null; stock: number | null; pool: string | null; pools: Record<string, number>; variants: Variant[]; expired?: Record<string, { units: number; lot: string; expiresOn: string }> }
// override: a price changed at the POS for this line (lower than the product's own, with a reason; a manager approves).
type Line = { key: string; productId: string; variantId: string | null; name: string; price: number; quantity: number; pool: string | null; available: number | null; override?: { price: number; reason: string } | null; code?: string | null }
const paid = (l: Line) => l.override?.price ?? l.price
// The invoice layout's actions and their keys (docs/pos-invoice-layout-2026-12.md). F5 and Ctrl+H/I/O/P are taken from
// the browser while the POS is open (reload, history, open file, print).
type Action = 'customer' | 'discount' | 'exchange' | 'return' | 'lookup' | 'pay' | 'payments' | 'hold' | 'comment' | 'more' | 'held' | 'mine' | 'receipts' | 'price'
const F_KEYS: Record<string, Action> = { F1: 'customer', F3: 'discount', F4: 'exchange', F5: 'return', F6: 'lookup', F7: 'pay', F8: 'payments', F9: 'hold', F10: 'comment', F11: 'more' }
const CTRL_KEYS: Record<string, Action> = { h: 'held', i: 'mine', o: 'receipts', p: 'price' }
const lineDiscount = (l: Line) => l.override && l.price > 0 ? Math.round((1 - l.override.price / l.price) * 1000) / 10 : 0
const wire = (l: Line) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, ...(l.override ? { price: l.override.price, reason: l.override.reason } : {}) })
type TenderRow = { id: string; method: TenderMethod; amount: string }
type Done = { offline?: QueuedSale; coinsEarned?: number; coupon?: string | null; email: string; phone: string; orderNumber: string; total: number; change: number; changeCurrency: ChangeCurrency; changeLbp: number; cashReceived: number; tenders: { method: string; amount: number; lbp?: number }[]; credit: number; back: { method: string; amount: number; lbp?: number } | null; giftCards: { code: string; balance: number }[] }
type Session = { endedByManager?: { register: string; at: string; by: string } | null; shift: { id: string; status: string; register: { id: string; name: string }; openedAt: string; here: boolean } | null; registers: { id: string; name: string; busy: boolean }[]; rate: { lbpPerUsd: number; effectiveAt: string } | null; lbpStep: number; approvers: Approver[]; returnApprovalCents: number }
type ApprovalRequest = { reason: string; error: string; busy: boolean; run: (a: Approval) => Promise<string | null>; cancel: () => void }
type Confirm = { title: string; body: string; confirm: string; onConfirm: () => void }
type Problem = { key: string; message: string }

// What this browser keeps between reloads: the cart's lines, discount and sale reference, per cashier (another cashier
// signing in on the same till never sees it), for at most a working day. Customer details and notes are never saved.
const cartKey = (cashierId: string) => `pos.cart.v2:${cashierId}`
const TERMINAL_KEY = 'pos.terminal'
const CART_MAX_AGE_MS = 16 * 60 * 60 * 1000
const newRef = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
const METHOD_ICON = { CASH: Banknote, CASH_LBP: Coins, CARD: CreditCard, BANK_TRANSFER: Landmark, GIFT_CARD: Gift, STORE_CREDIT: PiggyBank, ON_ACCOUNT: BookUser, COINS: Award } as const
// Sales put on hold (docs/pos-retail-2026-12.md): kept in this browser, per cashier, for a working day, at most 10.
// Lines and discount only, never customer details.
const heldKey = (cashierId: string) => `pos.held.v1:${cashierId}`
const MAX_HELD = 10
// Void history (docs/pos-staff-voids-2026-12.md): items taken out of a sale before payment are reported to the server.
// Kept in this browser until the server has them, so a dropped connection loses none; each is recorded once.
const voidKey = (cashierId: string) => `pos.voids.v1:${cashierId}`
type VoidItem = { productId: string; variantId: string | null; quantity: number }
type PendingVoid = { kind: 'LINE_REMOVED' | 'QTY_REDUCED' | 'CART_CLEARED' | 'HELD_DISCARDED'; items: VoidItem[]; clientRef: string; terminalId: string | null }
type Held = { id: string; label: string; lines: Line[]; discount: { type: 'amount' | 'percent'; value: string }; savedAt: number }
// account: paying later (docs/pos-on-account-2026-12.md), when the shop switched it on for this customer.
type Account = { id: string; name: string; email: string; phone: string; storeCredit: number; coins?: number; account?: { limit: number; balance: number; available: number; enabled: boolean } | null }
const toLbp = (text: string) => { const n = Number(String(text).replace(/[^0-9]/g, '')); return Number.isFinite(n) ? n : 0 }
const lbpField = (text: string) => { const digits = text.replace(/[^0-9]/g, '').slice(0, 10); return digits ? Number(digits).toLocaleString('en-US') : '' }
const toCents = (text: string) => { const n = Number(String(text).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0 }
const fromCents = (cents: number) => (cents / 100).toFixed(2)
const isEditable = (el: EventTarget | null) => el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)
const storage = {
  get(key: string) { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { try { localStorage.setItem(key, value) } catch {} },
  remove(key: string) { try { localStorage.removeItem(key) } catch {} },
}

// The typed quantity is kept as typed until the box is left or Enter is pressed: clearing it to type a new number must
// not empty the line on the way. An empty or invalid entry goes back to the quantity it had.
function QtyInput({ quantity, label, onCommit }: { quantity: number; label: string; onCommit: (q: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => { if (draft !== null) { const n = Math.floor(Number(draft)); if (Number.isFinite(n) && n >= 0 && draft.trim() !== '') onCommit(n) } setDraft(null) }
  return <input type="text" inputMode="numeric" pattern="[0-9]*" value={draft ?? String(quantity)} onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } }} onFocus={e => e.target.select()} aria-label={label}/>
}

export default function PosTill({ cashierId, cashierName, storeName, logoUrl = null, logoDarkUrl = null, currency, canDiscount, discountLimit, canApprove }: { cashierId: string; cashierName: string; storeName: string; logoUrl?: string | null; logoDarkUrl?: string | null; currency: string; canDiscount: boolean; discountLimit: number | null; canApprove: boolean }) {
  // Light or dark: the staff member's own Appearance, the same one the admin uses (components/admin-appearance.tsx).
  const { resolved: theme, update: updateAppearance } = useAdminAppearance()
  const money = useCallback((cents: number) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100) } catch { return `${currency} ${fromCents(cents)}` } }, [currency])
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [active, setActive] = useState(-1)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const [review, setReview] = useState<string[]>([])
  const [problems, setProblems] = useState<Problem[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [discount, setDiscount] = useState<{ type: 'amount' | 'percent'; value: string }>({ type: 'amount', value: '' })
  // A discount code (docs/pos-coupons-loyalty-2026-12.md): its value is worked out by the server, never here.
  const [coupon, setCoupon] = useState<{ code: string; discount: number } | null>(null)
  const [couponInput, setCouponInput] = useState(''), [couponBusy, setCouponBusy] = useState(false), [couponError, setCouponError] = useState('')
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '' })
  // The invoice layout (docs/pos-invoice-layout-2026-12.md): Barcode or Name search, the line shown in the status line,
  // the product tiles shown or hidden, and the panel opened from an action tile.
  const [mode, setMode] = useState<'barcode' | 'name'>('barcode')
  const [selectedKey, setSelectedKey] = useState('')
  const [showItems, setShowItems] = useState(true)
  const [panel, setPanel] = useState<'' | 'customer' | 'discount' | 'comment' | 'more' | 'price'>('')
  const [lastNumber, setLastNumber] = useState('')
  const [today] = useState(() => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }))
  const [checkQuery, setCheckQuery] = useState('')
  const [checkResult, setCheckResult] = useState<{ busy: boolean; error: string; products: Product[] | null }>({ busy: false, error: '', products: null })
  const [note, setNote] = useState('')
  const [saleRef, setSaleRef] = useState('')
  const [terminalId, setTerminalId] = useState('')
  const [picker, setPicker] = useState<Product | null>(null)
  const [paying, setPaying] = useState(false)
  const [checking, setChecking] = useState(false)
  const [tenders, setTenders] = useState<TenderRow[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [payError, setPayError] = useState('')
  const [unsure, setUnsure] = useState(false)
  const [done, setDone] = useState<Done | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  // The register (docs/pos-registers-2026-12.md): the cashier's shift, the LBP rate, and the panels around them.
  const [session, setSession] = useState<Session | null>(null)
  const [sessionError, setSessionError] = useState('')
  const [registerBusy, setRegisterBusy] = useState(false)
  const [moveError, setMoveError] = useState('')
  const [registerError, setRegisterError] = useState('')
  const [movementOpen, setMovementOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [myShiftOpen, setMyShiftOpen] = useState(false)
  const [accountPayOpen, setAccountPayOpen] = useState(false)
  const [report, setReport] = useState<any>(null)
  const [approval, setApproval] = useState<ApprovalRequest | null>(null)
  const [discountApproval, setDiscountApproval] = useState<Approval | null>(null)
  const [changeCurrency, setChangeCurrency] = useState<ChangeCurrency>('USD')
  // Offline (docs/pos-offline-2026-12.md): whether the server answers, the product list kept on this till, the cash
  // sales kept here until the server has them, those it refused (for a manager), and a pending receipt to print.
  // Online: the browser says so, and the last request got an answer.
  const browserOnline = useSyncExternalStore(subscribeNetwork, networkOnline, () => true)
  const [noAnswer, setNoAnswer] = useState(false)
  const online = browserOnline && !noAnswer
  const setOnline = (yes: boolean) => setNoAnswer(!yes)
  const catalog = useSyncExternalStore(subscribeOffline, catalogSnapshot, () => null)
  const offlineVer = useSyncExternalStore(subscribeOffline, offlineVersion, () => 0)
  // offlineVer changes whenever the kept or refused sales change on this device.
  const kept = useMemo(() => (terminalId && offlineVer >= 0 ? queuedSales(terminalId).length : 0), [offlineVer, terminalId])
  const refused = useMemo(() => (terminalId && offlineVer >= 0 ? failedSales(terminalId) : []), [offlineVer, terminalId])
  const [refusedOpen, setRefusedOpen] = useState(false)
  const [pendingPrint, setPendingPrint] = useState<ReceiptData | null>(null)
  const onlineRef = useRef(true)
  const catalogRef = useRef<Catalog | null>(null)
  useEffect(() => { onlineRef.current = online }, [online])
  useEffect(() => { catalogRef.current = catalog }, [catalog])
  // The browser coming back online clears "no answer": the next request finds out for itself.
  useEffect(() => subscribeNetwork(() => { if (navigator.onLine) setNoAnswer(false) }), [])
  // The product list kept on this till: refreshed on opening, then every 10 minutes while online.
  useEffect(() => {
    if (!online) return
    const get = () => refreshCatalog().catch(() => undefined)
    get()
    const id = setInterval(get, 10 * 60_000)
    return () => clearInterval(id)
  }, [online])
  // Sales kept offline go to the server as soon as it answers: on opening, when the connection comes back, and every
  // 30 seconds while any wait. While offline, the browser is asked every 30 seconds too, as its own signal can lag.
  const sendKept = useCallback(async () => {
    if (!terminalId) return
    const result = await sendKeptSales(terminalId, cashierId)
    if (result.offline) setNoAnswer(true)
    else if (result.sent.length) setNoAnswer(false)
    const flagged = result.sent.filter(x => x.flags.length)
    if (result.sent.length) setNotice({ tone: flagged.length ? 'error' : 'info', text: `${result.sent.length} sale${result.sent.length === 1 ? '' : 's'} kept offline ${result.sent.length === 1 ? 'is' : 'are'} now recorded (${result.sent.map(x => `#${x.orderNumber}`).join(', ')}).${flagged.length ? ` A manager is asked to check ${flagged.map(x => `#${x.orderNumber}`).join(', ')}: ${flagged.flatMap(x => x.flags).join(' ')}` : ''}` })
  }, [terminalId, cashierId])
  useEffect(() => {
    if (!terminalId || !online) return
    const first = setTimeout(sendKept, 0)
    const id = setInterval(() => { if (queuedSales(terminalId).length) sendKept() }, 30_000)
    return () => { clearTimeout(first); clearInterval(id) }
  }, [terminalId, online, sendKept])
  // While no answer: every 30 seconds, try again if the browser thinks it is online.
  useEffect(() => {
    if (online || !browserOnline) return
    const id = setInterval(() => {
      if (queuedSales(terminalId).length) { sendKept(); return }
      fetch('/api/health', { cache: 'no-store' }).then(res => { if (res.ok) setNoAnswer(false) }).catch(() => undefined)
    }, 30_000)
    return () => clearInterval(id)
  }, [terminalId, online, browserOnline, sendKept])
  // Receipts (docs/pos-receipts-2026-12.md): the panel for one receipt, and the "find a receipt" box.
  const [receiptFor, setReceiptFor] = useState<{ number: string; email: string; phone: string } | null>(null)
  const [lookupOpen, setLookupOpen] = useState(false)
  const [lookupNumber, setLookupNumber] = useState('')
  // Returns and exchanges (docs/pos-returns-2026-12.md): the returns panel, an exchange credit waiting in the cart, and
  // how the rest goes back when the credit is worth more than the new items.
  const [returnsOpen, setReturnsOpen] = useState(false)
  const [exchange, setExchange] = useState<ExchangeCredit | null>(null)
  const [backMethod, setBackMethod] = useState<RefundMethod>('CASH')
  // A customer account found at the POS (by whole phone or email): the sale goes to their history, and their store
  // credit can pay. A gift card paying part of the sale: its code and checked balance.
  const [account, setAccount] = useState<Account | null>(null)
  // The customer's price list, as the last cart check found it (docs/price-lists-2026-12.md).
  const [priceList, setPriceList] = useState<string | null>(null)
  const [accountQuery, setAccountQuery] = useState('')
  const [accountFound, setAccountFound] = useState<Account[] | null>(null)
  const [accountError, setAccountError] = useState('')
  const [giftCode, setGiftCode] = useState('')
  const [giftInfo, setGiftInfo] = useState<{ last4: string; balance: number; problem: string | null } | null>(null)
  const [giftError, setGiftError] = useState('')
  const [held, setHeld] = useState<Held[]>([])
  const [heldOpen, setHeldOpen] = useState(false)
  const [holdOpen, setHoldOpen] = useState(false)
  const [holdLabel, setHoldLabel] = useState('')
  // Changing a line's price (Phase 9): the line, the new price typed, and why.
  const [priceFor, setPriceFor] = useState<Line | null>(null)
  const [priceDraft, setPriceDraft] = useState('')
  const [priceReason, setPriceReason] = useState<string>(OVERRIDE_REASONS[0])
  const [priceOther, setPriceOther] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const payRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLDivElement>(null)
  const confirmRef = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const searchAbort = useRef<AbortController | null>(null)
  const scanQueue = useRef<string[]>([])
  const scanning = useRef(false)
  const lastScan = useRef({ code: '', at: 0 })
  const keyBuffer = useRef({ text: '', at: 0 })
  // The cart as of the last change, for checks made between two quick changes (two scans before a re-render).
  const linesRef = useRef<Line[]>([])
  const updateLines = useCallback((change: Line[] | ((current: Line[]) => Line[])) => {
    const next = typeof change === 'function' ? change(linesRef.current) : change
    linesRef.current = next
    setLines(next)
  }, [])
  const checkCartRef = useRef<((current: Line[], why: 'restore' | 'pay' | 'customer') => Promise<string>) | null>(null)
  useDialogFocus(!!picker, pickerRef)
  useDialogFocus(paying, payRef)
  useDialogFocus(!!done, doneRef)
  // Enter on the done screen starts the next sale: start on "New sale", not on the receipt button above it.
  const newSaleRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (done) newSaleRef.current?.focus({ preventScroll: true }) }, [done])
  useDialogFocus(!!confirm, confirmRef)
  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0)
  const finishDone = () => { if (done) setLastNumber(done.orderNumber); setDone(null); focusSearch() }

  const subtotal = useMemo(() => lines.reduce((sum, l) => sum + paid(l) * l.quantity, 0), [lines])
  const manualDiscount = canDiscount && !coupon ? discountAmount(subtotal, { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) || 0 : toCents(discount.value) }) : 0
  const discountValue = coupon ? Math.min(coupon.discount, subtotal) : manualDiscount
  // Who the sale is for, as a code checks it (once per customer, first order only).
  const couponCustomer = useMemo(() => ({ accountId: account?.id ?? null, phone: customer.phone, email: customer.email }), [account, customer.phone, customer.email])
  const overLimit = discountLimit !== null && subtotal > 0 && manualDiscount * 100 > subtotal * discountLimit
  // A manager approves a discount above the limit and any changed price (one approval for the sale).
  const hasOverrides = lines.some(l => l.override)
  const needsDiscountApproval = (overLimit || hasOverrides) && !discountApproval && !canApprove
  const total = subtotal - discountValue
  // An exchange's credit pays toward the new items; what is left is paid, or (when negative) given back.
  const credit = exchange?.value ?? 0
  const due = total - credit
  const owed = Math.max(0, due)
  const chargeLabel = credit ? (due > 0 ? `Charge ${money(due)} after the exchange credit` : due === 0 ? 'Complete the exchange' : `Complete the exchange · give back ${money(-due)}`) : `Charge ${money(total)}`
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0)
  const lineProblem = (key: string) => problems.find(p => p.key === key)?.message

  // ---- The cart against the server: today's prices, what is still for sale, what is on the shelf ----
  const checkCart = useCallback(async (current: Line[], why: 'restore' | 'pay' | 'customer', approvalNow?: Approval | null): Promise<'ok' | 'changed' | 'blocked' | 'error'> => {
    if (!current.length) return 'ok'
    try {
      const res = await fetch('/api/pos/cart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lines: current.map(wire), discount: canDiscount && manualDiscount > 0 ? { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) : toCents(discount.value) } : null, coupon: coupon?.code ?? null, customer: couponCustomer, approval: approvalNow ?? discountApproval }) })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { location.assign('/pos/login'); return 'error' }
      if (data.code === 'DISCOUNT_LIMIT' || String(data.code || '').startsWith('APPROVAL')) { setDiscountApproval(null); setNotice({ tone: 'error', text: data.error }); return 'blocked' }
      // The code no longer applies (used up, the cart changed): it comes off, and the cashier sees why.
      if (String(data.code || '').startsWith('COUPON')) { setCoupon(null); setNotice({ tone: 'error', text: `Discount code removed: ${data.error}` }); return 'blocked' }
      if (res.ok && data.coupon) setCoupon({ code: data.coupon.code, discount: data.discount })
      if (!res.ok) { setNotice({ tone: 'error', text: data.error || 'Could not check the cart.' }); return 'error' }
      const fresh = new Map<string, any>((data.lines || []).map((l: any) => [l.key, l]))
      const changes: string[] = []
      const next = current.map(l => {
        const f = fresh.get(l.key)
        if (!f) return l
        const list = f.listPrice ?? f.unitPrice
        if (list !== l.price) changes.push(`${f.name}: ${money(l.price)} → ${money(list)}`)
        return { ...l, name: f.name, price: list, pool: f.pool, available: f.available }
      })
      updateLines(next)
      setPriceList(data.priceList ?? null)
      setProblems((data.problems || []).map((p: any) => ({ key: p.key, message: p.message })))
      // A customer chosen or taken off: their prices (docs/price-lists-2026-12.md) apply at once, said in a line, not a review.
      if (why === 'customer') { if (changes.length) setNotice({ tone: 'info', text: data.priceList ? `Prices from the ${data.priceList} list: ${changes.join(', ')}` : `Back to the shop's own prices: ${changes.join(', ')}` }); return changes.length ? 'changed' : 'ok' }
      if (changes.length) setReview([why === 'restore' ? 'Prices changed since this cart was saved:' : 'Prices changed. Check the total, then charge again:', ...changes])
      if ((data.problems || []).length) return 'blocked'
      return changes.length ? 'changed' : 'ok'
    } catch {
      setNotice({ tone: 'error', text: 'No connection. Check the internet and try again.' })
      return 'error'
    }
  }, [canDiscount, discount, manualDiscount, money, updateLines, discountApproval, coupon, couponCustomer])
  useEffect(() => { checkCartRef.current = checkCart }, [checkCart])
  // The customer's prices: checked when a customer is chosen or taken off, and when items are added for a customer with
  // a price list. Only what is in the cart (not its prices) starts a check, so a check that changes prices ends there.
  const cartShape = lines.map(l => `${l.key}`).join('|')
  const accountId = account?.id ?? null
  const lastPriced = useRef<string>('')
  useEffect(() => {
    const sig = `${accountId}|${cartShape}`
    if (sig === lastPriced.current) return
    const customerChanged = lastPriced.current.split('|')[0] !== String(accountId)
    lastPriced.current = sig
    if (!linesRef.current.length || (!customerChanged && !priceList)) return
    const t = setTimeout(() => { void checkCartRef.current?.(linesRef.current, 'customer') }, 250)
    return () => clearTimeout(t)
  }, [accountId, cartShape, priceList])

  // This POS's name, and this cashier's cart, back after a reload. A cart older than a working day is dropped; the
  // round-1 cart (not tied to a cashier, and holding customer details) is removed.
  useEffect(() => {
    let terminal = storage.get(TERMINAL_KEY)
    if (!terminal || !/^[A-Za-z0-9_-]{8,64}$/.test(terminal)) { terminal = newRef(); storage.set(TERMINAL_KEY, terminal) }
    setTerminalId(terminal)
    storage.remove('pos.cart.v1')
    let saved: any = null
    try { saved = JSON.parse(storage.get(cartKey(cashierId)) || 'null') } catch {}
    if (saved && Array.isArray(saved.lines) && Date.now() - Number(saved.savedAt || 0) < CART_MAX_AGE_MS) {
      updateLines(saved.lines); setSaleRef(saved.saleRef || newRef())
      if (saved.discount) setDiscount(saved.discount)
      if (saved.unsure) setUnsure(true)
      // An exchange comes back without a manager's PIN (never kept in the browser): it is asked again if needed.
      if (saved.exchange) setExchange({ ...saved.exchange, approval: null })
      if (saved.lines.length) setTimeout(() => checkCartRef.current?.(saved.lines, 'restore'), 0)
    } else { storage.remove(cartKey(cashierId)); setSaleRef(newRef()) }
    restored.current = true
    // Once per cashier, on opening (checkCart changes with every discount keystroke and is not wanted here).
  }, [cashierId, updateLines])
  useEffect(() => {
    if (!restored.current) return
    if (!lines.length && !unsure && !exchange) { storage.remove(cartKey(cashierId)); return }
    storage.set(cartKey(cashierId), JSON.stringify({ lines, saleRef, discount, unsure, exchange: exchange ? { ...exchange, approval: null } : null, savedAt: Date.now() }))
  }, [lines, saleRef, discount, unsure, exchange, cashierId])

  // ---- Adding to the cart (stock counted per pool: options that share the product's stock share one count) ----
  const addLine = useCallback((product: Product, variant: Variant | null) => {
    const key = `${product.id}:${variant?.id ?? ''}`
    const pool = variant ? variant.pool : product.pool
    const available = pool ? (product.pools[pool] ?? 0) : null
    const current = linesRef.current
    const inPool = pool ? current.filter(l => l.pool === pool).reduce((sum, l) => sum + l.quantity, 0) : 0
    if (available !== null && inPool + 1 > available) { setNotice({ tone: 'error', text: available <= 0 ? `${product.name} is out of stock.` : `Only ${available} of ${product.name} on the shelf.` }); return false }
    // Expired stock on this shelf (Admin > Batches & expiry): a warning, not a block (the cashier may hold an in-date
    // one), so the old lot is checked before it goes out.
    const old = product.expired?.[variant?.id ?? '']
    setNotice(old ? { tone: 'error', text: `Check the date: ${old.units} of ${product.name}${variant ? ` (${variant.name})` : ''} on the shelf expired (lot ${old.lot}, ${old.expiresOn}). Sell an in-date one; the expired lot can be written off in Admin.` } : null)
    updateLines(list => {
      const existing = list.find(l => l.key === key)
      if (existing) return list.map(l => l.key === key ? { ...l, quantity: l.quantity + 1, available } : l)
      return [...list, { key, productId: product.id, variantId: variant?.id ?? null, name: product.name + (variant ? ` — ${variant.name}` : ''), price: variant ? variant.price : product.price, quantity: 1, pool, available, code: (variant ? variant.barcode || variant.sku : null) || product.barcode || product.sku || null }]
    })
    setProblems(list => list.filter(p => p.key !== key))
    return true
  }, [updateLines])

  const choose = useCallback((product: Product) => {
    if (product.variants.length === 1) addLine(product, product.variants[0])
    else if (product.variants.length > 1) setPicker(product)
    else addLine(product, null)
  }, [addLine])

  // ---- Search (typed) ----
  const search = useCallback(async (text: string) => {
    searchAbort.current?.abort()
    const controller = new AbortController()
    searchAbort.current = controller
    setLoading(true)
    // No internet: the product list kept on this till.
    if (!onlineRef.current) { setProducts(searchCatalog(catalogRef.current, text)); setActive(-1); setLoading(false); return }
    try {
      const res = await fetch(`/api/pos/products?q=${encodeURIComponent(text)}`, { cache: 'no-store', signal: controller.signal })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { location.assign('/pos/login'); return }
      if (!res.ok) { setNotice({ tone: 'error', text: data.error || 'Could not load products.' }); return }
      setProducts(data.products || []); setActive(-1)
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        if (catalogRef.current) { setOnline(false); setProducts(searchCatalog(catalogRef.current, text)); setActive(-1) }
        else setNotice({ tone: 'error', text: 'No connection. Check the internet and try again.' })
      }
    } finally { if (searchAbort.current === controller) setLoading(false) }
  }, [])
  const term = mode === 'name' ? query.trim() : ''
  useEffect(() => {
    const id = setTimeout(() => search(term), 200)
    return () => clearTimeout(id)
  }, [term, search])
  useEffect(() => { focusSearch() }, [])

  // ---- Scans: only an exact barcode or SKU goes straight into the cart. Scans are handled one after another in the
  // order they came, so a fast run of scans is never lost or doubled; the same code twice within a scanner's bounce
  // (under 150 ms) counts once. ----
  const runScans = useCallback(async () => {
    if (scanning.current) return
    scanning.current = true
    try {
      while (scanQueue.current.length) {
        const code = scanQueue.current.shift()!
        // No internet: the code is looked up in the product list kept on this till.
        const fromList = () => {
          const hit = exactInCatalog(catalogRef.current, code)
          if (!hit) { setNotice({ tone: 'error', text: catalogRef.current ? `No product in this till's list has the code “${code}”.` : `No connection: “${code}” was not added. Scan it again when the internet is back.` }); return }
          const variant = hit.variantId ? hit.product.variants.find(v => v.id === hit.variantId) ?? null : null
          if (variant) addLine(hit.product, variant); else choose(hit.product)
        }
        if (!onlineRef.current) { fromList(); continue }
        try {
          const res = await fetch(`/api/pos/products?q=${encodeURIComponent(code)}`, { cache: 'no-store' })
          const data = await res.json().catch(() => ({}))
          if (res.status === 401) { location.assign('/pos/login'); return }
          if (!res.ok) { setNotice({ tone: 'error', text: data.error || 'Could not look that code up.' }); continue }
          if (data.unavailable) { setNotice({ tone: 'error', text: `${data.unavailable.label} ${data.unavailable.reason}.` }); continue }
          const exact = data.exact as { productId: string; variantId: string | null } | null
          const match: Product | undefined = exact ? (data.products || []).find((p: Product) => p.id === exact.productId) : undefined
          if (!exact || !match) { setNotice({ tone: 'error', text: `No product has the code “${code}”. To find it by name, press F6 (Name), type the name and choose it with ↓ and Enter.` }); continue }
          const variant = exact.variantId ? match.variants.find(v => v.id === exact.variantId) ?? null : null
          if (variant) addLine(match, variant); else choose(match)
        } catch { if (catalogRef.current) setOnline(false); fromList() }
      }
    } finally { scanning.current = false }
  }, [addLine, choose])
  const enqueueScan = useCallback((code: string) => {
    const now = Date.now()
    if (code === lastScan.current.code && now - lastScan.current.at < 150) return
    lastScan.current = { code, at: now }
    scanQueue.current.push(code)
    runScans()
  }, [runScans])

  const onSearchSubmit = (e: FormEvent) => {
    e.preventDefault()
    const text = query.trim()
    if (!text) return
    // A product chosen in the list with ↓/↑ (Name search): that one. Otherwise the text is treated as a code.
    if (mode === 'name' && active >= 0 && products[active]) { choose(products[active]); setQuery(''); setActive(-1); return }
    setQuery('')
    enqueueScan(text)
  }
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (mode !== 'name') return
    if (e.key === 'ArrowDown' && products.length) { e.preventDefault(); setActive(i => Math.min(products.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp' && products.length) { e.preventDefault(); setActive(i => Math.max(-1, i - 1)) }
  }


  const setQty = (key: string, quantity: number) => {
    const line = linesRef.current.find(l => l.key === key)
    if (!line) return
    let next = Math.max(0, Math.min(999, quantity))
    if (line.pool && line.available !== null) {
      const others = linesRef.current.filter(l => l.pool === line.pool && l.key !== key).reduce((sum, l) => sum + l.quantity, 0)
      const room = Math.max(0, line.available - others)
      if (next > room) { setNotice({ tone: 'error', text: `Only ${line.available} of ${line.name.split(' — ')[0]} on the shelf${others ? ' (its options share them)' : ''}.` }); next = Math.max(room, Math.min(next, line.quantity)) }
    }
    updateLines(list => list.flatMap(l => l.key !== key ? [l] : next <= 0 ? [] : [{ ...l, quantity: next }]))
    if (next <= 0) setProblems(list => list.filter(p => p.key !== key))
    if (next < line.quantity) reportVoid(next <= 0 ? 'LINE_REMOVED' : 'QTY_REDUCED', [{ productId: line.productId, variantId: line.variantId, quantity: line.quantity - next }])
  }

  // ---- Clearing and signing out ----
  const resetSale = () => {
    updateLines([]); setDiscount({ type: 'amount', value: '' }); setCoupon(null); setCouponInput(''); setCouponError(''); setCustomer({ name: '', phone: '', email: '' }); setNote('')
    setSaleRef(newRef()); setNotice(null); setReview([]); setProblems([]); setTenders([]); setPayError(''); setUnsure(false); setExchange(null); setBackMethod('CASH')
    setAccount(null); setAccountQuery(''); setAccountFound(null); setAccountError(''); setGiftCode(''); setGiftInfo(null); setGiftError('')
    storage.remove(cartKey(cashierId))
    focusSearch()
  }
  // A sale whose answer was lost may have gone through: find out before throwing its cart away.
  const checkUnsure = async (): Promise<boolean> => {
    try {
      const res = await fetch(`/api/pos/sale?ref=${encodeURIComponent(saleRef)}&terminal=${encodeURIComponent(terminalId)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setPayError(data.error || 'Could not check the sale.'); return false }
      if (data.recorded) { showDone(data.order); return true }
      setUnsure(false); setPayError('The sale did NOT go through. Nothing was charged in the system: take payment again.')
      return true
    } catch { setPayError('Still no connection. The cart is kept: check again when the internet is back.'); return false }
  }
  const askClear = () => {
    if (unsure) { setNotice({ tone: 'info', text: 'Checking whether the last sale went through first…' }); checkUnsure(); return }
    setConfirm({ title: 'Clear this sale?', body: 'The cart and customer details are removed. Nothing has been charged.', confirm: 'Clear sale', onConfirm: () => { reportVoid('CART_CLEARED', voidItems(linesRef.current)); resetSale() } })
  }
  // ---- The register ----
  const loadSession = useCallback(async (terminal: string) => {
    try {
      const res = await fetch(`/api/pos/session?terminal=${encodeURIComponent(terminal)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { location.assign('/pos/login'); return }
      if (!res.ok) { setSessionError(data.error || 'Could not load the POS.'); return }
      setSession(data); setSessionError('')
    } catch { setSessionError('No connection. Check the internet, then reload.') }
  }, [])
  useEffect(() => { if (terminalId) loadSession(terminalId) }, [terminalId, loadSession])
  // ---- Void history ----
  const flushingVoids = useRef(false)
  const flushVoids = useCallback(async () => {
    if (flushingVoids.current) return
    flushingVoids.current = true
    try {
      for (;;) {
        let queue: PendingVoid[] = []
        try { queue = JSON.parse(storage.get(voidKey(cashierId)) || '[]') } catch {}
        if (!Array.isArray(queue) || !queue.length) return
        const next = queue[0]
        let res: Response
        try { res = await fetch('/api/pos/void', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) }) } catch { return }
        // Kept for later when the server could not take it now (offline, busy, signed out); dropped once recorded or refused.
        if (res.status === 429 || res.status === 401 || res.status >= 500) return
        let after: PendingVoid[] = []
        try { after = JSON.parse(storage.get(voidKey(cashierId)) || '[]') } catch {}
        const rest = (Array.isArray(after) ? after : []).filter(v => v.clientRef !== next.clientRef)
        if (rest.length) storage.set(voidKey(cashierId), JSON.stringify(rest)); else storage.remove(voidKey(cashierId))
      }
    } finally { flushingVoids.current = false }
  }, [cashierId])
  useEffect(() => { flushVoids() }, [flushVoids])
  const reportVoid = (kind: PendingVoid['kind'], items: VoidItem[]) => {
    const list = items.filter(i => i.quantity > 0)
    if (!list.length) return
    let queue: PendingVoid[] = []
    try { queue = JSON.parse(storage.get(voidKey(cashierId)) || '[]') } catch {}
    queue = [...(Array.isArray(queue) ? queue : []), { kind, items: list.slice(0, 100), clientRef: newRef(), terminalId: terminalId || null }].slice(-200)
    storage.set(voidKey(cashierId), JSON.stringify(queue))
    flushVoids()
  }
  const voidItems = (list: Line[]) => list.map(l => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity }))
  const post = async (url: string, body: object) => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { res, data: await res.json().catch(() => ({})) }
  }
  // Sends a request; if a manager must approve, asks for a manager's PIN and sends it again with it.
  const withApproval = (reason: string, send: (a?: Approval) => Promise<{ res: Response; data: any }>) => new Promise<{ res: Response; data: any } | null>(resolve => {
    send().then(first => {
      if (first.data?.code !== 'APPROVAL_REQUIRED') { resolve(first); return }
      setApproval({ reason, error: '', busy: false, cancel: () => { setApproval(null); resolve(null) }, run: async a => {
        const again = await send(a)
        if (String(again.data?.code || '').startsWith('APPROVAL')) return again.data.error || 'Not approved.'
        setApproval(null); resolve(again); return null
      } })
    }, () => resolve(null))
  })
  // Moves the cashier's open register to this POS (docs/pos-move-register-2026-12.md): a manager's PIN, then the
  // register continues here.
  const moveHere = async () => {
    const name = session?.shift?.register.name ?? 'the register'
    setRegisterBusy(true); setMoveError('')
    try {
      const out = await withApproval(`Move ${name} from another POS to this one.`, a => post('/api/pos/shift', { action: 'move', terminalId, approval: a }))
      if (!out) return
      if (!out.res.ok) { setMoveError(out.data.error || 'The register was not moved.'); return }
      await loadSession(terminalId)
      setNotice({ tone: 'info', text: `${name} is now on this POS${out.data.approvedBy ? `, approved by ${out.data.approvedBy}` : ''}.` })
    } catch { setMoveError('No connection. Try again.') } finally { setRegisterBusy(false) }
  }
  // ---- Customer account, gift card, held sales (docs/pos-retail-2026-12.md) ----
  const findAccount = async (refreshId?: string) => {
    setAccountError('')
    try {
      const res = await fetch(`/api/pos/customers?${refreshId ? `id=${encodeURIComponent(refreshId)}` : `q=${encodeURIComponent(accountQuery.trim())}`}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setAccountError(data.error || 'Could not search.'); return }
      if (refreshId) { setAccount(data.customers[0] ?? null); return }
      if (!data.customers.length) { setAccountError('No customer account has that phone or email. You can still type their details below.'); setAccountFound(null); return }
      if (data.customers.length === 1) { setAccount(data.customers[0]); setAccountFound(null); setAccountQuery(''); return }
      setAccountFound(data.customers)
    } catch { setAccountError('No connection. Try again.') }
  }
  const checkGift = async (rowId: string) => {
    setGiftError(''); setGiftInfo(null)
    try {
      const res = await fetch(`/api/pos/gift-cards?code=${encodeURIComponent(giftCode)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setGiftError(data.error || 'Could not check the gift card.'); return }
      setGiftInfo(data.card)
      // The card pays what it can: its balance, or what is left to pay.
      if (!data.card.problem) { const row = tenders.find(t => t.id === rowId); const others = tenders.filter(t => t.id !== rowId).reduce((sum, t) => sum + valueOf(t), 0); if (row) setTender(rowId, { amount: fromCents(Math.min(data.card.balance, Math.max(0, owed - others))) }) }
    } catch { setGiftError('No connection. Try again.') }
  }
  useEffect(() => {
    try { const list = JSON.parse(storage.get(heldKey(cashierId)) || '[]'); setHeld(Array.isArray(list) ? list.filter((h: Held) => Date.now() - h.savedAt < CART_MAX_AGE_MS).slice(0, MAX_HELD) : []) } catch { setHeld([]) }
  }, [cashierId])
  // The bar's sun / moon switches this staff member's Appearance, saved for them as in the admin.
  const toggleTheme = () => updateAppearance({ theme: theme === 'dark' ? 'light' : 'dark' })
  const openPrice = (l: Line) => { setPriceFor(l); setPriceDraft(l.override ? fromCents(l.override.price) : ''); setPriceReason(OVERRIDE_REASONS.includes(l.override?.reason as any) ? l.override!.reason : l.override ? 'Other' : OVERRIDE_REASONS[0]); setPriceOther(l.override && !OVERRIDE_REASONS.includes(l.override.reason as any) ? l.override.reason : '') }
  const setPriceOverride = (l: Line, override: Line['override']) => { updateLines(list => list.map(x => x.key === l.key ? { ...x, override } : x)); setDiscountApproval(null); setPriceFor(null); focusSearch() }
  const saveHeld = (list: Held[]) => { setHeld(list); if (list.length) storage.set(heldKey(cashierId), JSON.stringify(list)); else storage.remove(heldKey(cashierId)) }
  const holdSale = (label: string) => {
    if (!lines.length || exchange) return
    if (held.length >= MAX_HELD) { setNotice({ tone: 'error', text: `At most ${MAX_HELD} sales can be held. Recall or delete one first.` }); return }
    saveHeld([{ id: newRef(), label: label.trim().slice(0, 60) || `Sale of ${itemCount} item${itemCount === 1 ? '' : 's'}`, lines, discount, savedAt: Date.now() }, ...held])
    setHoldOpen(false); resetSale(); setNotice({ tone: 'info', text: 'Sale held. Recall it from “Held”.' })
  }
  const recallSale = (h: Held) => {
    // The sale on the counter now is held in its place, so nothing is lost.
    const rest = held.filter(x => x.id !== h.id)
    const swap = lines.length && !exchange ? [{ id: newRef(), label: `Sale of ${itemCount} item${itemCount === 1 ? '' : 's'}`, lines, discount, savedAt: Date.now() }] : []
    if (lines.length && exchange) { setNotice({ tone: 'error', text: 'Finish or remove the exchange before recalling a held sale.' }); return }
    resetSale(); saveHeld([...swap, ...rest])
    updateLines(h.lines); setDiscount(h.discount); setHeldOpen(false)
    setNotice({ tone: 'info', text: swap.length ? 'Held sale recalled; the one on the counter was held in its place.' : 'Held sale recalled. Prices are being checked.' })
    setTimeout(() => checkCartRef.current?.(h.lines, 'restore'), 0)
  }
  // A manager's PIN for something checked by its own request (an exchange going into the cart).
  const askApproval = (reason: string, check: (a: Approval) => Promise<string | null>) => setApproval({ reason, error: '', busy: false, cancel: () => setApproval(null), run: async a => { const error = await check(a); if (!error) setApproval(null); return error } })
  // The exchange in the cart lost its approval (after a reload): asked again, then the cashier completes it again.
  const askExchangeApproval = () => {
    if (!exchange) return
    askApproval(`Exchange of ${money(exchange.value)} from sale #${exchange.orderNumber}: ${exchange.summary}.`, async a => {
      const { res, data } = await post('/api/pos/returns', { check: true, terminalId, orderNumber: exchange.orderNumber, items: exchange.items, reason: exchange.reason, expectedValue: exchange.value, approval: a })
      if (!res.ok) return data.error || 'Not approved.'
      setExchange(e => e ? { ...e, approval: a } : e); setPayError('Approved. Press Complete the exchange.'); return null
    })
  }
  const submitApproval = async (a: Approval) => {
    if (!approval) return
    setApproval({ ...approval, busy: true, error: '' })
    try { const error = await approval.run(a); if (error) setApproval(current => current ? { ...current, busy: false, error } : current) }
    catch { setApproval(current => current ? { ...current, busy: false, error: 'No connection. Try again.' } : current) }
  }
  const openRegister = async (r: { registerId: string; openingUsd: number; openingLbp: number }) => {
    setRegisterBusy(true); setRegisterError('')
    try {
      const { res, data } = await post('/api/pos/shift', { action: 'open', terminalId, ...r })
      if (!res.ok) { setRegisterError(data.error || 'Could not open the register.'); await loadSession(terminalId); return }
      await loadSession(terminalId); focusSearch()
    } catch { setRegisterError('No connection. Try again.') } finally { setRegisterBusy(false) }
  }
  const suspend = async (on: boolean) => {
    const { res, data } = await post('/api/pos/shift', { action: on ? 'suspend' : 'resume', terminalId }).catch(() => ({ res: null as any, data: { error: 'No connection.' } }))
    if (!res?.ok) setNotice({ tone: 'error', text: data.error || 'Could not change the register.' })
    await loadSession(terminalId)
  }
  const recordMovement = async (m: { type: string; currency: 'USD' | 'LBP'; amount: number; direction: 'in' | 'out'; reason: string }) => {
    setRegisterBusy(true); setRegisterError('')
    try {
      const out = await withApproval(`${m.type === 'CASH_IN' ? 'Cash in' : 'Money out of the drawer'}: ${m.currency === 'USD' ? `$${(m.amount / 100).toFixed(2)}` : lbpText(m.amount)}. ${m.reason}`, a => post('/api/pos/shift/movement', { terminalId, ...m, approval: a }))
      if (!out) return
      if (!out.res.ok) { setRegisterError(out.data.error || 'Could not record it.'); return }
      setMovementOpen(false); setNotice({ tone: 'info', text: 'Cash movement recorded.' })
    } catch { setRegisterError('No connection. Try again.') } finally { setRegisterBusy(false) }
  }
  const closeRegister = async (c: { countedUsd: number; countedLbp: number; note: string }) => {
    setRegisterBusy(true); setRegisterError('')
    try {
      const out = await withApproval('The counted drawer does not match what was expected. A manager approves the difference.', a => post('/api/pos/shift', { action: 'close', terminalId, ...c, approval: a }))
      if (!out) return
      if (!out.res.ok) { setRegisterError(out.data.error || 'Could not close the register.'); if (out.data.code === 'COUNT_AGAIN') return; await loadSession(terminalId); return }
      setCloseOpen(false); setReport(out.data.report); resetSale()
    } catch { setRegisterError('No connection. Try again.') } finally { setRegisterBusy(false) }
  }
  const openShiftReport = async (id: string) => {
    try {
      const res = await fetch(`/api/pos/shift/report?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setNotice({ tone: 'error', text: data.error || 'The report could not be loaded.' }); return }
      setMyShiftOpen(false); setReport(data.report)
    } catch { setNotice({ tone: 'error', text: 'No connection. Try again.' }) }
  }
  const askClose = () => {
    if (lines.length) { setNotice({ tone: 'error', text: 'Finish, hold or clear the current sale before ending the shift.' }); return }
    // Sales kept offline are in the drawer: the count must include them, so they are sent first.
    if (queuedSales(terminalId).length) { setNotice({ tone: 'error', text: `${queuedSales(terminalId).length} sale${queuedSales(terminalId).length === 1 ? ' is' : 's are'} kept on this till from while the internet was down. They are sent when the connection is back; end the shift after that.` }); return }
    setRegisterError(''); setCloseOpen(true)
  }
  const signOut = async () => {
    storage.remove(cartKey(cashierId))
    try { await fetch('/api/auth/logout', { method: 'POST' }) } catch {}
    location.assign('/pos/login')
  }
  const askSignOut = () => {
    if (unsure) { setNotice({ tone: 'info', text: 'Checking whether the last sale went through before signing out…' }); checkUnsure(); return }
    if (!lines.length) { signOut(); return }
    setConfirm({ title: 'Sign out?', body: 'The current sale is cleared, with its customer details. Nothing has been charged.', confirm: 'Clear and sign out', onConfirm: signOut })
  }

  // ---- Payment ----
  const openPay = async (approvalNow?: Approval) => {
    if (!lines.length || total <= 0 || checking) return
    if (needsDiscountApproval && !approvalNow) {
      setApproval({ reason: [overLimit ? `A discount of ${money(discountValue)} is above the ${discountLimit}% a cashier may give.` : '', hasOverrides ? `Changed price${lines.filter(l => l.override).length === 1 ? '' : 's'}: ${lines.filter(l => l.override).map(l => `${l.name} ${money(l.price)} → ${money(paid(l))} (${l.override!.reason})`).join('; ')}.` : ''].filter(Boolean).join(' '), error: '', busy: false, cancel: () => setApproval(null), run: async a => {
        const { data } = await post('/api/pos/cart', { lines: lines.map(wire), discount: canDiscount && manualDiscount > 0 ? { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) : toCents(discount.value) } : null, coupon: coupon?.code ?? null, customer: couponCustomer, approval: a })
        if (data.code) return data.error || 'Not approved.'
        // Approved: straight on to payment.
        setDiscountApproval(a); setApproval(null); openPay(a); return null
      } })
      return
    }
    // No internet: only a plain cash sale can be kept on this till; prices are the ones in its product list.
    if (!onlineRef.current) {
      const why = offlineBlocker()
      if (why) { setNotice({ tone: 'error', text: why }); return }
      setTenders([{ id: newRef(), method: 'CASH', amount: fromCents(owed) }]); setChangeCurrency('USD'); setPayError(''); setPaying(true)
      return
    }
    setChecking(true); setReview([])
    const result = await checkCart(lines, 'pay', approvalNow)
    setChecking(false)
    if (result !== 'ok') return
    setTenders([{ id: newRef(), method: 'CASH', amount: fromCents(owed) }]); setChangeCurrency('USD'); setPayError(''); setPaying(true)
  }
  // The same arithmetic as the server (lib/pos-math.ts settleTenders): what the customer sees is what is recorded.
  const rate = session?.rate?.lbpPerUsd ?? null
  const lbpStep = session?.lbpStep ?? 1000
  const tenderInput = tenders.map(t => ({ method: t.method, amount: t.method === 'CASH_LBP' ? toLbp(t.amount) : toCents(t.amount) })).filter(t => t.amount > 0)
  let settled: ReturnType<typeof settleTenders> | null = null, payProblem = ''
  if (paying && due > 0) { try { settled = settleTenders(due, tenderInput, { rate, lbpStep, changeCurrency }) } catch (e) { payProblem = (e as Error).message } }
  const tendered = settled?.cashReceived !== undefined ? settled.cashReceived + settled.tenders.filter(t => t.method === 'CARD' || t.method === 'BANK_TRANSFER').reduce((sum, t) => sum + t.amount, 0) : 0
  const change = settled?.change ?? 0
  const nonCash = tenders.filter(t => t.method === 'CARD' || t.method === 'BANK_TRANSFER').reduce((sum, t) => sum + toCents(t.amount), 0)
  const usdCashIn = tenders.filter(t => t.method === 'CASH').reduce((sum, t) => sum + toCents(t.amount), 0)
  const quickLbp = useMemo(() => {
    if (!rate) return []
    const inLbp = lbpDue(Math.max(0, owed - nonCash - usdCashIn), rate, lbpStep)
    const options = new Set<number>([inLbp])
    for (const step of [100_000, 500_000, 1_000_000, 5_000_000]) { const up = Math.ceil(inLbp / step) * step; if (up > inLbp) options.add(up) }
    return [...options].filter(v => v > 0).sort((a, b) => a - b).slice(0, 5)
  }, [rate, lbpStep, owed, nonCash, usdCashIn])
  const quickCash = useMemo(() => {
    const cashOwed = Math.max(0, owed - nonCash)
    const steps = [100, 500, 1000, 2000, 5000, 10000]
    const options = new Set<number>([cashOwed])
    for (const step of steps) { const up = Math.ceil(cashOwed / step) * step; if (up > cashOwed) options.add(up) }
    return [...options].filter(v => v > 0).sort((a, b) => a - b).slice(0, 5)
  }, [owed, nonCash])

  const setTender = (id: string, patch: Partial<TenderRow>) => setTenders(list => list.map(t => t.id === id ? { ...t, ...patch } : t))
  const amountFor = (method: TenderMethod, cents: number) => method === 'CASH_LBP' ? (rate ? lbpDue(cents, rate, lbpStep).toLocaleString('en-US') : '') : fromCents(cents)
  // A balance pays at most what it holds: store credit up to the customer's, a gift card up to its checked balance.
  const capFor = (method: TenderMethod, cents: number) => method === 'STORE_CREDIT' ? Math.min(cents, account?.storeCredit ?? 0) : method === 'COINS' ? Math.min(cents, account?.coins ?? 0) : method === 'GIFT_CARD' && giftInfo ? Math.min(cents, giftInfo.balance) : cents
  const payOnly = (method: TenderMethod) => { setTenders([{ id: newRef(), method, amount: amountFor(method, capFor(method, owed)) }]); if (method === 'CASH_LBP') setChangeCurrency('LBP') }
  const valueOf = (t: TenderRow) => t.method === 'CASH_LBP' ? (rate ? Math.floor(toLbp(t.amount) * 100 / rate) : 0) : toCents(t.amount)
  const addSplit = () => setTenders(list => {
    const used = new Set(list.map(t => t.method))
    const method = TENDER_METHODS.find(m => !used.has(m) && (m !== 'CASH_LBP' || rate) && m !== 'GIFT_CARD' && m !== 'STORE_CREDIT' && m !== 'ON_ACCOUNT' && m !== 'COINS') ?? 'CASH'
    return [...list, { id: newRef(), method, amount: amountFor(method, Math.max(0, owed - list.reduce((sum, t) => sum + valueOf(t), 0))) }]
  })
  // Pounds need a rate; store credit needs a customer with some.
  const onAccountNow = tenderInput.filter(t => t.method === 'ON_ACCOUNT').reduce((n, t) => n + t.amount, 0)
  const methods = TENDER_METHODS.filter(m => (online || m === 'CASH' || m === 'CASH_LBP') && (m !== 'CASH_LBP' || rate) && (m !== 'STORE_CREDIT' || (account?.storeCredit ?? 0) > 0) && (m !== 'ON_ACCOUNT' || !!account?.account?.enabled) && (m !== 'COINS' || (account?.coins ?? 0) > 0))

  const showDone = (o: any) => {
    // The customer's contact stays with the "sale complete" panel (for emailing the receipt), not in the next sale.
    setDone({ coinsEarned: o.loyalty?.earned ?? 0, coupon: o.coupon?.code ?? null, giftCards: o.giftCards ?? [], email: customer.email, phone: customer.phone, orderNumber: o.orderNumber, total: o.grandTotal, change: o.change ?? 0, changeCurrency: o.changeCurrency ?? 'USD', changeLbp: o.changeLbp ?? 0, cashReceived: o.cashReceived ?? 0, tenders: o.tenders ?? [], credit: o.exchange?.credit ?? 0, back: o.exchange?.back ?? null })
    setPaying(false); setDiscountApproval(null)
    resetSale()
    search(query.trim())
  }

  // A discount code: checked by the server for this cart and customer before it counts.
  const applyCoupon = async (e?: FormEvent) => {
    e?.preventDefault()
    const code = couponInput.trim()
    if (!code || !lines.length || couponBusy) return
    setCouponBusy(true); setCouponError('')
    try {
      const { res, data } = await post('/api/pos/cart', { lines: lines.map(wire), coupon: code, customer: couponCustomer })
      if (!res.ok) { setCouponError(data.error || 'This code could not be checked.'); return }
      if (!data.coupon) { setCouponError('This code does not apply.'); return }
      setCoupon({ code: data.coupon.code, discount: data.discount }); setCouponInput(''); setDiscount(d => ({ ...d, value: '' })); setDiscountApproval(null)
    } catch { setCouponError('No connection. Try again.') } finally { setCouponBusy(false) }
  }
  // Why this sale cannot be kept on the till while offline, or '' when it can.
  const offlineBlocker = () => {
    if (!session?.shift?.here) return 'No internet, and no register is open on this POS: nothing can be sold.'
    if (account || coupon || exchange || giftCode.trim()) return 'No internet: a sale with a customer account, a discount code, a gift card or an exchange needs the connection. Remove it, or wait.'
    if (lines.some(l => l.override) || needsDiscountApproval) return 'No internet: a changed price or a discount above your limit needs a manager online. Remove it, or wait.'
    if (due !== total) return 'No internet: this sale needs the connection.'
    return ''
  }
  // Keeps the sale on this till (paid in cash, sent when the internet is back) and shows it as done.
  const keepOffline = (): boolean => {
    if (offlineBlocker() || !settled || settled.tenders.some(t => t.method !== 'CASH' && t.method !== 'CASH_LBP')) { setPayError('No internet: only cash can be taken. Change the payment to cash, or wait for the connection.'); return false }
    const sale: QueuedSale = {
      clientRef: saleRef, terminalId, cashierId, offline: { madeAt: new Date().toISOString(), shiftId: session!.shift!.id },
      lines: lines.map(l => { const p = catalogRef.current?.products.find(x => x.id === l.productId); const sku = (l.variantId ? p?.variants.find(v => v.id === l.variantId)?.sku : p?.sku) ?? ''; return { productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitPrice: l.price, name: l.name, sku } }),
      discount: discountValue, expectedTotal: total,
      tenders: tenderInput.filter(t => t.method === 'CASH' || t.method === 'CASH_LBP') as QueuedSale['tenders'], rate, changeCurrency, note,
      summary: { cashReceived: settled.cashReceived, change: settled.change, changeLbp: settled.changeLbp, register: session?.shift?.register.name ?? null, cashier: cashierName },
    }
    try { keepSale(sale) } catch {
      setPayError('This till could not keep the sale (its storage is full). Do NOT take the money: wait for the internet, or write the sale down for a manager.')
      return false
    }
    setDone({ offline: sale, email: '', phone: '', orderNumber: `PENDING-${saleRef.slice(-6).toUpperCase()}`, total, change: settled.change, changeCurrency: settled.changeCurrency, changeLbp: settled.changeLbp, cashReceived: settled.cashReceived, tenders: settled.tenders, credit: 0, back: null, giftCards: [] } as Done)
    setPaying(false); setDiscountApproval(null)
    resetSale()
    return true
  }
  const completeSale = async (approvalNow?: Approval): Promise<string | null | void> => {
    if ((submitting && !approvalNow) || payProblem) return
    if (!onlineRef.current) { keepOffline(); return }
    setSubmitting(true); setPayError('')
    try {
      const res = await fetch('/api/pos/sale', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clientRef: saleRef, terminalId, expectedTotal: total, rate, changeCurrency, approval: approvalNow ?? discountApproval,
          lines: lines.map(wire),
          discount: canDiscount && manualDiscount > 0 ? { type: discount.type, value: discount.type === 'percent' ? Number(discount.value) : toCents(discount.value) } : null, coupon: coupon?.code ?? null,
          tenders: due > 0 ? tenderInput : [],
          exchange: exchange ? { orderNumber: exchange.orderNumber, items: exchange.items, reason: exchange.reason, note: exchange.note, expectedValue: exchange.value, refundMethod: backMethod, approval: exchange.approval } : null,
          customer: { ...customer, accountId: account?.id ?? null }, note,
          giftCard: tenderInput.some(t => t.method === 'GIFT_CARD') ? { code: giftCode } : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { setPayError('You were signed out. Sign in again: the cart is kept.'); return }
      if (data.code === 'PRICE_CHANGED' || data.code === 'CART_CHANGED') { setPaying(false); await checkCart(lines, 'pay'); setNotice({ tone: 'error', text: data.error }); return }
      if (data.code === 'BALANCE_CHANGED') { setPayError(`Not recorded: ${data.error}`); if (account) findAccount(account.id); return }
      if (['NO_SHIFT', 'SHIFT_NOT_OPEN', 'OTHER_TILL', 'RATE_CHANGED'].includes(data.code)) { setPaying(false); setNotice({ tone: 'error', text: data.error }); await loadSession(terminalId); return }
      if (data.code === 'RETURN_CHANGED') { setPaying(false); setExchange(null); setNotice({ tone: 'error', text: `${data.error} The exchange credit was taken off this sale: add it again from Returns.` }); return }
      if (exchange && !exchange.approval && String(data.code || '').startsWith('APPROVAL')) { askExchangeApproval(); return null }
      // On account above the customer's limit: a manager approves with their PIN, then the same sale is sent again.
      if (tenderInput.some(t => t.method === 'ON_ACCOUNT') && String(data.code || '').startsWith('APPROVAL')) {
        if (approvalNow) return data.error || 'Not approved.'
        setApproval({ reason: data.error, error: '', busy: false, cancel: () => setApproval(null), run: async a => { const err = await completeSale(a); if (!err) { setApproval(null); setDiscountApproval(a) } return err || null } })
        return null
      }
      if (data.code === 'DISCOUNT_LIMIT' || String(data.code || '').startsWith('APPROVAL')) { setPaying(false); setDiscountApproval(null); setNotice({ tone: 'error', text: data.error }); return }
      if (data.code === 'REF_TAKEN') { setSaleRef(newRef()); setPayError('This sale needed a new reference. Nothing was charged: press Complete sale again.'); return }
      if (!res.ok) { setPayError(`Not recorded: ${data.error || 'the sale could not be recorded'}. Nothing was charged in the system; try again.`); return }
      showDone(data.order)
    } catch {
      // No answer. A plain cash sale is kept on this till with the SAME reference: if it did reach the server, sending
      // it again later finds that sale instead of recording a second one.
      if (!offlineBlocker() && settled && settled.tenders.every(t => t.method === 'CASH' || t.method === 'CASH_LBP')) { setOnline(false); if (keepOffline()) return }
      // The answer was lost: the sale may or may not have been recorded. The same reference is kept, so a retry can
      // never record it twice, and "Check" asks the server what happened.
      setUnsure(true)
      setPayError('No answer from the server: this sale MAY have gone through. Press “Check” before taking payment again.')
    } finally { setSubmitting(false) }
  }

  // ---- The action tiles and their keys (docs/pos-invoice-layout-2026-12.md) ----
  const closePanel = () => { setPanel(''); focusSearch() }
  const canPay = lines.length > 0 && total > 0 && !checking && problems.length === 0
  const runAction = (action: Action) => {
    switch (action) {
      case 'customer': setPanel('customer'); return
      case 'discount': setPanel('discount'); return
      case 'exchange': case 'return': if (action === 'exchange' && exchange) { setNotice({ tone: 'info', text: 'The cart already has an exchange.' }); return } setReturnsOpen(true); return
      case 'lookup': setMode('name'); searchRef.current?.focus(); return
      case 'pay': if (canPay) openPay(); else if (!lines.length) setNotice({ tone: 'info', text: 'Scan or add an item first.' }); return
      case 'payments': setAccountPayOpen(true); return
      case 'hold': if (lines.length && !exchange) { setHoldLabel(''); setHoldOpen(true) } else setNotice({ tone: 'info', text: exchange ? 'A sale with an exchange cannot be held.' : 'There is nothing to hold.' }); return
      case 'comment': setPanel('comment'); return
      case 'more': setPanel('more'); return
      case 'held': setHeldOpen(true); return
      case 'mine': setMyShiftOpen(true); return
      case 'receipts': setLookupNumber(''); setLookupOpen(true); return
      case 'price': setCheckQuery(''); setCheckResult({ busy: false, error: '', products: null }); setPanel('price'); return
    }
  }
  // Price check (Ctrl+P): what an item costs and how many are on the shelf, without adding it to the sale.
  const priceCheck = async (e: FormEvent) => {
    e.preventDefault()
    const q = checkQuery.trim()
    if (!q) return
    setCheckResult({ busy: true, error: '', products: null })
    try {
      const res = await fetch(`/api/pos/products?q=${encodeURIComponent(q)}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setCheckResult({ busy: false, error: data.error || 'Could not look it up.', products: null }); return }
      const list: Product[] = data.products || []
      const exact = data.exact ? list.filter(p => p.id === data.exact.productId) : []
      setCheckResult({ busy: false, error: '', products: (exact.length ? exact : list).slice(0, 6) })
    } catch { setCheckResult({ busy: false, error: 'No connection. Try again.', products: null }) }
  }

  // Keys anywhere on the POS: "/" or F2 back to the search box; Escape closes the open panel; Enter on "sale
  // complete" starts the next sale; and a scanner's code typed while no box has focus still counts as a scan.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // F5 would reload the POS in the middle of a sale: never here.
      if (e.key === 'F5') e.preventDefault()
      if (panel) { if (e.key === 'Escape') { e.preventDefault(); closePanel() } return }
      if (confirm) { if (e.key === 'Escape') { e.preventDefault(); setConfirm(null) } return }
      if (approval) { if (e.key === 'Escape' && !approval.busy) { e.preventDefault(); approval.cancel() } return }
      if (priceFor) { if (e.key === 'Escape') { e.preventDefault(); setPriceFor(null) } return }
      if (holdOpen || heldOpen) { if (e.key === 'Escape') { e.preventDefault(); setHoldOpen(false); setHeldOpen(false) } return }
      if (returnsOpen && !receiptFor) { if (e.key === 'Escape') { e.preventDefault(); setReturnsOpen(false); focusSearch() } return }
      if (receiptFor || lookupOpen) { if (e.key === 'Escape') { e.preventDefault(); setReceiptFor(null); setLookupOpen(false); focusSearch() } return }
      if (accountPayOpen) { if (e.key === 'Escape') { e.preventDefault(); setAccountPayOpen(false); focusSearch() } return }
      if (myShiftOpen) { if (e.key === 'Escape') { e.preventDefault(); setMyShiftOpen(false); focusSearch() } return }
      if (movementOpen || closeOpen) { if (e.key === 'Escape' && !registerBusy) { e.preventDefault(); setMovementOpen(false); setCloseOpen(false) } return }
      if (report) return
      // No register open here (or suspended): nothing to scan into.
      if (!session?.shift?.here || session.shift.status !== 'OPEN') return
      if (done && (e.key === 'Escape' || (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)))) { e.preventDefault(); finishDone(); return }
      if (e.key === 'Escape') { if (picker) { e.preventDefault(); setPicker(null) } else if (paying && !submitting) { e.preventDefault(); setPaying(false) } return }
      if (picker || paying || done) return
      if ((e.key === '/' && !isEditable(e.target)) || e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); return }
      // The function keys and Ctrl shortcuts shown on the tiles (docs/pos-invoice-layout-2026-12.md).
      const shortcut = !e.altKey && !e.metaKey && (e.ctrlKey ? (!e.shiftKey ? CTRL_KEYS[e.key.toLowerCase()] : undefined) : F_KEYS[e.key])
      if (shortcut) { e.preventDefault(); runAction(shortcut); return }
      if (isEditable(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const now = Date.now(), buffer = keyBuffer.current
      if (e.key === 'Enter') {
        if (buffer.text.length >= 3 && now - buffer.at < 100) { e.preventDefault(); enqueueScan(buffer.text) }
        keyBuffer.current = { text: '', at: 0 }
      } else if (e.key.length === 1) {
        keyBuffer.current = { text: now - buffer.at < 60 ? buffer.text + e.key : e.key, at: now }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className={s.till} data-theme={theme}>
      <header className={s.bar}>
        <div className={s.brand}>{logoUrl ? <><img src={logoUrl} alt={storeName} className={`${s.brandLight} ${logoDarkUrl ? s.hasDark : ''}`}/>{logoDarkUrl ? <img src={logoDarkUrl} alt={storeName} className={s.brandDark}/> : null}</> : <strong>{storeName}</strong>}<span>POS</span></div>
        <div className={s.barRight}>
          {session?.shift?.here ? <span className={s.cashier}><Wallet size={16} aria-hidden="true"/> {session.shift.register.name}</span> : null}
          {rate ? <span className={s.cashier} title="Exchange rate used for pounds">1 $ = {rate.toLocaleString('en-US')} LBP</span> : null}
          <span className={s.cashier}><UserRound size={16} aria-hidden="true"/> {cashierName}</span>
          <button type="button" className={s.ghost} onClick={toggleTheme} aria-pressed={theme === 'dark'} aria-label="Dark mode" title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>{theme === 'dark' ? <Sun size={16} aria-hidden="true"/> : <Moon size={16} aria-hidden="true"/>}</button>
          <button type="button" className={s.ghost} onClick={askSignOut}><LogOut size={16} aria-hidden="true"/> Sign out</button>
        </div>
      </header>

      {!session ? <main className={s.gate}><p className={s.doneDetail} role="status">{sessionError || 'Loading the POS…'}</p></main>
      : !session.shift ? <OpenRegister ended={session.endedByManager ?? null} registers={session.registers} cashierName={cashierName} onOpen={openRegister} busy={registerBusy} error={registerError} onSignOut={askSignOut}/>
      : !session.shift.here ? <main className={s.gate}><div className={s.gateCard}><h1>Your register is open on another POS</h1><p className={s.doneDetail}>{session.shift.register.name} was opened on another POS. Sell or close it there, so its cash is counted in one place, or move it to this POS with a manager&apos;s PIN.</p>
        <p className={s.hint}>Moving keeps the same shift, float and sales. Bring the drawer&apos;s cash with you. The other POS stops selling into it at once; its held sales stay on that POS.</p>
        <p className={s.payError} role="alert">{moveError}</p>
        <button type="button" className={s.charge} onClick={moveHere} disabled={registerBusy}>{registerBusy ? 'Moving…' : `Move ${session.shift.register.name} to this POS`}</button>
        <button type="button" className={s.textButton} onClick={askSignOut}>Sign out</button></div></main>
      : session.shift.status === 'SUSPENDED' ? <main className={s.gate}><div className={s.gateCard}><Lock size={36} aria-hidden="true"/><h1>{session.shift.register.name} is suspended</h1><p className={s.doneDetail}>No sale can be made until it is resumed.</p><button type="button" className={s.charge} onClick={() => suspend(false)}>Resume</button><button type="button" className={s.textButton} onClick={askSignOut}>Sign out</button></div></main>
      : <main className={`${s.invoice} ${showItems ? '' : s.itemsHidden}`}>
        <div className={s.infoBar} aria-label="This sale">
          <span><Monitor size={15} aria-hidden="true"/> <strong>Register:</strong> {session.shift.register.name}</span>
          <span><UserRound size={15} aria-hidden="true"/> <strong>Employee:</strong> {cashierName}</span>
          <span><FileText size={15} aria-hidden="true"/> <strong>Invoice:</strong> {lastNumber ? `new · last #${lastNumber}` : 'new'}</span>
          <span suppressHydrationWarning><CalendarDays size={15} aria-hidden="true"/> <strong>Date:</strong> {today}</span>
        </div>

        <section className={s.items} aria-label="Products" id="pos-items">
          <div className={s.grid} aria-busy={loading}>
            {products.map((p, index) => {
              const stock = p.stock
              const out = stock !== null && stock <= 0
              const prices = p.variants.length ? p.variants.map(v => v.price) : [p.price]
              const low = Math.min(...prices), high = Math.max(...prices)
              return (
                <button key={p.id} id={`pos-product-${index}`} type="button" className={`${s.tile} ${index === active ? s.tileActive : ''}`} onClick={() => { choose(p); focusSearch() }} disabled={out} aria-label={`${p.name}, ${low === high ? money(low) : `from ${money(low)}`}${out ? ', out of stock' : stock !== null ? `, ${stock} on the shelf` : ''}`}>
                  <span className={s.tileImage}>{p.image ? <img src={p.image} alt="" loading="lazy" decoding="async"/> : <span className={s.tileInitial} aria-hidden="true">{p.name.slice(0, 1)}</span>}</span>
                  <span className={s.tileName}>{p.name}</span>
                  <span className={s.tileMeta}><strong>{low === high ? money(low) : `from ${money(low)}`}</strong><span className={out ? s.stockOut : stock !== null && stock <= 3 ? s.stockLow : s.stock}>{out ? 'Out of stock' : stock === null ? '' : `${stock} left`}</span></span>
                </button>
              )
            })}
            {loading && !products.length ? <p className={s.empty}>Loading products…</p> : null}
            {!loading && !products.length ? <p className={s.empty}>{query.trim() ? `No products match “${query.trim()}”.` : 'No products for sale yet.'}</p> : null}
          </div>
        </section>

        <section className={s.sheet} aria-label="Current sale">
          <h1 className={s.srOnly}>Current sale</h1>
          <form className={s.searchRow} onSubmit={onSearchSubmit} role="search">
            <div className={s.segment} role="group" aria-label="Search by">
              <button type="button" aria-pressed={mode === 'barcode'} onClick={() => { setMode('barcode'); setActive(-1); searchRef.current?.focus() }}>Barcode</button>
              <button type="button" aria-pressed={mode === 'name'} onClick={() => { setMode('name'); searchRef.current?.focus() }}>Name <kbd>F6</kbd></button>
            </div>
            <label htmlFor="pos-search" className={s.srOnly}>{mode === 'name' ? 'Search by name' : 'Scan or type a barcode or SKU'}</label>
            <span className={s.searchBox}>
              {mode === 'name' ? <Search size={18} className={s.searchIcon} aria-hidden="true"/> : <ScanLine size={18} className={s.searchIcon} aria-hidden="true"/>}
              <input id="pos-search" ref={searchRef} className={s.search} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onSearchKey} placeholder={mode === 'name' ? 'Type a name, choose with ↓ and Enter' : 'Scan, or type a barcode or SKU and press Enter'} aria-describedby="pos-search-hint" autoComplete="off" inputMode={mode === 'name' ? 'search' : 'text'} enterKeyHint="go" aria-activedescendant={mode === 'name' && active >= 0 ? `pos-product-${active}` : undefined}/>
              {query ? <button type="button" className={s.clearSearch} onClick={() => { setQuery(''); searchRef.current?.focus() }} aria-label="Clear search"><X size={18}/></button> : null}
            </span>
            <button type="button" className={s.itemToggle} aria-label="Item selection" aria-expanded={showItems} aria-controls="pos-items" onClick={() => setShowItems(v => !v)}><LayoutGrid size={16} aria-hidden="true"/> <span className={s.itemToggleText}>Item selection</span></button>
          </form>
          <p id="pos-search-hint" className={s.hint}>{mode === 'name' ? <>Matching products show in the tiles: choose with ↓ ↑ and press Enter, or tap one.{active >= 0 && products[active] ? <strong> Selected: {products[active].name}.</strong> : null}</> : <>Barcodes and SKUs are added straight away. To search by name, press F6.</>}</p>
          <div className={s.notice} role="status" aria-live="polite">
            {!online ? <p className={s.noticeError}><WifiOff size={16} aria-hidden="true"/> No internet. Cash sales are kept on this till and sent when the connection is back{kept ? ` (${kept} waiting)` : ''}.{catalog ? (catalog.stale ? ' The product list here is more than a day old: check prices.' : '') : ' This till has no product list yet: items cannot be found.'}</p>
              : kept ? <p className={s.noticeInfo}>Sending {kept} sale{kept === 1 ? '' : 's'} kept while the internet was down…</p> : null}
            {refused.length ? <p className={s.noticeError}>{refused.length} sale{refused.length === 1 ? '' : 's'} made offline could not be recorded. <button type="button" className={s.inlineButton} onClick={() => setRefusedOpen(true)}>Show a manager</button></p> : null}
            {unsure && !paying ? <p className={s.noticeError}>The last sale may have gone through. <button type="button" className={s.inlineButton} onClick={checkUnsure}>Check</button></p> : null}
            {notice ? <p className={notice.tone === 'error' ? s.noticeError : s.noticeInfo}>{notice.text}<button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={16}/></button></p> : null}
            {review.length ? <div className={s.review}><p><strong>{review[0]}</strong></p><ul>{review.slice(1).map(r => <li key={r}>{r}</li>)}</ul><button type="button" onClick={() => setReview([])} aria-label="Dismiss price changes"><X size={16}/></button></div> : null}
          </div>
          <div className={s.sheetTable}>
            <table className={s.table}>
              <caption className={s.srOnly}>Items on this sale</caption>
              <thead><tr><th scope="col" className={s.colNo}>#</th><th scope="col">Product</th><th scope="col" className={s.colCode}>Barcode</th><th scope="col" className={s.colQty}>Qty.</th><th scope="col" className={`${s.num} ${s.colPrice}`}>Unit price</th><th scope="col" className={s.num}>Disc.%</th><th scope="col" className={s.num}>Total</th><th scope="col"><span className={s.srOnly}>Remove</span></th></tr></thead>
              <tbody>
                {lines.map((l, n) => {
                  const off = lineDiscount(l)
                  return (
                    <tr key={l.key} className={`${lineProblem(l.key) ? s.lineBad : ''} ${(selectedKey || lines[lines.length - 1]?.key) === l.key ? s.rowOn : ''}`} onFocusCapture={() => setSelectedKey(l.key)}>
                      <td className={s.colNo}>{n + 1}</td>
                      <td><span className={s.lineName}>{l.name}</span>{l.override ? <span className={s.linePrice}>{l.override.reason}</span> : null}{lineProblem(l.key) ? <span className={s.lineIssue} role="alert">{lineProblem(l.key)}</span> : null}</td>
                      <td className={`${s.colCode} ${s.code}`}>{l.code || '—'}</td>
                      <td className={s.colQty}>
                        <div className={s.qty}>
                          <button type="button" onClick={() => setQty(l.key, l.quantity - 1)} aria-label={`One less ${l.name}`}><Minus size={16}/></button>
                          <QtyInput quantity={l.quantity} label={`Quantity of ${l.name}`} onCommit={q => setQty(l.key, q)}/>
                          <button type="button" onClick={() => setQty(l.key, l.quantity + 1)} aria-label={`One more ${l.name}`}><Plus size={16}/></button>
                        </div>
                      </td>
                      <td className={`${s.num} ${s.colPrice}`}>{l.override ? <><s>{money(l.price)}</s> {money(paid(l))}</> : money(l.price)}</td>
                      <td className={s.num}>{canDiscount ? <button type="button" className={s.priceLink} onClick={() => openPrice(l)} aria-label={`Change the price of ${l.name}`}>{off ? `${off}%` : '0%'}</button> : `${off}%`}</td>
                      <td className={s.num}><strong>{money(paid(l) * l.quantity)}</strong></td>
                      <td><button type="button" className={s.remove} onClick={() => setQty(l.key, 0)} aria-label={`Remove ${l.name}`}><Trash2 size={16}/></button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!lines.length ? <p className={s.cartEmpty}>{exchange ? 'Scan the new items for the exchange.' : 'No items yet. Scan a barcode or tap a product to start a sale.'}</p> : null}
          </div>
          {exchange ? <div className={s.credit}><span>Exchange credit · #{exchange.orderNumber}: {exchange.summary}</span><span>−{money(exchange.value)} <button type="button" className={s.remove} onClick={() => setExchange(null)} aria-label="Take the exchange credit off this sale"><Trash2 size={16}/></button></span></div> : null}
          {(() => { const sel = lines.find(l => l.key === selectedKey) ?? lines[lines.length - 1]; return (
            <p className={s.statusLine} aria-live="polite">{sel ? <><span><strong>Available:</strong> {sel.available === null ? 'not counted' : sel.available}</span><span><strong>Price:</strong> {money(sel.price)}{sel.override ? ` → ${money(paid(sel))}` : ''}</span><span><strong>Item:</strong> {sel.name}</span></> : <span>Available qty. and price of the selected item show here.</span>}</p>
          ) })()}

          <div className={s.bottom}>
            <div className={s.quick}>
              <button type="button" className={`${s.quickTile} ${s.toneLilac}`} title="Ctrl+H" onClick={() => runAction('held')}><PauseCircle size={18} aria-hidden="true"/><span>Held sales: <strong>{held.length}</strong></span><kbd>Ctrl+H</kbd></button>
              <button type="button" className={`${s.quickTile} ${s.toneMint}`} title="Ctrl+I" onClick={() => runAction('mine')}><History size={18} aria-hidden="true"/><span>My sales today</span><kbd>Ctrl+I</kbd></button>
              <button type="button" className={`${s.quickTile} ${s.toneSand}`} title="Ctrl+O" onClick={() => runAction('receipts')}><ReceiptIcon size={18} aria-hidden="true"/><span>Receipts</span><kbd>Ctrl+O</kbd></button>
              <button type="button" className={`${s.quickTile} ${s.toneSky}`} title="Ctrl+P" onClick={() => runAction('price')}><Tag size={18} aria-hidden="true"/><span>Price check</span><kbd>Ctrl+P</kbd></button>
            </div>
            <dl className={s.sums}>
              <div><dt>Total qty.</dt><dd>{itemCount}</dd></div>
              <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
              <div><dt>Discount{subtotal > 0 && discountValue > 0 ? ` (${Math.round(discountValue / subtotal * 1000) / 10}%)` : ''}{coupon ? ` · ${coupon.code}` : ''}</dt><dd>{discountValue ? `−${money(discountValue)}` : money(0)}</dd></div>
              {credit ? <div><dt>Exchange credit</dt><dd>−{money(credit)}</dd></div> : null}
              <div><dt>Total (LBP)</dt><dd>{rate ? lbpText(centsToLbp(Math.max(0, credit ? due : total), rate, lbpStep)) : '—'}</dd></div>
              <div className={s.grand}><dt>{credit ? (due >= 0 ? 'To pay (USD)' : 'To give back (USD)') : 'Total (USD)'}</dt><dd>{money(credit ? Math.abs(due) : total)}</dd></div>
            </dl>
          </div>
        </section>

        <aside className={s.actions} aria-label="Sale actions">
          <div className={s.tiles}>
            <button type="button" className={`${s.action} ${s.toneSky}`} onClick={() => runAction('customer')}><span className={s.actionTitle}><UserRound size={18} aria-hidden="true"/> Customer <kbd>F1</kbd></span><small>{account ? 'Change the customer' : 'Add a customer account'}</small></button>
            <div className={`${s.action} ${s.actionCard} ${s.toneMint}`} aria-live="polite"><span className={s.actionTitle}><BookUser size={18} aria-hidden="true"/> {account ? account.name : customer.name || 'Walk-in customer'}</span><small>{account ? [account.phone || account.email, account.storeCredit ? `credit ${money(account.storeCredit)}` : '', account.coins ? `${account.coins} coins` : '', account.account?.enabled ? `owes ${money(account.account.balance)}` : ''].filter(Boolean).join(' · ') : 'No account on this sale'}</small></div>
            <button type="button" className={`${s.action} ${s.toneSand}`} onClick={() => runAction('discount')}><span className={s.actionTitle}><BadgePercent size={18} aria-hidden="true"/> Discount <kbd>F3</kbd></span><small>{coupon ? `Code ${coupon.code}` : discountValue ? `−${money(discountValue)}` : 'Add a discount or code'}</small></button>
            <button type="button" className={`${s.action} ${s.toneRose}`} onClick={() => runAction('exchange')} disabled={!!exchange}><span className={s.actionTitle}><ArrowLeftRight size={18} aria-hidden="true"/> Exchange <kbd>F4</kbd></span><small>{exchange ? `Credit ${money(exchange.value)} in the cart` : 'Swap for new items'}</small></button>
            <button type="button" className={`${s.action} ${s.toneRose}`} onClick={() => runAction('return')}><span className={s.actionTitle}><Undo2 size={18} aria-hidden="true"/> Return <kbd>F5</kbd></span><small>Refund a sale</small></button>
            <button type="button" className={`${s.action} ${s.toneLilac}`} onClick={() => runAction('lookup')}><span className={s.actionTitle}><Search size={18} aria-hidden="true"/> Lookup <kbd>F6</kbd></span><small>Find a product by name</small></button>
          </div>
          <div className={s.payRow}>
            <button type="button" className={s.charge} onClick={() => openPay()} disabled={!canPay}>{checking ? 'Checking prices and stock…' : problems.length ? 'Fix the cart to charge' : <>{needsDiscountApproval ? `${chargeLabel} · ${overLimit && hasOverrides ? 'manager approves the discount and prices' : hasOverrides ? 'manager approves the new price' : 'manager approves the discount'}` : chargeLabel} <kbd>F7</kbd></>}</button>
            <button type="button" className={s.secondaryBig} onClick={() => runAction('payments')}>Payments <kbd>F8</kbd></button>
          </div>
          <button type="button" className={s.secondaryBig} onClick={() => runAction('hold')} disabled={!lines.length || !!exchange}>Hold sale <kbd>F9</kbd></button>
          <button type="button" className={s.plainBig} onClick={() => runAction('comment')}><MessageSquare size={16} aria-hidden="true"/> {note ? 'Edit the comment' : 'Comment'} <kbd>F10</kbd></button>
          <button type="button" className={s.moreBig} onClick={() => runAction('more')}><MoreHorizontal size={16} aria-hidden="true"/> More actions <kbd>F11</kbd></button>
        </aside>
      </main>}

      {picker ? (
        <div className={s.backdrop} role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setPicker(null) }}>
          <div ref={pickerRef} className={s.dialog} role="dialog" aria-modal="true" aria-labelledby="pos-picker-title" tabIndex={-1}>
            <div className={s.dialogHead}><h2 id="pos-picker-title">{picker.name}</h2><button type="button" className={s.iconButton} onClick={() => setPicker(null)} aria-label="Close"><X size={20}/></button></div>
            <div className={s.options}>
              {picker.variants.map(v => {
                const out = v.stock !== null && v.stock <= 0
                return <button key={v.id} type="button" className={s.option} disabled={out} onClick={() => { addLine(picker, v); setPicker(null); focusSearch() }}><span>{v.name}</span><span><strong>{money(v.price)}</strong><small className={out ? s.stockOut : s.stock}>{out ? 'Out of stock' : v.stock === null ? '' : `${v.stock} left`}</small></span></button>
              })}
            </div>
          </div>
        </div>
      ) : null}

      {paying ? (
        <div className={s.backdrop} role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !submitting) setPaying(false) }}>
          <div ref={payRef} className={`${s.dialog} ${s.payDialog}`} role="dialog" aria-modal="true" aria-labelledby="pos-pay-title" tabIndex={-1}>
            <div className={s.dialogHead}><h2 id="pos-pay-title">{due > 0 ? <>Take payment · {money(due)}</> : due === 0 ? <>Complete the exchange</> : <>Exchange · give back {money(-due)}</>}</h2><button type="button" className={s.iconButton} onClick={() => setPaying(false)} disabled={submitting} aria-label="Close"><X size={20}/></button></div>
            {exchange ? <p className={s.credit}><span>Exchange credit · #{exchange.orderNumber}</span><span>−{money(credit)}</span></p> : null}
            {due > 0 ? <>
            <div className={s.methods} role="group" aria-label="Paid by">
              {methods.map(m => { const Icon = METHOD_ICON[m]; const only = tenders.length === 1 && tenders[0].method === m; return <button key={m} type="button" className={s.method} aria-pressed={only} onClick={() => payOnly(m)}><Icon size={22} aria-hidden="true"/>{TENDER_LABEL[m]}</button> })}
            </div>
            <div className={s.tenders}>
              {tenders.map((t, i) => (
                <div key={t.id} className={s.tenderRow}>
                  <label className={s.srOnly} htmlFor={`pos-tender-method-${t.id}`}>Payment {i + 1} method</label>
                  <select id={`pos-tender-method-${t.id}`} value={t.method} onChange={e => { const method = e.target.value as TenderMethod; setTender(t.id, { method, amount: amountFor(method, valueOf(t)) }) }}>{methods.map(m => <option key={m} value={m}>{TENDER_LABEL[m]}</option>)}</select>
                  <label className={s.srOnly} htmlFor={`pos-tender-amount-${t.id}`}>{t.method === 'CASH' ? 'Dollars received' : t.method === 'CASH_LBP' ? 'Pounds received' : `${TENDER_LABEL[t.method]} amount`}</label>
                  <span className={s.amountWrap}><span aria-hidden="true">{t.method === 'CASH_LBP' ? 'LBP' : '$'}</span><input id={`pos-tender-amount-${t.id}`} inputMode={t.method === 'CASH_LBP' ? 'numeric' : 'decimal'} value={t.amount} onChange={e => setTender(t.id, { amount: t.method === 'CASH_LBP' ? lbpField(e.target.value) : e.target.value.replace(/[^0-9.]/g, '') })} onFocus={e => e.target.select()}/></span>
                  {t.method === 'GIFT_CARD' ? <span className={s.giftRow}>
                    <label className={s.srOnly} htmlFor={`pos-gift-${t.id}`}>Gift card code</label>
                    <input id={`pos-gift-${t.id}`} value={giftCode} onChange={e => { setGiftCode(e.target.value.toUpperCase()); setGiftInfo(null); setGiftError('') }} placeholder="Gift card code" autoComplete="off" spellCheck={false}/>
                    <button type="button" className={s.secondary} onClick={() => checkGift(t.id)} disabled={giftCode.replace(/[^A-Z0-9]/gi, '').length < 8}>Check</button>
                  </span> : null}
                  {tenders.length > 1 ? <button type="button" className={s.iconButton} onClick={() => setTenders(list => list.filter(x => x.id !== t.id))} aria-label={`Remove payment ${i + 1}`}><X size={18}/></button> : null}
                </div>
              ))}
              {tenders.some(t => t.method === 'CASH') ? (
                <div className={s.quick} role="group" aria-label="Cash received">
                  {quickCash.map(v => <button key={v} type="button" onClick={() => { const cash = tenders.find(t => t.method === 'CASH'); if (cash) setTender(cash.id, { amount: fromCents(v) }) }}>{money(v)}</button>)}
                </div>
              ) : null}
              {tenders.some(t => t.method === 'CASH_LBP') ? (
                <div className={s.quick} role="group" aria-label="Pounds received">
                  {quickLbp.map(v => <button key={v} type="button" onClick={() => { const cash = tenders.find(t => t.method === 'CASH_LBP'); if (cash) setTender(cash.id, { amount: v.toLocaleString('en-US') }) }}>{lbpText(v)}</button>)}
                </div>
              ) : null}
              {rate ? <p className={s.hint}>{credit ? 'To pay' : 'Total'} in pounds: {lbpText(lbpDue(owed, rate, lbpStep))} at {rate.toLocaleString('en-US')} LBP/$</p> : null}
              {tenders.some(t => t.method === 'GIFT_CARD') ? <p className={giftInfo?.problem || giftError ? s.fieldError : s.hint} role="status">{giftError || (giftInfo ? (giftInfo.problem ?? `Gift card ••••${giftInfo.last4}: ${money(giftInfo.balance)} left.`) : 'Type or scan the code, then press Check.')}</p> : null}
              {tenders.some(t => t.method === 'STORE_CREDIT') && account ? <p className={s.hint}>{account.name} has {money(account.storeCredit)} of store credit.</p> : null}
              {tenders.some(t => t.method === 'COINS') && account ? <p className={s.hint}>{account.name} has {(account.coins ?? 0).toLocaleString('en-US')} coins (1 coin = {money(1)}).</p> : null}
              {onAccountNow > 0 && account?.account ? <p className={account.account.balance + onAccountNow > account.account.limit ? s.fieldError : s.hint} role={account.account.balance + onAccountNow > account.account.limit ? 'alert' : undefined}>{account.name} owes {money(account.account.balance)} of a {money(account.account.limit)} limit; after this sale {money(account.account.balance + onAccountNow)}.{account.account.balance + onAccountNow > account.account.limit ? (canApprove ? ' Above the limit: you may approve it yourself.' : ' Above the limit: a manager approves it with their PIN.') : ''}</p> : null}
              {tenders.length < 3 ? <button type="button" className={s.textButton} onClick={addSplit}>+ Split payment</button> : null}
            </div>
            <dl className={s.payTotals}>
              <div><dt>{credit ? 'To pay' : 'Total'}</dt><dd>{money(owed)}</dd></div>
              <div><dt>Received</dt><dd>{money(tendered)}</dd></div>
              <div className={s.changeDue}><dt>Change</dt><dd>{changeCurrency === 'LBP' && settled ? lbpText(settled.changeLbp) : money(change)}</dd></div>
            </dl>
            {rate ? <div className={s.segment} role="group" aria-label="Give change in"><button type="button" aria-pressed={changeCurrency === 'USD'} onClick={() => setChangeCurrency('USD')}>Change in $</button><button type="button" aria-pressed={changeCurrency === 'LBP'} onClick={() => setChangeCurrency('LBP')}>Change in LBP</button></div> : null}
            </> : (<>
              {due < 0 ? <div className={s.methods} role="group" aria-label="Give back by">{REFUND_METHODS.filter(m => (m !== 'CASH_LBP' || rate) && m !== 'GIFT_CARD' && (m !== 'STORE_CREDIT' || exchange?.hasAccount)).map(m => { const Icon = METHOD_ICON[m]; return <button key={m} type="button" className={s.method} aria-pressed={backMethod === m} onClick={() => setBackMethod(m)}><Icon size={22} aria-hidden="true"/>{MONEY_LABEL[m]}</button> })}</div> : null}
              <dl className={s.payTotals}>
                <div><dt>New items</dt><dd>{money(total)}</dd></div>
                <div><dt>Exchange credit</dt><dd>−{money(credit)}</dd></div>
                <div className={s.changeDue}><dt>Give back</dt><dd>{due < 0 && backMethod === 'CASH_LBP' && rate ? lbpText(centsToLbp(-due, rate, lbpStep)) : money(Math.max(0, -due))}</dd></div>
              </dl>
            </>)}
            <p className={s.payError} role="alert">{payError || payProblem}</p>
            {unsure ? <button type="button" className={s.secondary} onClick={checkUnsure}>Check whether it went through</button> : null}
            <button type="button" className={s.charge} onClick={() => { completeSale() }} disabled={submitting || !!payProblem || unsure}>{submitting ? 'Recording…' : exchange ? 'Complete the exchange' : 'Complete sale'}</button>
          </div>
        </div>
      ) : null}

      {confirm ? (
        <div className={s.backdrop} role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setConfirm(null) }}>
          <div ref={confirmRef} className={s.dialog} role="alertdialog" aria-modal="true" aria-labelledby="pos-confirm-title" aria-describedby="pos-confirm-body" tabIndex={-1}>
            <h2 id="pos-confirm-title">{confirm.title}</h2>
            <p id="pos-confirm-body" className={s.doneDetail}>{confirm.body}</p>
            <div className={s.confirmRow}>
              <button type="button" className={s.secondary} onClick={() => setConfirm(null)}>Keep the sale</button>
              <button type="button" className={s.danger} onClick={() => { const run = confirm.onConfirm; setConfirm(null); run() }}>{confirm.confirm}</button>
            </div>
          </div>
        </div>
      ) : null}

      {panel === 'customer' ? (
        <Modal title="Customer" onClose={closePanel}>
          <div id="pos-customer" className={s.customer}>
                {account ? (
                  <div className={s.credit}><span>Account: {account.name}{account.phone ? ` · ${account.phone}` : account.email ? ` · ${account.email}` : ''}{account.storeCredit ? ` · store credit ${money(account.storeCredit)}` : ''}{account.coins ? ` · ${account.coins.toLocaleString('en-US')} coins` : ''}{priceList ? ` · prices: ${priceList}` : ''}{account.account?.enabled ? ` · pays later: owes ${money(account.account.balance)} of ${money(account.account.limit)}` : account.account?.balance ? ` · owes ${money(account.account.balance)}` : ''}</span><button type="button" className={s.remove} onClick={() => setAccount(null)} aria-label="Remove the customer account from this sale"><X size={16}/></button></div>
                ) : (
                  <form className={s.inlineForm} onSubmit={e => { e.preventDefault(); findAccount() }}>
                    <label className={s.srOnly} htmlFor="pos-account">Find a customer account by whole phone or email</label>
                    <input id="pos-account" value={accountQuery} onChange={e => setAccountQuery(e.target.value)} placeholder="Find account: phone or email" autoComplete="off"/>
                    <button type="submit" className={s.secondary} disabled={accountQuery.trim().length < 3}>Find</button>
                  </form>
                )}
                {accountError ? <p className={s.fieldError} role="alert">{accountError}</p> : null}
                {accountFound && !account ? <div className={s.options}>{accountFound.map(a => <button key={a.id} type="button" className={s.option} onClick={() => { setAccount(a); setAccountFound(null); setAccountQuery('') }}><span>{a.name}</span><span><small className={s.stock}>{[a.phone, a.email].filter(Boolean).join(' · ')}{a.storeCredit ? ` · credit ${money(a.storeCredit)}` : ''}</small></span></button>)}</div> : null}
                <label>Name<input value={customer.name} onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))} autoComplete="off"/></label>
                <label>Phone<input type="tel" value={customer.phone} onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))} autoComplete="off"/></label>
                <label>Email<input type="email" value={customer.email} onChange={e => setCustomer(c => ({ ...c, email: e.target.value }))} autoComplete="off"/></label>
          </div>
          <button type="button" className={s.charge} onClick={closePanel}>Done</button>
        </Modal>
      ) : null}
      {panel === 'discount' ? (
        <Modal title="Discount" onClose={closePanel}>
          <div className={s.extras}>
            {canDiscount && !coupon ? (
              <div className={s.discount}>
                <label htmlFor="pos-discount">Discount{discountLimit !== null ? <span className={s.limit}> · up to {discountLimit}%</span> : null}</label>
                <div className={s.discountRow}>
                  <input id="pos-discount" inputMode="decimal" value={discount.value} onChange={e => setDiscount(d => ({ ...d, value: e.target.value.replace(/[^0-9.]/g, '') }))} placeholder="0"/>
                  <div className={s.segment} role="group" aria-label="Discount type">
                    <button type="button" aria-pressed={discount.type === 'amount'} onClick={() => setDiscount(d => ({ ...d, type: 'amount' }))}>{currency}</button>
                    <button type="button" aria-pressed={discount.type === 'percent'} onClick={() => setDiscount(d => ({ ...d, type: 'percent' }))}>%</button>
                  </div>
                </div>
                {overLimit ? <p className={discountApproval || canApprove ? s.hint : s.fieldError} role="alert">{discountApproval ? 'Discount above the limit, approved by a manager.' : canApprove ? `Above the ${discountLimit}% limit: you may approve it yourself.` : `More than ${discountLimit}%: a manager approves it with their PIN when you charge.`}</p> : null}
              </div>
            ) : null}
            {coupon ? (
              <p className={s.couponOn} role="status"><BadgePercent size={16} aria-hidden="true"/> Code <strong>{coupon.code}</strong>: −{money(discountValue)} <button type="button" className={s.textButton} onClick={() => setCoupon(null)}>Remove</button></p>
            ) : lines.length ? (
              <form className={s.couponRow} onSubmit={applyCoupon}>
                <label htmlFor="pos-coupon" className={s.srOnly}>Discount code</label>
                <input id="pos-coupon" value={couponInput} onChange={e => { setCouponInput(e.target.value.toUpperCase()); setCouponError('') }} placeholder="Discount code" autoComplete="off" aria-describedby={couponError ? 'pos-coupon-error' : undefined}/>
                <button type="submit" className={s.secondary} disabled={couponBusy || !couponInput.trim()}>{couponBusy ? 'Checking…' : 'Apply'}</button>
                {couponError ? <p id="pos-coupon-error" className={s.fieldError} role="alert">{couponError}</p> : null}
              </form>
            ) : null}
            {!canDiscount && !lines.length ? <p className={s.hint}>Add items first, then a discount code.</p> : null}
          </div>
          <button type="button" className={s.charge} onClick={closePanel}>Done</button>
        </Modal>
      ) : null}
      {panel === 'comment' ? (
        <Modal title="Comment on this sale" onClose={closePanel}>
          <div className={s.customer}>
                <label>Comment<input value={note} onChange={e => setNote(e.target.value)} autoComplete="off"/></label>
          </div>
          <p className={s.hint}>Kept with the sale, for staff only.</p>
          <button type="button" className={s.charge} onClick={closePanel}>Done</button>
        </Modal>
      ) : null}
      {panel === 'more' && session?.shift ? (
        <Modal title={`More actions · ${session.shift.register.name} · since ${new Date(session.shift.openedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`} onClose={closePanel}>
          <div className={s.options}>
            <button type="button" className={s.option} onClick={() => { setPanel(''); setMyShiftOpen(true) }}><span>My sales: this shift and today</span><kbd>Ctrl+I</kbd></button>
            <button type="button" className={s.option} onClick={() => { setPanel(''); setLookupNumber(''); setLookupOpen(true) }}><span>Find a receipt</span><kbd>Ctrl+O</kbd></button>
            <button type="button" className={s.option} onClick={() => { setPanel(''); setAccountPayOpen(true) }}><span>Take an account payment</span><kbd>F8</kbd></button>
            <button type="button" className={s.option} onClick={() => { setPanel(''); setRegisterError(''); setMovementOpen(true) }}><span>Cash in or out</span></button>
            <button type="button" className={s.option} onClick={() => { setPanel(''); suspend(true) }}><span>Step away (lock the register)</span></button>
            {lines.length ? <button type="button" className={s.option} onClick={() => { setPanel(''); askClear() }}><span>Clear this sale</span></button> : null}
            <button type="button" className={s.option} onClick={() => { setPanel(''); askClose() }}><span>End shift: count the drawer and close</span></button>
          </div>
        </Modal>
      ) : null}
      {panel === 'price' ? (
        <Modal title="Price check" onClose={closePanel}>
          <form className={s.form} onSubmit={priceCheck}>
            <label className={s.field}>Scan, or type a barcode, SKU or name<input autoComplete="off" value={checkQuery} onChange={e => setCheckQuery(e.target.value)}/></label>
            <button type="submit" className={s.secondary} disabled={!checkQuery.trim() || checkResult.busy}>{checkResult.busy ? 'Checking…' : 'Check'}</button>
            <p className={s.payError} role="alert">{checkResult.error}</p>
            {checkResult.products ? (checkResult.products.length ? <ul className={s.moveList} aria-label="Prices">{checkResult.products.flatMap(p => p.variants.length ? p.variants.map(v => ({ id: v.id, name: `${p.name} — ${v.name}`, price: v.price, stock: v.stock })) : [{ id: p.id, name: p.name, price: p.price, stock: p.stock }]).map(r => <li key={r.id}><span>{r.name}<br/><small className={s.stock}>{r.stock === null ? 'stock not counted' : r.stock <= 0 ? 'out of stock' : `${r.stock} on the shelf`}</small></span><strong>{money(r.price)}</strong></li>)}</ul> : <p className={s.hint} role="status">Nothing matches.</p>) : null}
            <p className={s.hint}>Nothing is added to the sale.</p>
          </form>
        </Modal>
      ) : null}
      {lookupOpen ? (
        <Modal title="Find a receipt" onClose={() => setLookupOpen(false)}>
          <form className={s.form} onSubmit={e => { e.preventDefault(); const n = lookupNumber.trim().replace(/^#/, ''); if (n) { setLookupOpen(false); setReceiptFor({ number: n, email: '', phone: '' }) } }}>
            <label className={s.field}>Receipt number<input inputMode="numeric" autoComplete="off" value={lookupNumber} onChange={e => setLookupNumber(e.target.value)} placeholder="e.g. 1042"/></label>
            <button type="submit" className={s.charge} disabled={!lookupNumber.trim()}>Show the receipt</button>
          </form>
        </Modal>
      ) : null}
      {accountPayOpen ? <AccountPayment terminalId={terminalId} rate={rate} cashierName={cashierName} storeName={storeName} onClose={() => { setAccountPayOpen(false); focusSearch() }}/> : null}
      {myShiftOpen ? <MyShift onClose={() => { setMyShiftOpen(false); focusSearch() }} onReceipt={n => setReceiptFor({ number: n, email: '', phone: '' })} onShiftReport={openShiftReport}/> : null}
      {receiptFor ? <ReceiptDialog number={receiptFor.number} email={receiptFor.email} phone={receiptFor.phone} onClose={() => { setReceiptFor(null); if (!myShiftOpen) focusSearch() }}/> : null}
      {movementOpen ? <MovementDialog onSubmit={recordMovement} onClose={() => setMovementOpen(false)} busy={registerBusy} error={registerError} canApprove={canApprove}/> : null}
      {closeOpen ? <CloseDialog onSubmit={closeRegister} onClose={() => setCloseOpen(false)} busy={registerBusy} error={registerError}/> : null}
      {report ? <ShiftReport report={report} onDone={() => { setReport(null); loadSession(terminalId) }}/> : null}
      {priceFor ? (() => {
        const cents = toCents(priceDraft), why = priceReason === 'Other' ? priceOther.trim() : priceReason
        const bad = priceDraft.trim() === '' ? '' : cents >= priceFor.price ? `Lower than ${money(priceFor.price)}.` : ''
        return (
          <Modal title={`Change the price of ${priceFor.name}`} onClose={() => setPriceFor(null)}>
            <form className={s.form} onSubmit={e => { e.preventDefault(); if (!bad && priceDraft.trim() && why.length >= 3) setPriceOverride(priceFor, { price: cents, reason: why }) }}>
              <p className={s.hint}>Its price is {money(priceFor.price)}. {canApprove ? 'You may approve this yourself.' : 'A manager approves the new price with their PIN when you charge.'}</p>
              <label className={s.field}>New price, each ($)<input inputMode="decimal" value={priceDraft} onChange={e => setPriceDraft(e.target.value.replace(/[^0-9.]/g, ''))} autoFocus/></label>
              {bad ? <p className={s.fieldError} role="alert">{bad}</p> : null}
              <label className={s.field}>Why<select value={priceReason} onChange={e => setPriceReason(e.target.value)}>{OVERRIDE_REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
              {priceReason === 'Other' ? <label className={s.field}>Write the reason<input value={priceOther} maxLength={200} onChange={e => setPriceOther(e.target.value)}/></label> : null}
              <div className={s.confirmRow}>
                {priceFor.override ? <button type="button" className={s.secondary} onClick={() => setPriceOverride(priceFor, null)}>Back to {money(priceFor.price)}</button> : null}
                <button type="submit" className={s.primarySmall} disabled={!!bad || !priceDraft.trim() || why.length < 3}>Use this price</button>
              </div>
            </form>
          </Modal>
        )
      })() : null}
      {holdOpen ? (
        <Modal title="Hold this sale" onClose={() => setHoldOpen(false)}>
          <form className={s.form} onSubmit={e => { e.preventDefault(); holdSale(holdLabel) }}>
            <label className={s.field}>Name or note (optional)<input value={holdLabel} maxLength={60} onChange={e => setHoldLabel(e.target.value)} placeholder="e.g. lady in the blue coat" autoComplete="off"/></label>
            <p className={s.hint}>The items and discount are kept on this POS for today. Customer details are not kept.</p>
            <button type="submit" className={s.charge}>Hold the sale</button>
          </form>
        </Modal>
      ) : null}
      {heldOpen ? (
        <Modal title="Held sales" onClose={() => setHeldOpen(false)}>
          <div className={s.options}>
            {held.map(h => (
              <div key={h.id} className={s.heldRow}>
                <button type="button" className={s.option} onClick={() => recallSale(h)}><span>{h.label}</span><span><strong>{money(h.lines.reduce((sum, l) => sum + paid(l) * l.quantity, 0))}</strong><small className={s.stock}>{h.lines.reduce((n, l) => n + l.quantity, 0)} items · {new Date(h.savedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</small></span></button>
                <button type="button" className={s.remove} onClick={() => { reportVoid('HELD_DISCARDED', voidItems(h.lines)); saveHeld(held.filter(x => x.id !== h.id)) }} aria-label={`Delete held sale ${h.label}`}><Trash2 size={16}/></button>
              </div>
            ))}
            {!held.length ? <p className={s.doneDetail}>No sale is held.</p> : null}
          </div>
        </Modal>
      ) : null}
      {returnsOpen ? <ReturnDialog cashierId={cashierId} terminalId={terminalId} rate={rate} lbpStep={lbpStep} approvalCents={session?.returnApprovalCents ?? 2500} canApprove={canApprove} hasExchange={!!exchange} post={post} withApproval={withApproval} askApproval={askApproval}
        onExchange={c => { setExchange(c); setBackMethod('CASH'); setReturnsOpen(false); setNotice({ tone: 'info', text: `Exchange credit of ${money(c.value)} added. Scan the new items, then charge.` }); focusSearch() }}
        onShowReceipt={n => { setReturnsOpen(false); setReceiptFor({ number: n, email: '', phone: '' }) }}
        onClose={() => { setReturnsOpen(false); focusSearch() }} onDone={() => { setReturnsOpen(false); search(query.trim()); focusSearch() }}/> : null}
      {approval ? <ApprovalDialog reason={approval.reason} approvers={session?.approvers ?? []} error={approval.error} busy={approval.busy} onSubmit={submitApproval} onCancel={approval.cancel}/> : null}

      {pendingPrint ? (
        <Modal title="Receipt (pending)" onClose={() => { setPendingPrint(null); focusSearch() }} wide>
          <div className={s.receiptPanel}>
            <div className={s.receiptPreview}><Receipt data={pendingPrint} paper={pendingPrint.paper} copy={false} printable/></div>
            <div className={s.form}>
              <button type="button" className={s.charge} onClick={() => window.print()}><ReceiptIcon size={18} aria-hidden="true"/> Print</button>
              <p className={s.hint}>This receipt says the sale was made offline. The sale gets its number when it is sent; the customer&apos;s link and email work after that.</p>
            </div>
          </div>
        </Modal>
      ) : null}
      {refusedOpen ? (
        <Modal title="Offline sales not recorded" onClose={() => { setRefusedOpen(false); focusSearch() }} wide>
          <p className={s.hint}>These were paid in cash while the internet was down, and the server refused them. The cash is in the drawer: a manager records each one by hand (Admin › Orders › New), then removes it here.</p>
          <ul className={s.form}>
            {refused.map(f => (
              <li key={f.clientRef}>
                <strong>{new Date(f.offline.madeAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {money(f.expectedTotal)}</strong>: {f.lines.map(l => `${l.quantity} × ${l.name}`).join(', ')}. <span className={s.payError}>{f.error}</span>
                {canApprove ? <button type="button" className={s.inlineButton} onClick={() => dismissFailed(terminalId, f.clientRef)}>Recorded by hand: remove</button> : null}
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}
      {done ? (
        <div className={s.backdrop}>
          <div ref={doneRef} className={`${s.dialog} ${s.doneDialog}`} role="dialog" aria-modal="true" aria-labelledby="pos-done-title" tabIndex={-1}>
            <span className={s.doneIcon} aria-hidden="true"><Check size={34}/></span>
            <h2 id="pos-done-title">{done.offline ? 'Sale kept on this till' : <>{done.credit ? 'Exchange' : 'Sale'} #{done.orderNumber} complete</>}</h2>
            {done.offline ? <p className={s.doneDetail}>No internet: the sale is sent by itself when the connection is back, and gets its number then. Keep the cash in the drawer.</p> : null}
            {done.back ? <p className={s.doneChange}>Give back: <strong>{done.back.method === 'CASH_LBP' ? lbpText(done.back.lbp) : money(done.back.amount)}</strong>{done.back.method === 'CARD' ? ' on the card machine' : done.back.method === 'BANK_TRANSFER' ? ' by bank transfer' : ''}</p> : null}
            {done.coupon ? <p className={s.doneDetail}>Discount code {done.coupon} used.</p> : null}
            {done.coinsEarned ? <p className={s.doneDetail}>The customer earned <strong>{done.coinsEarned.toLocaleString('en-US')} coins</strong> ({money(done.coinsEarned)} to spend).</p> : null}
            {done.giftCards.map(g => <p key={g.code} className={s.doneChange}>Gift card for the customer: <strong>{g.code}</strong> ({money(g.balance)}). It is also on the receipt.</p>)}
            {done.change > 0 ? <p className={s.doneChange}>Change to give: <strong>{done.changeCurrency === 'LBP' ? lbpText(done.changeLbp) : money(done.change)}</strong></p> : null}
            <p className={s.doneDetail}>{money(done.total)} · {done.tenders.map(t => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${lbpText(t.lbp)}` : `${MONEY_LABEL[t.method] ?? t.method} ${money(t.amount)}`).join(' + ')}</p>
            <div className={s.confirmRow}>
              {done.offline ? <button type="button" className={s.secondary} onClick={() => { const r = pendingReceipt(done.offline!, catalog, currency); if (r) { setDone(null); setPendingPrint(r) } else setNotice({ tone: 'error', text: 'This till has no receipt template yet: no receipt can be printed offline.' }) }}><ReceiptIcon size={16} aria-hidden="true"/> Print the receipt (marked pending)</button> : null}
              {done.offline ? null : <button type="button" className={s.secondary} onClick={() => { const d = done; setDone(null); setReceiptFor({ number: d.orderNumber, email: d.email, phone: d.phone }) }}><ReceiptIcon size={16} aria-hidden="true"/> Receipt: print, email or WhatsApp</button>}
            </div>
            <button ref={newSaleRef} type="button" className={s.charge} onClick={finishDone}>New sale</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

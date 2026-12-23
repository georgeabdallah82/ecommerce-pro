import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Phase 10 (docs/pos-final-report-2026-12.md): a long, mixed, seeded run of POS work on a real PostgreSQL — sales paid
// in cash, card, gift card and store credit, returns (sellable and damaged, refunded every way), exchanges, cash in and
// out, refused attempts — and after every single step the books must still agree with an independent count kept by
// this test: stock on the shelf, what the drawer should hold, store credit, the gift card, and every sale's refunds.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `INV-${Date.now()}`
const T = 'inv-test-terminal-1'
const STEPS = 120
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), bal: typeof import('@/lib/pos-balances'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth'), shared: typeof import('@/lib/pos-returns-shared')
let productId = '', productB = '', registerId = '', shiftId = '', cashier: any, manager: any, customer: any, cardId = '', cardCode = ''

// A seeded generator: the same run every time, so a failure can be replayed.
let seed = 20261214
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]

// What this test expects, kept on its own: never read back from the code under test.
const expect = { stockA: 400, stockB: 400, usd: 50_000, credit: 20_000, card: 20_000 }
const PRICE = { A: 2000, B: 3500 }
const MANAGER = () => ({ managerId: manager.id, pin: '482916' })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); bal = await import('@/lib/pos-balances'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth'); shared = await import('@/lib/pos-returns-shared')
  productId = (await db.product.create({ data: { name: `${stamp} cup`, slug: stamp.toLowerCase(), sku: stamp, basePrice: PRICE.A, costPrice: 700, status: 'ACTIVE', inventory: { create: { quantity: expect.stockA } } } })).id
  productB = (await db.product.create({ data: { name: `${stamp} bowl`, slug: `${stamp.toLowerCase()}-b`, sku: `${stamp}-B`, basePrice: PRICE.B, costPrice: 1500, status: 'ACTIVE', inventory: { create: { quantity: expect.stockB } } } })).id
  const make = async (tag: string, role: string, phone: string | null = null) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} test`, role, phone, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  cashier = await make('cashier', 'SUPPORT'); manager = await make('manager', 'MANAGER'); customer = await make('customer', 'CUSTOMER')
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  await db.walletTransaction.create({ data: { userId: customer.id, amount: expect.credit, currency: 'USD', type: 'REFUND', reason: 'test credit', referenceId: `${stamp}-seed` } })
  cardCode = `${String(Date.now()).slice(-10)}0000000000`.slice(0, 20).match(/.{5}/g)!.join('-')
  cardId = (await db.giftCard.create({ data: { code: cardCode, last4: cardCode.slice(-4), initialAmount: expect.card, balance: expect.card, currency: 'USD' } })).id
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  shiftId = (await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: expect.usd, openingLbp: 0 })).id
})
after(async () => {
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: { in: [productId, productB] } } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shiftId } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.posManagerPin.deleteMany({ where: { userId: manager?.id } })
  await db.giftCard.deleteMany({ where: { id: cardId } })
  await db.walletTransaction.deleteMany({ where: { userId: customer?.id } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: [productId, productB] } } })
  await db.product.deleteMany({ where: { id: { in: [productId, productB] } } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, manager?.id, customer?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

type Sale = { number: string; id: string; lines: { itemId: string; product: 'A' | 'B'; quantity: number; lineNet: number; back: number }[]; total: number; refunded: number; paid: Record<string, number>; customer: boolean }
const sales: Sale[] = []
let n = 0
const ref = () => `${stamp}-${++n}`
const log: string[] = []

async function checkBooks(step: string) {
  const stock = async (id: string) => (await db.inventoryItem.findFirst({ where: { productId: id } })).quantity
  assert.equal(await stock(productId), expect.stockA, `${step}: stock A`)
  assert.equal(await stock(productB), expect.stockB, `${step}: stock B`)
  const summary = await shifts.summarize(db, await db.posShift.findUnique({ where: { id: shiftId } }))
  assert.equal(summary.expectedUsd, expect.usd, `${step}: drawer dollars`)
  assert.ok(summary.expectedUsd >= 0, `${step}: drawer never below zero`)
  assert.equal(await bal.storeCredit(db, customer.id, 'USD'), expect.credit, `${step}: store credit`)
  assert.equal((await db.giftCard.findUnique({ where: { id: cardId } })).balance, expect.card, `${step}: gift card`)
  for (const s of sales) {
    const tx = await db.paymentTransaction.aggregate({ where: { orderId: s.id, status: 'refunded' }, _sum: { amount: true } })
    assert.equal(Number(tx._sum.amount ?? 0), s.refunded, `${step}: refunds on #${s.number}`)
    assert.ok(s.refunded <= s.total, `${step}: #${s.number} never refunded more than paid`)
    for (const l of s.lines) assert.ok(l.back <= l.quantity, `${step}: #${s.number} never more back than bought`)
  }
}

async function doSale() {
  const lines = (rand() < 0.4 ? ['A', 'B'] : [pick(['A', 'B'])]).map(p => ({ product: p as 'A' | 'B', quantity: 1 + Math.floor(rand() * 3) }))
  const subtotal = lines.reduce((s, l) => s + PRICE[l.product] * l.quantity, 0)
  const discount = rand() < 0.25 ? Math.min(subtotal - 100, 100 * (1 + Math.floor(rand() * 5))) : 0
  const total = subtotal - discount
  const way = pick(['cash', 'cash', 'card', 'split', 'gift', 'credit'])
  const withCustomer = way === 'credit' || rand() < 0.3
  let tenders: any[]
  if (way === 'cash') { const given = Math.ceil(total / 1000) * 1000 + (rand() < 0.5 ? 1000 : 0); tenders = [{ method: 'CASH', amount: given }] }
  else if (way === 'card') tenders = [{ method: 'CARD', amount: total }]
  else if (way === 'split') { const c = Math.floor(total / 2); tenders = [{ method: 'CARD', amount: c }, { method: 'CASH', amount: total - c }] }
  else if (way === 'gift') { const g = Math.min(total, expect.card); tenders = g > 0 ? [{ method: 'GIFT_CARD', amount: g }, ...(total - g > 0 ? [{ method: 'CASH', amount: total - g }] : [])] : [{ method: 'CASH', amount: total }] }
  else { const c = Math.min(total, expect.credit); tenders = c > 0 ? [{ method: 'STORE_CREDIT', amount: c }, ...(total - c > 0 ? [{ method: 'CARD', amount: total - c }] : [])] : [{ method: 'CARD', amount: total }] }
  const input: any = { clientRef: ref(), terminalId: T, expectedTotal: total, lines: lines.map(l => ({ productId: l.product === 'A' ? productId : productB, quantity: l.quantity })), tenders, discount: discount ? { type: 'amount', value: discount } : null }
  if (tenders.some(t => t.method === 'GIFT_CARD')) input.giftCard = { code: cardCode }
  if (withCustomer) input.customer = { accountId: customer.id }
  const { order } = await pos.createPosSale(cashier, input, { canDiscount: true, discountLimit: null })
  // Recompute what changed, independently.
  for (const l of lines) l.product === 'A' ? (expect.stockA -= l.quantity) : (expect.stockB -= l.quantity)
  const paid: Record<string, number> = {}
  const cashIn = tenders.filter(t => t.method === 'CASH').reduce((s, t) => s + t.amount, 0)
  const exact = tenders.filter(t => t.method !== 'CASH').reduce((s, t) => s + t.amount, 0)
  expect.usd += cashIn - Math.max(0, cashIn - (total - exact))
  for (const t of tenders) paid[t.method] = (paid[t.method] ?? 0) + (t.method === 'CASH' ? Math.min(t.amount, total - exact) : t.amount)
  expect.card -= paid.GIFT_CARD ?? 0; expect.credit -= paid.STORE_CREDIT ?? 0
  const items = await db.orderItem.findMany({ where: { orderId: order.id }, orderBy: { id: 'asc' } })
  const net = shared.lineNetValues(items, order.subtotal, order.discountTotal)
  sales.push({ number: order.orderNumber, id: order.id, total, refunded: 0, paid, customer: withCustomer, lines: items.map((i: any) => ({ itemId: i.id, product: i.productId === productId ? 'A' : 'B', quantity: i.quantity, lineNet: net.get(i.id)!, back: 0 })) })
  log.push(`sale #${order.orderNumber} ${total} ${way}`)
}

async function doReturn() {
  const open = sales.filter(s => s.lines.some(l => l.back < l.quantity))
  if (!open.length) return doSale()
  const s = pick(open)
  const line = pick(s.lines.filter(l => l.back < l.quantity))
  const count = 1 + Math.floor(rand() * (line.quantity - line.back))
  const value = Math.min(shared.unitsRefund(line.lineNet, line.quantity, line.back, count), s.total - s.refunded)
  const damaged = rand() < 0.3
  // Refund the way the sale allows; the drawer must hold the cash.
  const options = ['CASH', ...(s.paid.CARD ? ['CARD'] : []), ...(s.customer ? ['STORE_CREDIT'] : []), ...(s.paid.GIFT_CARD ? ['GIFT_CARD'] : [])]
  let method = pick(options)
  const paidThatWay = (m: string) => (s.paid[m] ?? 0) - ((s as any)[`back_${m}`] ?? 0)
  if ((method === 'CARD' || method === 'GIFT_CARD') && value > paidThatWay(method)) method = 'CASH'
  if (method === 'CASH' && value > expect.usd) method = s.customer ? 'STORE_CREDIT' : 'CASH'
  const body: any = { clientRef: ref(), terminalId: T, orderNumber: s.number, items: [{ orderItemId: line.itemId, quantity: count, condition: damaged ? 'DAMAGED' : 'SELLABLE' }], reason: 'Changed mind', expectedValue: value, refundMethod: method }
  if (value >= 2500) body.approval = MANAGER()
  try {
    await returns.createPosReturn(cashier, body, T)
  } catch (e: any) {
    // Refused (the drawer is short): nothing may have changed.
    log.push(`return refused #${s.number}: ${e.message}`)
    assert.match(e.message, /drawer should only hold/)
    return
  }
  line.back += count; s.refunded += value
  ;(s as any)[`back_${method}`] = ((s as any)[`back_${method}`] ?? 0) + value
  if (!damaged) line.product === 'A' ? (expect.stockA += count) : (expect.stockB += count)
  if (method === 'CASH') expect.usd -= value
  if (method === 'STORE_CREDIT') expect.credit += value
  if (method === 'GIFT_CARD') expect.card += value
  log.push(`return #${s.number} ${count}x ${value} ${method}${damaged ? ' damaged' : ''}`)
}

async function doMovement() {
  const out = rand() < 0.5
  const amount = 100 * (1 + Math.floor(rand() * 50))
  try {
    await shifts.addMovement(cashier.id, T, { type: out ? 'CASH_OUT' : 'CASH_IN', currency: 'USD', amount, reason: 'test movement' }, out ? manager.id : null)
    expect.usd += out ? -amount : amount
    log.push(`movement ${out ? '-' : '+'}${amount}`)
  } catch (e: any) { assert.match(e.message, /drawer should only hold/); log.push(`movement refused ${amount}`) }
}

async function doRefusedSale() {
  // Things that must change nothing: over-buying the shelf, a wrong total, a spent gift card.
  const kind = pick(['stock', 'total', 'gift'])
  const input: any = { clientRef: ref(), terminalId: T, expectedTotal: PRICE.A, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: PRICE.A }] }
  if (kind === 'stock') { input.lines = [{ productId, quantity: 999 }]; input.expectedTotal = PRICE.A * 999; input.tenders = [{ method: 'CARD', amount: PRICE.A * 999 }] }
  if (kind === 'total') input.expectedTotal = PRICE.A - 1
  if (kind === 'gift') { input.giftCard = { code: cardCode }; input.tenders = [{ method: 'GIFT_CARD', amount: PRICE.A }]; if (expect.card >= PRICE.A) return }
  await assert.rejects(pos.createPosSale(cashier, input, { canDiscount: true, discountLimit: null }))
  log.push(`refused sale (${kind})`)
}

describe('POS books always agree (Phase 10)', () => {
  it(`${STEPS} mixed steps: stock, drawer, store credit, gift card and refunds agree after every one`, async () => {
    await checkBooks('start')
    for (let i = 0; i < STEPS; i++) {
      const r = rand()
      if (r < 0.45) await doSale()
      else if (r < 0.75) await doReturn()
      else if (r < 0.9) await doMovement()
      else await doRefusedSale()
      try { await checkBooks(`step ${i + 1} (${log[log.length - 1]})`) } catch (e) { console.error(log.slice(-8).join('\n')); throw e }
    }
    const kinds = (k: string) => log.filter(l => l.startsWith(k)).length
    if (process.env.INV_DEBUG) console.log(`steps: ${log.length}; sales ${kinds('sale')}, returns ${kinds('return #')}, refused returns ${kinds('return refused')}, movements ${kinds('movement ')}, refused movements ${kinds('movement refused')}, refused sales ${kinds('refused sale')}; methods: ${['cash', 'card', 'split', 'gift', 'credit'].map(m => `${m} ${log.filter(l => l.startsWith('sale') && l.endsWith(' ' + m)).length}`).join(', ')}; refunds: ${['CASH', 'CARD', 'STORE_CREDIT', 'GIFT_CARD'].map(m => `${m} ${log.filter(l => l.startsWith('return #') && l.includes(' ' + m)).length}`).join(', ')}, damaged ${log.filter(l => l.includes('damaged')).length}`)
    assert.ok(kinds('sale') > 30 && kinds('return #') > 20, 'the run did real work')
  })
  it('the same sale sent again changes nothing; a closed register agrees with the count to the cent', async () => {
    const s = sales[0]
    const again = await db.order.findFirst({ where: { orderNumber: s.number } })
    const replay = await pos.createPosSale(cashier, { clientRef: again.clientRef, terminalId: T, expectedTotal: 1, lines: [], tenders: [] } as any, { canDiscount: true, discountLimit: null })
    assert.equal(replay.replay, true)
    await checkBooks('after replay')
    const closed = await shifts.closeShift(cashier.id, T, { countedUsd: expect.usd, countedLbp: 0 }, async () => null)
    assert.equal(closed.expectedUsd, expect.usd)
    assert.equal(closed.countedUsd - closed.expectedUsd, 0)
    const report = await shifts.shiftReport(shiftId)
    assert.equal(report!.difference!.cents, 0)
    assert.equal(report!.sales.count, sales.length)
    assert.equal(report!.sales.refunds, sales.reduce((s, x) => s + x.refunded, 0))
  })
})

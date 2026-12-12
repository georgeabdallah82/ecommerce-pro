import { lineNetValues } from '@/lib/pos-returns-shared'

// Reports › Till (docs/pos-reports-2026-12.md): the shop's sales over a date range, worked out from the sales and
// returns as recorded. No database here, so the arithmetic is tested on its own (lib/pos-report.ts loads the rows).
// Money in cents. Sales are counted on the day they were made and refunds on the day they were given, as the shift
// report does, so net sales for a day is what really came in that day.

export type TillOrder = {
  id: string; createdAt: Date; grandTotal: number; subtotal: number; discountTotal: number
  cashierId: string | null; posShiftId: string | null; tendersJson: string | null
  items: { id: string; productId: string; name: string; quantity: number; totalPrice: number; unitCost: number | null }[]
}
export type TillReturn = {
  createdAt: Date; refundAmount: number; refundJson: string | null; cashierId: string | null; posShiftId: string | null
  items: { orderItemId: string; productId: string; quantity: number; condition: string | null }[]
}
export type OnlineOrder = { grandTotal: number; refunded: number }
export type ReportContext = {
  // A product's cost today, for sales recorded before costs were kept with each sale.
  currentCost: Map<string, number | null>
  // The cost kept on each sold item (for returned items), by order item id.
  soldItemCost: Map<string, number | null>
  soldItemProduct: Map<string, string>
  // The unit price of each sold item, to share a return's refund among its items.
  soldItemPrice: Map<string, number>
  people: Map<string, string>; registers: Map<string, string>
  timezone: string
}

const parse = (raw: string | null) => { try { return raw ? JSON.parse(raw) : null } catch { return null } }
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v)

type Row = { sales: number; gross: number; discounts: number; refunds: number; refundCount: number }
const emptyRow = (): Row => ({ sales: 0, gross: 0, discounts: 0, refunds: 0, refundCount: 0 })

export function computeTillReport(orders: TillOrder[], returns: TillReturn[], online: OnlineOrder[], ctx: ReportContext) {
  const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const hourOf = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: ctx.timezone, hour: '2-digit', hourCycle: 'h23' }).format(d))
  const byCashier = new Map<string, Row>(), byRegister = new Map<string, Row>(), byDay = new Map<string, Row>()
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, sales: 0, gross: 0 }))
  const methods = new Map<string, number>(), refundMethods = new Map<string, number>()
  const products = new Map<string, { productId: string; name: string; units: number; sales: number; cost: number; costKnown: boolean; returned: number; refunded: number }>()
  const row = (m: Map<string, Row>, k: string) => { let r = m.get(k); if (!r) { r = emptyRow(); m.set(k, r) } return r }
  let gross = 0, discounts = 0, items = 0, cost = 0, missingUnits = 0, lbpTaken = 0
  for (const o of orders) {
    gross += o.grandTotal; discounts += o.discountTotal
    for (const r of [row(byCashier, o.cashierId ?? ''), row(byRegister, o.posShiftId ? ctx.registers.get(o.posShiftId) ?? 'Register' : 'No register'), row(byDay, dayOf(o.createdAt))]) { r.sales++; r.gross += o.grandTotal; r.discounts += o.discountTotal }
    const h = hours[hourOf(o.createdAt)]; h.sales++; h.gross += o.grandTotal
    const t = parse(o.tendersJson)
    for (const tender of t?.tenders ?? []) add(methods, tender.method, tender.amount)
    lbpTaken += t?.drawer?.lbpIn ?? 0
    const net = lineNetValues(o.items, o.subtotal, o.discountTotal)
    for (const i of o.items) {
      items += i.quantity
      const unit = i.unitCost ?? ctx.currentCost.get(i.productId) ?? null
      const p = products.get(i.productId) ?? { productId: i.productId, name: i.name.split(' — ')[0], units: 0, sales: 0, cost: 0, costKnown: true, returned: 0, refunded: 0 }
      p.units += i.quantity; p.sales += net.get(i.id) ?? i.totalPrice
      if (unit === null) { p.costKnown = false; missingUnits += i.quantity } else { p.cost += unit * i.quantity; cost += unit * i.quantity }
      products.set(i.productId, p)
    }
  }
  let refunds = 0, returnedCost = 0
  for (const r of returns) {
    refunds += r.refundAmount
    for (const x of [row(byCashier, r.cashierId ?? ''), row(byRegister, r.posShiftId ? ctx.registers.get(r.posShiftId) ?? 'Register' : 'No register'), row(byDay, dayOf(r.createdAt))]) { x.refunds += r.refundAmount; x.refundCount++ }
    for (const part of parse(r.refundJson)?.parts ?? []) add(refundMethods, part.method, part.amount)
    // The refund shared among the return's items by what they sold for; the last item takes the rounding.
    const weights = r.items.map(i => (ctx.soldItemPrice.get(i.orderItemId) ?? 0) * i.quantity)
    const total = weights.reduce((a, b) => a + b, 0)
    let left = r.refundAmount
    r.items.forEach((i, k) => {
      const share = k === r.items.length - 1 ? left : total > 0 ? Math.round(r.refundAmount * weights[k] / total) : 0
      left -= share
      const p = products.get(ctx.soldItemProduct.get(i.orderItemId) ?? i.productId)
      if (p) p.refunded += share
    })
    for (const i of r.items) {
      const productId = ctx.soldItemProduct.get(i.orderItemId) ?? i.productId
      const p = products.get(productId)
      if (p) p.returned += i.quantity
      // A sellable item back on the shelf is no longer a cost of this period's sales; a damaged one stays a loss.
      if (i.condition !== 'DAMAGED') {
        const unit = ctx.soldItemCost.get(i.orderItemId) ?? ctx.currentCost.get(productId) ?? null
        if (unit !== null) { returnedCost += unit * i.quantity; if (p) p.cost -= unit * i.quantity }
      }
    }
  }
  const net = gross - refunds
  const goods = cost - returnedCost
  const onlineNet = online.reduce((s, o) => s + Math.max(0, o.grandTotal - o.refunded), 0)
  const people = (id: string) => (id ? ctx.people.get(id) ?? 'Former staff' : 'Unknown')
  const finish = (r: Row) => ({ ...r, net: r.gross - r.refunds, average: r.sales ? Math.round(r.gross / r.sales) : 0 })
  return {
    summary: {
      sales: orders.length, gross, discounts, items, refunds, refundCount: returns.length, net,
      average: orders.length ? Math.round(gross / orders.length) : 0,
      cost: goods, profit: net - goods, margin: net > 0 ? Math.round(((net - goods) / net) * 1000) / 10 : null,
      // Units sold with no cost entered: the profit is then too high by their cost.
      costMissingUnits: missingUnits, lbpTaken,
    },
    channels: {
      till: { orders: orders.length, net, average: orders.length ? Math.round(net / orders.length) : 0 },
      online: { orders: online.length, net: onlineNet, average: online.length ? Math.round(onlineNet / online.length) : 0 },
      tillShare: net + onlineNet > 0 ? Math.round((net / (net + onlineNet)) * 1000) / 10 : null,
    },
    methods: [...methods.entries()].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
    refundMethods: [...refundMethods.entries()].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
    cashiers: [...byCashier.entries()].map(([id, r]) => ({ name: people(id), ...finish(r) })).sort((a, b) => b.net - a.net),
    registers: [...byRegister.entries()].map(([name, r]) => ({ name, ...finish(r) })).sort((a, b) => b.net - a.net),
    days: [...byDay.entries()].map(([day, r]) => ({ day, ...finish(r) })).sort((a, b) => a.day.localeCompare(b.day)),
    hours: hours.filter(h => h.sales > 0),
    products: [...products.values()].map(p => ({ productId: p.productId, name: p.name, units: p.units, returned: p.returned, sales: p.sales, refunded: p.refunded, net: p.sales - p.refunded, cost: p.costKnown ? p.cost : null, profit: p.costKnown ? p.sales - p.refunded - p.cost : null })).sort((a, b) => b.net - a.net),
  }
}
export type TillReport = ReturnType<typeof computeTillReport>

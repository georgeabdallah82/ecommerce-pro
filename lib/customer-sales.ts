// Reports > Customers: who buys, how much and how often, over the chosen dates (docs/sales-by-customer-2026-12.md).
// Pure: the route (app/api/admin/reports/customers) reads the rows; this adds them up, so it can be tested without a database.
//
// A sale is an order that was not cancelled, after refunds (as Reports > Overview counts it), and a customer invoice that
// was not voided, less credit notes. Both include tax. Only the store's currency is added up; others are counted apart.

export type CsOrder = { userId: string | null; email: string; status: string; currency: string; grandTotal: number; refunded: number; createdAt: Date }
export type CsInvoice = { userId: string; currency: string; total: number; issuedOn: Date; voidedAt: Date | null }
export type CsCredit = { userId: string; currency: string; total: number; issuedOn: Date }
export type CsPerson = { name: string | null; email: string; phone: string | null }

export type CustomerSalesRow = {
  key: string
  userId: string | null
  name: string
  email: string
  kind: 'account' | 'guest' | 'walkin'
  orders: number
  orderSales: number
  invoices: number
  invoiced: number
  total: number
  // Share of all sales in the period, in basis points (1234 = 12.34%).
  shareBps: number
  avgOrder: number
  lastOn: string
  isNew: boolean
  owes: number
}

export type CustomerSalesReport = {
  currency: string
  rows: CustomerSalesRow[]
  totals: { customers: number; total: number; orderSales: number; invoiced: number; newCustomers: number; newSales: number; returningCustomers: number; topTenBps: number; walkin: number; otherCurrency: number }
}

export const WALKIN = 'walkin'

// Who an order belongs to: the account, else the email typed at checkout, else a walk-in sale at the till.
export function customerKey(o: { userId: string | null; email: string }): string {
  if (o.userId) return `u:${o.userId}`
  const email = o.email.trim().toLowerCase()
  return email ? `e:${email}` : WALKIN
}

const day = (d: Date) => d.toISOString().slice(0, 10)

export function customerSales(p: {
  currency: string
  orders: CsOrder[]
  invoices: CsInvoice[]
  credits: CsCredit[]
  people: Map<string, CsPerson>
  // The first sale ever (any date) per customer key, to tell new customers from returning ones.
  firstEver: Map<string, Date>
  owes: Map<string, number>
  since: Date
}): CustomerSalesReport {
  const rows = new Map<string, CustomerSalesRow>()
  let otherCurrency = 0
  const row = (key: string, userId: string | null, email: string) => {
    let r = rows.get(key)
    if (!r) {
      const person = userId ? p.people.get(userId) : undefined
      const shownEmail = person?.email || email.trim().toLowerCase()
      r = {
        key, userId, kind: key === WALKIN ? 'walkin' : userId ? 'account' : 'guest',
        name: key === WALKIN ? 'Walk-in sales (no customer)' : person?.name?.trim() || shownEmail || 'Unknown',
        email: key === WALKIN ? '' : shownEmail,
        orders: 0, orderSales: 0, invoices: 0, invoiced: 0, total: 0, shareBps: 0, avgOrder: 0, lastOn: '', isNew: false,
        owes: userId ? Math.max(0, p.owes.get(userId) ?? 0) : 0,
      }
      rows.set(key, r)
    }
    return r
  }
  const seen = (r: CustomerSalesRow, d: Date) => { if (day(d) > r.lastOn) r.lastOn = day(d) }

  for (const o of p.orders) {
    if (o.status === 'CANCELLED') continue
    if (o.currency !== p.currency) { otherCurrency++; continue }
    const net = Math.max(0, o.grandTotal - Math.max(0, o.refunded))
    // Fully refunded: no sale left.
    if (net === 0) continue
    const r = row(customerKey(o), o.userId, o.email)
    r.orders++; r.orderSales += net; seen(r, o.createdAt)
  }
  for (const i of p.invoices) {
    if (i.voidedAt) continue
    if (i.currency !== p.currency) { otherCurrency++; continue }
    const r = row(`u:${i.userId}`, i.userId, '')
    r.invoices++; r.invoiced += i.total; seen(r, i.issuedOn)
  }
  for (const c of p.credits) {
    if (c.currency !== p.currency) continue
    // A credit note in the period takes back from that customer's invoiced sales, even for an older invoice.
    const r = row(`u:${c.userId}`, c.userId, '')
    r.invoiced -= c.total
  }

  const list = [...rows.values()].map(r => ({ ...r, total: r.orderSales + r.invoiced })).filter(r => r.orders > 0 || r.invoices > 0 || r.invoiced !== 0)
  const total = list.reduce((n, r) => n + r.total, 0)
  for (const r of list) {
    r.avgOrder = r.orders ? Math.round(r.orderSales / r.orders) : 0
    r.shareBps = total > 0 ? Math.round(r.total * 10000 / total) : 0
    const first = p.firstEver.get(r.key)
    // A walk-in is not one customer, so never new.
    r.isNew = r.kind !== 'walkin' && !!first && first.getTime() >= p.since.getTime()
  }
  list.sort((a, b) => b.total - a.total || b.orders - a.orders || a.name.localeCompare(b.name))
  const people = list.filter(r => r.kind !== 'walkin')
  const fresh = people.filter(r => r.isNew)
  const topTen = people.slice(0, 10).reduce((n, r) => n + r.total, 0)
  return {
    currency: p.currency,
    rows: list,
    totals: {
      customers: people.length,
      total,
      orderSales: list.reduce((n, r) => n + r.orderSales, 0),
      invoiced: list.reduce((n, r) => n + r.invoiced, 0),
      newCustomers: fresh.length,
      newSales: fresh.reduce((n, r) => n + r.total, 0),
      returningCustomers: people.length - fresh.length,
      topTenBps: total > 0 ? Math.round(topTen * 10000 / total) : 0,
      walkin: list.find(r => r.kind === 'walkin')?.total ?? 0,
      otherCurrency,
    },
  }
}

export const shareText = (bps: number) => `${(bps / 100).toFixed(bps > 0 && bps < 100 ? 2 : 1)}%`

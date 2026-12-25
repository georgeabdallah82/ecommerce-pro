// The cash forecast (docs/cash-forecast-2026-12.md): money expected in and out, week by week, from what the shop's
// records already say. The arithmetic only; lib/cash-forecast-server.ts gathers the items.
// - Weeks start on Monday (UTC); the first is the current week.
// - An item already late (a customer's overdue charge, a supplier bill past due) is counted in the first week and marked
//   late: it may come (or have to go) any day.
// - Cash at the end of a week = cash now + everything in - everything out up to then.

export type FlowItem = { date: string; amount: number; label: string; kind: 'customer' | 'repeat' | 'bill' | 'repeatBill' | 'cost' | 'payroll'; late?: boolean }
export type ForecastWeek = { start: string; end: string; in: number; out: number; net: number; closing: number; items: FlowItem[] }

const DAY = 86_400_000
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)
const utc = (s: string) => Date.parse(`${s}T00:00:00Z`)

export function weekStart(today: string) {
  const t = utc(today)
  const dow = (new Date(t).getUTCDay() + 6) % 7 // Monday = 0
  return ymd(t - dow * DAY)
}

export function buildForecast(today: string, opening: number, inflows: FlowItem[], outflows: FlowItem[], weeks = 12) {
  const first = utc(weekStart(today))
  const out: ForecastWeek[] = []
  for (let i = 0; i < weeks; i++) out.push({ start: ymd(first + i * 7 * DAY), end: ymd(first + (i * 7 + 6) * DAY), in: 0, out: 0, net: 0, closing: 0, items: [] })
  const last = utc(out[out.length - 1].end)
  const place = (item: FlowItem, sign: 1 | -1) => {
    const t = Math.max(utc(item.date), first)
    if (t > last) return
    const w = out[Math.floor((t - first) / (7 * DAY))]
    if (sign > 0) w.in += item.amount; else w.out += item.amount
    w.items.push({ ...item, late: item.late || utc(item.date) < utc(today) })
  }
  for (const i of inflows) if (i.amount > 0) place(i, 1)
  for (const o of outflows) if (o.amount > 0) place(o, -1)
  let cash = opening
  for (const w of out) {
    w.net = w.in - w.out
    cash += w.net
    w.closing = cash
    w.items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount)
  }
  const lowest = out.reduce((lo, w) => (w.closing < lo.closing ? w : lo), out[0])
  return { opening, weeks: out, totalIn: out.reduce((n, w) => n + w.in, 0), totalOut: out.reduce((n, w) => n + w.out, 0), lowest: { start: lowest.start, closing: lowest.closing } }
}

// Monthly occurrences of a running cost (on its start day, or the month's last day if shorter) from `from` to `to`.
export function monthlyDates(startsOn: string, endsOn: string | null, from: string, to: string) {
  const dom = Number(startsOn.slice(8, 10))
  let y = Number(startsOn.slice(0, 4)), m = Number(startsOn.slice(5, 7))
  const out: string[] = []
  for (let guard = 0; guard < 1200; guard++) {
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const date = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, len)).padStart(2, '0')}`
    if (date > to || (endsOn && date > endsOn)) break
    if (date >= from) out.push(date)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

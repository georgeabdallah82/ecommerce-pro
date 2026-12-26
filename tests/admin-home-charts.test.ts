import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Home sparklines and the 14-day revenue chart (docs/admin-redesign-2026-12.md).
const read = (p: string) => readFileSync(p, 'utf8')

describe('Home charts', () => {
  // The chart module imports a CSS module, which the test runner can't load, so these read the source.
  const charts = read('components/admin-dashboard-charts.tsx')
  it('a sparkline is a decorative line, hidden from screen readers', () => {
    const spark = charts.slice(charts.indexOf('export function Sparkline'), charts.indexOf('export function RevenueLines'))
    assert.match(spark, /aria-hidden="true"/)
    assert.match(spark, /<polyline/)
  })
  it('the revenue chart is a labelled image with this period, the period before and day labels', () => {
    const rev = charts.slice(charts.indexOf('export function RevenueLines'))
    assert.match(rev, /role=\{hits \? 'group' : 'img'\} aria-label=\{label\}/)
    assert.match(rev, /className=\{s\.lineDashed\}/)
    assert.match(rev, /className=\{s\.areaFill\}/)
    assert.match(rev, /className=\{s\.lineAccent\}/)
    assert.match(rev, /new Set\(\[0, Math\.floor\(last \/ 2\), last\]\)/)
  })
  it('Home offers the revenue block, behind money access, and the data covers 28 days', () => {
    assert.match(read('lib/admin-home-layout.ts'), /id: 'revenue'/)
    const page = read('app/admin/page.tsx')
    assert.match(page, /<Sparkline values=\{salesSeries\}/)
    assert.match(page, /<RevenueLines/)
    assert.match(read('lib/admin-dashboard-data.ts'), /\(days \* 2 \+ 1\) \* DAY_MS/)
  })
  it('the area under the line stays see-through after its fade-in', () => {
    assert.match(read('components/admin-dashboard-v2.module.css'), /\.areaFill \{[^}]*fill-opacity: \.12;/)
  })
})

import { revenueRange, REVENUE_RANGES } from '@/lib/admin-dashboard-data'
import { readFilters } from '@/lib/admin-saved-views'

describe('interactive revenue chart', () => {
  it('offers 7, 14, 30 and 90 days, 14 by default and for anything else', () => {
    assert.deepEqual([...REVENUE_RANGES], [7, 14, 30, 90])
    assert.equal(revenueRange('30'), 30)
    assert.equal(revenueRange(undefined), 14)
    assert.equal(revenueRange('365'), 14)
    assert.equal(revenueRange(['7']), 14)
  })
  it('every day has a hover card and, for people who can see orders, opens that day\'s orders', () => {
    const charts = read('components/admin-dashboard-charts.tsx')
    assert.match(charts, /<a key=\{i\} href=\{p\.href\} aria-label=\{p\.label\} className=\{s\.hit\}>/)
    assert.match(charts, /tabIndex=\{0\} role="img" aria-label=\{p\.label\}/)
    assert.match(read('components/admin-dashboard-v2.module.css'), /\.hit:hover \.tip, \.hit:focus-visible \.tip \{ opacity: 1; \}/)
    const page = read('app/admin/page.tsx')
    assert.match(page, /href: canOrders \? `\/admin\/orders\?day=\$\{k\}` : undefined/)
    assert.match(page, /aria-current=\{r === range \? 'page' : undefined\}/)
  })
  it('the orders list accepts a day from the address and nothing else in that slot', () => {
    assert.equal(readFilters('/admin/orders', { day: '2026-12-24' }).day, '2026-12-24')
    assert.equal(readFilters('/admin/orders', { day: '2026-13-40' }).day, '')
    assert.equal(readFilters('/admin/orders', { day: "2026-12-24' OR 1=1" }).day, '')
    assert.match(read('app/api/admin/orders/route.ts'), /createdAt: \{ gte: zonedMidnight\(day, timezone\), lt: zonedMidnight\(addCalendarDays\(day, 1\), timezone\) \}/)
  })
})

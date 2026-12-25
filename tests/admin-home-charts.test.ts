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
    assert.match(rev, /role="img" aria-label=\{label\}/)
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
    assert.match(read('lib/admin-dashboard-data.ts'), /29 \* DAY_MS/)
  })
  it('the area under the line stays see-through after its fade-in', () => {
    assert.match(read('components/admin-dashboard-v2.module.css'), /\.areaFill \{[^}]*fill-opacity: \.12;/)
  })
})

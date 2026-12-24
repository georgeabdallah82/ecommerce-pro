import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { csvCell } from '@/lib/csv'

// Spreadsheet exports never hand a formula to Excel or Sheets (lib/csv.ts, docs/security-hardening-2026-12.md).
describe('csv cells', () => {
  it('text a spreadsheet would run as a formula gets a leading quote, including tab and carriage return', () => {
    for (const bad of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) assert.ok(csvCell(bad).replace(/^"/, '').startsWith("'"), JSON.stringify(bad))
  })
  it('commas, quotes and line breaks are quoted; numbers and plain text are left alone', () => {
    assert.equal(csvCell('a,b'), '"a,b"')
    assert.equal(csvCell('say "hi"'), '"say ""hi"""')
    assert.equal(csvCell('12.50'), '12.50')
    assert.equal(csvCell(null), '')
  })
  it('the product and finance exports use it', () => {
    for (const f of ['lib/catalog-csv.ts', 'app/api/admin/payables/statement/route.ts', 'app/api/admin/stock-value/route.ts', 'app/api/admin/books/route.ts']) assert.match(readFileSync(f, 'utf8'), /from '@\/lib\/csv'/, f)
  })
})

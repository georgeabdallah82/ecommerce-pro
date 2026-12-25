import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { monthPackSheets, type PackInput } from '@/lib/month-pack'
import { buildXlsx } from '@/lib/xlsx'

const bal = (code: string, name: string, type: string, debit: number, credit: number) => ({ accountId: code, code, name, type, debit, credit }) as PackInput['period'][number]
const input = (o: Partial<PackInput> = {}): PackInput => ({
  shop: 'Yalla Haul', currency: 'USD', month: '2026-11', from: '2026-11-01', to: '2026-11-30', generatedAt: '2026-12-01 08:00 UTC', closed: true,
  period: [bal('1000', 'Cash', 'ASSET', 50000, 10000), bal('4000', 'Sales', 'INCOME', 0, 50000), bal('5000', 'Cost of goods sold', 'EXPENSE', 20000, 0), bal('6000', 'Running costs', 'EXPENSE', 10000, 0), bal('1200', 'Stock', 'ASSET', 0, 20000)],
  toDate: [bal('1000', 'Cash', 'ASSET', 90000, 10000), bal('1200', 'Stock', 'ASSET', 30000, 20000), bal('3000', "Owner's equity", 'EQUITY', 0, 70000), bal('4000', 'Sales', 'INCOME', 0, 50000), bal('5000', 'Cost of goods sold', 'EXPENSE', 20000, 0), bal('6000', 'Running costs', 'EXPENSE', 10000, 0)],
  journal: [{ date: '2026-11-03', number: 'JE-00001', memo: 'Sale, order #1', source: 'sale', code: '1000', account: 'Cash', debit: 50000, credit: 0 }],
  vat: { collected: [{ source: 'sale', name: 'Website and till sales', amount: 4950 }], paid: [], totalCollected: 4950, totalPaid: 0, toPay: 4950 },
  customers: [{ name: 'Rana', owed: 12500, overdue: 2500, current: 10000, d30: 2500, d60: 0, d90: 0, over90: 0 }],
  suppliers: [{ name: 'Acme', owed: 8000, overdue: 0, current: 8000, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 }],
  ...o,
})
const find = (sheets: ReturnType<typeof monthPackSheets>, name: string, label: string) => sheets.find(s => s.name === name)!.rows.find(r => r.includes(label))

describe('month-end pack', () => {
  it('has the eight sheets an accountant asks for', () => {
    assert.deepEqual(monthPackSheets(input()).map(s => s.name), ['Summary', 'Profit and loss', 'Balance sheet', 'Trial balance', 'Journal', 'VAT', 'Customers owe', 'Owed to suppliers'])
  })

  it('amounts are numbers in currency units, and the figures agree', () => {
    const s = monthPackSheets(input())
    assert.deepEqual(find(s, 'Summary', 'Net profit for the month'), ['Net profit for the month', 200])
    assert.deepEqual(find(s, 'Summary', 'Customers owe'), ['Customers owe', 125])
    assert.deepEqual(find(s, 'Summary', 'VAT to pay for the month'), ['VAT to pay for the month', 49.5])
    assert.deepEqual(find(s, 'Profit and loss', 'Gross profit'), ['', 'Gross profit', 300])
    assert.deepEqual(find(s, 'Summary', 'Assets equal liabilities + equity + profit to date'), ['Assets equal liabilities + equity + profit to date', 'Yes'])
    const tb = s.find(x => x.name === 'Trial balance')!.rows
    assert.deepEqual(tb[tb.length - 1], ['', 'Totals', '', 800, 800, ''], 'debits equal credits')
    assert.deepEqual(find(s, 'Journal', 'JE-00001'), ['2026-11-03', 'JE-00001', 'Sale, order #1', 'sale', '1000', 'Cash', 500, null])
    assert.deepEqual(find(s, 'Customers owe', 'Rana'), ['Rana', 125, 100, 25, 0, 0, 0, 25])
  })

  it('says when the month is still open, and builds a real Excel file', () => {
    const s = monthPackSheets(input({ closed: false }))
    assert.ok(s[0].rows[1].includes('Month not closed yet: figures can still change'))
    const file = buildXlsx(s)
    assert.equal(Buffer.from(file.slice(0, 2)).toString(), 'PK')
    assert.ok(Buffer.from(file).toString('utf8').includes('Owed to suppliers'))
  })
})

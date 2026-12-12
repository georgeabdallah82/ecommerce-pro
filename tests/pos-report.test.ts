import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { computeTillReport, type TillOrder, type TillReturn } from '@/lib/pos-report-compute'
import { csvOf, tillReportSheets } from '@/lib/pos-report-sheets'
import { buildXlsx, columnName, crc32, sheetNames } from '@/lib/xlsx'

const read = (path: string) => readFileSync(path, 'utf8')
const at = (iso: string) => new Date(iso)
// Two sales and one return, Beirut time (UTC+2 in December).
const orders: TillOrder[] = [
  { id: 'o1', createdAt: at('2026-12-10T08:15:00Z'), grandTotal: 5400, subtotal: 6000, discountTotal: 600, cashierId: 'rana', posShiftId: 's1', tendersJson: JSON.stringify({ tenders: [{ method: 'CASH', amount: 5400 }], drawer: { usdIn: 5400, usdOut: 0, lbpIn: 0, lbpOut: 0 } }),
    items: [{ id: 'i1', productId: 'mug', name: 'Mug', quantity: 3, totalPrice: 6000, unitCost: 800 }] },
  { id: 'o2', createdAt: at('2026-12-11T15:40:00Z'), grandTotal: 3000, subtotal: 3000, discountTotal: 0, cashierId: 'omar', posShiftId: 's2', tendersJson: JSON.stringify({ tenders: [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 2000, lbp: 1_800_000 }], drawer: { usdIn: 1000, usdOut: 0, lbpIn: 1_800_000, lbpOut: 0 } }),
    items: [{ id: 'i2', productId: 'mug', name: 'Mug', quantity: 1, totalPrice: 2000, unitCost: null }, { id: 'i3', productId: 'tee', name: 'Tee — M', quantity: 1, totalPrice: 1000, unitCost: null }] },
]
const returns: TillReturn[] = [{ createdAt: at('2026-12-11T09:00:00Z'), refundAmount: 1800, refundJson: JSON.stringify({ parts: [{ method: 'CASH', amount: 1800 }], drawer: { usdOut: 1800, lbpOut: 0 } }), cashierId: 'rana', posShiftId: 's1', items: [{ orderItemId: 'i1', productId: 'mug', quantity: 1, condition: 'SELLABLE' }] }]
const ctx = {
  currentCost: new Map<string, number | null>([['mug', 900], ['tee', null]]),
  soldItemCost: new Map<string, number | null>([['i1', 800]]), soldItemProduct: new Map([['i1', 'mug']]), soldItemPrice: new Map([['i1', 2000]]),
  people: new Map([['rana', 'Rana'], ['omar', 'Omar']]), registers: new Map([['s1', 'Front counter'], ['s2', 'Back counter']]), timezone: 'Asia/Beirut',
}
const r = computeTillReport(orders, returns, [{ grandTotal: 10000, refunded: 0 }, { grandTotal: 5000, refunded: 5000 }], ctx)

describe('till report: the figures', () => {
  it('gross, refunds and net: sales on the day made, refunds on the day given', () => {
    assert.deepEqual([r.summary.sales, r.summary.gross, r.summary.discounts, r.summary.refunds, r.summary.net, r.summary.items], [2, 8400, 600, 1800, 6600, 5])
    assert.equal(r.summary.average, 4200)
    assert.deepEqual(r.days.map(d => [d.day, d.gross, d.refunds, d.net]), [['2026-12-10', 5400, 0, 5400], ['2026-12-11', 3000, 1800, 1200]])
  })
  it('cost of goods uses the cost kept with the sale, today\'s cost for older sales, and takes back sellable returns', () => {
    // 3 mugs at 8.00 (kept) + 1 mug at 9.00 (today\'s cost) - 1 mug back on the shelf at 8.00 = 25.00. The tee has no cost.
    assert.equal(r.summary.cost, 2500)
    assert.equal(r.summary.profit, 6600 - 2500)
    assert.equal(r.summary.costMissingUnits, 1)
    assert.equal(r.summary.margin, 62.1)
  })
  it('payment methods, pounds taken, refunds by method', () => {
    assert.deepEqual(r.methods, [{ method: 'CASH', amount: 6400 }, { method: 'CASH_LBP', amount: 2000 }])
    assert.equal(r.summary.lbpTaken, 1_800_000)
    assert.deepEqual(r.refundMethods, [{ method: 'CASH', amount: 1800 }])
  })
  it('cashiers and registers, with their refunds', () => {
    assert.deepEqual(r.cashiers.map(c => [c.name, c.sales, c.gross, c.refunds, c.net]), [['Omar', 1, 3000, 0, 3000], ['Rana', 1, 5400, 1800, 3600]].sort((a, b) => (b[4] as number) - (a[4] as number)))
    assert.deepEqual(r.registers.map(x => x.name).sort(), ['Back counter', 'Front counter'])
  })
  it('busy hours in the store\'s time zone', () => {
    assert.deepEqual(r.hours.map(h => [h.hour, h.sales]), [[10, 1], [17, 1]])
  })
  it('products: after the discount share, refunds shared to the product, profit only when the cost is known', () => {
    const mug = r.products.find(p => p.productId === 'mug')!, tee = r.products.find(p => p.productId === 'tee')!
    assert.deepEqual([mug.units, mug.returned, mug.sales, mug.refunded, mug.net, mug.cost, mug.profit], [4, 1, 5400 + 2000, 1800, 5600, 2500, 3100])
    assert.equal(tee.profit, null)
  })
  it('till against online: online is orders not cancelled, less refunds', () => {
    assert.deepEqual(r.channels.online, { orders: 2, net: 10000, average: 5000 })
    assert.equal(r.channels.tillShare, 39.8)
  })
})

describe('till report: downloads', () => {
  it('every table becomes a sheet, money in dollars', () => {
    const sheets = tillReportSheets(r, { from: '10 Dec', to: '11 Dec', currency: 'USD' })
    assert.deepEqual(sheets.map(x => x.name), ['Summary', 'By day', 'Payment methods', 'Cashiers', 'Registers', 'Hours', 'Products'])
    assert.ok(sheets[0].rows.some(row => row[0] === 'Net sales' && row[1] === 66))
  })
  it('CSV: opens in Excel with accents, and never runs a name as a formula', () => {
    const csv = csvOf([['Name', 'Amount'], ['=HYPERLINK("x")', 1.5], ['Café, "best"', 2]])
    assert.ok(csv.startsWith('﻿'))
    assert.match(csv, /"'=HYPERLINK\(""x""\)",1\.5/)
    assert.match(csv, /"Café, ""best""",2/)
  })
  it('Excel: a valid zip with the workbook parts; sheet names cleaned', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
    assert.deepEqual([columnName(0), columnName(25), columnName(26), columnName(701)], ['A', 'Z', 'AA', 'ZZ'])
    assert.deepEqual(sheetNames(['A/B', 'a b', 'x'.repeat(40)]), ['A B', 'a b 2', 'x'.repeat(31)])
    const file = buildXlsx([{ name: 'Summary', rows: [['Net', 66]] }])
    assert.deepEqual(Array.from(file.subarray(0, 4)), [0x50, 0x4b, 0x03, 0x04])
    const text = new TextDecoder().decode(file)
    for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']) assert.ok(text.includes(part), part)
  })
  it('the report needs reports.view; till sales keep their cost, never sent to the till', () => {
    assert.match(read('app/api/admin/reports/till/route.ts'), /requirePermission\('reports\.view'\)/)
    assert.match(read('lib/pos.ts'), /unitCost: byId\.get\(l\.productId\)\?\.costPrice \?\? null/)
    assert.doesNotMatch(read('lib/pos.ts').split('export async function priceCart')[1].split('// ---- Recording a sale')[0], /costPrice/)
  })
})

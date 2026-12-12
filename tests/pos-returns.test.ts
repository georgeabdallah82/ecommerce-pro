import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { lineNetValues, refundPart, unitsRefund } from '@/lib/pos-returns-shared'
import { parseReturnApproval, DEFAULT_RETURN_APPROVAL } from '@/lib/pos-returns'

const read = (path: string) => readFileSync(path, 'utf8')

describe('till returns: the arithmetic', () => {
  it('shares a sale discount across its lines, adding up to the discount exactly', () => {
    const net = lineNetValues([{ id: 'a', totalPrice: 1000 }, { id: 'b', totalPrice: 2000 }, { id: 'c', totalPrice: 333 }], 3333, 1000)
    assert.equal([...net.values()].reduce((x, y) => x + y, 0), 2333)
    assert.equal(net.get('a'), 1000 - 300)
    assert.equal(net.get('b'), 2000 - 600)
    // No discount: each line is worth its price.
    assert.deepEqual([...lineNetValues([{ id: 'a', totalPrice: 500 }], 500, 0).values()], [500])
  })
  it('returning a line one unit at a time gives back exactly what it cost, never a cent more', () => {
    const lineNet = 1000 // 3 units for 10.00: 3.33 + 3.34 + 3.33
    const parts = [unitsRefund(lineNet, 3, 0, 1), unitsRefund(lineNet, 3, 1, 1), unitsRefund(lineNet, 3, 2, 1)]
    assert.equal(parts.reduce((x, y) => x + y, 0), 1000)
    assert.ok(parts.every(p => p === 333 || p === 334))
    assert.equal(unitsRefund(lineNet, 3, 0, 3), 1000)
    assert.equal(unitsRefund(lineNet, 3, 3, 1), 0)
    assert.equal(unitsRefund(lineNet, 3, 0, 0), 0)
  })
  it('money back in pounds is at the rate in force, rounded down to the note step; cash out of the drawer is counted', () => {
    assert.deepEqual(refundPart('CASH_LBP', 500, { rate: 89_500, lbpStep: 1000 }), { part: { method: 'CASH_LBP', amount: 500, lbp: 447_000 }, usdOut: 0, lbpOut: 447_000 })
    assert.deepEqual(refundPart('CASH', 500, { rate: null, lbpStep: 1000 }), { part: { method: 'CASH', amount: 500 }, usdOut: 500, lbpOut: 0 })
    assert.deepEqual(refundPart('CARD', 500, { rate: null, lbpStep: 1000 }), { part: { method: 'CARD', amount: 500 }, usdOut: 0, lbpOut: 0 })
    assert.throws(() => refundPart('CASH_LBP', 500, { rate: null, lbpStep: 1000 }), /No exchange rate/)
    assert.throws(() => refundPart('GIFT', 500, { rate: null, lbpStep: 1000 }), /Choose how the money goes back/)
  })
  it('the approval limit setting: a whole number of cents, $25 by default, 0 for every return', () => {
    assert.equal(parseReturnApproval(undefined), DEFAULT_RETURN_APPROVAL)
    assert.equal(DEFAULT_RETURN_APPROVAL, 2500)
    assert.equal(parseReturnApproval('0'), 0)
    assert.equal(parseReturnApproval('1234.6'), 1235)
    assert.equal(parseReturnApproval('-5'), DEFAULT_RETURN_APPROVAL)
    assert.equal(parseReturnApproval('junk'), DEFAULT_RETURN_APPROVAL)
  })
})

describe('till returns: how they are recorded', () => {
  const lib = read('lib/pos-returns.ts')
  it('builds on the store\'s returns: same over-return check, same refundable limit, a ReturnRequest per return', () => {
    assert.match(lib, /import \{ alreadyReturnedQuantities, normalizeReturnItems, remainingRefundable/)
    assert.match(lib, /const returnRequest = await tx\.returnRequest\.create\(/)
    assert.match(lib, /return \{ value: Math\.min\(value, remainingRefundable\(order as ReturnableOrder\)\), normalized \}/)
  })
  it('only till sales: an online order is returned from Admin › Returns', () => {
    assert.match(lib, /if \(order\.channel !== POS_CHANNEL\) throw userError\('That is an online order/)
    assert.match(lib, /where: \{ orderNumber: cleanNumber\(rawNumber\), channel: POS_CHANNEL \}/)
  })
  it('one transaction on the cashier\'s locked register; the value is worked out again inside it; concurrent returns lose', () => {
    assert.match(lib, /const shift = await lockOpenShift\(tx, actor\.id, terminalId\)\s+return writeReturn\(tx,/)
    assert.match(lib, /if \(value !== prepared\.value\) throw userError/)
    assert.match(lib, /tx\.order\.updateMany\(\{ where: \{ id: order\.id, updatedAt: order\.updatedAt \}/)
    assert.match(lib, /\}, \{ requireTransaction: true \} as any\)/)
  })
  it('damaged items are never restocked, and till restocks do not look like the old return movements', () => {
    assert.match(lib, /if \(!e\.sellable\) continue/)
    assert.match(lib, /reason: `Till return \$\{returnRequest\.id\}/)
    assert.doesNotMatch(lib, /restockReturnEntries/)
  })
  it('the manager approves at or above the limit; a reference belongs to its cashier', () => {
    assert.match(lib, /const approvedBy = value >= limit \? await approverFor\(actor, approval\) : null/)
    assert.match(lib, /if \(existing\.cashierId !== actor\.id\) throw userError\('This return reference belongs to another cashier/)
  })
  it('an exchange is written with its sale, in the sale\'s one transaction, before the new items take stock', () => {
    const pos = read('lib/pos.ts')
    assert.match(pos, /const shift = await lockOpenShift\(tx, cashier\.id, terminalId\)[\s\S]*?const returned = exchange \? await writeReturn\(tx,[\s\S]*?await reserveStock\(tx,[\s\S]*?exchangeOrderId: created\.id/)
    assert.match(pos, /await prepareReturn\(cashier, input\.exchange, input\.exchange\.approval\)/)
  })
  it('the shift counts refunds, and cash refunds come out of the drawer', () => {
    const shift = read('lib/pos-shift.ts')
    assert.match(shift, /client\.returnRequest\.findMany\(\{ where: \{ posShiftId: shift\.id \}/)
    assert.match(shift, /expectedUsd: shift\.openingUsd \+ usdNet \+ moves\.usd - refundUsdOut/)
    assert.match(shift, /expectedLbp: shift\.openingLbp \+ lbpNet \+ moves\.lbp - refundLbpOut/)
  })
  it('the till never keeps a manager\'s PIN in the browser, and the returns screen reads no server code', () => {
    assert.match(read('components/pos-till.tsx'), /exchange: exchange \? \{ \.\.\.exchange, approval: null \} : null/)
    const screen = read('components/pos-returns.tsx')
    assert.match(screen, /^'use client'/)
    assert.doesNotMatch(screen, /from '@\/lib\/(prisma|pos-returns'|pos'|pos-shift|pos-receipt')/)
  })
  it('the routes need the till permission and are never cached', () => {
    const route = read('app/api/pos/returns/route.ts')
    assert.equal((route.match(/await requirePermission\('pos\.sell'\)/g) || []).length, 2)
    assert.match(route, /'Cache-Control': 'no-store'/)
  })
})

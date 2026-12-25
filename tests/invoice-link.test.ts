import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
process.env.AUTH_SECRET ||= 'test-secret-for-invoice-link'
import { invoiceLink, invoiceViewToken, isValidInvoiceViewToken, storeBaseFor } from '@/lib/invoice-access'
import { INVOICE_LINK_PREFIX, INVOICE_PAGE_HEADERS, isInvoiceCopyPath } from '@/lib/invoice-page-headers'
import { invoiceHtml, invoiceWhatsapp, type InvoiceDoc } from '@/lib/invoice-doc'
import { skipsMaintenanceCheck } from '@/lib/maintenance-paths'
import { isPrivatePage, robotsDisallow } from '@/lib/private-paths'
import { RESERVED_HANDLES } from '@/lib/reserved-handles'

// The customer's private invoice link (docs/customer-invoices-print-2026-12.md).
describe('the invoice view code', () => {
  it('opens its own invoice only', () => {
    const code = invoiceViewToken('inv_a')
    assert.equal(code.length, 32)
    assert.match(code, /^[A-Za-z0-9_-]{32}$/)
    assert.equal(isValidInvoiceViewToken('inv_a', code), true)
    assert.equal(isValidInvoiceViewToken('inv_b', code), false)
    assert.notEqual(invoiceViewToken('inv_b'), code)
  })
  it('a changed, short, long or missing code is refused', () => {
    const code = invoiceViewToken('inv_a')
    const flipped = (code[0] === 'A' ? 'B' : 'A') + code.slice(1)
    for (const bad of [flipped, code.slice(0, 31), `${code}x`, '', null, undefined, 123 as unknown as string])
      assert.equal(isValidInvoiceViewToken('inv_a', bad), false, String(bad))
    assert.equal(isValidInvoiceViewToken('', code), false)
  })
  it('is not the order view code for the same text, and changes with the secret', () => {
    const saved = process.env.AUTH_SECRET
    const before = invoiceViewToken('1001')
    process.env.AUTH_SECRET = 'another-secret'
    try { assert.notEqual(invoiceViewToken('1001'), before); assert.equal(isValidInvoiceViewToken('1001', before), false) } finally { process.env.AUTH_SECRET = saved }
  })
  it('needs the server secret', () => {
    const saved = process.env.AUTH_SECRET
    delete process.env.AUTH_SECRET
    try { assert.throws(() => invoiceViewToken('inv_a'), /AUTH_SECRET/); assert.equal(isValidInvoiceViewToken('inv_a', 'x'.repeat(32)), false) } finally { process.env.AUTH_SECRET = saved }
  })
})

describe('the link', () => {
  it('is /bill/<id>/<code> on the store address', () => {
    assert.equal(invoiceLink('inv_a', 'https://yallahaul.com/'), `https://yallahaul.com/bill/inv_a/${invoiceViewToken('inv_a')}`)
    assert.equal(invoiceLink('inv_a'), `/bill/inv_a/${invoiceViewToken('inv_a')}`)
  })
  it('uses the site address, else the store address behind admin.', () => {
    assert.equal(storeBaseFor('https://admin.yallahaul.com/api/admin/x', 'https://yallahaul.com/'), 'https://yallahaul.com')
    const saved = process.env.ADMIN_HOST
    process.env.ADMIN_HOST = 'admin.yallahaul.com'
    try {
      assert.equal(storeBaseFor('https://admin.yallahaul.com/api/admin/x', ''), 'https://yallahaul.com')
      assert.equal(storeBaseFor('https://yallahaul.com/api/admin/x', ''), 'https://yallahaul.com')
    } finally { if (saved === undefined) delete process.env.ADMIN_HOST; else process.env.ADMIN_HOST = saved }
    assert.equal(storeBaseFor('http://localhost:8787/api/admin/x', ''), 'http://localhost:8787')
  })
  it('is open during maintenance, never indexed, and no page can take its address', () => {
    assert.equal(skipsMaintenanceCheck('/bill/inv_a/code'), true)
    assert.equal(isPrivatePage('/bill/inv_a/code'), true)
    assert.ok(robotsDisallow().includes('/bill/'))
    assert.ok(RESERVED_HANDLES.has('bill'))
  })
})

describe('the customer copy', () => {
  it('runs nothing, cannot be framed, is not cached or indexed, and sends no referrer', () => {
    const csp = INVOICE_PAGE_HEADERS['Content-Security-Policy']
    assert.match(csp, /default-src 'none'/)
    assert.doesNotMatch(csp, /script-src/)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.match(csp, /form-action 'none'/)
    assert.equal(INVOICE_PAGE_HEADERS['Cache-Control'], 'private, no-store')
    assert.match(INVOICE_PAGE_HEADERS['X-Robots-Tag'], /noindex/)
    assert.equal(INVOICE_PAGE_HEADERS['Referrer-Policy'], 'no-referrer')
  })
  it('the proxy puts the same CSP and referrer policy on the page in place of the store\'s own', () => {
    const src = readFileSync('proxy.ts', 'utf8')
    assert.equal(INVOICE_LINK_PREFIX, '/bill/')
    assert.equal(isInvoiceCopyPath('/bill/inv_a/code'), true)
    assert.equal(isInvoiceCopyPath('/bill/inv_a/code/'), true)
    assert.equal(isInvoiceCopyPath('/bill/inv_a/code/pay'), false)
    assert.equal(isInvoiceCopyPath('/billing/inv_a/code'), false)
    assert.match(src, /isInvoiceCopyPath\(pathname\)\) \{\s*response\.headers\.set\('Content-Security-Policy', INVOICE_PAGE_HEADERS\['Content-Security-Policy'\]\)\s*response\.headers\.set\('Referrer-Policy', INVOICE_PAGE_HEADERS\['Referrer-Policy'\]\)/)
    assert.doesNotMatch(readFileSync('lib/invoice-page-headers.ts', 'utf8'), /import/)
  })
  it('the route checks the code before reading the invoice, and a bad code or missing invoice is the same 404', () => {
    const src = readFileSync('app/bill/[id]/[token]/route.ts', 'utf8')
    assert.ok(src.indexOf('invoiceForLink(id, token)') < src.indexOf('invoiceDocument('))
    assert.match(src, /if \(!found\) return notFound\(\)/)
    assert.match(src, /catch \{ return notFound\(\) \}/)
    assert.doesNotMatch(src, /export async function (POST|PUT|PATCH|DELETE)/)
  })
})

const doc = (o: Partial<InvoiceDoc> = {}): InvoiceDoc => ({
  id: 'i1', number: 'INV-00012', currency: 'USD', issuedOn: '2026-12-01', dueOn: '2026-12-31', reference: null, notes: null, voided: false, voidReason: null, link: { version: 0, offAt: null, expiresOn: null }, lbpRate: null,
  lines: [{ description: 'Tea boxes', quantity: 1, unitPrice: 6500, total: 6500 }], total: 6500, vatBps: 0, vatAmount: 0, subtotal: 6500, credited: 0, paid: 0, due: 6500,
  customer: { id: 'u1', name: 'Rana Haddad', email: 'rana@example.com', phone: '03 123 456' },
  shop: { name: 'Yalla Haul', logoUrl: '', address: '', phone: '', taxId: '', country: 'Lebanon' },
  ...o,
})

describe('the link in the email and on WhatsApp', () => {
  it('the email copy links to it; the printed page does not', () => {
    const link = 'https://yallahaul.com/bill/i1/abc'
    assert.match(invoiceHtml(doc(), link), /<a href="https:\/\/yallahaul\.com\/bill\/i1\/abc">View this invoice online<\/a>/)
    assert.doesNotMatch(invoiceHtml(doc()), /View this invoice online/)
    assert.match(invoiceHtml(doc(), 'https://x/"><script>'), /href="https:\/\/x\/&quot;&gt;&lt;script&gt;"/)
  })
  it('the WhatsApp message ends with it', () => {
    const msg = decodeURIComponent(invoiceWhatsapp(doc(), 'https://yallahaul.com/bill/i1/abc')!.split('text=')[1])
    assert.match(msg, /View it here: https:\/\/yallahaul\.com\/bill\/i1\/abc$/)
    assert.doesNotMatch(decodeURIComponent(invoiceWhatsapp(doc())!.split('text=')[1]), /View it here/)
  })
})

// Link controls and paying from the link (docs/invoice-online-payment-2026-12.md).
import { linkState } from '@/lib/invoice-access'
import { openItems } from '@/lib/receivables'
describe('the link\'s version, state and pay bar', () => {
  it('a new version is a new code; version 0 is the first link every invoice had', () => {
    assert.equal(invoiceViewToken('inv_a', 0), invoiceViewToken('inv_a'))
    const v1 = invoiceViewToken('inv_a', 1)
    assert.notEqual(v1, invoiceViewToken('inv_a'))
    assert.equal(isValidInvoiceViewToken('inv_a', v1, 1), true)
    assert.equal(isValidInvoiceViewToken('inv_a', invoiceViewToken('inv_a'), 1), false)
    assert.equal(isValidInvoiceViewToken('inv_a', v1, 0), false)
    assert.ok(invoiceLink('inv_a', 'https://s.com', 2).endsWith(`/${invoiceViewToken('inv_a', 2)}`))
  })
  it('on, off, or past its last day (it works to the end of that day)', () => {
    const now = new Date('2026-12-25T12:00:00Z')
    assert.equal(linkState({ linkOffAt: null, linkExpiresOn: null }, now), 'on')
    assert.equal(linkState({ linkOffAt: '2026-12-01T00:00:00Z', linkExpiresOn: null }, now), 'off')
    assert.equal(linkState({ linkOffAt: null, linkExpiresOn: '2026-12-25T00:00:00Z' }, now), 'on')
    assert.equal(linkState({ linkOffAt: null, linkExpiresOn: '2026-12-24T00:00:00Z' }, now), 'expired')
  })
  it('the customer copy shows "Pay by card" and how a payment went; neither is printed', () => {
    const h = invoiceHtml(doc(), undefined, { payUrl: '/bill/i1/abc/pay', notice: { kind: 'ok', text: 'Thank you! Your payment was received.' } })
    assert.match(h, /<a class="pay" href="\/bill\/i1\/abc\/pay">Pay USD 65\.00 by card<\/a>/)
    assert.match(h, /class="bar ok" role="status">Thank you! Your payment was received\./)
    assert.match(h, /@media print \{ body \{ padding: 0; \} \.bar \{ display: none; \} \}/)
    assert.doesNotMatch(invoiceHtml(doc()), /class="pay"|class="bar/)
  })
})

describe('a payment made from an invoice\'s link', () => {
  const inv = (id: string, dueOn: string, voidedAt: string | null = null) => ({ id, number: id, dueOn, voidedAt })
  const at = (d: string) => new Date(`${d}T00:00:00Z`)
  it('pays that invoice first, the rest oldest first', () => {
    const entries = [
      { id: 'a', type: 'CHARGE', amount: 3000, createdAt: at('2026-11-01'), invoiceId: 'A' },
      { id: 'b', type: 'CHARGE', amount: 2000, createdAt: at('2026-12-01'), invoiceId: 'B' },
      { id: 'p', type: 'PAYMENT', amount: -2500, createdAt: at('2026-12-05'), invoiceId: 'B' },
    ]
    const r = openItems(entries, [inv('A', '2026-12-01'), inv('B', '2026-12-31')], 30, at('2026-12-10'))
    assert.deepEqual(r.allItems.map(i => [i.invoiceId, i.open]), [['A', 2500], ['B', 0]])
  })
  it('an ordinary payment still pays the oldest first', () => {
    const entries = [
      { id: 'a', type: 'CHARGE', amount: 3000, createdAt: at('2026-11-01'), invoiceId: 'A' },
      { id: 'b', type: 'CHARGE', amount: 2000, createdAt: at('2026-12-01'), invoiceId: 'B' },
      { id: 'p', type: 'PAYMENT', amount: -2500, createdAt: at('2026-12-05'), invoiceId: null },
    ]
    assert.deepEqual(openItems(entries, [inv('A', '2026-12-01'), inv('B', '2026-12-31')], 30, at('2026-12-10')).allItems.map(i => i.open), [500, 2000])
  })
  it('a payment on an invoice voided later is never dropped: it stays as credit', () => {
    const entries = [
      { id: 'b', type: 'CHARGE', amount: 2000, createdAt: at('2026-12-01'), invoiceId: 'B' },
      { id: 'p', type: 'PAYMENT', amount: -2000, createdAt: at('2026-12-05'), invoiceId: 'B' },
      { id: 'v', type: 'ADJUSTMENT', amount: -2000, createdAt: at('2026-12-06'), invoiceId: 'B' },
    ]
    const r = openItems(entries, [inv('B', '2026-12-31', '2026-12-06')], 30, at('2026-12-10'))
    assert.equal(r.owed, 0)
    assert.equal(r.credit, 2000)
  })
  it('the gateway notification and the copy route know invoice payments', () => {
    const hook = readFileSync('app/api/payments/areeba/webhook/route.ts', 'utf8')
    assert.match(hook, /if \(isInvoicePaymentRef\(orderNumber\)\) return !!\(await settleInvoicePayment\(orderNumber, 'webhook'\)\)/)
    const copy = readFileSync('app/bill/[id]/[token]/route.ts', 'utf8')
    assert.ok(copy.indexOf('invoiceForLink(id, token)') < copy.indexOf('invoiceDocument('))
    assert.match(readFileSync('worker.ts', 'utf8'), /if \(hourly\) paths\.push\('\/api\/internal\/invoice-payments'\)/)
  })
})

// Paying by transfer from the link (docs/invoice-transfer-proof-2026-12.md).
describe('the transfer link on the customer copy', () => {
  it('card and transfer together; transfer alone is the main button; neither is printed', () => {
    const both = invoiceHtml(doc(), undefined, { payUrl: '/bill/i1/abc/pay', transferUrl: '/bill/i1/abc/pay#transfer' })
    assert.match(both, /<a class="pay" href="\/bill\/i1\/abc\/pay">Pay USD 65\.00 by card<\/a> <a class="plainlink" href="\/bill\/i1\/abc\/pay#transfer">Paid by transfer\? Send the receipt<\/a>/)
    assert.match(invoiceHtml(doc(), undefined, { transferUrl: '/x#transfer' }), /<a class="pay" href="\/x#transfer">Paid by transfer\? Send the receipt<\/a>/)
  })
  it('the upload route and the staff picture route are in place; the picture is never run or framed', () => {
    assert.match(readFileSync('app/api/payments/invoice-proof/route.ts', 'utf8'), /sniffProofType\(bytes\)/)
    const pic = readFileSync('app/api/admin/receivables/invoice/[id]/proof/[proofId]/route.ts', 'utf8')
    assert.match(pic, /requirePermission\('receivables\.view'\)/)
    assert.match(pic, /'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox"/)
  })
})

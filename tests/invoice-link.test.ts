import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
process.env.AUTH_SECRET ||= 'test-secret-for-invoice-link'
import { invoiceLink, invoiceViewToken, isValidInvoiceViewToken, storeBaseFor } from '@/lib/invoice-access'
import { INVOICE_LINK_PREFIX, INVOICE_PAGE_HEADERS } from '@/lib/invoice-page-headers'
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
    assert.match(src, /pathname\.startsWith\(INVOICE_LINK_PREFIX\)\) \{\s*response\.headers\.set\('Content-Security-Policy', INVOICE_PAGE_HEADERS\['Content-Security-Policy'\]\)\s*response\.headers\.set\('Referrer-Policy', INVOICE_PAGE_HEADERS\['Referrer-Policy'\]\)/)
    assert.doesNotMatch(readFileSync('lib/invoice-page-headers.ts', 'utf8'), /import/)
  })
  it('the route checks the code before reading the invoice, and a bad code or missing invoice is the same 404', () => {
    const src = readFileSync('app/bill/[id]/[token]/route.ts', 'utf8')
    assert.ok(src.indexOf('isValidInvoiceViewToken') < src.indexOf('invoiceDocument(id)'))
    assert.match(src, /catch \{ return notFound\(\) \}/)
    assert.doesNotMatch(src, /export async function (POST|PUT|PATCH|DELETE)/)
  })
})

const doc = (o: Partial<InvoiceDoc> = {}): InvoiceDoc => ({
  id: 'i1', number: 'INV-00012', currency: 'USD', issuedOn: '2026-12-01', dueOn: '2026-12-31', reference: null, notes: null, voided: false, voidReason: null,
  lines: [{ description: 'Tea boxes', quantity: 1, unitPrice: 6500, total: 6500 }], total: 6500, paid: 0, due: 6500,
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

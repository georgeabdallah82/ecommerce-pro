import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { maskPhone, receiptEmail, receiptText, type ReceiptData } from '@/lib/pos-receipt'

const read = (path: string) => readFileSync(path, 'utf8')
const sample = (over: Partial<ReceiptData> = {}): ReceiptData => ({
  orderId: 'o1', number: '1042', createdAt: '2026-12-12T10:30:00.000Z', timezone: 'Asia/Beirut', cashier: 'Rana', register: 'Front counter',
  store: { name: 'Yalla Haul', logoUrl: '', address: 'Hamra, Beirut', phone: '01 234 567', taxId: '123456-601', header: '', footer: 'Thank you!', policy: 'Returns within 14 days with this receipt.', showSku: true, showLbpTotal: true },
  paper: '80', items: [{ name: 'Smart Organizer', sku: 'SKU-004', quantity: 2, unitPrice: 1000, total: 2000 }],
  subtotal: 2000, discount: 0, total: 2000, currency: 'USD',
  payments: [{ label: 'Cash USD', amount: 1000, lbp: null }, { label: 'Cash LBP', amount: 1000, lbp: 900_000 }],
  received: { usd: 1000, lbp: 900_000 }, change: { currency: 'USD', cents: 0, lbp: 0 }, rate: 90_000, lbpTotal: 1_800_000,
  customer: null, refunded: false, link: 'https://yallahaul.com/receipt/o1?t=abc', returns: [], exchangeFrom: null, giftCards: [], ...over,
})

// Till receipts (docs/pos-receipts-2026-12.md).
describe('till receipts', () => {
  it('a phone on a receipt is masked', () => {
    assert.equal(maskPhone('+961 70 123 456'), '+961 •• ••• 456')
    assert.equal(maskPhone('70123456'), '•• ••• 456')
    assert.equal(maskPhone(''), ''); assert.equal(maskPhone('12'), '')
  })
  it('the text copy (WhatsApp, email) has the sale, the pounds and the link', () => {
    const t = receiptText(sample())
    for (const part of ['Yalla Haul', 'Receipt #1042', '2 x Smart Organizer  20.00 USD', 'Total  20.00 USD', '(1,800,000 LBP at 90,000)', 'Cash LBP  900,000 LBP', 'https://yallahaul.com/receipt/o1?t=abc']) assert.ok(t.includes(part), part)
  })
  it('the email escapes everything that came from a person or a product', () => {
    const mail = receiptEmail(sample({ items: [{ name: '<img src=x onerror=alert(1)>', sku: 'X', quantity: 1, unitPrice: 2000, total: 2000 }], store: { ...sample().store, name: 'A & B <shop>' } }))
    assert.doesNotMatch(mail.html, /<img src=x/)
    assert.match(mail.html, /&lt;img src=x onerror=alert\(1\)&gt;/)
    assert.match(mail.html, /A &amp; B &lt;shop&gt;/)
    assert.match(mail.html, /VAT \/ MOF no\. 123456-601/)
    assert.equal(mail.subject, 'Your receipt #1042 from A & B <shop>')
  })
  it('printing or reprinting writes nothing to the sale: only a line in the activity log', () => {
    const route = read('app/api/pos/receipt/route.ts')
    assert.doesNotMatch(route, /db\.order\.(update|create|upsert|delete)/)
    assert.match(route, /await audit\(cashier\.id, 'pos\.receipt_printed', 'Order', order\.id, \{ orderNumber: order\.orderNumber, copy: before > 0/)
    assert.doesNotMatch(read('lib/pos-receipt.ts'), /\.(update|create|upsert|delete)(Many)?\(/)
  })
  it('only till sales have till receipts; a receipt shows a name and a masked phone, never an email', () => {
    const lib = read('lib/pos-receipt.ts')
    assert.match(lib, /db\.order\.findFirst\(\{ where: \{ \.\.\.\(where\.id \? \{ id: where\.id \} : \{ orderNumber: String\(where\.orderNumber \?\? ''\) \}\), channel: 'pos' \}/)
    assert.match(lib, /customer: named \|\| order\.phone \? \{ name: named \? customerName : '', phone: maskPhone\(/)
    assert.doesNotMatch(lib, /email: order\.email/)
  })
  it("the customer's page needs the view code, their account, or staff; anyone else gets not found", () => {
    const page = read('app/receipt/[id]/page.tsx')
    assert.match(page, /where: \{ id, channel: 'pos' \}/)
    assert.match(page, /if \(!staff && !canViewOrder\(order, \{ userId: viewer\?\.id, token: t \}\)\) notFound\(\)/)
    assert.match(page, /robots: \{ index: false, follow: false \}/)
  })
  it('emailing: limited per cashier, and never reported as sent when it was not', () => {
    const route = read('app/api/pos/receipt/send/route.ts')
    assert.match(route, /consumeDurableRateLimit\(`pos-receipt-email:\$\{cashier\.id\}`, 30, 60 \* 60 \* 1000, \{ failClosed: true \}\)/)
    assert.match(route, /if \(sent\?\.skipped\) throw userError/)
    assert.match(route, /if \(sent && sent\.sent === false\) throw userError/)
  })
  it('each paper prints at its own size, and printing prints the receipt alone', () => {
    const view = read('components/pos-receipt.tsx')
    assert.match(view, /\{printable \? <ReceiptPageSize paper=\{size\}\/> : null\}/)
    const size = read('components/receipt-page-size.tsx')
    assert.match(size, /style\.textContent = `@page \{ size: \$\{paper\}mm \$\{mm\}mm; margin: 2mm 0; \}`/)
    assert.match(size, /window\.addEventListener\('beforeprint', apply\)/)
    const css = read('components/pos-receipt.module.css')
    assert.match(css, /\.p80 \{ width: 72mm; \}/); assert.match(css, /\.p58 \{ width: 48mm;/)
    assert.match(css, /:global\(body\):has\(\.printable\) \*:not\(:has\(\.printable\)\):not\(\.printable\):not\(\.printable \*\) \{ display: none !important; \}/)
  })
})

describe('till code in the browser', () => {
  it('browser components never import the server-side till modules (they bring the database into the page)', async () => {
    const { readdirSync } = await import('node:fs')
    const server = /from '@\/lib\/(pos|pos-receipt|pos-shift|pos-fx|pos-approval|prisma)'/
    const offenders = readdirSync('components').filter(f => f.endsWith('.tsx')).filter(f => { const src = read(`components/${f}`); return src.startsWith("'use client'") && server.test(src.replace(/import type [^\n]+\n/g, '')) })
    assert.deepEqual(offenders, [])
  })
})

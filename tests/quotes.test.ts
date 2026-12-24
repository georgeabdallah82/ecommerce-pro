import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
process.env.AUTH_SECRET ||= 'test-secret-for-quotes'
import { quoteHtml, quoteState, quoteWhatsappText, type QuoteDoc } from '@/lib/quote-doc'
import { isQuoteCopyPath, QUOTE_PAGE_HEADERS } from '@/lib/invoice-page-headers'
import { invoiceViewToken, isValidQuoteViewToken, quoteLink, quoteViewToken } from '@/lib/invoice-access'
import { skipsMaintenanceCheck } from '@/lib/maintenance-paths'
import { isPrivatePage, robotsDisallow } from '@/lib/private-paths'
import { RESERVED_HANDLES } from '@/lib/reserved-handles'

// Quotes that become invoices (docs/customer-quotes-2026-12.md).
const doc = (o: Partial<QuoteDoc> = {}): QuoteDoc => ({
  id: 'q1', number: 'Q-00007', currency: 'USD', state: 'open', linkVersion: 0, issuedOn: '2026-12-01', validUntil: '2026-12-15', reference: null, notes: null,
  respondedAt: null, declineReason: null, invoice: null,
  lines: [{ description: 'Tea boxes', quantity: 3, unitPrice: 2000, total: 6000 }], total: 6000, vatBps: 0, vatAmount: 0, subtotal: 6000,
  customer: { id: 'u1', name: 'Rana Haddad', email: 'rana@example.com', phone: '03 123 456' },
  shop: { name: 'Yalla Haul', logoUrl: '', address: '', phone: '', taxId: '', country: 'Lebanon' },
  ...o,
})

describe('a quote\'s state', () => {
  const now = new Date('2026-12-15T12:00:00Z')
  it('open to the end of its last day, then expired; answered ones say so', () => {
    assert.equal(quoteState({ status: 'OPEN', validUntil: '2026-12-15T00:00:00Z' }, now), 'open')
    assert.equal(quoteState({ status: 'OPEN', validUntil: '2026-12-14T00:00:00Z' }, now), 'expired')
    assert.equal(quoteState({ status: 'ACCEPTED', validUntil: '2026-12-01T00:00:00Z' }, now), 'accepted')
    assert.equal(quoteState({ status: 'DECLINED', validUntil: '2026-12-31T00:00:00Z' }, now), 'declined')
    assert.equal(quoteState({ status: 'CANCELLED', validUntil: '2026-12-31T00:00:00Z' }, now), 'cancelled')
  })
})

describe('the quote page', () => {
  it('QUOTE, its lines, total and last day; Accept and Decline are plain forms back to the link', () => {
    const h = quoteHtml(doc(), { formUrl: '/quote/q1/abc' })
    for (const want of ['<h1>QUOTE</h1>', 'Q-00007', 'Tea boxes', 'USD 60.00', '15 December 2026', 'Accepting it turns it into an invoice for USD 60.00'])
      assert.ok(h.includes(want), want)
    assert.match(h, /<form method="post" action="\/quote\/q1\/abc"><input type="hidden" name="action" value="accept"><button class="pay" type="submit">Accept quote \(USD 60\.00\)<\/button><\/form>/)
    assert.match(h, /<input type="hidden" name="action" value="decline"><label for="reason">Reason \(optional\)<\/label><textarea id="reason" name="reason" maxlength="300"/)
    assert.doesNotMatch(h, /<script/i)
  })
  it('no buttons once expired, accepted, declined or cancelled; the printed and staff copies have none', () => {
    for (const state of ['expired', 'accepted', 'declined', 'cancelled'] as const) assert.doesNotMatch(quoteHtml(doc({ state }), { formUrl: '/quote/q1/abc' }), /name="action"/, state)
    assert.doesNotMatch(quoteHtml(doc()), /name="action"/)
    assert.match(quoteHtml(doc({ state: 'accepted', invoice: { id: 'i1', number: 'INV-00042', linkVersion: 0 } }), { invoiceUrl: '/bill/i1/x' }), /Accepted\. <a href="\/bill\/i1\/x">View your invoice INV-00042<\/a>/)
  })
  it('anything typed is shown as text, never run', () => {
    const h = quoteHtml(doc({ notes: '<script>alert(1)</script>', lines: [{ description: '<img src=x onerror=alert(1)>', quantity: 1, unitPrice: 100, total: 100 }] }), { formUrl: '/quote/q1/"><x' })
    assert.doesNotMatch(h, /<script>alert|<img src=x/)
    assert.match(h, /action="\/quote\/q1\/&quot;&gt;&lt;x"/)
  })
  it('the WhatsApp text carries the link', () => assert.match(quoteWhatsappText(doc(), 'https://s.com/quote/q1/abc'), /View and accept it here: https:\/\/s\.com\/quote\/q1\/abc$/))
})

describe('the quote link', () => {
  it('its own code: not an invoice\'s, not another quote\'s', () => {
    const code = quoteViewToken('q1')
    assert.equal(isValidQuoteViewToken('q1', code), true)
    assert.equal(isValidQuoteViewToken('q2', code), false)
    assert.equal(isValidQuoteViewToken('q1', invoiceViewToken('q1')), false)
    assert.equal(quoteLink('q1', 'https://s.com/'), `https://s.com/quote/q1/${code}`)
  })
  it('runs no scripts and posts only back to the store; open in maintenance; never indexed; a reserved handle', () => {
    assert.match(QUOTE_PAGE_HEADERS['Content-Security-Policy'], /default-src 'none'/)
    assert.match(QUOTE_PAGE_HEADERS['Content-Security-Policy'], /form-action 'self'/)
    assert.equal(QUOTE_PAGE_HEADERS['Referrer-Policy'], 'no-referrer')
    assert.equal(isQuoteCopyPath('/quote/q1/abc'), true)
    assert.equal(isQuoteCopyPath('/quotes/q1/abc'), false)
    assert.equal(skipsMaintenanceCheck('/quote/q1/abc'), true)
    assert.equal(isPrivatePage('/quote/q1/abc'), true)
    assert.ok(robotsDisallow().includes('/quote/'))
    assert.ok(RESERVED_HANDLES.has('quote'))
    assert.match(readFileSync('proxy.ts', 'utf8'), /if \(isQuoteCopyPath\(pathname\)\) \{\s*response\.headers\.set\('Content-Security-Policy', QUOTE_PAGE_HEADERS\['Content-Security-Policy'\]\)/)
  })
  it('answers are rate limited and checked against the code first', () => {
    const src = readFileSync('app/quote/[id]/[token]/route.ts', 'utf8')
    const post = src.slice(src.indexOf('export async function POST'))
    assert.ok(post.indexOf('quoteForLink(id, token)') < post.indexOf('consumeDurableRateLimit'))
    assert.ok(post.indexOf('consumeDurableRateLimit') < post.indexOf('acceptQuote('))
  })
})

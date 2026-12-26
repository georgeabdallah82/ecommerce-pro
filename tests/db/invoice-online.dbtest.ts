import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Paying an invoice by card from its link, and the link's controls, on a real PostgreSQL with the card gateway's
// answers stubbed (docs/invoice-online-payment-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
process.env.AREEBA_WEBHOOK_SECRET = 'test-notification-secret-0123456789'
process.env.NEXT_PUBLIC_SITE_URL ||= 'http://127.0.0.1:8787'
const SITE = process.env.NEXT_PUBLIC_SITE_URL

const stamp = `IOP${Date.now()}`
const KEYS = ['payment.areeba.merchantId', 'payment.areeba.merchantName', 'payment.areeba.apiPassword', 'payment.provider', 'payment.card']
let db: any, ar: typeof import('@/lib/receivables-server'), online: typeof import('@/lib/invoice-online'), access: typeof import('@/lib/invoice-access')
let webhook: typeof import('@/app/api/payments/areeba/webhook/route'), back: typeof import('@/app/api/payments/areeba/invoice-return/route'), payRoute: typeof import('@/app/api/payments/invoice-pay/route')
let payments: typeof import('@/lib/payments')
let actor: { id: string }
let saved: any[] = []
const realFetch = globalThis.fetch
const gateway = new Map<string, Record<string, unknown>>()
const sessions: string[] = []
let n = 0

const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Online ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const invoiceFor = async (userId: string, cents: number, issuedOn = '2026-12-01') => (await ar.createInvoice(actor, { userId, issuedOn, lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] })).invoice
const tokenOf = (inv: { id: string; linkVersion?: number }) => access.invoiceViewToken(inv.id, inv.linkVersion ?? 0)
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
const notify = (ref: string) => webhook.POST(new Request(`${SITE}/api/payments/areeba/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-notification-secret': process.env.AREEBA_WEBHOOK_SECRET!, 'x-forwarded-for': `10.9.0.${++n % 250}` }, body: JSON.stringify({ order: { id: ref } }) }))
const captured = (ref: string, cents: number, currency = 'USD') => gateway.set(ref, { status: 'CAPTURED', amount: cents / 100, currency, totalCapturedAmount: cents / 100 })
const entriesOf = (userId: string) => db.customerAccountEntry.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); online = await import('@/lib/invoice-online'); access = await import('@/lib/invoice-access')
  payments = await import('@/lib/payments')
  webhook = await import('@/app/api/payments/areeba/webhook/route')
  back = await import('@/app/api/payments/areeba/invoice-return/route')
  payRoute = await import('@/app/api/payments/invoice-pay/route')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Online test', role: 'ADMIN', passwordHash: 'x' } })).id }
  const { encryptPaymentSecret } = await import('@/lib/payment-config')
  saved = await db.setting.findMany({ where: { key: { in: KEYS } } })
  for (const [key, value] of [['payment.areeba.merchantId', 'TESTMERCHANT'], ['payment.areeba.merchantName', 'Test'], ['payment.areeba.apiPassword', encryptPaymentSecret('not-a-real-password')], ['payment.provider', 'areeba_mpgs'], ['payment.card', 'true']])
    await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
  // The gateway: POST .../session makes a session; GET .../order/<ref> answers what the test set for that ref.
  globalThis.fetch = (async (input: any, init?: any) => {
    const href = String(input?.url ?? input)
    if (/^https:\/\/epayment\.areeba\.com\/api\/rest\/version\/\d+\/merchant\/TESTMERCHANT\/session$/.test(href) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      sessions.push(body.order.id)
      assert.match(body.interaction.returnUrl, /\/api\/payments\/areeba\/invoice-return\?ref=INVPAY-/)
      return new Response(JSON.stringify({ result: 'SUCCESS', session: { id: `SESSION-${body.order.id}` }, successIndicator: `ok-${body.order.id}` }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const m = href.match(/^https:\/\/epayment\.areeba\.com\/api\/rest\/version\/\d+\/merchant\/TESTMERCHANT\/order\/([^/?]+)$/)
    if (m && (!init?.method || init.method === 'GET')) {
      const body = gateway.get(decodeURIComponent(m[1]))
      return new Response(JSON.stringify(body ?? { result: 'ERROR', error: { explanation: 'Unknown order' } }), { status: body ? 200 : 404, headers: { 'content-type': 'application/json' } })
    }
    if (href.startsWith('https://epayment.areeba.com')) throw new Error(`unexpected gateway call ${href}`)
    return realFetch(input, init)
  }) as typeof fetch
})

beforeEach(() => gateway.clear())

after(async () => {
  globalThis.fetch = realFetch
  await db.setting.deleteMany({ where: { key: { in: KEYS } } })
  for (const row of saved) await db.setting.create({ data: { key: row.key, value: row.value } })
  await db.$disconnect?.()
})

describe('paying an invoice from its link', () => {
  it('starts an attempt for what is open, with the gateway session saved; the notification marks it paid once', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 6500)
    const r = await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    assert.equal(r.amount, 6500)
    assert.equal(r.checkout.type, 'mpgs')
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    assert.equal(attempt.status, 'pending')
    assert.match(attempt.gatewayRef, /^INVPAY-[A-Z0-9]{12}$/)
    assert.equal(attempt.sessionId, `SESSION-${attempt.gatewayRef}`)
    assert.equal(attempt.successIndicator, `ok-${attempt.gatewayRef}`)
    captured(attempt.gatewayRef, 6500)
    assert.equal((await notify(attempt.gatewayRef)).status, 200)
    assert.equal((await notify(attempt.gatewayRef)).status, 200)
    const paid = await db.invoicePayment.findUnique({ where: { id: attempt.id } })
    assert.equal(paid.status, 'paid')
    const entries = (await entriesOf(userId)).filter((e: any) => e.type === 'PAYMENT')
    assert.equal(entries.length, 1, 'one payment, however many notifications')
    assert.deepEqual([entries[0].amount, entries[0].method, entries[0].invoiceId, entries[0].id], [-6500, 'CARD', inv.id, paid.entryId])
    assert.equal(await online.openOnInvoice(db, inv), 0)
    assert.equal(await db.auditLog.count({ where: { entityId: inv.id, action: 'receivables.paid_online' } }), 1)
    // Paid: nothing left to start.
    assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)))?.code, 'ALREADY_PAID')
  })

  it('a payment for a newer invoice pays that invoice, not the oldest one', async () => {
    const userId = await newCustomer()
    const older = await invoiceFor(userId, 3000, '2026-11-01')
    const newer = await invoiceFor(userId, 2000, '2026-12-01')
    await online.startInvoiceCardPayment(newer.id, tokenOf(newer), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: newer.id } })
    captured(attempt.gatewayRef, 2000)
    await online.settleInvoicePayment(attempt.gatewayRef, 'webhook')
    assert.equal(await online.openOnInvoice(db, newer), 0)
    assert.equal(await online.openOnInvoice(db, older), 3000)
    // Now it has been paid towards, the newer invoice cannot be voided.
    assert.equal((await refusal(ar.voidInvoice(actor, newer.id, 'Entered twice')))?.code, 'INVOICE_PAID')
  })

  it('captured a different amount or currency: needs checking, no payment recorded', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 4500)
    await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    gateway.set(attempt.gatewayRef, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 20 })
    await notify(attempt.gatewayRef)
    const after = await db.invoicePayment.findUnique({ where: { id: attempt.id } })
    assert.equal(after.status, 'review')
    assert.ok(after.reviewReason)
    assert.equal((await entriesOf(userId)).filter((e: any) => e.type === 'PAYMENT').length, 0)
    assert.equal(await online.openOnInvoice(db, inv), 4500)
  })

  it('paid after the invoice was voided: recorded as the customer\'s credit, logged for staff', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 1500)
    await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    await ar.voidInvoice(actor, inv.id, 'Wrong customer')
    captured(attempt.gatewayRef, 1500)
    await online.settleInvoicePayment(attempt.gatewayRef, 'webhook')
    const pay = (await entriesOf(userId)).find((e: any) => e.type === 'PAYMENT')
    assert.equal(pay.invoiceId, null)
    assert.equal(await (await import('@/lib/pos-accounts')).accountBalance(db, userId), -1500, 'the customer has 15.00 of credit')
    const log = await db.auditLog.findFirst({ where: { entityId: inv.id, action: 'receivables.paid_online' } })
    assert.equal(JSON.parse(log.metadataJson).overpaid, 1500)
  })

  it('refused: a wrong code, a link turned off or past its last day, a voided invoice, no card gateway', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 1000)
    assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, 'x'.repeat(32), SITE)))?.status, 404)
    await online.setInvoiceLink(actor, inv.id, { on: false })
    assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)))?.status, 410)
    await online.setInvoiceLink(actor, inv.id, { on: true })
    await db.$executeRaw`UPDATE "CustomerInvoice" SET "linkExpiresOn" = '2026-01-01' WHERE "id" = ${inv.id}`
    assert.equal((await online.invoiceForLink(inv.id, tokenOf(inv)))?.state, 'expired')
    assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)))?.status, 410)
    await online.setInvoiceLink(actor, inv.id, { on: true, expiresOn: null })
    await db.setting.update({ where: { key: 'payment.provider' }, data: { value: 'manual' } })
    try { assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)))?.status, 400) } finally { await db.setting.update({ where: { key: 'payment.provider' }, data: { value: 'areeba_mpgs' } }) }
    await ar.voidInvoice(actor, inv.id, 'Not needed')
    assert.equal((await refusal(online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)))?.status, 409)
    assert.equal(await db.invoicePayment.count({ where: { invoiceId: inv.id } }), 0)
  })

  it('the public start route: needs the right code, answers the session', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 1200)
    const post = (token: string) => payRoute.POST(new Request(`${SITE}/api/payments/invoice-pay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${++n % 250}` }, body: JSON.stringify({ id: inv.id, token }) }))
    assert.equal((await post('y'.repeat(32))).status, 404)
    const ok = await post(tokenOf(inv))
    assert.equal(ok.status, 201)
    assert.equal((await ok.json()).checkout.type, 'mpgs')
  })

  it('the return link: signed by the server, back to the invoice with how it went', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 800)
    await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    const get = (q: string) => back.GET(new Request(`${SITE}/api/payments/areeba/invoice-return?${q}`, { headers: { 'x-forwarded-for': `10.7.0.${++n % 250}` } }))
    const forged = await get(`ref=${attempt.gatewayRef}&token=nope&resultIndicator=${attempt.successIndicator}`)
    assert.equal(forged.headers.get('location'), '/')
    const sig = payments.paymentReturnToken(attempt.gatewayRef)
    const wrongIndicator = await get(`ref=${attempt.gatewayRef}&token=${sig}&resultIndicator=nope`)
    assert.match(wrongIndicator.headers.get('location')!, new RegExp(`/bill/${inv.id}/${tokenOf(inv)}\\?payment=failed$`))
    captured(attempt.gatewayRef, 800)
    const ok = await get(`ref=${attempt.gatewayRef}&token=${sig}&resultIndicator=${attempt.successIndicator}`)
    assert.match(ok.headers.get('location')!, new RegExp(`/bill/${inv.id}/${tokenOf(inv)}\\?payment=paid$`))
    assert.equal((await db.invoicePayment.findUnique({ where: { id: attempt.id } })).status, 'paid')
  })

  it('the hourly check settles an attempt nobody came back from', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 900)
    await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    await db.$executeRaw`UPDATE "InvoicePayment" SET "createdAt" = now() - interval '20 minutes' WHERE "id" = ${attempt.id}`
    captured(attempt.gatewayRef, 900)
    const r = await online.settlePendingInvoicePayments()
    assert.ok(r.paid >= 1)
    assert.equal((await db.invoicePayment.findUnique({ where: { id: attempt.id } })).status, 'paid')
  })
  it('the hourly check reaches a new attempt behind more than 50 still-pending older ones', async () => {
    // It used to take only the oldest 50; with that many the gateway still called pending, a newer paid one was never checked.
    const older: string[] = []
    for (let i = 0; i < 55; i++) {
      const inv = await invoiceFor(await newCustomer(), 100 + i)
      await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
      const a = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
      older.push(a.id)
      gateway.set(a.gatewayRef, { status: 'INITIATED', amount: (100 + i) / 100, currency: 'USD' })
    }
    await db.$executeRaw`UPDATE "InvoicePayment" SET "createdAt" = now() - interval '2 hours' WHERE "id" = ANY(${older})`
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 700)
    await online.startInvoiceCardPayment(inv.id, tokenOf(inv), SITE)
    const attempt = await db.invoicePayment.findFirst({ where: { invoiceId: inv.id } })
    await db.$executeRaw`UPDATE "InvoicePayment" SET "createdAt" = now() - interval '20 minutes' WHERE "id" = ${attempt.id}`
    captured(attempt.gatewayRef, 700)
    try {
      const r = await online.settlePendingInvoicePayments()
      assert.ok(r.checked >= 56, `checked ${r.checked}`)
      assert.equal((await db.invoicePayment.findUnique({ where: { id: attempt.id } })).status, 'paid')
    } finally {
      // Leave nothing pending behind for the next run.
      await db.invoicePayment.updateMany({ where: { id: { in: older } }, data: { status: 'failed' } })
    }
  })
})

describe('the link\'s controls', () => {
  it('off and on; a last day; a new link stops the old one', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 700)
    const first = tokenOf(inv)
    assert.equal((await online.invoiceForLink(inv.id, first))?.state, 'on')
    await online.setInvoiceLink(actor, inv.id, { on: false })
    assert.equal((await online.invoiceForLink(inv.id, first))?.state, 'off')
    await online.setInvoiceLink(actor, inv.id, { on: true, expiresOn: '2099-12-31' })
    const on = await online.invoiceForLink(inv.id, first)
    assert.equal(on?.state, 'on')
    assert.equal(on?.invoice.linkExpiresOn?.toISOString().slice(0, 10), '2099-12-31')
    assert.match((await refusal(online.setInvoiceLink(actor, inv.id, { on: true, expiresOn: '2020-01-01' })))!.message, /past/)
    assert.match((await refusal(online.setInvoiceLink(actor, inv.id, { on: true, expiresOn: 'soon' })))!.message, /date/)
    const renewed = await online.renewInvoiceLink(actor, inv.id)
    assert.equal(renewed.linkVersion, 1)
    assert.equal(await online.invoiceForLink(inv.id, first), null, 'the old link opens nothing')
    assert.equal((await online.invoiceForLink(inv.id, access.invoiceViewToken(inv.id, 1)))?.state, 'on')
    assert.equal(await db.auditLog.count({ where: { entityId: inv.id, action: { in: ['receivables.invoice_link_set', 'receivables.invoice_link_renewed'] } } }), 3)
  })

  it('a voided invoice\'s link can still be turned off; nothing else about it changes', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 600)
    await ar.voidInvoice(actor, inv.id, 'Wrong')
    await online.setInvoiceLink(actor, inv.id, { on: false })
    assert.ok((await db.customerInvoice.findUnique({ where: { id: inv.id } })).linkOffAt)
    await assert.rejects(db.customerInvoice.update({ where: { id: inv.id }, data: { notes: 'changed' } }), /already voided/)
  })

  it('the database keeps a paid attempt paid, with its amount', async () => {
    const paid = await db.invoicePayment.findFirst({ where: { status: 'paid', gatewayRef: { startsWith: 'INVPAY-' } } })
    await assert.rejects(db.invoicePayment.update({ where: { id: paid.id }, data: { status: 'failed', entryId: null } }), /stays paid/)
    await assert.rejects(db.invoicePayment.update({ where: { id: paid.id }, data: { amount: 1 } }), /cannot change/)
    await assert.rejects(db.invoicePayment.delete({ where: { id: paid.id } }), /never deleted/)
  })
})

// The whole balance from the account page (docs/balance-payment-2026-12.md): the same attempts with no invoice. Here,
// because this file owns the card settings while it runs.
describe('paying the whole balance from the account page', () => {
  it('one attempt for everything owed; paid, one card payment with no invoice that clears the oldest first', async () => {
    const bal = await import('@/lib/balance-payment')
    const userId = await newCustomer()
    const older = await invoiceFor(userId, 3000, '2026-11-01')
    const newer = await invoiceFor(userId, 2000, '2026-12-01')
    const state = await bal.balancePayState(userId)
    assert.deepEqual([state.owed, state.card], [5000, true])
    const r = await bal.startBalanceCardPayment(userId, SITE!)
    assert.equal(r.amount, 5000)
    const attempt = await db.invoicePayment.findFirst({ where: { userId, invoiceId: null } })
    assert.equal(attempt.status, 'pending')
    // The customer comes back from the gateway: their account page, not an invoice.
    const get = (q: string) => back.GET(new Request(`${SITE}/api/payments/areeba/invoice-return?${q}`, { headers: { 'x-forwarded-for': `10.7.1.${++n % 250}` } }))
    const sig = payments.paymentReturnToken(attempt.gatewayRef)
    captured(attempt.gatewayRef, 5000)
    const ok = await get(`ref=${attempt.gatewayRef}&token=${sig}&resultIndicator=${attempt.successIndicator}`)
    assert.equal(ok.headers.get('location'), '/account/invoices?payment=paid#pay-balance')
    assert.equal((await notify(attempt.gatewayRef)).status, 200)
    const pays = (await entriesOf(userId)).filter((e: any) => e.type === 'PAYMENT')
    assert.equal(pays.length, 1, 'one payment, however it is settled')
    assert.deepEqual([pays[0].amount, pays[0].method, pays[0].invoiceId], [-5000, 'CARD', null])
    assert.deepEqual([await online.openOnInvoice(db, older), await online.openOnInvoice(db, newer)], [0, 0])
    assert.equal(await db.auditLog.count({ where: { entityId: userId, action: 'receivables.paid_online' } }), 1)
    assert.equal((await refusal(bal.startBalanceCardPayment(userId, SITE!)))?.code, 'ALREADY_PAID')
    assert.equal((await bal.balancePayState(userId)).card, false, 'nothing owed: no card button')
  })

  it('only the oldest is cleared when the balance grew after the attempt started; staff can ask the bank; another customer cannot check it', async () => {
    const bal = await import('@/lib/balance-payment')
    const userId = await newCustomer()
    const older = await invoiceFor(userId, 1500, '2026-10-01')
    await bal.startBalanceCardPayment(userId, SITE!)
    const attempt = await db.invoicePayment.findFirst({ where: { userId, invoiceId: null } })
    const later = await invoiceFor(userId, 900, '2026-12-01')
    assert.equal((await refusal(bal.checkBalancePayment(actor, await newCustomer(), attempt.id)))?.status, 404)
    captured(attempt.gatewayRef, 1500)
    assert.equal((await bal.checkBalancePayment(actor, userId, attempt.id))?.status, 'paid')
    assert.deepEqual([await online.openOnInvoice(db, older), await online.openOnInvoice(db, later)], [0, 900])
    assert.equal((await bal.balancePayState(userId)).owed, 900)
  })
})

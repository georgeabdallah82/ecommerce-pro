import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Transfer receipts sent from an invoice's link, on a real PostgreSQL (docs/invoice-transfer-proof-2026-12.md). Pictures
// go to the local private folder (no R2 in tests); emails are not sent (no email key).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
delete process.env.RESEND_API_KEY

const stamp = `PRF${Date.now()}`
// Only the transfer settings: the card setting is left alone, because tests/db/invoice-online.dbtest.ts runs at the
// same time and needs card payments on.
const KEYS = ['payment.bank', 'payment.bank.name', 'payment.bank.iban']
let db: any, ar: typeof import('@/lib/receivables-server'), proofs: typeof import('@/lib/invoice-proof'), online: typeof import('@/lib/invoice-online'), access: typeof import('@/lib/invoice-access'), route: typeof import('@/app/api/payments/invoice-proof/route')
let actor: { id: string }
let saved: any[] = []
let n = 0
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Transfer ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const invoiceFor = async (userId: string, cents: number) => (await ar.createInvoice(actor, { userId, issuedOn: new Date().toISOString().slice(0, 10), lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] })).invoice
const upload = (inv: { id: string }, extra: Record<string, string> = {}, file: Uint8Array = PNG, token = access.invoiceViewToken(inv.id)) => {
  const form = new FormData()
  form.set('id', inv.id); form.set('token', token); form.set('file', new Blob([file as Uint8Array<ArrayBuffer>], { type: 'image/png' }), 'receipt.png')
  for (const [k, v] of Object.entries(extra)) form.set(k, v)
  return route.POST(new Request('http://127.0.0.1:8787/api/payments/invoice-proof', { method: 'POST', body: form, headers: { 'x-forwarded-for': `10.5.${n % 250}.${++n % 250}` } }))
}
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code } } }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); proofs = await import('@/lib/invoice-proof'); online = await import('@/lib/invoice-online'); access = await import('@/lib/invoice-access')
  route = await import('@/app/api/payments/invoice-proof/route')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Proof test', role: 'ADMIN', passwordHash: 'x' } })).id }
  saved = await db.setting.findMany({ where: { key: { in: KEYS } } })
  for (const [key, value] of [['payment.bank', 'true'], ['payment.bank.name', 'Test Bank'], ['payment.bank.iban', 'LB00 0000']]) await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
})
after(async () => {
  await db.setting.deleteMany({ where: { key: { in: KEYS } } })
  for (const row of saved) await db.setting.create({ data: { key: row.key, value: row.value } })
  await db.$disconnect?.()
})

describe('a transfer receipt from the invoice link', () => {
  it('the customer sends a screenshot and the amount; staff approve: one bank transfer payment for that invoice', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 6500)
    const res = await upload(inv, { amount: '65.00', note: 'Whish ref 123' })
    assert.equal(res.status, 201)
    const [p] = await proofs.proofsFor(inv.id)
    assert.deepEqual([p.status, p.statedAmount, p.note], ['waiting', 6500, 'Whish ref 123'])
    assert.equal(await db.auditLog.count({ where: { entityId: inv.id, action: 'receivables.transfer_proof_sent' } }), 1)
    const r = await proofs.approveInvoiceProof(actor, inv.id, p.id, undefined)
    assert.equal(r.proof.amount, 6500)
    const entry = await db.customerAccountEntry.findUnique({ where: { id: r.proof.entryId } })
    assert.deepEqual([entry.type, entry.amount, entry.method, entry.invoiceId], ['PAYMENT', -6500, 'BANK_TRANSFER', inv.id])
    assert.equal(await online.openOnInvoice(db, inv), 0)
    assert.equal((await refusal(proofs.approveInvoiceProof(actor, inv.id, p.id, 6500)))?.code, 'PROOF_CHECKED', 'approved once')
    // Paid: no more receipts.
    assert.equal((await upload(inv)).status, 409)
  })

  it('staff can record a different amount than stated; the rest stays due', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 10000)
    await upload(inv, { amount: '100' })
    const [p] = await proofs.proofsFor(inv.id)
    const r = await proofs.approveInvoiceProof(actor, inv.id, p.id, 4000)
    assert.deepEqual([r.proof.amount, r.dueAfter], [4000, 6000])
    assert.equal(await online.openOnInvoice(db, inv), 6000)
  })

  it('rejected with a reason: nothing recorded; the customer can send another', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 3000)
    await upload(inv)
    const [p] = await proofs.proofsFor(inv.id)
    assert.match((await refusal(proofs.rejectInvoiceProof(actor, inv.id, p.id, '')))!.message, /Say why/)
    await proofs.rejectInvoiceProof(actor, inv.id, p.id, 'Not our account')
    assert.equal((await db.invoicePaymentProof.findUnique({ where: { id: p.id } })).status, 'rejected')
    assert.equal(await db.customerAccountEntry.count({ where: { userId, type: 'PAYMENT' } }), 0)
    assert.equal((await upload(inv)).status, 201)
  })

  it('refused: a wrong code, not a picture, more than 3 waiting, transfers turned off', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 2000)
    assert.equal((await upload(inv, {}, PNG, 'x'.repeat(32))).status, 404)
    assert.equal((await upload(inv, {}, new TextEncoder().encode('<script>alert(1)</script>'))).status, 400)
    for (let i = 0; i < 3; i++) assert.equal((await upload(inv)).status, 201)
    assert.equal((await upload(inv)).status, 429)
    const other = await invoiceFor(userId, 2000)
    await db.setting.update({ where: { key: 'payment.bank' }, data: { value: 'false' } })
    try { assert.equal((await upload(other)).status, 409) } finally { await db.setting.update({ where: { key: 'payment.bank' }, data: { value: 'true' } }) }
    assert.equal(await db.invoicePaymentProof.count({ where: { invoiceId: other.id } }), 0, 'a refused upload leaves nothing behind')
  })

  it('approved after the invoice was voided: the customer\'s credit', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 1500)
    await upload(inv, { amount: '15' })
    await ar.voidInvoice(actor, inv.id, 'Wrong price')
    const [p] = await proofs.proofsFor(inv.id)
    const r = await proofs.approveInvoiceProof(actor, inv.id, p.id, undefined)
    assert.equal(r.overpaid, 1500)
    assert.equal((await db.customerAccountEntry.findUnique({ where: { id: r.proof.entryId } })).invoiceId, null)
  })

  it('the database keeps a checked receipt as it was decided', async () => {
    const p = await db.invoicePaymentProof.findFirst({ where: { status: 'approved' } })
    await assert.rejects(db.invoicePaymentProof.update({ where: { id: p.id }, data: { status: 'rejected', entryId: null, amount: null } }), /already checked/)
    await assert.rejects(db.invoicePaymentProof.delete({ where: { id: p.id } }), /never deleted/)
  })
})

// A receipt for the whole balance from the account page (docs/balance-payment-2026-12.md). Here, because this file
// owns the transfer settings while it runs.
describe('a transfer receipt for the whole balance', () => {
  it('the customer sends it; staff approve it on their statement: one bank transfer payment with no invoice', async () => {
    const bal = await import('@/lib/balance-payment')
    const userId = await newCustomer()
    const older = await invoiceFor(userId, 4000)
    const newer = await invoiceFor(userId, 1000)
    const state = await bal.balancePayState(userId)
    assert.equal(state.owed, 5000)
    assert.ok(state.bank, 'transfers are on')
    const p = await bal.addBalanceProof(userId, { key: `test/${stamp}-${++n}.png`, contentType: 'image/png', sizeBytes: 16 }, { statedAmount: '50', note: 'ref 77' })
    assert.deepEqual([p.invoiceId, p.statedAmount, p.note], [null, 5000, 'ref 77'])
    assert.equal((await bal.balancePayState(userId)).waitingProofs, 1)
    const list = await proofs.waitingProofList()
    const row = list.find(x => x.id === p.id)!
    assert.deepEqual([row.invoiceId, row.userId, row.customer], [null, userId, `Transfer ${n - 1}`])
    // Not this customer's, or through an invoice: not found.
    assert.equal((await refusal(proofs.approveBalanceProof(actor, await newCustomer(), p.id, 5000)))?.message, 'Receipt not found.')
    assert.equal((await refusal(proofs.approveInvoiceProof(actor, older.id, p.id, 5000)))?.message, 'Receipt not found.')
    const r = await proofs.approveBalanceProof(actor, userId, p.id, undefined)
    assert.deepEqual([r.proof.amount, r.overpaid], [5000, 0])
    const pay = await db.customerAccountEntry.findFirst({ where: { userId, type: 'PAYMENT' } })
    assert.deepEqual([pay.amount, pay.method, pay.invoiceId, pay.id], [-5000, 'BANK_TRANSFER', null, r.proof.entryId])
    assert.deepEqual([await online.openOnInvoice(db, older), await online.openOnInvoice(db, newer)], [0, 0])
    assert.equal((await refusal(proofs.approveBalanceProof(actor, userId, p.id, 5000)))?.code, 'PROOF_CHECKED')
    assert.equal((await bal.balanceProofsFor(userId))[0].status, 'approved')
  })

  it('nothing owed: no receipt; a rejected one says why; at most three wait at once', async () => {
    const bal = await import('@/lib/balance-payment')
    const free = await newCustomer()
    assert.match((await refusal(bal.addBalanceProof(free, { key: `test/${stamp}-${++n}.png`, contentType: 'image/png', sizeBytes: 16 }, {})))!.message, /nothing to pay/)
    const userId = await newCustomer()
    await invoiceFor(userId, 2500)
    const sent: { id: string }[] = []
    for (let i = 0; i < 3; i++) sent.push(await bal.addBalanceProof(userId, { key: `test/${stamp}-${++n}.png`, contentType: 'image/png', sizeBytes: 16 }, {}))
    assert.equal((await refusal(bal.addBalanceProof(userId, { key: `test/${stamp}-${++n}.png`, contentType: 'image/png', sizeBytes: 16 }, {})))?.code, 'PROOF_LIMIT')
    await proofs.rejectBalanceProof(actor, userId, sent[0].id, 'Nothing arrived')
    const rows = await bal.balanceProofsFor(userId)
    assert.equal(rows.find(x => x.id === sent[0].id)!.rejectReason, 'Nothing arrived')
    assert.equal((await bal.balancePayState(userId)).owed, 2500)
  })
})

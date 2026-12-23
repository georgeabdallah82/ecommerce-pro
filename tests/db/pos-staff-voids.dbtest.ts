import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Per-employee POS settings, void history and the day report's voids (lib/pos-staff.ts, lib/pos-voids.ts,
// docs/pos-staff-voids-2026-12.md) on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (STV-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `STV-${Date.now()}`
const T = 'stv-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), staff: typeof import('@/lib/pos-staff'), voids: typeof import('@/lib/pos-voids'), history: typeof import('@/lib/pos-history'), activity: typeof import('@/lib/pos-activity')
let productId = '', variantProductId = '', variantId = '', registerA = '', registerB = ''
let seller: any, other: any, owner: any, support: any, customer: any
let n = 0
const ref = () => `${stamp}-${++n}`.replace(/[^A-Za-z0-9_-]/g, '')
// The store's day (its own timezone), as the POS reports count it -- not the UTC date, which differs around midnight.
let storeZone = 'UTC'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: storeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  storeZone = await (await import('@/lib/store-timezone')).getStoreTimezone()
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); staff = await import('@/lib/pos-staff'); voids = await import('@/lib/pos-voids')
  history = await import('@/lib/pos-history'); activity = await import('@/lib/pos-activity')
  productId = (await db.product.create({ data: { name: `${stamp} lamp`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const vp = await db.product.create({ data: { name: `${stamp} shirt`, slug: `${stamp.toLowerCase()}-shirt`, sku: `${stamp}-SH`, basePrice: 2000, status: 'ACTIVE', variants: { create: { name: 'Large', sku: `${stamp}-SH-L`, price: 2500, optionJson: '{}' } } }, include: { variants: true } })
  variantProductId = vp.id; variantId = vp.variants[0].id
  const make = (tag: string, role: string, name: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true, staffRoleId: true } })
  seller = await make('seller', 'MANAGER', 'Rana Stv'); other = await make('other', 'MANAGER', 'Sami Stv'); owner = await make('owner', 'SUPER_ADMIN', 'Owner Stv')
  support = await make('support', 'SUPPORT', 'Help Stv'); customer = await make('customer', 'CUSTOMER', 'Maya Stv')
  registerA = (await db.posRegister.create({ data: { name: `${stamp} A` } })).id
  registerB = (await db.posRegister.create({ data: { name: `${stamp} B` } })).id
})

after(async () => {
  const people = [seller, other, owner, support, customer].map(u => u?.id).filter(Boolean)
  await db.posVoid.deleteMany({ where: { cashierId: { in: people } } })
  await db.setting.deleteMany({ where: { key: { in: people.map(staff.staffKey) } } })
  await db.posShift.deleteMany({ where: { registerId: { in: [registerA, registerB] } } })
  await db.posRegister.deleteMany({ where: { id: { in: [registerA, registerB] } } })
  await db.productVariant.deleteMany({ where: { productId: variantProductId } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: [productId, variantProductId] } } })
  await db.product.deleteMany({ where: { id: { in: [productId, variantProductId] } } })
  await db.user.deleteMany({ where: { id: { in: people } } })
  await db.$disconnect?.()
})

describe('per-employee POS settings', () => {
  it('a personal discount limit replaces the shop\'s; empty goes back to the shop\'s; the owner has none', async () => {
    assert.equal(await staff.discountLimitForUser(seller, 20), 20)
    await staff.setStaffPos(seller.id, { discountLimit: 5, registers: [] })
    assert.equal(await staff.discountLimitForUser(seller, 20), 5)
    assert.equal(await staff.discountLimitForUser(other, 20), 20, 'someone else keeps the shop\'s')
    // Priced with that limit: 10% is refused for this person, as at the cart and sale routes.
    const limit = await staff.discountLimitForUser(seller, 20)
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], { type: 'percent', value: 10 } as any, { canDiscount: true, discountLimit: limit }), (e: any) => e.code === 'DISCOUNT_LIMIT')
    await staff.setStaffPos(seller.id, { discountLimit: '', registers: [] })
    assert.equal(await staff.discountLimitForUser(seller, 20), 20)
    await staff.setStaffPos(owner.id, { discountLimit: 1, registers: [] })
    assert.equal(await staff.discountLimitForUser(owner, 20), null)
  })

  it('refuses a limit out of range, a register that does not exist, and a customer', async () => {
    await assert.rejects(staff.setStaffPos(seller.id, { discountLimit: 150 }), /0 to 100/)
    await assert.rejects(staff.setStaffPos(seller.id, { discountLimit: -1 }), /0 to 100/)
    await assert.rejects(staff.setStaffPos(seller.id, { registers: ['no-such-register'] }), /no longer exists/)
    await assert.rejects(staff.setStaffPos(customer.id, { discountLimit: 5 }), /not available/)
    assert.deepEqual(staff.parseStaffPos('{"discountLimit": 12.6, "registers": ["a", "a", ""]}'), { discountLimit: 13, registers: ['a'] })
    assert.deepEqual(staff.parseStaffPos('not json'), { discountLimit: null, registers: [] })
  })

  it('a person kept to some registers cannot open another; with none set they may open any', async () => {
    await staff.setStaffPos(seller.id, { registers: [registerA] })
    await assert.rejects(shifts.openShift(seller.id, { registerId: registerB, terminalId: T, openingUsd: 0, openingLbp: 0 }), /not set up to use this register/)
    assert.equal(await db.posShift.count({ where: { cashierId: seller.id } }), 0)
    await shifts.openShift(seller.id, { registerId: registerA, terminalId: T, openingUsd: 0, openingLbp: 0 })
    assert.equal(await staff.mayUseRegister(other.id, registerB), true)
  })

  it('the Employees list shows who can sell, not who cannot', async () => {
    const { staff: list, registers } = await staff.posStaff()
    const ids = list.map(p => p.id)
    assert.ok(ids.includes(seller.id) && ids.includes(other.id) && ids.includes(owner.id))
    assert.ok(!ids.includes(support.id), 'Support has no POS permission'); assert.ok(!ids.includes(customer.id))
    const me = list.find(p => p.id === seller.id)!
    assert.deepEqual(me.registers, [registerA]); assert.equal(me.canDiscount, true); assert.equal(list.find(p => p.id === owner.id)!.owner, true)
    assert.ok(registers.some(r => r.id === registerB))
    assert.ok(!('passwordHash' in me))
  })
})

describe('void history', () => {
  it('records what left the cart at the shop\'s own price, on the open shift', async () => {
    const r = ref()
    const out = await voids.recordVoid(seller.id, { kind: 'LINE_REMOVED', terminalId: T, clientRef: r, items: [{ productId, quantity: 2, unitPrice: 1 }, { productId: variantProductId, variantId, quantity: 1 }] })
    assert.deepEqual(out, { recorded: 2, replay: false })
    const rows = await db.posVoid.findMany({ where: { clientRef: { startsWith: `${r}:` } }, orderBy: { clientRef: 'asc' } })
    assert.equal(rows[0].unitPrice, 1000, 'the price the screen sent is ignored'); assert.equal(rows[0].value, 2000)
    assert.equal(rows[1].unitPrice, 2500); assert.equal(rows[1].name, `${stamp} shirt — Large`)
    const shift = await shifts.activeShift(seller.id)
    assert.ok(rows.every((x: any) => x.shiftId === shift!.id && x.terminalId === T))
  })

  it('sent again, it is recorded once; nonsense is refused or skipped', async () => {
    const r = ref()
    await voids.recordVoid(other.id, { kind: 'CART_CLEARED', clientRef: r, items: [{ productId, quantity: 3 }] })
    assert.deepEqual(await voids.recordVoid(other.id, { kind: 'CART_CLEARED', clientRef: r, items: [{ productId, quantity: 3 }] }), { recorded: 0, replay: true })
    assert.equal(await db.posVoid.count({ where: { clientRef: { startsWith: `${r}:` } } }), 1)
    await assert.rejects(voids.recordVoid(other.id, { kind: 'SOLD', clientRef: ref(), items: [{ productId, quantity: 1 }] }), /Unknown kind/)
    await assert.rejects(voids.recordVoid(other.id, { kind: 'QTY_REDUCED', clientRef: 'x', items: [{ productId, quantity: 1 }] }), /reference/)
    await assert.rejects(voids.recordVoid(other.id, { kind: 'QTY_REDUCED', clientRef: ref(), items: [{ productId, quantity: 0 }, { productId, quantity: -4 }] }), /Nothing to record/)
    assert.deepEqual(await voids.recordVoid(other.id, { kind: 'QTY_REDUCED', clientRef: ref(), items: [{ productId: 'gone', quantity: 1 }] }), { recorded: 0, replay: false })
    // Stock never moves for a void.
    assert.equal((await db.inventoryItem.findFirst({ where: { productId } })).quantity, 50)
  })

  it('the Void history list and the day report show them, by cashier and by kind', async () => {
    const h: any = await history.posHistory('voids', { from: today(), to: today() })
    const mine = h.rows.filter((x: any) => [seller.id, other.id].includes(x.cashierId))
    assert.equal(mine.length, 3)
    const cleared: any = await history.posHistory('voids', { from: today(), to: today(), kind: 'CART_CLEARED', cashier: 'Sami Stv' })
    assert.equal(cleared.rows.length, 1); assert.equal(cleared.rows[0].value, 3000)
    const found: any = await history.posHistory('voids', { from: today(), to: today(), q: 'large' })
    assert.ok(found.rows.some((x: any) => x.name.endsWith('Large')))
    const day: any = await activity.posDayReport(today())
    const rana = day.voids.byCashier.find((x: any) => x.cashierId === seller.id)
    assert.equal(rana.count, 2); assert.equal(rana.value, 4500); assert.equal(rana.items, 3)
  })
})

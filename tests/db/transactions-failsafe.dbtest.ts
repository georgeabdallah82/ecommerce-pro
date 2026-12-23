import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Every db.$transaction is all or nothing (lib/prisma.ts runInteractiveTransaction, docs/remediation-2026-12.md), on a
// real PostgreSQL:   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `TXF-${Date.now()}`
let db: any, prisma: typeof import('@/lib/prisma')
const key = (s: string) => `${stamp}:${s}`

before(async () => { prisma = await import('@/lib/prisma'); db = guardWrites(prisma.db) })
beforeEach(() => prisma.resetTransactionState())
after(async () => {
  await db.setting.deleteMany({ where: { key: { startsWith: stamp } } })
  await db.$disconnect?.()
})

describe('a transaction is all or nothing', () => {
  it('an error inside undoes every write it made', async () => {
    await assert.rejects(db.$transaction(async (tx: any) => {
      await tx.setting.create({ data: { key: key('a'), value: '1' } })
      throw new Error('Out of stock')
    }), /Out of stock/)
    assert.equal(await db.setting.count({ where: { key: key('a') } }), 0)
  })

  it('a transaction that times out part-way keeps nothing and is not run again step by step', async () => {
    let runs = 0
    await assert.rejects(db.$transaction(async (tx: any) => {
      runs++
      await tx.setting.create({ data: { key: key(`slow-${runs}`), value: '1' } })
      await new Promise(resolve => setTimeout(resolve, 400))
      await tx.setting.create({ data: { key: key(`slow-after-${runs}`), value: '1' } })
    }, { timeout: 100 }), (e: any) => e instanceof prisma.TransactionUnavailableError)
    assert.equal(runs, 1, 'ran once')
    assert.equal(await db.setting.count({ where: { key: { startsWith: key('slow') } } }), 0, 'nothing kept')
  })

  it('two transactions racing on the same row: both changes land, none is lost', async () => {
    await db.setting.create({ data: { key: key('counter'), value: '0' } })
    const bump = () => db.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT 1 FROM "Setting" WHERE "key" = ${key('counter')} FOR UPDATE`
      const row = await tx.setting.findUnique({ where: { key: key('counter') } })
      await tx.setting.update({ where: { key: key('counter') }, data: { value: String(Number(row.value) + 1) } })
    })
    await Promise.all(Array.from({ length: 10 }, bump))
    assert.equal((await db.setting.findUnique({ where: { key: key('counter') } })).value, '10')
  })
})

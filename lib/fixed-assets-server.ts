import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { PAID_FROM, schedule, standing, type PaidFrom } from '@/lib/fixed-assets'

// Fixed assets, the database side (docs/erp-budgets-assets-2026-12.md). Writes run in one transaction with their
// activity log entry; the books follow on their next update (lib/accounting-sync.ts assetPostings). The database
// refuses deleting an asset, changing a voided one, or the money of one sold or scrapped (migration erp_budgets_assets).

type Tx = Prisma.TransactionClient
type Actor = { id: string }
const MAX = 1_000_000_000
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const validDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const today = () => new Date().toISOString().slice(0, 10)
const iso = (d: Date | null) => d ? d.toISOString().slice(0, 10) : null
const log = (tx: Tx, actorId: string, action: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity: 'FixedAsset', entityId, metadataJson: JSON.stringify(metadata) } })

function day(v: unknown, label: string) {
  if (!validDay(v)) throw userError(`${label} must be a date.`, 400)
  const d = String(v)
  if (d > today()) throw userError(`${label} cannot be in the future.`, 400)
  if (d < '1990-01-01') throw userError(`${label} is too far back.`, 400)
  return d
}
function cents(v: unknown, label: string, min = 0) {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > MAX) throw userError(`Enter ${label}.`, 400)
  return n
}

export type AssetInput = { name?: unknown; category?: unknown; purchasedOn?: unknown; cost?: unknown; salvageValue?: unknown; usefulLifeMonths?: unknown; paidFrom?: unknown; notes?: unknown }
function readAsset(input: AssetInput) {
  const name = text(input.name, 120)
  if (name.length < 2) throw userError('Name the asset.', 400)
  const cost = cents(input.cost, 'what it cost', 1)
  const salvageValue = cents(input.salvageValue ?? 0, 'what it will be worth at the end (0 if nothing)')
  if (salvageValue >= cost) throw userError('What it will be worth at the end must be less than what it cost.', 400)
  const life = Number(input.usefulLifeMonths)
  if (!Number.isInteger(life) || life < 1 || life > 600) throw userError('Its useful life is 1 to 600 months.', 400)
  const paidFrom = String(input.paidFrom) as PaidFrom
  if (!PAID_FROM.includes(paidFrom)) throw userError('Say where the money came from.', 400)
  return { name, category: text(input.category, 60) || null, purchasedOn: day(input.purchasedOn, 'The purchase date'), cost, salvageValue, usefulLifeMonths: life, paidFrom, notes: text(input.notes, 500) || null }
}

export async function listAssets() {
  const [assets, currency] = await Promise.all([db.fixedAsset.findMany({ orderBy: [{ purchasedOn: 'desc' }, { number: 'desc' }] }), getStoreCurrency()])
  const rows = assets.map(a => ({
    id: a.id, number: a.number, name: a.name, category: a.category, purchasedOn: iso(a.purchasedOn)!, cost: a.cost, salvageValue: a.salvageValue, usefulLifeMonths: a.usefulLifeMonths,
    paidFrom: a.paidFrom, notes: a.notes, disposedOn: iso(a.disposedOn), disposalProceeds: a.disposalProceeds, disposalTo: a.disposalTo, voidedAt: a.voidedAt?.toISOString() ?? null, voidReason: a.voidReason,
    ...standing(a), schedule: schedule(a),
  }))
  const live = rows.filter(r => r.status === 'IN_USE')
  return { currency, rows, totals: { cost: live.reduce((n, r) => n + r.cost, 0), accumulated: live.reduce((n, r) => n + r.accumulated, 0), bookValue: live.reduce((n, r) => n + r.bookValue, 0), thisYear: rows.filter(r => r.status !== 'VOID').reduce((n, r) => n + r.thisYear, 0), monthly: live.filter(r => r.monthsLeft > 0).reduce((n, r) => n + r.monthly, 0) } }
}

export async function createAsset(actor: Actor, input: AssetInput) {
  const a = readAsset(input)
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('fixedAsset', 1, now())
      ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
    const asset = await tx.fixedAsset.create({ data: { ...a, number: `FA-${String(rows[0].value).padStart(5, '0')}`, purchasedOn: new Date(`${a.purchasedOn}T00:00:00Z`), createdById: actor.id } })
    await log(tx, actor.id, 'fixed_asset.created', asset.id, { number: asset.number, name: a.name, cost: a.cost, life: a.usefulLifeMonths, paidFrom: a.paidFrom })
    return asset
  })
}

// A correction (a wrong cost, life or date). The books post the difference on their next update.
export async function updateAsset(actor: Actor, id: unknown, input: AssetInput) {
  const a = readAsset(input)
  return db.$transaction(async tx => {
    const before = await tx.fixedAsset.findUnique({ where: { id: text(id, 40) } })
    if (!before) throw userError('Asset not found.', 404)
    const asset = await tx.fixedAsset.update({ where: { id: before.id }, data: { ...a, purchasedOn: new Date(`${a.purchasedOn}T00:00:00Z`) } })
    await log(tx, actor.id, 'fixed_asset.updated', asset.id, { number: asset.number, before: { cost: before.cost, salvage: before.salvageValue, life: before.usefulLifeMonths, purchasedOn: iso(before.purchasedOn), paidFrom: before.paidFrom }, after: { cost: a.cost, salvage: a.salvageValue, life: a.usefulLifeMonths, purchasedOn: a.purchasedOn, paidFrom: a.paidFrom } })
    return asset
  })
}

// Sold (proceeds above 0) or scrapped (0): depreciation stops the month it went; the books record the gain or loss.
export async function disposeAsset(actor: Actor, id: unknown, input: { disposedOn?: unknown; proceeds?: unknown; to?: unknown }) {
  const disposedOn = day(input.disposedOn, 'The date it went')
  const proceeds = cents(input.proceeds ?? 0, 'what it was sold for (0 if scrapped)')
  const to = String(input.to || 'cash')
  if (!['bank', 'cash'].includes(to)) throw userError('Say where the money went.', 400)
  return db.$transaction(async tx => {
    const before = await tx.fixedAsset.findUnique({ where: { id: text(id, 40) } })
    if (!before) throw userError('Asset not found.', 404)
    if (before.disposedOn) throw userError('This asset was already sold or scrapped.', 409)
    if (disposedOn < iso(before.purchasedOn)!) throw userError('It cannot go before it was bought.', 400)
    const asset = await tx.fixedAsset.update({ where: { id: before.id }, data: { disposedOn: new Date(`${disposedOn}T00:00:00Z`), disposalProceeds: proceeds, disposalTo: to } })
    await log(tx, actor.id, 'fixed_asset.disposed', asset.id, { number: asset.number, disposedOn, proceeds, to })
    return asset
  })
}

// Entered by mistake: voided with a reason; the books reverse everything it posted.
export async function voidAsset(actor: Actor, id: unknown, reason: unknown) {
  const why = text(reason, 200)
  if (why.length < 3) throw userError('Say why it is voided.', 400)
  return db.$transaction(async tx => {
    const before = await tx.fixedAsset.findUnique({ where: { id: text(id, 40) } })
    if (!before) throw userError('Asset not found.', 404)
    if (before.voidedAt) throw userError('This asset was already voided.', 409)
    const asset = await tx.fixedAsset.update({ where: { id: before.id }, data: { voidedAt: new Date(), voidReason: why } })
    await log(tx, actor.id, 'fixed_asset.voided', asset.id, { number: asset.number, reason: why })
    return asset
  })
}

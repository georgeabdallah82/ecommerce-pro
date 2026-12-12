import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// The shop's LBP-per-USD rate (docs/pos-registers-2026-12.md). One rate the owner (or staff with "Set the exchange
// rate") sets, kept with its whole history: each sale and each shift stores the rate it used, so a new rate never
// changes a past sale, a past drawer count or a past report.
export const LBP_STEP_KEY = 'pos.lbp.step'
export const DEFAULT_LBP_STEP = 1000
export const MIN_RATE = 1_000
export const MAX_RATE = 10_000_000

export function parseLbpStep(raw: unknown): number {
  const n = Math.round(Number(raw))
  return raw === undefined || raw === null || raw === '' || !Number.isFinite(n) || n < 1 ? DEFAULT_LBP_STEP : Math.min(1_000_000, n)
}

export type Rate = { id: string; lbpPerUsd: number; effectiveAt: Date }

// The rate in force now: the latest one whose time has come.
export async function currentRate(client: any = db): Promise<Rate | null> {
  return client.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], select: { id: true, lbpPerUsd: true, effectiveAt: true } })
}

export async function rateHistory(take = 30) {
  return db.posExchangeRate.findMany({ orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], take, select: { id: true, lbpPerUsd: true, effectiveAt: true, setById: true, note: true, createdAt: true } })
}

export function validRate(raw: unknown): number {
  const n = Math.round(Number(String(raw ?? '').replace(/[,\s]/g, '')))
  if (!Number.isSafeInteger(n) || n < MIN_RATE || n > MAX_RATE) throw userError(`Enter the rate as pounds for one dollar, between ${MIN_RATE.toLocaleString('en-US')} and ${MAX_RATE.toLocaleString('en-US')}.`)
  return n
}

// A new rate, in force from now (or from a later time). Past rates are never changed or removed.
export async function setRate(actorId: string, rawRate: unknown, opts: { effectiveAt?: unknown; note?: unknown } = {}) {
  const lbpPerUsd = validRate(rawRate)
  let effectiveAt = new Date()
  if (opts.effectiveAt) {
    const when = new Date(String(opts.effectiveAt))
    if (Number.isNaN(when.getTime())) throw userError('That date and time is not valid.')
    if (when.getTime() < Date.now() - 60_000) throw userError('A rate cannot start in the past: past sales keep the rate they used.')
    effectiveAt = when
  }
  return db.posExchangeRate.create({ data: { lbpPerUsd, effectiveAt, setById: actorId, note: String(opts.note ?? '').trim().slice(0, 200) || null } })
}

export async function getLbpStep(): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: LBP_STEP_KEY } }).catch(() => null)
  return parseLbpStep(row?.value)
}

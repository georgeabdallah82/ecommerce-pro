// Staff time, the arithmetic (docs/erp-approvals-staff-time-2026-12.md). No database here.
// - Hours: the minutes of each stint that fall inside the dates asked for; a stint still open counts up to now.
// - A stint over 14 hours is flagged: usually a forgotten clock-out for a manager to correct.
// - Commission: a rate (in hundredths of a percent) of what the person rang up at the till, without tax, less what
//   was refunded on those sales in the same dates.

export const LONG_STINT_MINUTES = 14 * 60
export const MAX_COMMISSION_BPS = 5000
export const COMMISSION_KEY = 'staff.commission'

export type Stint = { id: string; userId: string; clockIn: Date | string; clockOut: Date | string | null }

export function minutesInRange(s: Stint, from: Date, to: Date, now: Date) {
  const start = Math.max(new Date(s.clockIn).getTime(), from.getTime())
  const end = Math.min(s.clockOut ? new Date(s.clockOut).getTime() : now.getTime(), to.getTime())
  return Math.max(0, Math.floor((end - start) / 60_000))
}

export function stintMinutes(s: Stint, now: Date) {
  return Math.max(0, Math.floor(((s.clockOut ? new Date(s.clockOut).getTime() : now.getTime()) - new Date(s.clockIn).getTime()) / 60_000))
}

export function summarizeHours(stints: Stint[], from: Date, to: Date, now: Date) {
  const out = new Map<string, { minutes: number; days: Set<string>; long: number; open: boolean }>()
  for (const s of stints) {
    const m = minutesInRange(s, from, to, now)
    const row = out.get(s.userId) || { minutes: 0, days: new Set<string>(), long: 0, open: false }
    row.minutes += m
    if (m > 0) row.days.add(new Date(s.clockIn).toISOString().slice(0, 10))
    if (stintMinutes(s, now) > LONG_STINT_MINUTES) row.long++
    if (!s.clockOut) row.open = true
    out.set(s.userId, row)
  }
  return new Map([...out].map(([k, v]) => [k, { minutes: v.minutes, days: v.days.size, long: v.long, open: v.open }]))
}

export const hoursLabel = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

// Rates saved as { "<userId>": bps }, read safely.
export function readRates(value: string | null | undefined): Record<string, number> {
  let raw: unknown = {}
  try { raw = JSON.parse(value || '{}') } catch { raw = {} }
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as object)) {
    const n = Math.trunc(Number(v))
    if (/^[A-Za-z0-9_-]{1,40}$/.test(k) && Number.isFinite(n) && n > 0 && n <= MAX_COMMISSION_BPS) out[k] = n
  }
  return out
}

export function commission(netSales: number, refunds: number, bps: number) {
  const base = Math.max(0, netSales - refunds)
  return { base, amount: Math.round((base * Math.max(0, Math.min(bps, MAX_COMMISSION_BPS))) / 10_000) }
}

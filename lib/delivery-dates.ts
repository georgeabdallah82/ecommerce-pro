// Dated delivery promise: turns an area's delivery time ("Beirut | 2–3 days" in Settings › Delivery areas)
// into the days it arrives ("Arrives Tue 9 – Thu 11 Dec"). Couriers here don't deliver on Sundays, so
// days are counted Monday to Saturday, starting tomorrow. A time the store wrote some other way
// ("Next week", "Call us") has no dates and is shown as written.

export type EtaDays = { min: number; max: number }

const WORD_DAYS: Record<string, number> = { 'same day': 0, today: 0, tomorrow: 1, 'next day': 1, 'اليوم': 0, 'غداً': 1, 'غدا': 1 }

export function parseEta(eta: string | null | undefined): EtaDays | null {
  // "Within 2 days" reads as "2 days".
  const text = String(eta || '').trim().toLowerCase().replace(/^(?:within|in|up to)\s+/, '')
  if (!text) return null
  if (text in WORD_DAYS) return { min: WORD_DAYS[text], max: WORD_DAYS[text] }
  // "2–3 days", "2-3 business days", "3 days", "1 day", "2 to 3 days" (Western or Arabic digits).
  const digits = text.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
  const m = digits.match(/^(\d{1,2})\s*(?:[-\u2013\u2014]|to|\u0625\u0644\u0649|\u0627\u0644\u0649)?\s*(\d{1,2})?\s*(?:working |business )?(?:days?|\u0623\u064a\u0627\u0645|\u064a\u0648\u0645|\u064a\u0648\u0645\u064a\u0646)/)
  if (!m) {
    // "24–48 hours", "48 hours": whole days, rounded up.
    const h = digits.match(/^(\d{1,3})\s*(?:[-\u2013\u2014]|to)?\s*(\d{1,3})?\s*(?:hours?|hrs?|h)$/)
    if (!h) return null
    const lo = Math.ceil(Number(h[1]) / 24), hi = Math.ceil(Number(h[2] || h[1]) / 24)
    return hi >= lo && hi <= 30 ? { min: Math.max(lo, 1), max: Math.max(hi, 1) } : null
  }
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : a
  if (!(a >= 0 && b >= a && b <= 30)) return null
  return { min: a, max: b }
}

// The date `days` delivery days after `from`, skipping Sundays.
export function addDeliveryDays(from: Date, days: number) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  let left = days
  while (left > 0) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0) left--
  }
  return d
}

export function arrivalWindow(eta: string | null | undefined, from: Date): { first: Date; last: Date } | null {
  const days = parseEta(eta)
  if (!days) return null
  return { first: addDeliveryDays(from, days.min), last: addDeliveryDays(from, days.max) }
}

// "Tue 9 Dec" or "Tue 9 – Thu 11 Dec" (Arabic: the same dates in Arabic).
export function formatArrival(window: { first: Date; last: Date }, lang: string) {
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-LB' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  if (window.first.getTime() === window.last.getTime()) return fmt.format(window.first)
  const ranged = fmt as Intl.DateTimeFormat & { formatRange?: (a: Date, b: Date) => string }
  return typeof ranged.formatRange === 'function' ? ranged.formatRange(window.first, window.last) : `${fmt.format(window.first)} – ${fmt.format(window.last)}`
}

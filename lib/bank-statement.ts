// Bank reconciliation, the arithmetic (docs/erp-bank-reconciliation-2026-12.md). Client-safe: no database.
// - Reading a bank's CSV export: the columns are found by their headings (date, description, amount, or separate
//   money-out / money-in columns, reference), the day order is chosen by the person (banks differ), and amounts like
//   "1,234.50", "(12.00)", "-12", "12.00 DR" are understood.
// - Suggested matches: a statement line and a book line on the Bank account for the same amount, a few days apart,
//   when each has exactly one such partner.
// - The check before "reconciled up to": the bank's closing balance equals the books' balance less what the books have
//   that the bank had not yet shown by that day.

export const MAX_FILE_BYTES = 1_000_000
export const MAX_ROWS = 5000
export const MAX_LINE_AMOUNT = 1_000_000_000
export type DateOrder = 'dmy' | 'mdy' | 'ymd'
export type ParsedLine = { date: string; description: string; reference: string | null; amount: number }

// RFC 4180 CSV (quotes, doubled quotes, commas and line breaks inside quotes); ; or tab separators are detected.
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] || ''
  const sep = [',', ';', '\t'].map(c => [c, firstLine.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some(v => v.trim() !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some(v => v.trim() !== '')) rows.push(row)
  return rows
}

// Cents from a bank's way of writing money. null when it is not an amount.
export function parseAmount(raw: string): number | null {
  let s = String(raw ?? '').trim()
  if (!s) return null
  let sign = 1
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  const dr = /\s*(DR|D|Dr|dr)\.?$/.exec(s), cr = /\s*(CR|C|Cr|cr)\.?$/.exec(s)
  if (dr) { sign = -sign; s = s.slice(0, dr.index) } else if (cr) s = s.slice(0, cr.index)
  s = s.replace(/[A-Za-z$\u20ac£\s]/g, '')
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1) } else if (s.startsWith('+')) s = s.slice(1)
  if (s.endsWith('-')) { sign = -sign; s = s.slice(0, -1) }
  // Both separators: the last one is the decimal point (1.234,56 or 1,234.56). A comma alone is a decimal comma only
  // with one or two digits after it (12,50); otherwise it groups thousands (1,250).
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',')
  if (dot >= 0 && comma >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else if (comma >= 0) s = /^\d+,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const cents = Math.round(Number(s) * 100)
  return Number.isSafeInteger(cents) && cents <= MAX_LINE_AMOUNT ? sign * cents : null
}

// YYYY-MM-DD from a bank's date, in the order the person chose (ymd also takes 2026-12-24 and 2026/12/24).
export function parseDate(raw: string, order: DateOrder): string | null {
  const s = String(raw ?? '').trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, '')
  const parts = s.split(/[./\-\s]+/).filter(Boolean)
  if (parts.length !== 3 || parts.some(p => !/^\d+$/.test(p))) return null
  let [y, m, d] = order === 'ymd' ? parts : order === 'dmy' ? [parts[2], parts[1], parts[0]] : [parts[2], parts[0], parts[1]]
  if (y.length === 2) y = `20${y}`
  if (y.length !== 4) return null
  m = m.padStart(2, '0'); d = d.padStart(2, '0')
  const iso = `${y}-${m}-${d}`
  const t = Date.parse(`${iso}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null
}

const HEAD = {
  date: /^(transaction |value |posting |booking )?date$|^date\b|\u062a\u0627\u0631\u064a\u062e/i,
  description: /description|details|narrative|particulars|memo|transaction$|^text$|payee|\u0627\u0644\u0628\u064a\u0627\u0646|\u0627\u0644\u0648\u0635\u0641/i,
  reference: /ref(erence)?|cheque|check ?no|document|^id$/i,
  amount: /^amount|^value$|\u0627\u0644\u0645\u0628\u0644\u063a/i,
  out: /debit|withdraw|money out|paid out|out$|\u0645\u062f\u064a\u0646|\u0633\u062d\u0628/i,
  in: /credit|deposit|money in|paid in|in$|\u062f\u0627\u0626\u0646|\u0625\u064a\u062f\u0627\u0639/i,
}

export type Columns = { date: number; description: number; reference: number; amount: number; out: number; in: number }

export function findColumns(header: string[]): Columns | null {
  const h = header.map(x => x.trim())
  const find = (re: RegExp, not: number[] = []) => h.findIndex((v, i) => !not.includes(i) && re.test(v))
  const date = find(HEAD.date)
  const amount = find(HEAD.amount)
  const out = amount >= 0 ? -1 : find(HEAD.out, [date])
  const inn = amount >= 0 ? -1 : find(HEAD.in, [date, out])
  const description = find(HEAD.description, [date, amount, out, inn])
  const reference = find(HEAD.reference, [date, amount, out, inn, description])
  if (date < 0 || (amount < 0 && (out < 0 || inn < 0))) return null
  return { date, description, reference, amount, out, in: inn }
}

// The whole file: the lines, and what was wrong with the rest (row numbers as the person sees them in a spreadsheet).
export function readStatement(text: string, order: DateOrder) {
  if (text.length > MAX_FILE_BYTES) return { lines: [], errors: ['The file is larger than 1 MB. Export a shorter period.'] }
  const rows = parseCsv(text)
  // The heading row is the first that names a date column (some banks put the account name and period above it).
  const headAt = rows.slice(0, 15).findIndex(r => findColumns(r))
  if (headAt < 0) return { lines: [], errors: ['No heading row with a date and an amount (or money in / money out) was found.'] }
  const cols = findColumns(rows[headAt])!
  const lines: ParsedLine[] = [], errors: string[] = []
  const body = rows.slice(headAt + 1)
  if (body.length > MAX_ROWS) return { lines: [], errors: [`The file has more than ${MAX_ROWS} lines. Export a shorter period.`] }
  body.forEach((r, i) => {
    const at = headAt + i + 2
    const cell = (n: number) => (n >= 0 ? String(r[n] ?? '') : '').trim()
    const date = parseDate(cell(cols.date), order)
    // Opening/closing balance and total rows carry no date: not lines.
    if (!date && /balance|total|closing|opening/i.test(r.join(' '))) return
    if (!date) { errors.push(`Row ${at}: "${cell(cols.date).slice(0, 20)}" is not a date in the chosen order.`); return }
    let amount: number | null
    if (cols.amount >= 0) amount = parseAmount(cell(cols.amount))
    else {
      const out = cell(cols.out) ? parseAmount(cell(cols.out)) : 0, inn = cell(cols.in) ? parseAmount(cell(cols.in)) : 0
      amount = out === null || inn === null ? null : Math.abs(inn) - Math.abs(out)
    }
    if (amount === null) { errors.push(`Row ${at}: the amount is not a number.`); return }
    if (amount === 0) return
    const description = (cell(cols.description) || '(no description)').replace(/\s+/g, ' ').slice(0, 200)
    lines.push({ date, description, reference: cell(cols.reference).replace(/\s+/g, ' ').slice(0, 60) || null, amount })
  })
  return { lines, errors: errors.slice(0, 20), errorCount: errors.length }
}

// What makes a statement line the same line when a file is imported again or overlaps an earlier one: its day, amount,
// description and reference, and how many identical lines came before it in the same file (two equal coffees the same
// day stay two).
export function fingerprints(accountKey: string, lines: ParsedLine[]) {
  const seen = new Map<string, number>()
  return lines.map(l => {
    const base = `${accountKey}|${l.date}|${l.amount}|${l.description.toLowerCase()}|${(l.reference || '').toLowerCase()}`
    const n = (seen.get(base) || 0) + 1
    seen.set(base, n)
    return `${base}|${n}`
  })
}

export type OpenStatement = { id: string; date: string; amount: number }
export type OpenBook = { id: string; date: string; amount: number }
const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

// Pairs that can only be each other: the same amount, at most `window` days apart, one candidate on each side.
export function suggestMatches(statement: OpenStatement[], book: OpenBook[], window = 7) {
  const cands = new Map<string, OpenBook[]>()
  const back = new Map<string, OpenStatement[]>()
  for (const s of statement) {
    const c = book.filter(b => b.amount === s.amount && days(b.date, s.date) <= window)
    cands.set(s.id, c)
    for (const b of c) back.set(b.id, [...(back.get(b.id) || []), s])
  }
  const pairs: { statementLineId: string; journalLineId: string }[] = []
  for (const s of statement) {
    const c = cands.get(s.id) || []
    if (c.length === 1 && (back.get(c[0].id) || []).length === 1) pairs.push({ statementLineId: s.id, journalLineId: c[0].id })
  }
  return pairs
}

// The check for "reconciled up to D": the bank's closing balance on D equals the books' Bank balance on D less the book
// lines dated up to D that the bank had not shown by D (not matched, or matched to a statement line after D).
export function reconcileCheck(p: { statementBalance: number; bookBalance: number; outstanding: number; unmatchedStatementLines: number }) {
  const expected = p.bookBalance - p.outstanding
  const difference = p.statementBalance - expected
  return { expected, difference, ok: difference === 0 && p.unmatchedStatementLines === 0 }
}

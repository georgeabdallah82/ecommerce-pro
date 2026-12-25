import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { hasPermission } from '@/lib/permissions'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { sendEmail } from '@/lib/email'
import { PAY_METHOD_LABELS, monthLabel } from '@/lib/payroll-math'

// Payslips (docs/payslips-2026-12.md): one per payroll line, printable (the browser saves it as a PDF), emailed if the
// owner wants, and each staff member sees their own once the payroll is paid.
// - Who sees one: anyone with payroll.view, any line (a draft is marked "Draft, not paid yet"); the staff member it is
//   for, only from a paid payroll. Anyone else gets "not found", so a payslip's existence isn't given away.
// - Emailed only from a paid payroll, to the staff member's own address; each sending is in the activity log.

type Viewer = Parameters<typeof hasPermission>[0] & { id: string }
export type Payslip = {
  id: string; runId: string; shop: string; currency: string; month: string; monthLabel: string; paid: boolean; paidOn: string | null; method: string | null
  name: string; email: string | null; kind: string; minutes: number; rate: number
  base: number; commission: number; bonus: number; deductions: number; advance: number; gross: number; net: number; note: string | null
}

const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const hours = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
const realEmail = (e: string | null | undefined) => (e && e.includes('@') && !/@phone\.invalid$/i.test(e) ? e : null)

export async function payslipFor(viewer: Viewer, lineId: unknown): Promise<Payslip> {
  const line = await db.payrollLine.findUnique({ where: { id: String(lineId ?? '').slice(0, 40) }, include: { run: true } })
  const all = hasPermission(viewer, 'payroll.view')
  if (!line || !(all || (line.userId === viewer.id && line.run.status === 'PAID'))) throw userError('Payslip not found.', 404)
  const [identity, currency, user] = await Promise.all([getStoreIdentity(), getStoreCurrency(), db.user.findUnique({ where: { id: line.userId }, select: { email: true } })])
  return {
    id: line.id, runId: line.runId, shop: identity.name, currency, month: line.run.month, monthLabel: monthLabel(line.run.month),
    paid: line.run.status === 'PAID', paidOn: line.run.paidOn?.toISOString().slice(0, 10) ?? null, method: line.run.method,
    name: line.name, email: realEmail(user?.email), kind: line.kind, minutes: line.minutes, rate: line.rate,
    base: line.base, commission: line.commission, bonus: line.bonus, deductions: line.deductions, advance: line.advance,
    gross: line.base + line.commission + line.bonus - line.deductions, net: line.net, note: line.note,
  }
}

// The staff member's own payslips: paid payrolls only, newest first.
export async function myPayslips(userId: string) {
  const lines = await db.payrollLine.findMany({ where: { userId, run: { status: 'PAID' } }, include: { run: { select: { month: true, paidOn: true } } }, orderBy: { run: { month: 'desc' } }, take: 36 })
  return lines.map(l => ({ id: l.id, month: l.run.month, monthLabel: monthLabel(l.run.month), paidOn: l.run.paidOn?.toISOString().slice(0, 10) ?? null, net: l.net }))
}

// The rows a payslip shows, in order (the page and the email use the same ones; tested).
export function payslipRows(p: Payslip): { label: string; amount: number; minus?: boolean; strong?: boolean }[] {
  const rows: { label: string; amount: number; minus?: boolean; strong?: boolean }[] = [
    { label: p.kind === 'MONTHLY' ? 'Salary' : `Hours: ${hours(p.minutes)} x ${money(p.rate, p.currency)}`, amount: p.base },
  ]
  if (p.commission) rows.push({ label: 'Till commission', amount: p.commission })
  if (p.bonus) rows.push({ label: 'Bonus', amount: p.bonus })
  if (p.deductions) rows.push({ label: 'Deductions', amount: p.deductions, minus: true })
  rows.push({ label: 'Pay for the month', amount: p.gross, strong: true })
  if (p.advance) rows.push({ label: 'Advance taken back', amount: p.advance, minus: true })
  rows.push({ label: 'Net pay', amount: p.net, strong: true })
  return rows
}

export function payslipEmail(p: Payslip) {
  const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
  const rows = payslipRows(p)
  const paid = p.paidOn ? `Paid on ${p.paidOn}${p.method ? ` by ${PAY_METHOD_LABELS[p.method as 'CASH']?.toLowerCase() ?? p.method}` : ''}.` : ''
  const fmt = (r: (typeof rows)[number]) => `${r.minus ? '-' : ''}${money(r.amount, p.currency)}`
  const subject = `Your payslip for ${p.monthLabel}, ${p.shop}`
  const text = [`Hello ${p.name},`, `Here is your payslip for ${p.monthLabel} from ${p.shop}. ${paid}`.trim(), '', ...rows.map(r => `${r.label}: ${fmt(r)}`), ...(p.note ? ['', `Note: ${p.note}`] : []), '', 'You can also see and print it under My profile > My payslips.'].join('\n')
  const html = `<p>Hello ${esc(p.name)},</p><p>Here is your payslip for ${esc(p.monthLabel)} from ${esc(p.shop)}. ${esc(paid)}</p>`
    + `<table cellpadding="6" style="border-collapse:collapse">${rows.map(r => `<tr><td${r.strong ? ' style="font-weight:700;border-top:1px solid #ddd"' : ''}>${esc(r.label)}</td><td style="text-align:right${r.strong ? ';font-weight:700;border-top:1px solid #ddd' : ''}">${esc(fmt(r))}</td></tr>`).join('')}</table>`
    + `${p.note ? `<p>Note: ${esc(p.note)}</p>` : ''}<p>You can also see and print it under My profile &gt; My payslips.</p>`
  return { subject, text, html }
}

// Email one payslip, or every payslip of a paid payroll that has an address. Returns what was sent and skipped.
export async function emailPayslips(actor: Viewer, input: { runId?: unknown; lineId?: unknown }) {
  if (!hasPermission(actor, 'payroll.manage')) throw userError('You do not have access to this.', 403)
  const run = await db.payrollRun.findUnique({ where: { id: String(input.runId ?? '').slice(0, 40) }, include: { lines: { select: { id: true } } } })
  if (!run) throw userError('Payroll not found.', 404)
  if (run.status !== 'PAID') throw userError('Payslips are emailed once the payroll is paid.', 409)
  const ids = input.lineId ? run.lines.filter(l => l.id === String(input.lineId)).map(l => l.id) : run.lines.map(l => l.id)
  if (!ids.length) throw userError('Payslip not found.', 404)
  const result = { sent: 0, skipped: 0, failed: 0, noEmail: [] as string[] }
  for (const id of ids) {
    const p = await payslipFor(actor, id)
    if (!p.email) { result.noEmail.push(p.name); continue }
    const mail = payslipEmail(p)
    const r = await sendEmail(p.email, mail.subject, mail.html, mail.text).catch(e => { console.error('[payslips] email failed', e); return null })
    if (r?.sent) {
      result.sent += 1
      await db.auditLog.create({ data: { actorId: actor.id, action: 'payroll.payslip_emailed', entity: 'PayrollLine', entityId: p.id, metadataJson: JSON.stringify({ month: p.month, runId: run.id }) } })
    } else if (r?.skipped) result.skipped += 1
    else result.failed += 1
  }
  return result
}

// When each line's payslip was last emailed, for the payroll screen.
export async function payslipsEmailed(lineIds: string[]) {
  if (!lineIds.length) return {}
  const rows = await db.auditLog.findMany({ where: { action: 'payroll.payslip_emailed', entityId: { in: lineIds } }, orderBy: { createdAt: 'desc' }, select: { entityId: true, createdAt: true } })
  const out: Record<string, string> = {}
  for (const r of rows) if (r.entityId && !out[r.entityId]) out[r.entityId] = r.createdAt.toISOString()
  return out
}

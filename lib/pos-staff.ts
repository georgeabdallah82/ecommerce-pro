import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { hasPermission } from '@/lib/permissions'
import { getStaffRoles, resolvePermissions } from '@/lib/staff-roles'
import { builtInRoleName } from '@/lib/permission-groups'

// Each employee's POS settings (docs/pos-staff-voids-2026-12.md), kept as one setting per person
// (`pos.staff:<userId>`), so no table is needed:
// - discountLimit: the most this person may give off a sale, in %, instead of the shop's limit. Empty = the shop's.
//   (A discount above it still goes through with a manager's PIN, as before.)
// - registers: the registers this person may open. Empty = all of them.
// The owner (SUPER_ADMIN) has no limit, as before.
export const staffKey = (userId: string) => `pos.staff:${userId}`
export type StaffPos = { discountLimit: number | null; registers: string[] }
const EMPTY: StaffPos = { discountLimit: null, registers: [] }

export function parseStaffPos(raw: unknown): StaffPos {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!v || typeof v !== 'object') return EMPTY
    const n = (v as any).discountLimit
    const limit = n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? null : Math.min(100, Math.max(0, Math.round(Number(n))))
    const registers = Array.isArray((v as any).registers) ? [...new Set((v as any).registers.map((r: unknown) => String(r).slice(0, 64)).filter(Boolean))].slice(0, 50) as string[] : []
    return { discountLimit: limit, registers }
  } catch { return EMPTY }
}

export async function staffPos(userId: string): Promise<StaffPos> {
  const row = await db.setting.findUnique({ where: { key: staffKey(userId) } }).catch(() => null)
  return parseStaffPos(row?.value)
}

// The discount limit that applies to this person: their own if set, else the shop's; none for the owner.
export async function discountLimitForUser(user: { id: string; role?: string }, shopLimit: number): Promise<number | null> {
  if (user.role === 'SUPER_ADMIN') return null
  const own = await staffPos(user.id)
  return own.discountLimit ?? shopLimit
}

// Whether this person may open this register (lib/pos-shift.ts openShift checks it on the server).
export async function mayUseRegister(userId: string, registerId: string) {
  const own = await staffPos(userId)
  return !own.registers.length || own.registers.includes(registerId)
}

// Everyone who can sell at the POS, with their settings: Admin › POS › Employees.
export async function posStaff() {
  const [users, roles, registers] = await Promise.all([
    db.user.findMany({ where: { role: { not: 'CUSTOMER' }, isActive: true }, select: { id: true, name: true, email: true, role: true, staffRoleId: true }, orderBy: { name: 'asc' } }),
    getStaffRoles(),
    db.posRegister.findMany({ select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } }),
  ])
  const sellers = users.map(u => ({ ...u, permissions: resolvePermissions(u as any, roles) })).filter(u => hasPermission(u as any, 'pos.sell'))
  const rows = sellers.length ? await db.setting.findMany({ where: { key: { in: sellers.map(u => staffKey(u.id)) } } }) : []
  const byKey = new Map(rows.map(r => [r.key, parseStaffPos(r.value)]))
  return {
    registers,
    staff: sellers.map(u => ({
      id: u.id, name: u.name?.trim() || u.email, email: u.email, role: u.staffRoleId ? roles.find(r => r.id === u.staffRoleId)?.name ?? 'Custom role' : builtInRoleName(u.role),
      canDiscount: hasPermission(u as any, 'pos.discount'), canApprove: hasPermission(u as any, 'pos.approve'), owner: u.role === 'SUPER_ADMIN',
      ...(byKey.get(staffKey(u.id)) ?? EMPTY),
    })),
  }
}

export async function setStaffPos(userId: unknown, input: { discountLimit?: unknown; registers?: unknown }) {
  const id = String(userId ?? '').slice(0, 64)
  const user = await db.user.findFirst({ where: { id, role: { not: 'CUSTOMER' } }, select: { id: true } })
  if (!user) throw userError('That staff member is not available.', 404)
  const raw = input.discountLimit
  if (raw !== null && raw !== undefined && raw !== '' && !(Number(raw) >= 0 && Number(raw) <= 100)) throw userError('The discount limit is 0 to 100%, or empty for the shop\'s.')
  const wanted = Array.isArray(input.registers) ? input.registers.map(String) : []
  if (wanted.length) {
    const known = await db.posRegister.count({ where: { id: { in: wanted } } })
    if (known !== new Set(wanted).size) throw userError('One of those registers no longer exists. Reload the page.')
  }
  const value = parseStaffPos({ discountLimit: raw, registers: wanted })
  await db.setting.upsert({ where: { key: staffKey(id) }, create: { key: staffKey(id), value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } })
  return value
}

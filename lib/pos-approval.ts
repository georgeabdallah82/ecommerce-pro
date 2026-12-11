import { db } from '@/lib/prisma'
import { hashPassword, verifyPassword } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getStaffRoles, resolvePermissions } from '@/lib/staff-roles'
import { userError } from '@/lib/user-error'

// Manager approval at the till (docs/pos-registers-2026-12.md): a manager chooses their name and types their own PIN.
// PINs are 4 to 8 digits, kept hashed like passwords (scrypt), never readable. Five wrong tries lock that manager's
// PIN for 15 minutes. Who approved is recorded with what they approved.
export const PIN_MAX_TRIES = 5
export const PIN_LOCK_MS = 15 * 60 * 1000

export function validPin(raw: unknown): string {
  const pin = String(raw ?? '').trim()
  if (!/^\d{4,8}$/.test(pin)) throw userError('A PIN is 4 to 8 digits.')
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw userError('Choose a PIN that is not all the same digit or a simple run like 1234.')
  return pin
}

async function canApprove(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, role: true, staffRoleId: true, isActive: true } })
  if (!user || !user.isActive || user.role === 'CUSTOMER') return null
  const permissions = resolvePermissions(user as any, await getStaffRoles())
  return hasPermission({ role: user.role, permissions }, 'pos.approve') ? user : null
}

// Staff who can approve at the till and have set a PIN: the names a cashier chooses from.
export async function listApprovers() {
  const pins = await db.posManagerPin.findMany({ select: { userId: true } })
  const approvers = []
  for (const { userId } of pins) { const user = await canApprove(userId); if (user) approvers.push({ id: user.id, name: user.name?.trim() || user.email }) }
  return approvers.sort((a, b) => a.name.localeCompare(b.name))
}

export async function setOwnPin(user: { id: string; passwordHash?: string | null }, rawPin: unknown, password: unknown) {
  if (!(await canApprove(user.id))) throw userError('Only staff who can approve at the till can set a PIN.', 403)
  const full = await db.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } })
  if (!full?.passwordHash || !(await verifyPassword(String(password ?? ''), full.passwordHash))) throw userError('Your account password is not right.', 403)
  const pinHash = await hashPassword(validPin(rawPin))
  await db.posManagerPin.upsert({ where: { userId: user.id }, create: { userId: user.id, pinHash }, update: { pinHash, failedCount: 0, lockedUntil: null } })
}

export type Approval = { managerId?: unknown; pin?: unknown } | null | undefined
// Checks an approval. Returns the approving manager, or throws a message for the till. Never says whether a name or
// a PIN was the wrong part beyond "not right".
export async function verifyApproval(approval: Approval): Promise<{ id: string; name: string }> {
  const managerId = String(approval?.managerId ?? '')
  const pin = String(approval?.pin ?? '')
  if (!managerId || !pin) throw userError('A manager needs to approve this.', 403, 'APPROVAL_REQUIRED')
  const manager = await canApprove(managerId)
  const row = manager ? await db.posManagerPin.findUnique({ where: { userId: managerId } }) : null
  if (!manager || !row) throw userError('That manager cannot approve at the till.', 403, 'APPROVAL_FAILED')
  if (row.lockedUntil && row.lockedUntil.getTime() > Date.now()) throw userError('Too many wrong PINs: this manager\'s PIN is locked for a few minutes.', 403, 'APPROVAL_LOCKED')
  if (!(await verifyPassword(pin, row.pinHash))) {
    // Counted with one conditional update, so two wrong tries at once both count.
    const failed = row.failedCount + 1
    await db.posManagerPin.update({ where: { userId: managerId }, data: { failedCount: { increment: 1 }, ...(failed >= PIN_MAX_TRIES ? { lockedUntil: new Date(Date.now() + PIN_LOCK_MS), failedCount: 0 } : {}) } })
    throw userError(failed >= PIN_MAX_TRIES ? 'Too many wrong PINs: this manager\'s PIN is locked for 15 minutes.' : 'That PIN is not right.', 403, 'APPROVAL_FAILED')
  }
  if (row.failedCount || row.lockedUntil) await db.posManagerPin.update({ where: { userId: managerId }, data: { failedCount: 0, lockedUntil: null } })
  return { id: manager.id, name: manager.name?.trim() || manager.email }
}

// Staff who may approve do not need someone else's PIN for their own actions.
export async function approverFor(actor: { id: string; name?: string | null; email: string } & Parameters<typeof hasPermission>[0], approval: Approval) {
  if (hasPermission(actor, 'pos.approve')) return { id: actor.id, name: actor.name?.trim() || actor.email, self: true }
  return { ...(await verifyApproval(approval)), self: false }
}

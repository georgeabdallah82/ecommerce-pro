import { passwordProblem } from '@/lib/password-policy'
import { routeError } from '@/lib/api-error'
import { db } from '@/lib/prisma'
import { hashPassword, requireUser, setSession, verifyPassword } from '@/lib/auth'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { json } from '@/lib/utils'

// Signed-in customers change their own password. Every other session for the account is signed
// out (sessionsRevokedAt); this device gets a fresh session so the customer stays signed in here.
export async function POST(req: Request) {
  try {
    const user = await requireUser()
    const limit = await consumeDurableRateLimit(`password-change:${user.id}`, 10, 15 * 60 * 1000, { failClosed: true })
    if (!limit.allowed) return json({ error: 'Too many attempts. Please wait a few minutes and try again.' }, { status: 429 })
    // A body of null (valid JSON) is read like an empty one, not as a crash (docs/input-hardening-2026-11.md).
    const body = (await req.json().catch(() => null)) ?? {}
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : ''
    const next = typeof body.newPassword === 'string' ? body.newPassword : ''
    const weak = passwordProblem(next, { staff: user.role !== 'CUSTOMER', email: user.email })
    if (weak) return json({ error: weak }, { status: 400 })
    if (!(await verifyPassword(current, user.passwordHash))) return json({ error: 'Your current password is incorrect.' }, { status: 400 })
    if (current === next) return json({ error: 'Choose a password different from your current one.' }, { status: 400 })
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next), sessionsRevokedAt: new Date() } })
    await setSession(user.id)
    return json({ ok: true })
  } catch (e) {
    return routeError(e, 'Unable to change password', 400)
  }
}

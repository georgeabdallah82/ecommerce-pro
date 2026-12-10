// Prints a session cookie value for the staff account ADMIN_EMAIL, for the CI accessibility check's admin pages
// (scripts/e2e/accessibility.mjs). Only for the throwaway CI database and its throwaway AUTH_SECRET.
import { db } from '@/lib/prisma'
import { sessionToken } from '@/lib/auth'

async function main() {
  const email = process.env.ADMIN_EMAIL
  if (!email || !process.env.DATABASE_URL || !process.env.AUTH_SECRET) throw new Error('ADMIN_EMAIL, DATABASE_URL and AUTH_SECRET are required')
  const user = await db.user.findFirst({ where: { email, totpEnabledAt: { not: null } }, select: { id: true } })
  if (!user) throw new Error(`${email} has no 2-step login yet (staff sessions need it)`)
  process.stdout.write(await sessionToken(user.id))
}
main().then(() => process.exit(0), error => { console.error(String(error)); process.exit(1) })

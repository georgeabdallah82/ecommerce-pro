import { timingSafeEqual } from 'node:crypto'
import { db } from '@/lib/prisma'
import { isInternalJobRequest } from '@/lib/internal-job'
import { dataKeys, sealedWithCurrentKey } from '@/lib/data-keys'
import { openSecret, sealSecret } from '@/lib/two-step'
import { decryptPaymentSecret, encryptPaymentSecret } from '@/lib/payment-config'

// Moves every secret kept in the database onto the current DATA_ENCRYPTION_KEY, after a key was added or rotated
// (PRODUCTION-OPS.md, "Encryption keys"). Run by hand, never on a schedule:
//   curl -X POST -H "Authorization: Bearer $CRON_SECRET" "https://<store>/api/internal/reseal-secrets?dryRun=1"
// Each value is decrypted, encrypted with the current key, and the new value is opened again and compared before it
// is saved; it is saved only if the stored value has not changed meanwhile. A value that cannot be opened (its key is
// gone) is left exactly as it is and counted. The answer has counts only, never a secret.
const SEALED_SETTINGS = ['tracking.metaCapiToken', 'whatsapp.cloud.accessToken']
const PAYMENT_SETTINGS = ['payment.areeba.apiPassword']

function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = Buffer.from(req.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

type Tally = { checked: number; alreadyCurrent: number; moved: number; unreadable: number }
const tally = (): Tally => ({ checked: 0, alreadyCurrent: 0, moved: 0, unreadable: 0 })

async function move(stored: string, t: Tally, dryRun: boolean, kind: 'sealed' | 'payment', save: (next: string) => Promise<boolean>) {
  t.checked++
  if (sealedWithCurrentKey(stored)) { t.alreadyCurrent++; return }
  const plain = kind === 'sealed' ? await openSecret(stored) : (() => { try { return decryptPaymentSecret(stored) } catch { return null } })()
  if (plain === null) { t.unreadable++; return }
  const next = kind === 'sealed' ? await sealSecret(plain) : encryptPaymentSecret(plain)
  const check = kind === 'sealed' ? await openSecret(next) : decryptPaymentSecret(next)
  if (check !== plain || !sealedWithCurrentKey(next)) { t.unreadable++; return }
  if (dryRun) { t.moved++; return }
  if (await save(next)) t.moved++
}

export async function POST(req: Request) {
  if (!isInternalJobRequest(req) && !cronAuthorized(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (!dataKeys().current) return Response.json({ error: 'DATA_ENCRYPTION_KEY is not set, so there is no key to move secrets to.' }, { status: 400 })
  const dryRun = new URL(req.url).searchParams.get('dryRun') === '1'
  const settings = tally(), twoStep = tally()
  try {
    const rows = await db.setting.findMany({ where: { key: { in: [...SEALED_SETTINGS, ...PAYMENT_SETTINGS] } }, select: { key: true, value: true } })
    for (const row of rows) {
      if (!row.value) continue
      const kind = PAYMENT_SETTINGS.includes(row.key) ? 'payment' : 'sealed'
      if (kind === 'sealed' && !/^v[12]\./.test(row.value)) continue // a plain value: the daily job seals it
      await move(row.value, settings, dryRun, kind, async next => (await db.setting.updateMany({ where: { key: row.key, value: row.value }, data: { value: next } })).count === 1)
    }
    const staff = await db.user.findMany({ where: { totpSecret: { not: null } }, select: { id: true, totpSecret: true } })
    for (const user of staff) {
      if (!user.totpSecret) continue
      await move(user.totpSecret, twoStep, dryRun, 'sealed', async next => (await db.user.updateMany({ where: { id: user.id, totpSecret: user.totpSecret }, data: { totpSecret: next } })).count === 1)
    }
  } catch (error) {
    console.error(JSON.stringify({ job: 'reseal-secrets', level: 'error', event: 'failed', error: error instanceof Error ? error.name : typeof error }))
    return Response.json({ error: 'Re-encrypting failed part way; values already moved stay readable. Run it again.' }, { status: 500 })
  }
  const result = { dryRun, settings, twoStep }
  console.log(JSON.stringify({ job: 'reseal-secrets', level: 'info', event: 'run', ...result }))
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}

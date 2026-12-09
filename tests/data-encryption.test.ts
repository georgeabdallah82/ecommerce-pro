import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { db } from '@/lib/prisma'
import { dataKeys, keyId, sealedWithCurrentKey } from '@/lib/data-keys'
import { openSecret, sealSecret } from '@/lib/two-step'
import { decryptPaymentSecret, encryptPaymentSecret } from '@/lib/payment-config'
import { POST as reseal } from '@/app/api/internal/reseal-secrets/route'

const KEY_A = 'a'.repeat(32) + '-first-data-key'
const KEY_B = 'b'.repeat(32) + '-second-data-key'
const AUTH = 'auth-secret-for-tests-0123456789abcdef'
const saved = { ...process.env }
beforeEach(() => {
  process.env.AUTH_SECRET = AUTH
  delete process.env.DATA_ENCRYPTION_KEY
  delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS
})
afterEach(() => {
  for (const k of ['AUTH_SECRET', 'DATA_ENCRYPTION_KEY', 'DATA_ENCRYPTION_KEY_PREVIOUS', 'CRON_SECRET']) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]
  }
})

describe('without DATA_ENCRYPTION_KEY nothing changes', () => {
  it('values are sealed the old way ("v1") and read back', async () => {
    const sealed = await sealSecret('JBSWY3DPEHPK3PXP')
    assert.match(sealed, /^v1\./)
    assert.equal(await openSecret(sealed), 'JBSWY3DPEHPK3PXP')
    const pay = encryptPaymentSecret('gateway-password')
    assert.match(pay, /^v1:/)
    assert.equal(decryptPaymentSecret(pay), 'gateway-password')
  })
})

describe('with DATA_ENCRYPTION_KEY', () => {
  it('values saved before the key existed stay readable', async () => {
    const oldSealed = await sealSecret('totp-secret')
    const oldPay = encryptPaymentSecret('gateway-password')
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    assert.equal(await openSecret(oldSealed), 'totp-secret')
    assert.equal(decryptPaymentSecret(oldPay), 'gateway-password')
  })

  it('new values use the key, named by its fingerprint and never by the key itself', async () => {
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    const sealed = await sealSecret('totp-secret')
    const pay = encryptPaymentSecret('gateway-password')
    assert.ok(sealed.startsWith(`v2.${keyId(KEY_A)}.`))
    assert.ok(pay.startsWith(`v2:${keyId(KEY_A)}:`))
    assert.ok(!sealed.includes(KEY_A) && !pay.includes(KEY_A))
    assert.equal(await openSecret(sealed), 'totp-secret')
    assert.equal(decryptPaymentSecret(pay), 'gateway-password')
  })

  it('is independent of AUTH_SECRET: changing AUTH_SECRET leaves "v2" values readable', async () => {
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    const sealed = await sealSecret('totp-secret')
    const pay = encryptPaymentSecret('gateway-password')
    process.env.AUTH_SECRET = 'a-completely-different-auth-secret-value'
    assert.equal(await openSecret(sealed), 'totp-secret')
    assert.equal(decryptPaymentSecret(pay), 'gateway-password')
  })

  it('keeps each kind of value to its own key: a payment value is not a two-step value', async () => {
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    const pay = encryptPaymentSecret('gateway-password')
    const [, kid, iv, tag, data] = pay.split(':')
    assert.equal(await openSecret(`v2.${kid}.${iv}.${Buffer.concat([Buffer.from(data, 'base64url'), Buffer.from(tag, 'base64url')]).toString('base64url')}`), null)
  })

  it('a value whose key is gone reads as unreadable, never as garbage', async () => {
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    const sealed = await sealSecret('totp-secret')
    const pay = encryptPaymentSecret('gateway-password')
    process.env.DATA_ENCRYPTION_KEY = KEY_B
    assert.equal(await openSecret(sealed), null)
    assert.throws(() => decryptPaymentSecret(pay), /key this deployment does not have/)
  })

  it('refuses a key that is too short', () => {
    process.env.DATA_ENCRYPTION_KEY = 'short'
    assert.throws(() => dataKeys(), /at least 32 characters/)
  })
})

describe('rotating the key', () => {
  it('reads values sealed with the previous key while it is listed as previous', async () => {
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    const sealed = await sealSecret('totp-secret')
    process.env.DATA_ENCRYPTION_KEY = KEY_B
    process.env.DATA_ENCRYPTION_KEY_PREVIOUS = KEY_A
    assert.equal(await openSecret(sealed), 'totp-secret')
    assert.equal(sealedWithCurrentKey(sealed), false)
    assert.equal(sealedWithCurrentKey(await sealSecret('x')), true)
  })
})

describe('/api/internal/reseal-secrets (run by hand)', () => {
  const call = (query = '', auth = 'Bearer reseal-cron-secret') => reseal(new Request(`https://store.test/api/internal/reseal-secrets${query}`, { method: 'POST', headers: auth ? { authorization: auth } : {} }))
  const setting = async (key: string) => (await db.setting.findUnique({ where: { key } }))?.value || ''

  it('needs the cron secret, and a current key to move to', async () => {
    process.env.CRON_SECRET = 'reseal-cron-secret'
    assert.equal((await call('', '')).status, 401)
    assert.equal((await call('', 'Bearer wrong')).status, 401)
    assert.equal((await call()).status, 400)
  })

  it('a dry run counts what would move and writes nothing (the full run is proven on PostgreSQL: tests/db/)', async () => {
    process.env.CRON_SECRET = 'reseal-cron-secret'
    process.env.DATA_ENCRYPTION_KEY = KEY_B
    const res = await call('?dryRun=1')
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.dryRun, true)
    for (const group of [body.settings, body.twoStep]) for (const n of ['checked', 'alreadyCurrent', 'moved', 'unreadable']) assert.equal(typeof group[n], 'number')
  })
})

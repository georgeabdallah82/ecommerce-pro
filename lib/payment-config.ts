import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { dataKeyBytes, dataKeys, findDataKey } from '@/lib/data-keys'

// The payment gateway's API password, encrypted for the database (AES-256-GCM).
// "v1:iv:tag:data": the key derived from AUTH_SECRET (every value saved before DATA_ENCRYPTION_KEY existed). Still
//   read, and still written while DATA_ENCRYPTION_KEY is not set.
// "v2:keyId:iv:tag:data": a DATA_ENCRYPTION_KEY, named by its fingerprint (lib/data-keys.ts).
function legacyKey() {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET is required for payment provider configuration')
  return createHash('sha256').update(secret).digest()
}

function seal(key: Buffer, value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return `${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`
}

function open(key: Buffer, ivText: string, tagText: string, dataText: string) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64url')), decipher.final()]).toString('utf8')
}

export function encryptPaymentSecret(value: string) {
  const { current } = dataKeys()
  return current ? `v2:${current.id}:${seal(dataKeyBytes(current, 'payment'), value)}` : `v1:${seal(legacyKey(), value)}`
}

export function decryptPaymentSecret(value: string) {
  const parts = value.split(':')
  if (parts[0] === 'v1' && parts.length === 4) return open(legacyKey(), parts[1], parts[2], parts[3])
  if (parts[0] === 'v2' && parts.length === 5) {
    const key = findDataKey(parts[1])
    if (!key) throw new Error('The payment secret was encrypted with a key this deployment does not have')
    return open(dataKeyBytes(key, 'payment'), parts[2], parts[3], parts[4])
  }
  throw new Error('Invalid encrypted payment secret')
}

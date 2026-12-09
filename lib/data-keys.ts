import { createHash } from 'node:crypto'

// The keys that encrypt secrets kept in the database (staff two-step secrets, the payment gateway's API password,
// the Meta and WhatsApp access tokens). Separate from AUTH_SECRET, which signs sessions and links: changing one no
// longer has to change the other. See PRODUCTION-OPS.md, "Encryption keys".
//
// - DATA_ENCRYPTION_KEY: the key new values are encrypted with (at least 32 characters, e.g. `openssl rand -hex 32`).
// - DATA_ENCRYPTION_KEY_PREVIOUS: during a rotation, the key(s) being retired (comma-separated). Values still sealed
//   with them stay readable until /api/internal/reseal-secrets moves them to the current key.
// - Values sealed before these existed ("v1") were sealed with a key derived from AUTH_SECRET and stay readable.
//   While DATA_ENCRYPTION_KEY is not set, new values are sealed that same way, exactly as before.
//
// A "v2" value names its key by a short fingerprint (never the key itself), so the right key is found even after a
// rotation. Nothing here rotates or re-encrypts on its own.
export type DataKey = { id: string; material: string }
const MIN_LENGTH = 32

export function keyId(material: string) {
  return createHash('sha256').update(`data-key-id:${material}`).digest('hex').slice(0, 12)
}

function parse(raw: string | undefined): DataKey[] {
  return String(raw || '').split(',').map(part => part.trim()).filter(Boolean).map(material => {
    if (material.length < MIN_LENGTH) throw new Error(`Encryption keys must be at least ${MIN_LENGTH} characters`)
    return { id: keyId(material), material }
  })
}

export function dataKeys(): { current: DataKey | null; all: DataKey[] } {
  const current = parse(process.env.DATA_ENCRYPTION_KEY)[0] || null
  const previous = parse(process.env.DATA_ENCRYPTION_KEY_PREVIOUS)
  const all = [...(current ? [current] : []), ...previous.filter(key => key.id !== current?.id)]
  return { current, all }
}

export function findDataKey(id: string) {
  return dataKeys().all.find(key => key.id === id) || null
}

// 32 bytes for AES-256-GCM, separate for each use, so one kind of value can never be opened as another.
export function dataKeyBytes(key: DataKey, purpose: 'two-step' | 'payment') {
  return createHash('sha256').update(`data-encryption:${purpose}:${key.material}`).digest()
}

// The key that sealed a value, when it was sealed with a current or previous DATA_ENCRYPTION_KEY ("v2").
export function sealedKeyId(stored: string | null | undefined) {
  const match = /^v2[.:]([0-9a-f]{12})[.:]/.exec(String(stored || ''))
  return match ? match[1] : null
}

// Whether a stored value is sealed with the key new values use now (nothing to move).
export function sealedWithCurrentKey(stored: string | null | undefined) {
  const { current } = dataKeys()
  if (!current) return /^v1[.:]/.test(String(stored || ''))
  return sealedKeyId(stored) === current.id
}

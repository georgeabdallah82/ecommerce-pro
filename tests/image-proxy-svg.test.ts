import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { after, before, describe, it } from 'node:test'
import { sniffProxyImageType, sniffUploadImageType } from '@/lib/media-type'

// The image proxy answers from the store's origin, so it must never pass on an SVG (or anything a browser could run as
// a page): docs/remediation-2026-12.md. The remote server and DNS are stubbed; the route is the real one.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])
const SVG = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/api/account")</script></svg>')
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>')
const remote = new Map<string, { type: string; body: Uint8Array }>()
const realFetch = globalThis.fetch
const realLookup = dns.lookup
let GET: (req: Request) => Promise<Response>

before(async () => {
  ;(dns as any).lookup = async () => [{ address: '162.125.1.1', family: 4 }]
  globalThis.fetch = (async (input: any) => {
    const r = remote.get(String(input?.url ?? input))
    if (!r) return new Response('nope', { status: 404 })
    return new Response(r.body as unknown as BodyInit, { status: 200, headers: { 'content-type': r.type, 'content-length': String(r.body.byteLength) } })
  }) as typeof fetch
  ;({ GET } = await import('@/app/api/image-proxy/route') as any)
})
after(() => { globalThis.fetch = realFetch; (dns as any).lookup = realLookup })

const ask = (target: string) => GET(new Request(`https://yallahaul.com/api/image-proxy?url=${encodeURIComponent(target)}`, { headers: { 'x-forwarded-for': '203.0.113.9' } }))

describe('image proxy: photos only, never SVG', () => {
  it('passes a real PNG on, typed by its bytes and sandboxed', async () => {
    remote.set('https://dl.dropboxusercontent.com/photo.png', { type: 'image/png', body: PNG })
    const res = await ask('https://dl.dropboxusercontent.com/photo.png')
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'image/png')
    assert.match(res.headers.get('content-security-policy') || '', /sandbox/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  })

  it('refuses an SVG served as an SVG', async () => {
    remote.set('https://dl.dropboxusercontent.com/evil.svg', { type: 'image/svg+xml', body: SVG })
    assert.equal((await ask('https://dl.dropboxusercontent.com/evil.svg')).status, 415)
  })

  it('refuses an SVG or a page disguised as a PNG', async () => {
    remote.set('https://dl.dropboxusercontent.com/fake.png', { type: 'image/png', body: SVG })
    remote.set('https://dl.dropboxusercontent.com/page.png', { type: 'image/png', body: HTML })
    assert.equal((await ask('https://dl.dropboxusercontent.com/fake.png')).status, 415)
    assert.equal((await ask('https://dl.dropboxusercontent.com/page.png')).status, 415)
  })

  it('knows photos by their bytes; SVG and HTML are not photos', () => {
    assert.equal(sniffProxyImageType(PNG), 'image/png')
    assert.equal(sniffProxyImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
    assert.equal(sniffProxyImageType(new TextEncoder().encode('\0\0\0\x1cftypavif')), 'image/avif')
    assert.equal(sniffProxyImageType(SVG), null)
    assert.equal(sniffProxyImageType(HTML), null)
    // Uploads still accept an SVG logo (served sandboxed by app/api/media).
    assert.equal(sniffUploadImageType(SVG), 'image/svg+xml')
  })
})

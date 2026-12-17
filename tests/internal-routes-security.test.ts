import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { GET as probe } from '@/app/api/internal/db-probe/route'

const TOKEN = 'a'.repeat(64)
const call = (auth?: string) => probe(new Request('https://preview.test/api/internal/db-probe', { headers: auth ? { authorization: auth } : {} }))
afterEach(() => { delete process.env.REHEARSAL_ERROR_DETAILS; delete process.env.REHEARSAL_PROBE_TOKEN })

describe('db-probe (preview rehearsals only)', () => {
  it('does not exist on a normal deployment, even with a token', async () => {
    process.env.REHEARSAL_PROBE_TOKEN = TOKEN
    assert.equal((await call(`Bearer ${TOKEN}`)).status, 404)
  })
  it('on a rehearsal preview, answers only the run\'s own token', async () => {
    process.env.REHEARSAL_ERROR_DETAILS = '1'
    process.env.REHEARSAL_PROBE_TOKEN = TOKEN
    assert.equal((await call()).status, 404)
    assert.equal((await call('Bearer wrong')).status, 404)
    assert.equal((await call(`Bearer ${'b'.repeat(64)}`)).status, 404)
    const ok = await call(`Bearer ${TOKEN}`)
    assert.equal(ok.status, 200)
    assert.equal((await ok.json()).ok, true)
  })
  it('stays closed when the flag is on but no token (or a short one) was set', async () => {
    process.env.REHEARSAL_ERROR_DETAILS = '1'
    assert.equal((await call('Bearer ')).status, 404)
    process.env.REHEARSAL_PROBE_TOKEN = 'short'
    assert.equal((await call('Bearer short')).status, 404)
  })
  it('never sends a stack trace or error message back', () => {
    const src = readFileSync('app/api/internal/db-probe/route.ts', 'utf8')
    const response = src.slice(src.indexOf('return Response.json({ ok: false'))
    assert.doesNotMatch(response.split('\n')[0], /stack|message|String\(e/)
  })
})

describe('every internal route has a guard', () => {
  const GUARDS = /isInternalJobRequest\(|CRON_SECRET|verifyAlertToken\(|PAYMENT_WEBHOOK_SECRET|REHEARSAL_PROBE_TOKEN/
  for (const dir of readdirSync('app/api/internal')) {
    it(dir, () => {
      const src = readFileSync(`app/api/internal/${dir}/route.ts`, 'utf8')
      assert.match(src, GUARDS, `app/api/internal/${dir}/route.ts must check the internal job key, a secret or a signed token`)
    })
  }
})

describe('fetching an address someone typed in', () => {
  it('refuses private, internal and disguised IP addresses', async () => {
    const { isPublicHttpUrl } = await import('@/lib/product-import')
    for (const bad of ['http://localhost/x', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://169.254.169.254/latest', 'http://192.168.1.1/', 'http://172.20.0.1/', 'http://100.64.0.1/', 'http://0177.0.0.1/', 'http://0x7f.0.0.1/', 'http://[::1]/', 'ftp://example.com/', 'http://intranet/'])
      assert.equal(isPublicHttpUrl(bad), false, bad)
    for (const good of ['https://example.com/product', 'http://shop.example.co/x?y=1', 'https://8.8.8.8/'])
      assert.equal(isPublicHttpUrl(good), true, good)
  })
  it('checks every redirect, so a public page cannot bounce the request to a private address', async () => {
    const { fetchPublicUrl } = await import('@/lib/product-import')
    const realFetch = global.fetch
    // The names resolve to a public address (the importer checks DNS too, lib/outbound-url.ts).
    const dns = (await import('node:dns/promises')).default as any
    const realLookup = dns.lookup
    dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }]
    const seen: string[] = []
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(String(input))
      assert.equal(init?.redirect, 'manual')
      if (String(input).includes('public.example')) return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } })
      if (String(input) === 'https://hop.example/start') return new Response(null, { status: 301, headers: { location: '/final' } })
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    try {
      await assert.rejects(fetchPublicUrl('https://public.example/item'), /Not a public web address/)
      assert.deepEqual(seen, ['https://public.example/item'], 'the private address is never requested')
      const res = await fetchPublicUrl('https://hop.example/start')
      assert.equal(await res.text(), 'ok')
      assert.equal(seen.at(-1), 'https://hop.example/final')
    } finally { global.fetch = realFetch; dns.lookup = realLookup }
  })
})

import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { after, describe, it } from 'node:test'
import { assertPublicDestination, checkOutboundUrl, isBlockedAddress, isBlockedHostname } from '@/lib/outbound-url'

// Webhooks (and the product/image importers) only ever reach the public internet (lib/outbound-url.ts,
// docs/remediation-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')
const lookupAnswering = (...addresses: string[]) => (async () => addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 }))) as any

describe('addresses that are not on the public internet', () => {
  it('IPv4 private, loopback, link-local, metadata, CGNAT, multicast and reserved ranges', () => {
    for (const a of ['127.0.0.1', '127.255.255.254', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.255', '0.0.0.0', '192.0.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '203.0.113.7'])
      assert.equal(isBlockedAddress(a), true, a)
    for (const a of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '93.184.216.34'])
      assert.equal(isBlockedAddress(a), false, a)
  })

  it('IPv6, including IPv4 hidden inside it', () => {
    for (const a of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '2001:db8::1', '2002:7f00:1::1', '[::1]'])
      assert.equal(isBlockedAddress(a), true, a)
    for (const a of ['2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8'])
      assert.equal(isBlockedAddress(a), false, a)
    assert.equal(isBlockedAddress('not-an-address'), true)
  })

  it('names and other spellings of an IP address', () => {
    for (const h of ['localhost', 'api.localhost', 'printer.local', 'db.internal', 'metadata.google.internal', 'metadata', 'router', '2130706433', '0x7f000001', '127.1', '0177.0.0.1', 'nas.home.arpa', '[::1]'])
      assert.equal(isBlockedHostname(h), true, h)
    for (const h of ['hooks.example.com', 'api.zapier.com']) assert.equal(isBlockedHostname(h), false, h)
  })

  it('the URL: https only (http only where allowed), no credentials, a standard port', () => {
    assert.equal(checkOutboundUrl('https://hooks.example.com/x').ok, true)
    for (const bad of ['http://hooks.example.com/x', 'ftp://example.com', 'file:///etc/passwd', 'https://user:pw@hooks.example.com/', 'https://hooks.example.com:22/', 'https://10.0.0.5/hook', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/', 'not a url'])
      assert.equal(checkOutboundUrl(bad).ok, false, bad)
    assert.equal(checkOutboundUrl('http://shop.example.com/p', { allowHttp: true }).ok, true)
  })
})

describe('what the name resolves to', () => {
  it('a public name pointing at a private address is refused; a public one passes', async () => {
    const url = new URL('https://hooks.example.com/x')
    await assert.rejects(assertPublicDestination(url, lookupAnswering('127.0.0.1')), /private, local or internal/)
    await assert.rejects(assertPublicDestination(url, lookupAnswering('93.184.216.34', '10.1.2.3')), /private/, 'any one private address is enough')
    await assert.rejects(assertPublicDestination(url, lookupAnswering('::ffff:169.254.169.254')), /private/)
    await assert.rejects(assertPublicDestination(url, (async () => { throw new Error('ENOTFOUND') }) as any), /could not be found/)
    await assertPublicDestination(url, lookupAnswering('93.184.216.34'))
  })
})

describe('webhooks', () => {
  const realLookup = dns.lookup
  const realFetch = globalThis.fetch
  after(() => { (dns as any).lookup = realLookup; globalThis.fetch = realFetch })

  it('are checked when saved, before every delivery, and never follow a redirect', () => {
    const route = read('app/api/admin/webhooks/route.ts')
    assert.match(route, /const problem = await endpointProblem\(endpointUrl\)/)
    assert.equal((route.match(/await endpointProblem\(endpointUrl\)/g) || []).length, 2, 'create and update')
    const lib = read('lib/webhooks.ts')
    const before = lib.indexOf('await assertPublicDestination(check.url)'), call = lib.indexOf('const response = await fetch(check.url.toString(), {')
    assert.ok(before > 0 && call > before, 'checked right before the request')
    assert.match(lib, /redirect: 'manual',/)
    assert.match(lib, /if \(response\.status >= 300 && response\.status < 400\) throw new OutboundBlockedError/)
  })

  it('a delivery to a name re-pointed at a private address after it was saved is refused, and nothing is sent', async () => {
    let sent = 0
    globalThis.fetch = (async () => { sent++; return new Response('ok') }) as typeof fetch
    ;(dns as any).lookup = lookupAnswering('10.0.0.8')
    const { checkOutboundUrl: check, assertPublicDestination: assertPublic } = await import('@/lib/outbound-url')
    const c = check('https://hooks.example.com/x')
    assert.ok(c.ok)
    await assert.rejects(assertPublic((c as any).url), /private/)
    assert.equal(sent, 0)
  })
})

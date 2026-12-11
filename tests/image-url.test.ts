import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { IMAGE_KINDS, IMAGE_RESIZING_ENABLED, RESIZE_FALLBACK_SCRIPT, isResizable, resizedUrl, responsiveImage } from '@/lib/image-url'

// Right-sized storefront images (docs/speed-images-2026-12.md).
describe('right-sized images', () => {
  it('is on now that Cloudflare Image Transformations is switched on; switched off, images keep their plain address', () => {
    assert.equal(IMAGE_RESIZING_ENABLED, true)
    assert.ok(responsiveImage('/api/media/123-abc.jpg', 'card').srcSet)
    assert.deepEqual(responsiveImage('/api/media/123-abc.jpg', 'card', false), {})
  })
  it('only resizes the store\'s own photos', () => {
    for (const ok of ['/api/media/1788990274617-r2eksv.png', '/api/media/1-a.webp', '/api/media/x.AVIF', '/stock/hero-kitchen.jpg']) assert.equal(isResizable(ok), true, ok)
    for (const no of ['/api/media/logo.svg', '/api/image-proxy?url=https%3A%2F%2Fx.com%2Fa.jpg', 'https://cdn.example.com/a.jpg', 'data:image/png;base64,AAA', '/placeholder-product.svg', '/api/media/a/b.jpg', '/api/media/a.jpg?x=1', '', null, undefined])
      assert.equal(isResizable(no as any), false, String(no))
  })
  it('asks Cloudflare for a copy no larger than the original, in AVIF/WebP where the browser takes it', () => {
    assert.equal(resizedUrl('/api/media/a.png', 480), '/cdn-cgi/image/width=480,quality=80,format=auto,fit=scale-down/api/media/a.png')
  })
  it('offers a set of widths and says how wide each use is shown', () => {
    const card = responsiveImage('/api/media/a.png', 'card', true)
    assert.equal(card.sizes, IMAGE_KINDS.card.sizes)
    assert.equal(card.srcSet, IMAGE_KINDS.card.widths.map(w => `/cdn-cgi/image/width=${w},quality=80,format=auto,fit=scale-down/api/media/a.png ${w}w`).join(', '))
    assert.deepEqual(responsiveImage('/api/media/logo.svg', 'card', true), {}, 'not resizable: unchanged')
    for (const kind of Object.keys(IMAGE_KINDS) as (keyof typeof IMAGE_KINDS)[]) {
      const widths = IMAGE_KINDS[kind].widths
      assert.deepEqual([...widths].sort((a, b) => a - b), widths, kind)
      assert.ok(widths.every(w => w <= 1600), kind)
    }
  })
  it('the storefront uses it for cards, the product photo, heroes and category icons', () => {
    const sections = readFileSync('components/storefront-sections.tsx', 'utf8')
    assert.match(sections, /const responsive=failed\|\|plain\?\{\}:responsiveImage\(source,kind\)/)
    assert.match(sections, /fetchPriority=\{priority\?'high':undefined\}/)
    assert.match(readFileSync('components/aliexpress-product.tsx', 'utf8'), /kind="gallery" priority \/>/)
    assert.match(readFileSync('components/market-sections.tsx', 'utf8'), /responsiveImage\(img\(t\.imageUrl\), 'hero'\)/)
    for (const grid of ['components/aliexpress-shop.tsx', 'components/aliexpress-collection-detail.tsx'])
      assert.match(readFileSync(grid, 'utf8'), /eager=\{index < 4\} priority=\{index === 0\}/, grid)
  })
  it('falls back to the original photo when a resized copy fails, even before the page is interactive', () => {
    const layout = readFileSync('app/layout.tsx', 'utf8')
    assert.match(layout, /IMAGE_RESIZING_ENABLED \? <script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: RESIZE_FALLBACK_SCRIPT \}\}\/> : null/)
    let onError: ((e: { target: unknown }) => void) | undefined
    let capture = false
    new Function('document', RESIZE_FALLBACK_SCRIPT)({ addEventListener: (type: string, fn: typeof onError, useCapture: boolean) => { if (type === 'error') { onError = fn; capture = useCapture } } })
    assert.ok(onError); assert.equal(capture, true, 'image errors do not bubble, so it must listen in the capture phase')
    const element = (tag: string, attrs: Record<string, string>) => {
      const el: any = { tagName: tag, attrs: { ...attrs }, removed: false, src: attrs.src, parentElement: null,
        getAttribute: (k: string) => el.attrs[k] ?? null, removeAttribute: (k: string) => { delete el.attrs[k] }, remove: () => { el.removed = true } }
      return el
    }
    const resized = '/cdn-cgi/image/width=480,quality=80,format=auto,fit=scale-down/api/media/a.png 480w'
    // A card image: drops its resized set and reloads the original.
    const card = element('IMG', { src: '/api/media/a.png', srcset: resized, sizes: '300px' })
    card.src = 'http://x/cdn-cgi/image/width=480/api/media/a.png'
    onError!({ target: card })
    assert.equal(card.getAttribute('srcset'), null); assert.equal(card.getAttribute('sizes'), null); assert.equal(card.src, '/api/media/a.png')
    // A hero inside <picture>: the resized <source> goes too.
    const source = element('SOURCE', { srcset: resized }), other = element('SOURCE', { srcset: '/api/media/m.png' })
    const hero = element('IMG', { src: '/api/media/h.png', srcset: resized })
    hero.parentElement = { tagName: 'PICTURE', querySelectorAll: () => [source, other] }
    onError!({ target: hero })
    assert.equal(source.removed, true); assert.equal(other.removed, false); assert.equal(hero.src, '/api/media/h.png')
    // A photo that is simply missing is left alone (the component shows its placeholder).
    const plain = element('IMG', { src: '/api/media/gone.png' }); plain.src = 'sentinel'
    onError!({ target: plain }); assert.equal(plain.src, 'sentinel')
    onError!({ target: element('VIDEO', {}) }); onError!({ target: null })
  })
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SECTION_PRESETS, SHOP_FIRST_HOME } from '@/lib/section-presets'
import { marketSectionDefaults } from '@/lib/storefront-market'
import { sectionLinkUrl } from '@/components/use-store-whatsapp'

// The shop-first homepage (docs/homepage-layout-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')

test('the shop-first homepage is a whole-page preset: hero, categories, deals, new, best, steps, promises', () => {
  assert.equal(SHOP_FIRST_HOME.replaceHome, true)
  assert.equal(SECTION_PRESETS[0], SHOP_FIRST_HOME)
  assert.deepEqual(SHOP_FIRST_HOME.items.map(i => i.type), ['hero_slider', 'category_strip', 'product_rail', 'product_rail', 'product_rail', 'order_steps', 'trust_strip'])
  assert.deepEqual(SHOP_FIRST_HOME.items.filter(i => i.type === 'product_rail').map(i => i.settings?.source), ['sale', 'new', 'best'])
  const hero = SHOP_FIRST_HOME.items[0]
  assert.equal(hero.settings?.autoplay, false)
  assert.equal(hero.blocks?.length, 1)
  assert.match(String(hero.blocks?.[0].settings.text), /Beirut 2–3 days, other regions 3–5 days/)
  const trust = SHOP_FIRST_HOME.items.find(i => i.type === 'trust_strip')!
  assert.equal(trust.blocks?.find(b => /WhatsApp/.test(b.settings.heading))?.settings.url, 'whatsapp')
  // No newsletter block or stock-photo banners: the footer keeps the one sign-up.
  assert.ok(!SHOP_FIRST_HOME.items.some(i => ['newsletter', 'offer_banners', 'category_spotlight'].includes(i.type)))
  const steps = marketSectionDefaults('order_steps')!
  assert.equal(steps.blocks.length, 3)
  assert.equal(steps.settings.whatsappLabel, 'Order on WhatsApp')
})

test('the editor replaces only page content, asks first, and offers the preset on the homepage only', () => {
  const studio = read('components/theme-studio.tsx')
  assert.match(studio, /if \(preset\.replaceHome\) \{[\s\S]*window\.confirm\([\s\S]*const kept = current\.filter\(section => !isContentSection\(section\)\)/)
  assert.match(studio, /SECTION_PRESETS\.filter\(preset => isHome \|\| !preset\.replaceHome\)/)
  assert.match(studio, /order_steps: 'How ordering works'/)
  assert.match(read('components/theme-section-inspector.tsx'), /order_steps: \(\) => \[/)
})

test('rows never repeat a list shown above; empty categories are left out', () => {
  const market = read('components/market-sections.tsx')
  assert.match(market, /export function listsShownAbove\(/)
  assert.match(market, /if \(s\.showNew !== false && !above\.has\('new'\)\)/)
  assert.match(market, /const shownAbove = \(source === 'new' \|\| source === 'sale'\) && listsShownAbove\(c\.earlier\)\.has\(source\)/)
  const sections = read('components/storefront-sections.tsx')
  assert.match(sections, /earlier:visible\.slice\(0,index\)/)
  assert.match(sections, /const stocked=collections\.filter\(\(c:any\)=>!Array\.isArray\(c\.products\)\|\|c\.products\.some/)
  // Each trust item must be returned from the map (a block body here rendered an empty strip).
  assert.match(sections, /items\.map\(\(b:any\)=>\(\(\)=>\{const inner=/)
})

test('section links: "whatsapp" is the store WhatsApp; only site paths and web, phone or email links', () => {
  const wa = 'https://wa.me/96179137663'
  assert.equal(sectionLinkUrl('whatsapp', wa), wa)
  assert.equal(sectionLinkUrl('WhatsApp', ''), '')
  assert.equal(sectionLinkUrl('/collections/kitchenware', wa), '/collections/kitchenware')
  assert.equal(sectionLinkUrl('https://instagram.com/yallahaul.lb', wa), 'https://instagram.com/yallahaul.lb')
  assert.equal(sectionLinkUrl('tel:+96179137663', wa), 'tel:+96179137663')
  assert.equal(sectionLinkUrl('javascript:alert(1)', wa), '')
  assert.equal(sectionLinkUrl('//evil.example', wa), '')
  assert.equal(sectionLinkUrl('', wa), '')
})

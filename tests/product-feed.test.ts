import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cheapestShippingByCountry, feedCategories, feedTitle, plainText, productFeedXml } from '@/lib/product-feed'
import { normalizeCountry } from '@/lib/countries'
import { readFileSync } from 'node:fs'

const store = { name: 'Yalla Haul', url: 'https://shop.example', currency: 'USD' }
const base = { id: 'p1', name: 'Baloo tissues', slug: 'baloo-tissues', basePrice: 450, soldOut: false, images: [{ url: '/api/media/1.webp' }, { url: 'https://cdn.example/2.jpg' }] }

describe('product feed', () => {
  it('lists products with the pixel id, link, absolute images, price and stock', () => {
    const out = productFeedXml([{ ...base, description: '<p>Soft &amp; strong</p>', brand: 'Baloo' }], store)
    for (const part of ['<g:id>p1</g:id>', '<g:title>Baloo tissues</g:title>', '<g:description>Soft &amp; strong</g:description>',
      '<g:link>https://shop.example/product/baloo-tissues</g:link>', '<g:image_link>https://shop.example/api/media/1.webp</g:image_link>',
      '<g:additional_image_link>https://cdn.example/2.jpg</g:additional_image_link>', '<g:availability>in stock</g:availability>',
      '<g:price>4.50 USD</g:price>', '<g:brand>Baloo</g:brand>', '<g:condition>new</g:condition>']) assert.ok(out.includes(part), part)
    assert.ok(!out.includes('sale_price'))
  })
  it('shows a sale, sold-out stock and falls back to the store as brand', () => {
    const out = productFeedXml([{ ...base, compareAtPrice: 600, soldOut: true }], store)
    assert.ok(out.includes('<g:price>6.00 USD</g:price>') && out.includes('<g:sale_price>4.50 USD</g:sale_price>'))
    assert.ok(out.includes('<g:availability>out of stock</g:availability>') && out.includes('<g:brand>Yalla Haul</g:brand>'))
  })
  it('reports a sold-out pre-order as preorder, not as in stock or out of stock', () => {
    const out = productFeedXml([{ ...base, soldOut: false, preorder: true }], store)
    assert.ok(out.includes('<g:availability>preorder</g:availability>'))
  })
  it('skips products without a usable photo and escapes text', () => {
    const out = productFeedXml([{ ...base, images: [{ url: '/logo.svg' }] }, { ...base, id: 'p2', name: 'Cups <6 pack> & "more"' }], store)
    assert.ok(!out.includes('<g:id>p1</g:id>') && out.includes('<g:title>Cups &lt;6 pack&gt; &amp; &quot;more&quot;</g:title>'))
  })
  it('sends the store categories so Meta can group products for ads', () => {
    const categories = feedCategories([
      { collection: { name: 'Personal Care', isActive: true, sortOrder: 2 } },
      { collection: { name: 'Hidden', isActive: false, sortOrder: 0 } },
      { collection: { name: 'Kitchen & Home', isActive: true, sortOrder: 1 } },
    ])
    assert.deepEqual(categories, ['Kitchen & Home', 'Personal Care'])
    const out = productFeedXml([{ ...base, categories }], store)
    assert.ok(out.includes('<g:product_type>Kitchen &amp; Home, Personal Care</g:product_type>'))
    assert.ok(out.includes('<g:custom_label_0>Kitchen &amp; Home</g:custom_label_0>'))
    assert.ok(!productFeedXml([base], store).includes('product_type'), 'no category: no empty tag')
  })
  it('turns descriptions into plain text', () => {
    assert.equal(plainText('<h2>Size</h2><p>Big&nbsp;one<br>Two</p><script>x()</script>'), 'Size\nBig one\nTwo')
  })

  it('sends all-capital names in normal capitalisation but leaves mixed-case names alone', () => {
    assert.equal(feedTitle('CHOOSING STONEWARE BOWL BLUE'), 'Choosing Stoneware Bowl Blue')
    assert.equal(feedTitle('ARM&HAMMER PLUS OXI CLEAN STAIN FIGHTER'), 'Arm&Hammer Plus Oxi Clean Stain Fighter')
    assert.equal(feedTitle('AYL.GOODS PORCELAIN DINNER SET 2.5L'), 'Ayl.Goods Porcelain Dinner Set 2.5L')
    assert.equal(feedTitle('Joseph Joseph PowerGrip Kitchen Scissors'), 'Joseph Joseph PowerGrip Kitchen Scissors')
    assert.equal(feedTitle('METALTEX ORBIT STRG RACK 3TIER 26x27x65'), 'Metaltex Orbit Strg Rack 3TIER 26x27x65', 'sizes and codes keep their own spelling')
    assert.equal(feedTitle('Persil Liquid Laundry detergent 2.5L'), 'Persil Liquid Laundry detergent 2.5L')
    assert.equal(feedTitle('\u0645\u0646\u0638\u0641 \u0627\u0644\u0645\u0637\u0628\u062e'), '\u0645\u0646\u0638\u0641 \u0627\u0644\u0645\u0637\u0628\u062e')
    assert.ok(productFeedXml([{ ...base, name: 'CHOOSING STONEWARE BOWL BLUE' }], store).includes('<g:title>Choosing Stoneware Bowl Blue</g:title>'))
  })
})

describe('feed descriptions Meta accepts', () => {
  it('fixes a description typed in capitals and replaces one that says nothing', () => {
    const caps = productFeedXml([{ ...base, description: 'CHOOSING STONEWARE BOWL BLUE' }], store)
    assert.match(caps, /<g:description>Choosing Stoneware Bowl Blue<\/g:description>/)
    const zero = productFeedXml([{ ...base, name: 'Baloo Tissues', description: '0' }], store)
    assert.match(zero, /<g:description>Baloo Tissues<\/g:description>/)
    const own = productFeedXml([{ ...base, description: 'Soft tissues, 3 ply.' }], store)
    assert.match(own, /<g:description>Soft tissues, 3 ply.<\/g:description>/)
  })
})

describe('product feed: delivery for Google Merchant Center', () => {
  const zones = [
    { countries: 'Lebanon|LB,LEBANON', rates: [{ name: 'Standard delivery', price: 500, freeAbove: 10000 }, { name: 'Express', price: 900, freeAbove: null }] },
    { countries: 'Cyprus', rates: [{ name: 'Courier', price: 1500, freeAbove: null }] },
  ]
  it('the cheapest rate per country, with the lowest free-delivery threshold', () => {
    const shipping = cheapestShippingByCountry(zones, 20000, normalizeCountry)
    assert.deepEqual(shipping.find(s => s.country === 'LB'), { country: 'LB', service: 'Standard delivery', price: 500, freeAbove: 10000 })
    assert.deepEqual(shipping.map(s => s.country).sort(), ['CY', 'LB'])
    // A country name that can't be turned into a 2-letter code is skipped rather than sent wrong.
    assert.deepEqual(cheapestShippingByCountry([{ countries: 'Atlantis', rates: [{ name: 'Boat', price: 100, freeAbove: null }] }], null, normalizeCountry), [])
    assert.equal(cheapestShippingByCountry([{ countries: 'CY', rates: [{ name: 'Courier', price: 1500, freeAbove: null }] }], 20000, normalizeCountry)[0].freeAbove, 20000)
  })
  it('each item gets its delivery price, free once its price reaches the threshold', () => {
    const shipping = cheapestShippingByCountry(zones, null, normalizeCountry)
    const cheap = productFeedXml([{ ...base, basePrice: 450 }], { ...store, shipping })
    const dear = productFeedXml([{ ...base, basePrice: 12000 }], { ...store, shipping })
    assert.match(cheap, /<g:shipping><g:country>LB<\/g:country><g:service>Standard delivery<\/g:service><g:price>5\.00 USD<\/g:price><\/g:shipping>/)
    assert.match(dear, /<g:shipping><g:country>LB<\/g:country><g:service>Standard delivery<\/g:service><g:price>0\.00 USD<\/g:price><\/g:shipping>/)
    assert.doesNotMatch(productFeedXml([base], store), /g:shipping/)
  })
})

describe('Google tag: Consent Mode and enhanced conversions', () => {
  const tag = readFileSync('components/tracking-scripts.tsx', 'utf8')
  const consent = readFileSync('components/cookie-consent.tsx', 'utf8')
  it('every consent starts as the saved choice, or denied, before any config', () => {
    const script = tag.slice(tag.indexOf('export function GoogleTag'))
    const def = script.indexOf("gtag('consent','default',{ad_storage:g,analytics_storage:g,ad_user_data:g,ad_personalization:g")
    assert.ok(def > 0)
    assert.ok(def < script.indexOf("gtag('config'"))
    assert.match(script, /var g=c==='granted'\?'granted':'denied'/)
    assert.match(script, /gtag\('set','ads_data_redaction',true\)/)
    assert.match(script, /allow_enhanced_conversions:true/)
  })
  it('Meta and TikTok still wait for Accept; Google loads before it only with Consent Mode on', () => {
    assert.match(consent, /\{granted \? <TrackingScripts/)
    assert.match(consent, /\(granted \|\| config\.googleConsentMode\)/)
    assert.doesNotMatch(tag.slice(0, tag.indexOf('export function GoogleTag')), /googletagmanager/)
  })
  it('purchases send hashed email and E.164 phone for enhanced conversions', () => {
    assert.match(readFileSync('lib/tracking-events.ts', 'utf8'), /sha256_email_address: em/)
    assert.match(readFileSync('app/order/success/page.tsx', 'utf8'), /gph: sha256\(`\+\$\{ph\}`\)/)
  })
})

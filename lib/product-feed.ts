// Product catalog feed for Meta (Facebook/Instagram) and TikTok catalog ads, in the Google
// Merchant format (RSS) they accept -- and Google Merchant Center itself, for countries where
// Google shows shopping listings. Each item's id is the product id -- the same id the pixels send
// as content_id -- so an ad can show a visitor the exact products they viewed or added to cart.
export type FeedProduct = {
  id: string
  name: string
  slug: string
  description?: string | null
  shortDescription?: string | null
  brand?: string | null
  vendor?: string | null
  basePrice: number
  compareAtPrice?: number | null
  barcode?: string | null
  soldOut: boolean
  // A pre-order: sold out but still for sale. The feed says "preorder", not "in stock".
  preorder?: boolean
  images: Array<{ url: string }>
  // The store collections the product is in ("Kitchenware", "Personal Care"), in the store's
  // order. Sent as product_type (all of them) and custom_label_0 (the first), so Meta can group
  // products by category for ads.
  categories?: string[]
}

// A product's active collections, in the store's order (sortOrder, then name).
export function feedCategories(links: Array<{ collection: { name: string; isActive: boolean; sortOrder: number } }> | undefined) {
  return (links || []).map(l => l.collection).filter(c => c.isActive && c.name.trim())
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(c => c.name.trim())
}

// A real product barcode (GTIN: EAN-13, UPC-12, EAN-8 or GTIN-14) with a correct check digit.
// Google asks for it when the product has one; products without one (own brand, handmade,
// no barcode on the box) are sent with identifier_exists = no instead.
export function validGtin(code: string | null | undefined) {
  const digits = String(code || '').replace(/[\s-]/g, '')
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) || /^0+$/.test(digits)) return ''
  const body = digits.slice(0, -1).split('').reverse().map(Number)
  const sum = body.reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === Number(digits.slice(-1)) ? digits : ''
}

const xml = (value: unknown) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const price = (cents: number, currency: string) => `${(Math.max(0, cents) / 100).toFixed(2)} ${currency}`

export function plainText(html: string | null | undefined) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

// Meta flags titles written entirely in capitals ("PERSIL LAVENDER GEL") and may hold the ad back.
// Such names are sent in normal capitalisation; sizes and codes with digits ("2.5L", "3TIER") and
// Arabic (which has no capitals) are left alone. Names that already mix cases are never touched.
export function feedTitle(name: string) {
  // Only the words without digits decide: sizes and codes like "26x27x65" or "3TIER" are left
  // as they are, so a name typed in capitals with a size in it is still fixed.
  const words = name.split(/\s+/).filter(word => !/\d/.test(word))
  const letters = words.join('').match(/[A-Za-z]/g) || []
  if (letters.length < 4 || words.some(word => /[a-z]/.test(word))) return name
  return name.split(/(\s+)/).map(word => /\d/.test(word) ? word : word.replace(/[A-Za-z]+/g, w => w[0] + w.slice(1).toLowerCase())).join('')
}

// Delivery for Google Merchant Center (g:shipping): per country, the cheapest active rate of the store's shipping
// zones (Settings › Shipping), free once the product's price reaches that rate's "free above" or the store-wide
// free-delivery threshold. Without it Merchant Center needs shipping set up in the account instead.
export type FeedShipping = { country: string; service: string; price: number; freeAbove: number | null }

export function cheapestShippingByCountry(zones: Array<{ countries: string; rates: Array<{ name: string; price: number; freeAbove: number | null }> }>, storeFreeAbove: number | null, normalize: (input: string) => string): FeedShipping[] {
  const best = new Map<string, FeedShipping>()
  for (const zone of zones) {
    const codes = [...new Set(String(zone.countries || '').split(/[,\n|]/).map(c => normalize(c)).filter(c => /^[A-Z]{2}$/.test(c)))]
    for (const rate of zone.rates) {
      const freeAbove = [rate.freeAbove, storeFreeAbove].filter((n): n is number => typeof n === 'number' && n > 0).sort((a, b) => a - b)[0] ?? null
      for (const country of codes) {
        const current = best.get(country)
        if (!current || rate.price < current.price) best.set(country, { country, service: rate.name.slice(0, 100), price: Math.max(0, rate.price), freeAbove })
      }
    }
  }
  return [...best.values()].slice(0, 20)
}

export function productFeedXml(products: FeedProduct[], store: { name: string; url: string; currency: string; shipping?: FeedShipping[] }) {
  const absolute = (url: string) => /^https?:\/\//i.test(url) ? url : `${store.url}${url.startsWith('/') ? '' : '/'}${url}`
  const items = products
    .filter(p => p.images.some(i => i.url && !/\.svg(\?|$)/i.test(i.url)))
    .map(p => {
      const images = p.images.map(i => i.url).filter(url => url && !/\.svg(\?|$)/i.test(url)).map(absolute)
      const onSale = !!p.compareAtPrice && p.compareAtPrice > p.basePrice
      // A description that is only a number or a stray character ("0") says nothing, so the name
      // stands in; one typed in capitals gets the same fix as the title (Meta flags both).
      const written = plainText(p.description) || plainText(p.shortDescription)
      const description = feedTitle(written && written.replace(/[\d\s.,:;-]/g, '').length >= 3 ? written : p.name).slice(0, 4990)
      return [
        '<item>',
        `<g:id>${xml(p.id)}</g:id>`,
        `<g:title>${xml(feedTitle(p.name).slice(0, 150))}</g:title>`,
        `<g:description>${xml(description)}</g:description>`,
        `<g:link>${xml(`${store.url}/product/${encodeURIComponent(p.slug)}`)}</g:link>`,
        `<g:image_link>${xml(images[0])}</g:image_link>`,
        ...images.slice(1, 10).map(url => `<g:additional_image_link>${xml(url)}</g:additional_image_link>`),
        `<g:availability>${p.preorder ? 'preorder' : p.soldOut ? 'out of stock' : 'in stock'}</g:availability>`,
        `<g:condition>new</g:condition>`,
        // Shown as a sale in the ad: the regular price crossed out next to the sale price.
        `<g:price>${xml(price(onSale ? p.compareAtPrice! : p.basePrice, store.currency))}</g:price>`,
        ...(onSale ? [`<g:sale_price>${xml(price(p.basePrice, store.currency))}</g:sale_price>`] : []),
        `<g:brand>${xml(p.brand || p.vendor || store.name)}</g:brand>`,
        validGtin(p.barcode) ? `<g:gtin>${validGtin(p.barcode)}</g:gtin>` : '<g:identifier_exists>no</g:identifier_exists>',
        ...(store.shipping || []).map(s => {
          // basePrice is what the shopper pays (the sale price when on sale).
          const cost = s.freeAbove != null && p.basePrice >= s.freeAbove ? 0 : s.price
          return `<g:shipping><g:country>${s.country}</g:country><g:service>${xml(s.service)}</g:service><g:price>${xml(price(cost, store.currency))}</g:price></g:shipping>`
        }),
        ...(p.categories?.length ? [`<g:product_type>${xml(p.categories.join(', ').slice(0, 750))}</g:product_type>`, `<g:custom_label_0>${xml(p.categories[0].slice(0, 100))}</g:custom_label_0>`] : []),
        '</item>',
      ].join('')
    })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${xml(store.name)}</title><link>${xml(store.url)}</link><description>${xml(`${store.name} products`)}</description>\n${items.join('\n')}\n</channel></rss>\n`
}

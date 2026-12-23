import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { freeUnits, rowsForChannel, sellingRows } from '@/lib/shop-stock'
import { stockView } from '@/lib/pos-stock'
import { stockLeft, withCardStock } from '@/lib/card-stock'

const SHOP = 'loc-shop', WH = 'loc-wh'
const rows = [
  { id: 'a', variantId: null, quantity: 10, reserved: 1, locationId: WH },
  { id: 'b', variantId: null, quantity: 3, reserved: 0, locationId: SHOP },
  { id: 'c', variantId: null, quantity: 2, reserved: 0, locationId: null },
  { id: 'd', variantId: 'blue', quantity: 5, reserved: 0, locationId: WH },
]

describe('lib/shop-stock', () => {
  it('shares every row when no shop location is set', () => {
    assert.equal(rowsForChannel(rows, 'shop', null).length, 4)
    assert.equal(rowsForChannel(rows, 'online', null).length, 4)
  })

  it('gives the shop only its rows, and the website every other row (rows with no location included)', () => {
    assert.deepEqual(rowsForChannel(rows, 'shop', SHOP).map(r => r.id), ['b'])
    assert.deepEqual(rowsForChannel(rows, 'online', SHOP).map(r => r.id), ['a', 'c', 'd'])
  })

  it('decides own rows or shared rows on all rows first, then narrows to the channel', () => {
    // "blue" has rows of its own (only at the warehouse): out of stock at the shop, not sold from the shared rows.
    assert.deepEqual(sellingRows(rows, 'blue', 'shop', SHOP), [])
    assert.deepEqual(sellingRows(rows, 'blue', 'online', SHOP).map(r => r.id), ['d'])
    // "red" has none: the product's shared rows, narrowed.
    assert.deepEqual(sellingRows(rows, 'red', 'shop', SHOP).map(r => r.id), ['b'])
    assert.equal(freeUnits(sellingRows(rows, null, 'online', SHOP)), 11)
  })

  it('the POS tile and the website\'s cards count their own side only', () => {
    const product = { id: 'p', trackInventory: true, continueSellingWhenOutOfStock: false, inventory: rows, variants: [] as { id: string }[] }
    assert.equal(stockView(product, SHOP).total, 3)
    assert.equal(stockView(product, null).total, 14)
    assert.equal(stockLeft(product, SHOP).product, 11)
    assert.equal(stockLeft(product, null).product, 14)
    const [onlyShopStock] = withCardStock([{ ...product, inventory: [rows[1]] }], SHOP)
    assert.equal(onlyShopStock.soldOut, true, 'stock only at the shop is sold out online')
  })
})

describe('every online stock reader leaves the shop\'s stock out', () => {
  const read = (p: string) => readFileSync(p, 'utf8')
  it('checkout, the cart, staff orders and order edits', () => {
    assert.match(read('app/api/checkout/route.ts'), /sellingRows\(p\.inventory, raw\.variantId, 'online', shopLocationId\)/)
    assert.match(read('app/api/cart/validate/route.ts'), /sellingRows\(product\.inventory, line\.variantId, 'online', shopLocationId\)/)
    assert.match(read('app/admin/orders/new/page.tsx'), /sellingRows\(product\.inventory, variantId, 'online', shopLocationId\)/)
    const inv = read('lib/inventory.ts')
    assert.match(inv, /channel: StockChannel = 'online'/)
    assert.match(inv, /sellingRows\(product\.inventory as any\[\], variantId, 'online', await getShopLocationId\(tx\)\)/)
  })
  it('the POS sells, shows and restocks the shop', () => {
    assert.match(read('lib/pos.ts'), /reserveStock\(tx, byId\.get\(line\.productId\)!, line\.variantId, line\.quantity, orderNumber, 'shop'\)/)
    assert.match(read('lib/pos.ts'), /stockView\(product, shopLocationId\)/)
    assert.match(read('app/api/pos/products/route.ts'), /stockView\(p, shopLocationId\)/)
    assert.match(read('lib/pos-returns.ts'), /rows\.find\(\(r: any\) => r\.locationId === shopLocationId\)/)
  })
  it('product pages, cards, feeds, the assistant, reminders and gifts', () => {
    for (const f of ['app/page.tsx', 'app/shop/page.tsx', 'app/cart/page.tsx', 'app/wishlist/page.tsx', 'app/api/products/route.ts', 'lib/recommendations.ts']) {
      assert.match(read(f), /withCardStock\(.*, await getShopLocationId\(\)\)/, f)
    }
    assert.match(read('app/collections/[slug]/page.tsx'), /withCardStock\(activeItems\.map\(x => x\.product\), shopLocationId\)/)
    assert.match(read('app/product/[slug]/page.tsx'), /stockLeft\(product, await getShopLocationId\(\)\)/)
    assert.match(read('app/product/[slug]/page.tsx'), /withCardStock\(relatedRaw, shopLocationId\)/)
    assert.match(read('app/feeds/products.xml/route.ts'), /withCardStock\(\[row\], shopLocationId\)/)
    assert.match(read('lib/assistant/catalog.ts'), /stockLeft\(p, shopLocationId\)/)
    assert.match(read('lib/back-in-stock.ts'), /canBuyAgain\(product, request\.variantId, shopLocationId\)/)
    assert.match(read('lib/order-again.ts'), /'online', shopLocationId/)
    assert.match(read('lib/free-gift.ts'), /'online', shopLocationId/)
  })
  it('a return goes back where the order was sold', () => {
    for (const f of ['app/api/admin/returns/route.ts', 'app/api/admin/returns/[id]/route.ts']) assert.match(read(f), /channel === POS_CHANNEL \? 'shop' : 'online'\)/, f)
  })
  it('Admin › POS setup has the Shop stock choice, saved under its key', () => {
    const ui = read('components/admin-till-settings.tsx')
    assert.match(ui, /<h2 className=\{p\.heading\}>Shop stock<\/h2>/)
    assert.match(ui, /\[SHOP_LOCATION_KEY\]: shopLocation/)
    assert.match(read('lib/shop-stock-key.ts'), /SHOP_LOCATION_KEY = 'pos\.shopLocationId'/)
  })
})

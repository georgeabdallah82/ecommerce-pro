'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/lang-provider'
import { Minus, Plus, ShoppingBag, Tag, Trash2, Truck } from 'lucide-react'
import { useCart, keyOf } from '@/components/cart-provider'
import { money } from '@/lib/config'
import StorefrontSections, { ProductCard, QuickView } from '@/components/storefront-sections'
import { useWishlist } from '@/components/use-wishlist'
import { CartNotices } from '@/components/cart-notices'
import { NumInput } from './num-input'
import { COUPON_EVENT, firstDeliveryArea, freeDeliveryProgress, useCouponEstimate, useDeliveryQuote, useFreeDeliveryFrom, useShopperArea } from '@/components/free-delivery'
import DeliveryPromise from '@/components/delivery-promise'
import { parseDeliveryAreas } from '@/lib/storefront-market'
import { cartEstimate } from '@/lib/cart-estimate'
import { FreeGiftBar, LbpNote, OccasionNote, QuantityDealBar, useQuantityDealSaving, useSelling } from '@/components/selling-client'
import { saleFor } from '@/lib/flash-sale-shared'
import { Zap } from 'lucide-react'

type AnyMap = Record<string, any>

export default function AliExpressCart({ theme, recommended, sections = [], zoneCollections = [] }: { theme?: AnyMap; recommended?: AnyMap[]; sections?: AnyMap[]; zoneCollections?: AnyMap[] }) {
  const { t, count: plural } = useI18n()
  const { items, updateQty, removeItem, isSelected, toggleSelected, selectAll, deselectAll, selectedItems, selectedCount, selectedSubtotal } = useCart()
  const { wishlist, toggleWish } = useWishlist()
  // A flash sale on something in the cart: its discount shows at checkout (lib/flash-sale.ts).
  const selling = useSelling()
  const flashInCart = items.some(item => !!saleFor(selling?.flashSales, item.productId))
  const [quickProduct, setQuickProduct] = useState<AnyMap | null>(null)
  // Free delivery as checkout will charge it for this shopper's area (components/free-delivery.ts), not the store-wide
  // amount alone, which a delivery zone's own "free above" overrides.
  const shopperArea = useShopperArea(firstDeliveryArea(theme))
  const freeShippingThreshold = useFreeDeliveryFrom(shopperArea)
  const [couponCode, setCouponCode] = useState('')
  const [couponSaved, setCouponSaved] = useState(false)
  const cartSettings = theme?.cart || {}
  const showStickyCheckout = cartSettings.stickyCheckout !== false
  const showFreeShippingBar = cartSettings.freeShippingBar !== false
  const showRecommendations = cartSettings.recommendations !== false

  useEffect(() => {
    try {
      const saved = localStorage.getItem('ecom-coupon-code')
      if (saved) setCouponCode(saved)
    } catch {}
  }, [])

  const allSelected = items.length > 0 && items.every(item => isSelected(keyOf(item)))
  const itemCount = items.reduce((total, item) => total + item.quantity, 0)

  const saveCoupon = () => {
    try {
      if (couponCode.trim()) localStorage.setItem('ecom-coupon-code', couponCode.trim().toUpperCase())
      else localStorage.removeItem('ecom-coupon-code')
    } catch {}
    window.dispatchEvent(new Event(COUPON_EVENT))
    setCouponSaved(true)
    setTimeout(() => setCouponSaved(false), 1500)
  }

  // Checkout compares the free-delivery amount with the subtotal after discounts: the quantity-deal saving counts, or,
  // with a saved code, what checkout's quote says the code does (it replaces the deals, and can make delivery free).
  const dealSaving = useQuantityDealSaving(selectedItems)
  const couponEstimate = useCouponEstimate(selectedItems, shopperArea)
  const delivery = freeDeliveryProgress(freeShippingThreshold, selectedSubtotal, dealSaving, couponEstimate)
  const couponProblem = couponEstimate && 'error' in couponEstimate ? couponEstimate.error : ''
  // The summary adds up as checkout will (lib/cart-estimate.ts): the quantity-deal saving (or a saved code's) comes off,
  // and the delivery price for this shopper's area goes on once it is known. It used to show the bare subtotal with
  // "Calculated at checkout", beside a banner saying "You save $4", so cart and checkout showed different totals.
  const quote = useDeliveryQuote(shopperArea)
  const estimate = cartEstimate({ subtotal: selectedSubtotal, dealSaving, coupon: couponEstimate, quote, free: delivery.free })
  const areaInfo = parseDeliveryAreas(theme?.delivery?.areas).find(a => a.name === shopperArea)

  if (!items.length) {
    return (
      <main className="cartPage focalStorefront aliCartPage">
        <div className="focalContainer">
          <section className="emptyCartUX" role="status">
            <div className="icon"><ShoppingBag size={26} /></div>
            <h1>{t('Nothing here yet.')}</h1>
            <p>{t('Browse the store, compare products, and add your favourites to start a fast checkout.')}</p>
            <Link className="focalButton primary" href="/shop">{t('Continue shopping')}</Link>
          </section>
          {showRecommendations && theme && recommended && recommended.length > 0 && (
            <div className="aliSection">
              <div className="aliSectionHead"><h2>{t('You might also like')}</h2></div>
              <div className="aliDenseGrid">
                {recommended.map(p => (
                  <ProductCard key={p.id} p={p} theme={theme} onQuickView={setQuickProduct} wishlist={wishlist} toggleWish={toggleWish} />
                ))}
              </div>
            </div>
          )}
          {sections.length > 0 && theme && <StorefrontSections theme={theme} sections={sections} products={recommended || []} collections={zoneCollections} />}
        </div>
        {quickProduct && theme && <QuickView product={quickProduct} theme={theme} onClose={() => setQuickProduct(null)} />}
      </main>
    )
  }

  return (
    <main className="cartPage focalStorefront aliCartPage">
      <div className="focalContainer">
        {/* One line: "Your cart · 2 items" (it was an eyebrow, a big question, a sentence and a pill, 300 px on phones). */}
        <header className="cartHeader cartHeaderSlim">
          <h1>{t('Your cart')} <span className="cartHeaderCount">{plural(itemCount, 'item')}</span></h1>
        </header>
        <CartNotices />
        <FreeGiftBar subtotal={selectedSubtotal} currency={theme?.currency || 'USD'} />
        <QuantityDealBar items={selectedItems} />
        <OccasionNote />
        {flashInCart && <div className="aliShippingBanner"><Zap size={16} /><span>{t('Flash sale prices are taken off at checkout.')}</span></div>}

        {showFreeShippingBar && delivery.known && (
          <div className={`aliShippingBanner${delivery.remaining > 0 ? '' : ' isFree'}`}>
            <Truck size={16} />
            {delivery.remaining > 0
              ? <span>{t('Add {amount} more to your selected items for free delivery', { amount: money(delivery.remaining) })}</span>
              : delivery.byCode ? <span>{t('Your discount code gives you free delivery')}</span>
              : <span>{t('Your selected items get free delivery')}</span>}
            {/* How close the order is to free delivery (lib/free-delivery-shared.ts works out the share). */}
            <span className="aliShippingMeter" aria-hidden="true"><span style={{ width: `${delivery.progress}%` }} /></span>
          </div>
        )}

        <div className="cartLayout">
          <section className="cartItemsCard" aria-label={t('Shopping cart items')}>
            {/* Select all only matters with two lines or more. */}
            {items.length > 1 && <div className="cartItemsHead">
              <label className="aliCartCheck">
                <input type="checkbox" checked={allSelected} onChange={() => allSelected ? deselectAll() : selectAll()} aria-label={t('Select all items')} />
                <span>{t('Select all')}</span>
              </label>
              <span>{t('{n} selected', { n: selectedCount })}</span>
            </div>}

            {items.map(item => {
              const key = keyOf(item)
              const checked = isSelected(key)
              const lineTotal = item.price * item.quantity
              return (
                <article className={`cartRowUX aliCartRow ${checked ? '' : 'unselected'}`} key={key}>
                  <div className="aliCartRowMedia">
                    <label className="aliCartRowCheckHit"><input type="checkbox" className="aliCartRowCheck" checked={checked} onChange={() => toggleSelected(key)} aria-label={t('Select {name} for checkout', { name: item.name })} /></label>
                    <img className="cartImageUX" src={item.image || '/placeholder-product.svg'} alt="" loading="lazy" decoding="async" width={116} height={116} />
                  </div>
                  <div className="cartInfoUX">
                    <div className="cartProductName" title={item.name}>{item.name}</div>
                    {item.sku && <span className="sku">{t('SKU {sku}', { sku: item.sku })}</span>}
                    {item.bundleId && <span className="cartBundleNote">{t('Part of a bundle: the bundle price is applied at checkout')}</span>}
                    <span className="unitPrice">{t('{price} each', { price: money(item.price) })}</span>
                    <span className="cartLineTotal">{money(lineTotal)}</span>
                  </div>
                  <div className="cartControlsUX">
                    <div className="qtyUX" aria-label={t('Quantity for {name}', { name: item.name })}>
                      <button type="button" onClick={() => updateQty(key, Math.max(1, item.quantity - 1))} aria-label={t('Decrease quantity')}><Minus size={15} /></button>
                      <NumInput aria-label={t('Quantity for {name}', { name: item.name })} value={item.quantity} onValue={n => updateQty(key, Math.max(1, Math.min(99, Number(n) || 1)))} />
                      <button type="button" onClick={() => updateQty(key, Math.min(99, item.quantity + 1))} aria-label={t('Increase quantity')}><Plus size={15} /></button>
                    </div>
                    <button className="removeUX" type="button" onClick={() => removeItem(key)} aria-label={t('Remove {name}', { name: item.name })}><Trash2 size={14} /> <span>{t('Remove')}</span></button>
                  </div>
                </article>
              )
            })}

            <div className="aliCouponRow">
              <Tag size={16} />
              <input type="text" placeholder={t('Enter coupon code')} value={couponCode} onChange={e => setCouponCode(e.target.value)} maxLength={40} />
              <button type="button" className="focalButton secondary" onClick={saveCoupon}>{couponSaved ? t('Saved') : t('Apply at checkout')}</button>
            </div>
            {/* Checkout would turn the code down (and take it off): say so here, before the shopper counts on it. */}
            {couponProblem && <p className="aliCouponNote" role="status">{t(couponProblem)}</p>}
          </section>

          <aside className="summaryUX" aria-label={t('Order summary')}>
            <h2>{t('Order summary')}</h2>
            <div className="summaryLineUX"><span>{t('Selected items ({count})', { count: selectedCount })}</span><strong>{money(selectedSubtotal)}</strong></div>
            {estimate.discount > 0 && <div className="summaryLineUX summarySaving"><span>{estimate.byCode ? t('Discount code') : t('Quantity deal')}</span><strong>-{money(estimate.discount)}</strong></div>}
            {/* Same rule as the free-delivery banner above, so the summary doesn't contradict it. */}
            <div className="summaryLineUX"><span>{shopperArea ? t('Delivery to {area}', { area: shopperArea }) : t('Delivery')}</span><span>{estimate.delivery === 0 ? t('Free') : estimate.delivery !== null ? money(estimate.delivery) : t('Calculated at checkout')}</span></div>
            <div className="summaryTotalUX"><span>{t('Estimated total')}</span><strong>{money(estimate.total)}<LbpNote cents={estimate.total} /></strong></div>
            <p className="summaryNoteUX">{estimate.delivery !== null ? t('Checkout confirms the total for your address.') : t('Delivery, discounts and the final total are worked out at checkout.')}</p>
            <div className="cartActionUX">
              <Link className={`focalButton primary wide aliCartCheckoutLink ${selectedItems.length ? '' : 'disabled'}`} href="/checkout" aria-disabled={!selectedItems.length} onClick={e => { if (!selectedItems.length) e.preventDefault() }}>
                {/* The total the shopper will pay (as estimated above), on the button that takes them there. */}
                {t('Checkout · {total}', { total: money(estimate.total) })}
              </Link>
              <Link className="focalButton secondary wide" href="/shop">{t('Continue shopping')}</Link>
            </div>
            {/* The product page's real facts (delivery price and dates for the area, how to pay, WhatsApp), not the vague
                "Your order is protected." / "Delivery shown at checkout." this used to say. */}
            <div className="cartTrustUX">
              <DeliveryPromise area={shopperArea || undefined} eta={areaInfo?.eta} orderValue={Math.max(0, selectedSubtotal - estimate.discount)} currency={theme?.currency || 'USD'} returnsEnabled={false} />
            </div>
          </aside>
        </div>

        {showRecommendations && theme && recommended && recommended.length > 0 && (
          <div className="aliSection">
            <div className="aliSectionHead"><h2>{t('You might also like')}</h2></div>
            <div className="aliDenseGrid">
              {recommended.map(p => (
                <ProductCard key={p.id} p={p} theme={theme} onQuickView={setQuickProduct} wishlist={wishlist} toggleWish={toggleWish} />
              ))}
            </div>
          </div>
        )}
        {/* Merchant-addable content -- see the matching comment in
            components/aliexpress-product.tsx for the pattern this follows.
            Placed above the sticky checkout bar/QuickView modal, which stay
            fixed-position overlays regardless of what's added here. */}
        {sections.length > 0 && theme && <StorefrontSections theme={theme} sections={sections} products={recommended || []} collections={zoneCollections} />}
      </div>

      {showStickyCheckout && (
        <div className="aliCartStickyBar">
          <div className="aliCartStickyInfo">
            <span>{plural(selectedCount, 'item')}</span>
            <strong>{money(selectedSubtotal)}</strong>
          </div>
          <Link className={`focalButton primary ${selectedItems.length ? '' : 'disabled'}`} href="/checkout" aria-disabled={!selectedItems.length} onClick={e => { if (!selectedItems.length) e.preventDefault() }}>
            {t('Checkout')}
          </Link>
        </div>
      )}

      {quickProduct && theme && <QuickView product={quickProduct} theme={theme} onClose={() => setQuickProduct(null)} />}
    </main>
  )
}

'use client'
import { useEffect, useState } from 'react'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { DELIVERY_AREA_EVENT, readDeliveryArea } from '@/components/market-chrome'
import { couponEstimateFromQuote, freeDeliveryFrom, freeDeliveryProgress, firstDeliveryArea, type CouponEstimate, type ShippingQuote } from '@/lib/free-delivery-shared'

export { freeDeliveryFrom, freeDeliveryProgress, firstDeliveryArea, type CouponEstimate, type ShippingQuote }

// "Free delivery from $X" as checkout charges it (lib/pricing.ts calculateShipping): the delivery rate of the zone that
// matches the shopper's country and area decides, and the store-wide amount (Settings > Checkout) only applies when no
// zone matches. The cart, its drawer and product-page notes used the store-wide amount alone, so with a zone rate of
// "free above $100" and a store-wide $75, a $79 cart said "your items get free delivery" and checkout charged $5.
// /api/checkout/shipping-rates returns exactly the rates checkout uses, the store-wide fallback included.

// One quote per country and area, kept for 15 minutes in this browser (all tabs) so moving between pages doesn't ask
// again. The rates endpoint allows each visitor (IP) a limited number of requests, and checkout needs it: browsing
// must spend at most one request per area per quarter hour. Checkout itself always asks for live rates.
const QUOTE_TTL_MS = 15 * 60 * 1000
const quotes = new Map<string, Promise<ShippingQuote | null>>()
export function cheapestShippingRate(country: string, area: string): Promise<ShippingQuote | null> {
  const key = `${country}|${area}`
  if (!quotes.has(key)) {
    try {
      const saved = JSON.parse(localStorage.getItem(`ecom-rate:${key}`) || 'null')
      if (saved && Date.now() - saved.at < QUOTE_TTL_MS) quotes.set(key, Promise.resolve(saved.rate))
    } catch {}
  }
  if (!quotes.has(key)) {
    quotes.set(key, fetch(`/api/checkout/shipping-rates?country=${encodeURIComponent(country)}&region=${encodeURIComponent(area)}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(data => {
        const rates: ShippingQuote[] = Array.isArray(data?.rates) ? data.rates : []
        const rate = rates.length ? rates.reduce((a, b) => (Number(b.price) < Number(a.price) ? b : a)) : null
        try { localStorage.setItem(`ecom-rate:${key}`, JSON.stringify({ at: Date.now(), rate })) } catch {}
        return rate
      })
      .catch(() => { quotes.delete(key); return null }))
  }
  return quotes.get(key)!
}

// The shopper's area (picked in the delivery bar), or the store's first area, as the product page assumes.
// null until read from this browser, so nothing is asked for an area that is about to change.
export function useShopperArea(defaultArea = ''): string | null {
  const [area, setArea] = useState<string | null>(null)
  useEffect(() => {
    const sync = () => setArea(readDeliveryArea() || defaultArea)
    sync()
    window.addEventListener(DELIVERY_AREA_EVENT, sync)
    return () => window.removeEventListener(DELIVERY_AREA_EVENT, sync)
  }, [defaultArea])
  return area
}

// Cents from which this shopper's delivery is free, or null (not known yet, or never free). `area` as above;
// `enabled` false (a closed cart drawer) asks nothing.
export function useFreeDeliveryFrom(area: string | null, enabled = true): number | null {
  const [cents, setCents] = useState<number | null>(null)
  useEffect(() => {
    if (area === null || !enabled) return
    let active = true
    loadStoreSettings()
      .then(async data => {
        const country = String(data?.settings?.store?.country || '')
        const storeWide = Number(data?.settings?.checkout?.freeShippingThreshold)
        const fallback = Number.isFinite(storeWide) && storeWide > 0 ? Math.round(storeWide * 100) : null
        const rate = country ? await cheapestShippingRate(country, area) : null
        if (active) setCents(rate ? freeDeliveryFrom(rate) : fallback)
      })
      .catch(() => {})
    return () => { active = false }
  }, [area, enabled])
  return cents
}

// The discount code saved for checkout (the cart's coupon box, the welcome popup, an invite link). The cart's box
// announces a change with COUPON_EVENT; other tabs through the storage event.
export const COUPON_EVENT = 'ecom-coupon-change'
const COUPON_KEY = 'ecom-coupon-code'
export function useSavedCoupon(): string {
  const [code, setCode] = useState('')
  useEffect(() => {
    const sync = () => { try { setCode(localStorage.getItem(COUPON_KEY) || '') } catch { setCode('') } }
    sync()
    window.addEventListener(COUPON_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(COUPON_EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  return code
}

type QuoteLine = { productId: string; variantId?: string | null; quantity: number; bundleId?: string | null }
const couponQuotes = new Map<string, Promise<CouponEstimate | null>>()

// What the saved code does to these lines, asked from checkout's quote, so the cart's free-delivery line matches what
// checkout charges: coupons have server-side rules (minimum order, eligible products, expiry, free delivery) and
// replace the automatic discounts. Only asked while a code is saved, a moment after the last change, once per cart,
// code and area; null without a code, before the answer, or when the quote can't be had (the cart then estimates
// as it does without a code). The last answer for the same code is kept while a new one is on its way.
export function useCouponEstimate(lines: QuoteLine[], area: string | null, enabled = true): CouponEstimate | null {
  const code = useSavedCoupon()
  const signature = lines.map(l => `${l.productId}:${l.variantId || ''}:${l.quantity}:${l.bundleId || ''}`).join('|')
  const key = `${code}|${area}|${signature}`
  const [result, setResult] = useState<{ code: string; value: CouponEstimate | null } | null>(null)
  useEffect(() => {
    if (!code || !signature || area === null || !enabled) return
    let active = true
    const timer = setTimeout(() => {
      loadStoreSettings()
        .then(data => {
          const country = String(data?.settings?.store?.country || '')
          if (!country) return null
          if (!couponQuotes.has(key)) {
            const items = lines.map(l => ({ productId: l.productId, variantId: l.variantId || null, quantity: Math.min(99, l.quantity), bundleId: l.bundleId || null }))
            couponQuotes.set(key, fetch('/api/checkout/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ items, couponCode: code, country, region: area }) })
              .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
              .then(couponEstimateFromQuote)
              .catch(() => { couponQuotes.delete(key); return null }))
          }
          return couponQuotes.get(key)!
        })
        .then(value => { if (active) setResult({ code, value }) })
        .catch(() => {})
    }, 400)
    return () => { active = false; clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])
  return code && result?.code === code ? result.value : null
}

// The delivery rate checkout will offer first for this shopper's area (the cheapest), or null until known. Shares the
// quote cache above, so it costs no extra request. The cart uses it to show the delivery price and a total that
// matches checkout instead of "Calculated at checkout".
export function useDeliveryQuote(area: string | null): ShippingQuote | null {
  const [quote, setQuote] = useState<ShippingQuote | null>(null)
  useEffect(() => {
    if (area === null) return
    let active = true
    loadStoreSettings()
      .then(async data => {
        const country = String(data?.settings?.store?.country || '')
        const rate = country ? await cheapestShippingRate(country, area) : null
        if (active) setQuote(rate)
      })
      .catch(() => {})
    return () => { active = false }
  }, [area])
  return quote
}

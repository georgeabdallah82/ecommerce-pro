'use client'
import { useEffect, useState } from 'react'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { DELIVERY_AREA_EVENT, readDeliveryArea } from '@/components/market-chrome'
import { freeDeliveryFrom, firstDeliveryArea, type ShippingQuote } from '@/lib/free-delivery-shared'

export { freeDeliveryFrom, firstDeliveryArea, type ShippingQuote }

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

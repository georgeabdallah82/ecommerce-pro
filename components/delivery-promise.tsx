'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Banknote, MessageCircle, RotateCcw, Truck } from 'lucide-react'
import { whatsappUrl } from '@/lib/links'
import { useI18n } from '@/components/lang-provider'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { money } from '@/components/storefront-sections'
import { useArrival } from '@/components/use-arrival'

import { cheapestShippingRate, freeDeliveryFrom, type ShippingQuote } from '@/components/free-delivery'

type Rate = ShippingQuote
// One quote per area per page load (components/free-delivery.ts): the product page asks again only when the shopper
// picks another area in the delivery bar.
const cheapestRate = cheapestShippingRate

// The product page's answer to "what will delivery cost, how do I pay, can I send it back",
// under the buy buttons. Every line comes from the store's own settings: the delivery rate the
// checkout will charge for the chosen area, the free-delivery amount, the payment methods that
// are switched on and the product's returns setting. Nothing shows that the store didn't set.
export default function DeliveryPromise({ area, eta, orderValue, currency, returnsEnabled }: { area?: string; eta?: string; orderValue: number; currency: string; returnsEnabled: boolean }) {
  const { t } = useI18n()
  const [settings, setSettings] = useState<any>(null)
  const [rate, setRate] = useState<Rate | null>(null)
  const arrival = useArrival(eta)
  useEffect(() => { let on = true; loadStoreSettings().then(data => { if (on) setSettings(data?.settings || null) }); return () => { on = false } }, [])
  const country = settings?.store?.country || ''
  useEffect(() => {
    if (!country) return
    let on = true
    cheapestRate(country, area || '').then(r => { if (on) setRate(r) })
    return () => { on = false }
  }, [country, area])

  const pay = settings?.payment || {}
  const others = [pay.bank && (pay.details?.bank?.label || t('Bank transfer')), pay.card && t('Card')].filter(Boolean) as string[]
  const threshold = Number(settings?.checkout?.freeShippingThreshold)
  // As checkout charges it: the matching rate decides (a rate without a free-above amount is never free); the
  // store-wide amount only applies before the rate is known (components/free-delivery.ts).
  const freeAbove = rate ? (freeDeliveryFrom(rate) ?? 0) : Number.isFinite(threshold) && threshold > 0 ? Math.round(threshold * 100) : 0

  let fee = ''
  if (rate) {
    if (Number(rate.price) <= 0 || (freeAbove > 0 && orderValue >= freeAbove)) fee = t('Free delivery on this order')
    else fee = [money(Number(rate.price), currency), freeAbove > 0 ? t('free over {amount}', { amount: money(freeAbove, currency) }) : ''].filter(Boolean).join(' · ')
  } else if (freeAbove > 0) fee = t('Free delivery over {amount}', { amount: money(freeAbove, currency) })
  // The area's time as dates when it reads as days ("Arrives Tue 9 – Thu 11 Dec"), else as the store wrote it.
  const deliveryDetail = [fee, arrival ? t('Arrives {dates}', { dates: arrival }) : eta].filter(Boolean).join(' · ')

  const whatsapp = whatsappUrl(settings?.contact?.phone, country)
  if (!settings && !eta) return null
  return (
    <ul className="pdpPromise" aria-label={t('Delivery and payment')}>
      {(deliveryDetail || area) && (
        <li>
          <Truck size={18} aria-hidden="true" />
          <span><b>{area ? t('Delivery to {area}', { area }) : t('Delivery')}</b>{deliveryDetail && <small>{deliveryDetail}</small>}</span>
        </li>
      )}
      {(pay.cod || others.length > 0) && (
        <li>
          <Banknote size={18} aria-hidden="true" />
          <span><b>{pay.cod ? t('Cash on delivery') : t('Payment')}</b><small>{[pay.cod && t('Pay when it arrives'), others.length > 0 && (pay.cod ? t('Also: {methods}', { methods: others.join(', ') }) : others.join(', '))].filter(Boolean).join(' · ')}</small></span>
        </li>
      )}
      {returnsEnabled && (
        <li>
          <RotateCcw size={18} aria-hidden="true" />
          <span><b>{t('Easy returns')}</b><small><Link href="/refund-policy">{t('Read the returns policy')}</Link></small></span>
        </li>
      )}
      {/* The brand's fourth promise, beside Add to cart (Settings › Phone / WhatsApp). */}
      {whatsapp && (
        <li>
          <MessageCircle size={18} aria-hidden="true" />
          <span><b>{t('WhatsApp support')}</b><small><a href={whatsapp} target="_blank" rel="noopener noreferrer">{t('Questions? Message us')}</a></small></span>
        </li>
      )}
    </ul>
  )
}

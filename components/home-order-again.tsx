'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useCart, type CartItem } from '@/components/cart-provider'
import { useI18n } from '@/components/lang-provider'
import { useShopper } from '@/components/use-shopper'
import { money } from '@/components/storefront-sections'

// "Order again" at the top of the homepage for a signed-in shopper who has ordered before: their
// recent products in one row, each one tap from the cart. Nothing shows for guests or first-time
// shoppers, so the page is unchanged for them.
export default function HomeOrderAgain({ currency }: { currency: string }) {
  const shopper = useShopper()
  const { addItem } = useCart()
  const { t } = useI18n()
  const [items, setItems] = useState<CartItem[]>([])
  const [added, setAdded] = useState<string | null>(null)
  useEffect(() => {
    if (!shopper) { setItems([]); return }
    let on = true
    fetch('/api/account/buy-again', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (on) setItems(Array.isArray(data?.items) ? data.items : []) })
      .catch(() => {})
    return () => { on = false }
  }, [shopper])
  if (!shopper || !items.length) return null
  return (
    <section className="aliContainer homeOrderAgain" aria-labelledby="home-order-again">
      <div className="homeOrderAgainHead">
        <h2 id="home-order-again">{t('Order again, {name}', { name: shopper.firstName })}</h2>
        <Link href="/account" className="textLink">{t('Your orders')}</Link>
      </div>
      <ul>
        {items.map(item => {
          const key = `${item.productId}|${item.variantId ?? ''}`
          return (
            <li key={key}>
              {item.image ? <img src={item.image} alt="" loading="lazy" width={64} height={64} /> : <span className="homeOrderAgainImg" aria-hidden="true" />}
              <span className="homeOrderAgainText"><b>{item.name}</b><small>{money(item.price, currency)}</small></span>
              <button type="button" onClick={() => { addItem(item, false, false); setAdded(key) }} aria-label={added === key ? t('Added') : t('Add {name} to cart', { name: item.name })}>
                {added === key ? t('Added') : t('Add')}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

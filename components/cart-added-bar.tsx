'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useCart } from './cart-provider'
import { useI18n } from './lang-provider'
import styles from './cart-added-bar.module.css'

// After Add to cart: a small bar at the bottom ("Added to cart", the product, View cart) for a few seconds,
// instead of the cart drawer covering the page after every add. View cart opens the drawer.
export const ADDED_BAR_MS = 4500

export default function CartAddedBar() {
  const { lastAdded, dismissAdded, openCart } = useCart()
  const { t } = useI18n()
  const [paused, setPaused] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!lastAdded || paused) return
    timer.current = setTimeout(dismissAdded, ADDED_BAR_MS)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [lastAdded, paused, dismissAdded])

  // The live region stays in the page so screen readers hear each new "Added to cart".
  return <div className={styles.region} role="status" aria-live="polite">
    {lastAdded && <div key={lastAdded.at} className={`${styles.bar} cartAddedBar`} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      {lastAdded.image ? <img className={styles.thumb} src={lastAdded.image} alt="" /> : <span className={styles.tick} aria-hidden="true"><Check size={16} strokeWidth={3} /></span>}
      <div className={styles.copy}>
        <strong className={styles.title}>{lastAdded.image && <Check size={14} strokeWidth={3} aria-hidden="true" />}{lastAdded.lines > 1 ? t('{count} items added to cart', { count: lastAdded.lines }) : t('Added to cart')}</strong>
        {lastAdded.lines === 1 && lastAdded.name && <span className={styles.name}>{lastAdded.name}</span>}
      </div>
      <button type="button" className={styles.view} onClick={openCart}>{t('View cart')}</button>
      <button type="button" className={styles.close} onClick={dismissAdded} aria-label={t('Close')}><X size={16} /></button>
    </div>}
  </div>
}

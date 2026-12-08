'use client'

import { useEffect, useState } from 'react'
import { useStorePathname } from '@/components/use-store-pathname'
import { Bell, X } from 'lucide-react'
import { PUSH_PROMPT_DELAY_MS, PUSH_PROMPT_DISMISSED_KEY, PUSH_PROMPT_MIN_VIEWS, PUSH_PROMPT_SUBSCRIBED_KEY, PUSH_PROMPT_VIEWS_KEY, shouldOfferPush } from '@/lib/push-opt-in'
import { COOKIE_CHANGED_EVENT, cookieChoiceMade } from '@/components/cookie-consent'
import { useCart } from '@/components/cart-provider'
import { pushSupported, subscribeThisBrowser } from '@/lib/push-client'
import styles from './push-opt-in.module.css'
import { useI18n } from '@/components/lang-provider'

function readStored(key: string): number | null {
  try { const value = Number(window.localStorage.getItem(key)); return Number.isFinite(value) && value > 0 ? value : null } catch { return null }
}
function store(key: string, value: string | null) {
  try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value) } catch { /* private mode: the box just asks again next visit */ }
}

// The storefront's "Want offers and order updates?" box (rules in lib/push-opt-in.ts). Shown a
// few seconds after the cookie banner is answered and the visitor shows interest (a second page or
// something in the cart), never on checkout or in the admin; "Not now" hides it for
// 30 days. Yes asks the browser, then saves the device for Push campaigns (/api/push/subscribe).
// Browsers without web push (iPhone Safari outside a home-screen app) never see it.
export default function PushOptIn({ vapidPublicKey, enabled, storeName }: { vapidPublicKey?: string; enabled: boolean; storeName: string }) {
  const { t } = useI18n()
  const pathname = useStorePathname() || '/'
  const { count: cartCount } = useCart()
  // Asked only after the cookie banner is answered and once the visitor shows interest (lib/push-opt-in.ts).
  const [consentDecided, setConsentDecided] = useState(false)
  const [views, setViews] = useState(0)
  useEffect(() => {
    const update = () => setConsentDecided(cookieChoiceMade())
    update()
    window.addEventListener(COOKIE_CHANGED_EVENT, update)
    return () => window.removeEventListener(COOKIE_CHANGED_EVENT, update)
  }, [])
  useEffect(() => {
    const next = (readStored(PUSH_PROMPT_VIEWS_KEY) || 0) + 1
    store(PUSH_PROMPT_VIEWS_KEY, String(Math.min(next, 999)))
    setViews(next)
  }, [pathname])
  const engaged = views >= PUSH_PROMPT_MIN_VIEWS || cartCount > 0
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'blocked'>('ask')

  useEffect(() => {
    const supported = pushSupported()
    const offer = shouldOfferPush({
      enabled,
      hasKey: !!vapidPublicKey,
      supported,
      permission: supported ? Notification.permission : 'denied',
      subscribed: !!readStored(PUSH_PROMPT_SUBSCRIBED_KEY),
      pathname,
      dismissedAt: readStored(PUSH_PROMPT_DISMISSED_KEY),
      now: Date.now(),
      consentDecided,
      engaged,
    })
    if (!offer) { setOpen(false); return }
    // The welcome-discount popup goes first when it is due (components/welcome-popup.tsx).
    const timer = window.setTimeout(() => { if (!document.documentElement.dataset.welcomePopup) setOpen(true) }, PUSH_PROMPT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [enabled, vapidPublicKey, pathname, consentDecided, engaged])

  function notNow() {
    store(PUSH_PROMPT_DISMISSED_KEY, String(Date.now()))
    setOpen(false)
  }

  async function yes() {
    if (!vapidPublicKey) return
    setState('busy')
    try {
      const subscription = await subscribeThisBrowser(vapidPublicKey)
      if (!subscription) {
        // Said no (or closed the browser's prompt): don't ask again for a while.
        store(PUSH_PROMPT_DISMISSED_KEY, String(Date.now()))
        setState('blocked')
        window.setTimeout(() => setOpen(false), 4000)
        return
      }
      const response = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(subscription.toJSON()) })
      if (!response.ok) throw new Error('save failed')
      store(PUSH_PROMPT_SUBSCRIBED_KEY, String(Date.now()))
      store(PUSH_PROMPT_DISMISSED_KEY, null)
      setState('done')
      window.setTimeout(() => setOpen(false), 3500)
    } catch {
      // Something in the browser or the network failed: close quietly and try again next visit.
      setState('ask')
      setOpen(false)
    }
  }

  if (!open) return null
  return (
    <div className={`${styles.box} pushOptInBox`} role="dialog" aria-labelledby="push-opt-in-title" aria-describedby="push-opt-in-text">
      <button type="button" className={styles.close} onClick={notNow} aria-label={t('Not now')}><X size={16} /></button>
      <span className={styles.icon} aria-hidden="true"><Bell size={20} /></span>
      {state === 'done' ? (
        <div className={styles.body}>
          <strong id="push-opt-in-title">{t("You're in!")}</strong>
          <p id="push-opt-in-text">{t("We'll let you know about offers and your orders.")}</p>
        </div>
      ) : state === 'blocked' ? (
        <div className={styles.body}>
          <strong id="push-opt-in-title">{t('No problem')}</strong>
          <p id="push-opt-in-text">{t('You can turn notifications on any time from your account.')}</p>
        </div>
      ) : (
        <div className={styles.body}>
          <strong id="push-opt-in-title">{t('Get deals before anyone else')}</strong>
          <p id="push-opt-in-text">{t('Turn on notifications for offers and order updates from {name}. You can turn them off any time.', { name: storeName })}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={notNow} disabled={state === 'busy'}>{t('Not now')}</button>
            <button type="button" className={styles.primary} onClick={yes} disabled={state === 'busy'}>{state === 'busy' ? t('One moment…') : t('Yes, notify me')}</button>
          </div>
        </div>
      )}
    </div>
  )
}

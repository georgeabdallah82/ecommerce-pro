'use client'

import { useEffect, useState } from 'react'
import { useI18n } from '@/components/lang-provider'
import { markT } from '@/lib/i18n-shared'
import { PUSH_PROMPT_DISMISSED_KEY, PUSH_PROMPT_SUBSCRIBED_KEY, sameApplicationServerKey, urlBase64ToUint8Array } from '@/lib/push-opt-in'

export default function CustomerPushToggle({ vapidPublicKey }: { vapidPublicKey?: string }) {
  const [state, setState] = useState<'hidden' | 'disabled' | 'enabled'>('hidden')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const { t } = useI18n()

  useEffect(() => {
    let cancelled = false
    async function inspect() {
      if (!vapidPublicKey || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return
      try {
        const statusResponse = await fetch('/api/account/push', { cache: 'no-store' })
        const status = await statusResponse.json().catch(() => ({}))
        if (!statusResponse.ok) throw new Error(status.error || 'Unable to check push subscription')
        if (!cancelled) setState(status.subscribed ? 'enabled' : 'disabled')
      } catch {
        if (!cancelled) setState('disabled')
      }
    }
    void inspect()
    return () => { cancelled = true }
  }, [vapidPublicKey])

  async function enable() {
    if (!vapidPublicKey) {
      setMessage(markT('Push notifications are not configured on this store.'))
      return
    }
    setBusy(true)
    setMessage('')
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('This browser does not support push notifications.')
      }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (permission !== 'granted') throw new Error('Notification permission was not granted.')
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      await navigator.serviceWorker.ready

      // Tied to the VAPID key used when created: reuse this browser's subscription when the key
      // matches (a staff member's order alerts on this device share it), otherwise replace one
      // left over from a previous key so it can't silently go stale.
      const key = urlBase64ToUint8Array(vapidPublicKey)
      let subscription = await registration.pushManager.getSubscription()
      if (subscription && !sameApplicationServerKey(subscription.options.applicationServerKey, key)) {
        await subscription.unsubscribe().catch(() => undefined)
        subscription = null
      }
      subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource })

      const response = await fetch('/api/account/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.subscribed !== true) throw new Error(data.error || 'Unable to verify subscription on the server')
      setState('enabled')
      setMessage(markT('Push notifications enabled on this device.'))
      // The storefront popup (push-opt-in.tsx) won't ask this browser again.
      try { window.localStorage.setItem(PUSH_PROMPT_SUBSCRIBED_KEY, String(Date.now())) } catch {}
    } catch (e) {
      setState('disabled')
      setMessage(e instanceof Error ? e.message : markT('Unable to enable notifications'))
    } finally { setBusy(false) }
  }

  async function disable() {
    setBusy(true)
    setMessage('')
    try {
      const registration = await navigator.serviceWorker.getRegistration('/')
      const subscription = await registration?.pushManager.getSubscription()
      if (subscription) {
        await fetch('/api/account/push', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        })
        await subscription.unsubscribe().catch(() => undefined)
      }
      setState('disabled')
      setMessage(markT('Push notifications turned off on this device.'))
      // Turned off on purpose: the popup leaves this browser alone for its usual 30 days.
      try { window.localStorage.removeItem(PUSH_PROMPT_SUBSCRIBED_KEY); window.localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, String(Date.now())) } catch {}
    } catch (e) {
      setMessage(e instanceof Error ? e.message : markT('Unable to turn off push notifications'))
    } finally { setBusy(false) }
  }

  if (state === 'hidden') return null
  return (
    <div className="card" style={{ padding: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <strong>{t('Push notifications')}</strong>
        <p className="muted" style={{ marginTop: 4 }}>{t('Get an alert on this device for order updates and occasional offers.')}</p>
        {message && <small className="muted" role="status" style={{ display: 'block', marginTop: 6 }}>{t(message)}</small>}
      </div>
      {state === 'enabled' ? (
        <button type="button" className="btn secondary" onClick={disable} disabled={busy}>{busy ? t('Working…') : t('Turn off')}</button>
      ) : (
        <button type="button" className="btn" onClick={enable} disabled={busy}>{busy ? t('Working…') : t('Enable')}</button>
      )}
    </div>
  )
}

'use client'
import { useEffect, useState } from 'react'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { whatsappUrl } from '@/lib/links'

// The store's WhatsApp link (https://wa.me/961…) from Settings › Phone / WhatsApp, or '' when none is set.
// Store settings are loaded once per page and shared (lib/store-settings-client.ts).
export function useStoreWhatsapp() {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    loadStoreSettings().then((data: any) => {
      const s = data?.settings
      if (live) setUrl(whatsappUrl(s?.contact?.phone, s?.store?.country))
    }).catch(() => {})
    return () => { live = false }
  }, [])
  return url
}

// Where a trust strip item or other section link goes. "whatsapp" means the store's WhatsApp, so a layout can
// link to it without writing the number in; otherwise a site path or a web, phone or email link. Anything else
// (javascript:, data:) is dropped.
export function sectionLinkUrl(value: unknown, whatsapp: string) {
  const v = String(value ?? '').trim()
  if (!v) return ''
  if (v.toLowerCase() === 'whatsapp') return whatsapp
  if (/^\/(?!\/)/.test(v) || /^(https?:\/\/|tel:|mailto:)/i.test(v)) return v
  return ''
}

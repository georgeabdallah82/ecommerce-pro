'use client'

import { isTillPath } from '@/lib/pos-host'
import { useEffect, useState } from 'react'
import { useStorePathname } from '@/components/use-store-pathname'
import StoreNavFixed from './store-nav-fixed'

export default function StoreNavRuntime({ theme, navigation, freeDeliveryLabel = '' }: { theme: any; navigation: any[]; freeDeliveryLabel?: string }) {
  const pathname = useStorePathname() || '/'
  const [currentTheme, setCurrentTheme] = useState(theme)
  const [currentNavigation, setCurrentNavigation] = useState(navigation || [])

  useEffect(() => {
    if (pathname.startsWith('/admin') || pathname.startsWith('/driver/') || isTillPath(pathname) || pathname === '/theme-editor-preview') return
    let themeChannel: BroadcastChannel | null = null
    let navigationChannel: BroadcastChannel | null = null

    try {
      themeChannel = new BroadcastChannel('store-theme')
      themeChannel.onmessage = event => {
        if (event.data?.theme) setCurrentTheme(event.data.theme)
      }
    } catch {}

    try {
      navigationChannel = new BroadcastChannel('store-navigation')
      navigationChannel.onmessage = event => {
        if (Array.isArray(event.data?.navigation)) setCurrentNavigation(event.data.navigation)
      }
    } catch {}

    return () => {
      themeChannel?.close()
      navigationChannel?.close()
    }
  }, [pathname])

  // /theme-editor-preview (the theme editor's own iframe target, see
  // app/theme-editor-preview/page.tsx) already renders its own StoreNavFixed with the
  // in-progress draft theme via ThemePreviewFrame -- without this exclusion, this runtime
  // component would render a second nav bar on top of it using the last-*published* theme.
  if (pathname.startsWith('/admin') || pathname.startsWith('/driver/') || isTillPath(pathname) || pathname === '/theme-editor-preview') return null
  return <StoreNavFixed theme={currentTheme} navigation={currentNavigation} freeDeliveryLabel={freeDeliveryLabel} />
}

'use client'

import { isTillPath } from '@/lib/pos-host'
import { useStorePathname } from '@/components/use-store-pathname'
import { useI18n } from '@/components/lang-provider'

// "Skip to content": the first thing a keyboard or screen-reader user reaches, so they do not have
// to tab through the whole header on every page. Invisible until it has focus (storefront-market.css).
// The storefront only: the admin has its own navigation.
export default function SkipLink() {
  const pathname = useStorePathname() || ''
  const { t } = useI18n()
  if (pathname.startsWith('/admin') || isTillPath(pathname) || pathname.startsWith('/theme-editor-preview')) return null
  return <a className="skipLink" href="#main-content" onClick={event => {
    const main = document.querySelector('main')
    if (!main) return
    event.preventDefault()
    main.setAttribute('tabindex', '-1')
    main.focus()
    main.scrollIntoView()
  }}>{t('Skip to content')}</a>
}

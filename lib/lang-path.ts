import type { Lang } from '@/lib/i18n-shared'

// Arabic store pages have their own addresses: /ar, /ar/shop, /ar/product/<slug>. proxy.ts serves them from the same
// pages as the English ones, in Arabic (the x-lang-path header, lib/i18n-server.ts), so search engines can index both
// languages. The admin, the API, Next's own files and plain files have no Arabic address.

// What proxy.ts does with an Arabic address (/ar/...) before rendering: send it to the English page only when the
// Arabic store is known to be off. Unknown (no copy and no database answer) renders the page, which then shows in
// English if Arabic is off; the owner's theme preview always shows Arabic (lib/i18n.ts).
export function arabicAddressGoesToEnglish(input: { arabicOn: boolean | null; preview: boolean }) {
  return !input.preview && input.arabicOn === false
}

export const LANG_PATH_HEADER = 'x-lang-path'

// "/ar/shop" -> "/shop"; "/ar" -> "/"; anything that is not an Arabic store address -> null.
export function arabicInnerPath(path: string): string | null {
  if (path !== '/ar' && !path.startsWith('/ar/')) return null
  const inner = path.slice(3) || '/'
  if (/^\/(admin|api|_next|ar|theme-editor-preview|maintenance)(\/|$)/.test(inner)) return null
  if (/\.[a-zA-Z0-9]+$/.test(inner)) return null
  return inner
}

// The page a store address shows, whichever language it is in (for code that compares paths).
export const storePath = (path: string) => arabicInnerPath(path) ?? path

// The address of a store page in a language: localePath('/shop', 'ar') -> "/ar/shop".
export function localePath(path: string, lang: Lang): string {
  const inner = storePath(path || '/')
  if (lang !== 'ar') return inner
  return inner === '/' ? '/ar' : `/ar${inner}`
}

// Store pages that are worth an Arabic address for search engines (not the cart, checkout, account pages).
export function hasLangAlternates(path: string) {
  return !/^\/(admin|api|account|cart|checkout|order|orders|invoice|pay-invoice|bill|quote|driver|track|unsubscribe|review|refill|wishlist|maintenance|theme-editor-preview)(\/|$)/.test(path)
}

// <link rel="canonical"> and <link rel="alternate" hreflang> for a store page, when the Arabic store is on.
// Each language version names itself as canonical; English is the default for other languages.
export function langAlternates(path: string, lang: Lang, arabic: boolean) {
  const inner = storePath(path || '/')
  if (!arabic || !hasLangAlternates(inner)) return { canonical: inner }
  return {
    canonical: localePath(inner, lang),
    languages: { en: inner, ar: localePath(inner, 'ar'), 'x-default': inner },
  }
}

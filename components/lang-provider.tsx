'use client'

import { createContext, useContext, useMemo } from 'react'
import { localePath, storePath } from '@/lib/lang-path'
import { LANG_COOKIE, countOf, translateWith, type Lang, type Noun, type T } from '@/lib/i18n-shared'

type I18n = { lang: Lang; t: T; count: (n: number, noun: Noun) => string; dir: 'rtl' | 'ltr'; switchable: boolean; preview: boolean }
const I18nContext = createContext<I18n>({ lang: 'en', t: (text, vars) => translateWith(null, 'en', text, vars), count: (n, noun) => countOf('en', n, noun), dir: 'ltr', switchable: false, preview: false })

// The storefront's language for client components, set by app/layout.tsx (and by the theme
// editor's preview frame for the language being edited). `switchable`: the owner has switched
// the Arabic version on, or this visitor opened the editor's Arabic preview (`preview`).
// `dict`: the Arabic dictionary (lib/i18n-ar.ts), passed only for an Arabic page, so English pages never download it.
export function LangProvider({ lang, dict, switchable = false, preview = false, children }: { lang: Lang; dict?: Record<string, string>; switchable?: boolean; preview?: boolean; children: React.ReactNode }) {
  const value = useMemo<I18n>(() => ({ lang, t: (text, vars) => translateWith(dict, lang, text, vars), count: (n, noun) => countOf(lang, n, noun), dir: lang === 'ar' ? 'rtl' : 'ltr', switchable, preview }), [lang, dict, switchable, preview])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() { return useContext(I18nContext) }

// Remembered for a year; the page reloads so everything (server parts included) is redrawn. Arabic opens the page's
// Arabic address (/ar/..., lib/lang-path.ts) and English its plain one, so the address matches the language. In the
// owner's preview (Arabic not switched on yet) there is no Arabic address, so the page just reloads.
export function setLanguage(lang: Lang, preview = false) {
  try { document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax` } catch {}
  const { pathname, search, hash } = window.location
  const target = preview ? storePath(pathname) : localePath(pathname, lang)
  if (target === pathname) window.location.reload()
  else window.location.assign(target + search + hash)
}

// "English" / "العربية" in the header and the phone menu, only when Arabic can be shown.
export function LanguageSwitch({ className }: { className?: string }) {
  const { lang, switchable, preview } = useI18n()
  if (!switchable) return null
  const next: Lang = lang === 'ar' ? 'en' : 'ar'
  return <button type="button" className={className || 'langSwitch'} lang={next} onClick={() => setLanguage(next, preview)} title={preview ? 'Preview: customers do not see the Arabic version yet' : undefined}>
    {next === 'ar' ? 'العربية' : 'English'}{preview ? ' (preview)' : ''}
  </button>
}

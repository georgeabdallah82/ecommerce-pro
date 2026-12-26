import { AR } from './i18n-ar'
import { translateWith, isTranslatableKey, type Lang, type T, type Vars } from './i18n-shared'

// Server side: everything in lib/i18n-shared.ts plus the Arabic dictionary. Browser code imports lib/i18n-shared.ts.
export * from './i18n-shared'

export function translate(lang: Lang, text: string, vars?: Vars) {
  return translateWith(AR, lang, text, vars)
}

export const translator = (lang: Lang): T => (text, vars) => translate(lang, text, vars)

export function localize<T>(value: T, lang: Lang): T {
  if (lang !== 'ar') return value
  const walk = (node: any): any => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, any> = {}
    for (const [key, child] of Object.entries(node)) {
      const own = typeof child === 'string' && !key.endsWith('Ar') ? node[`${key}Ar`] : undefined
      if (typeof own === 'string' && own.trim()) out[key] = own
      else if (typeof child === 'string' && isTranslatableKey(key)) out[key] = translate('ar', child)
      else out[key] = walk(child)
    }
    // An Arabic text typed while the English box was left empty (the English then shows its standard text):
    // it used to be skipped, because only keys that had an English value looked for an Arabic one.
    for (const [key, own] of Object.entries(node)) {
      if (!key.endsWith('Ar') || typeof own !== 'string' || !own.trim()) continue
      const base = key.slice(0, -2)
      if (!base) continue
      const english = node[base]
      if (english === undefined || english === null || (typeof english === 'string' && !english.trim())) out[base] = own
    }
    return out
  }
  return walk(value)
}

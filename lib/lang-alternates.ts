import { getThemeState } from '@/lib/theme'
import { langAlternates } from '@/lib/lang-path'

// For a page's metadata: its canonical address in the language it is shown in, and the English/Arabic pair (hreflang)
// while the Arabic store is on (lib/lang-path.ts).
export async function storeAlternates(path: string) {
  const state = await getThemeState().catch(() => null)
  return langAlternates(path, state?.lang ?? 'en', (state?.theme as any)?.languages?.arabic === true)
}

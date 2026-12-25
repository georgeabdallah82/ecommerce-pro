// The admin's appearance (Admin › Appearance, December 2026): light, dark or the device's setting, how strong the
// Liquid Glass look is, and three effects. Each staff member has their own, saved in the Setting table under
// admin.appearance:<userId> (no new table) and cached in the browser so the first paint is already right
// (app/layout.tsx). Only the admin reads it: the storefront never does.

export type AdminThemeMode = 'light' | 'dark' | 'system'
export type AdminAppearance = {
  theme: AdminThemeMode
  // 0 (almost solid) to 100 (most glass); the five presets below are points on it.
  glass: number
  reflections: boolean
  motion: boolean
  background: boolean
}

export const GLASS_PRESETS = [
  { id: 'minimal', label: 'Minimal', value: 0, hint: 'Almost solid surfaces' },
  { id: 'subtle', label: 'Subtle', value: 25, hint: 'Light transparency, gentle blur' },
  { id: 'balanced', label: 'Balanced', value: 50, hint: 'Noticeable, still calm' },
  { id: 'strong', label: 'Strong', value: 75, hint: 'More see-through, deeper blur' },
  { id: 'maximum', label: 'Maximum', value: 100, hint: 'The most depth and shine' },
] as const

// Subtle by default: a light touch of glass; anyone can slide it up (it was Balanced, which felt washed out on phones).
// Midnight Pro opens dark; Light and System are one switch away (top bar, Appearance).
export const DEFAULT_APPEARANCE: AdminAppearance = { theme: 'dark', glass: 25, reflections: true, motion: true, background: true }

// The browser copy, read before the page paints (app/layout.tsx adminThemeScript).
export const APPEARANCE_STORAGE_KEY = 'admin.appearance'
// The older Light/Dark toggle's key: still read once, so nobody loses their choice.
export const LEGACY_THEME_KEY = 'admin.theme'
export const APPEARANCE_CHANGE_EVENT = 'admin-appearance-change'

export const appearanceSettingKey = (userId: string) => `admin.appearance:${userId}`

const THEMES: AdminThemeMode[] = ['light', 'dark', 'system']

// Anything (a saved row, a request body, the browser copy) into a valid appearance; unknown parts keep the defaults.
export function normalizeAppearance(input: unknown, base: AdminAppearance = DEFAULT_APPEARANCE): AdminAppearance {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const glass = Number(value.glass)
  return {
    theme: THEMES.includes(value.theme as AdminThemeMode) ? value.theme as AdminThemeMode : base.theme,
    glass: Number.isFinite(glass) && value.glass !== null && value.glass !== '' ? Math.round(Math.min(100, Math.max(0, glass))) : base.glass,
    reflections: typeof value.reflections === 'boolean' ? value.reflections : base.reflections,
    motion: typeof value.motion === 'boolean' ? value.motion : base.motion,
    background: typeof value.background === 'boolean' ? value.background : base.background,
  }
}

export function parseAppearance(raw: string | null | undefined): AdminAppearance | null {
  if (!raw) return null
  try { return normalizeAppearance(JSON.parse(raw)) } catch { return null }
}

export const sameAppearance = (a: AdminAppearance, b: AdminAppearance) =>
  a.theme === b.theme && a.glass === b.glass && a.reflections === b.reflections && a.motion === b.motion && a.background === b.background

// The preset a value sits on, or null between presets ("Custom").
export const presetFor = (glass: number) => GLASS_PRESETS.find(p => p.value === glass) || null

// The nearest named level, for the label beside a custom value ("Custom · near Strong").
export const nearestPreset = (glass: number) =>
  GLASS_PRESETS.reduce((best, p) => Math.abs(p.value - glass) < Math.abs(best.value - glass) ? p : best, GLASS_PRESETS[0])

export const resolveTheme = (mode: AdminThemeMode, prefersDark: boolean): 'light' | 'dark' =>
  mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode

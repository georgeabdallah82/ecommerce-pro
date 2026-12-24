import { getThemeState } from '@/lib/theme'
import { adminBrandVars } from '@/lib/admin-accent'
import type { AdminLoginBrand } from './admin-login-form'

// The login page wears the store's own logo and brand colours, like the admin behind it.
export async function getLoginBrand(): Promise<AdminLoginBrand | undefined> {
  const theme = await getThemeState().then(state => state.theme).catch(() => null)
  if (!theme) return undefined
  const light = adminBrandVars(theme.colors)?.light || {}
  const vars: Record<string, string> = {}
  if (light['--admin-accent']) vars['--login-accent'] = light['--admin-accent']
  if (light['--admin-accent-ink']) vars['--login-accent-ink'] = light['--admin-accent-ink']
  // The brand panel is always dark, so it takes the store's dark ink (the sidebar is light now).
  if (light['--admin-ink']) vars['--login-panel'] = light['--admin-ink']
  if (light['--admin-bg']) vars['--login-bg'] = light['--admin-bg']
  // The store's own colours as set in the theme, for the sign-in's artwork: the bag (primary) and its speed lines (accent).
  const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : null
  const primary = hex((theme.colors as any)?.primary), accent = hex((theme.colors as any)?.accent)
  if (primary) vars['--login-bag'] = primary
  if (accent) vars['--login-lines'] = accent
  return { name: theme.brandName || 'Control Center', logoUrl: theme.logoUrl || undefined, logoDarkUrl: theme.logoUrlDark || undefined, vars }
}

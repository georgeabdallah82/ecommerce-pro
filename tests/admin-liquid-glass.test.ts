import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { DEFAULT_APPEARANCE, GLASS_PRESETS, appearanceSettingKey, nearestPreset, normalizeAppearance, parseAppearance, presetFor, resolveTheme } from '@/lib/admin-appearance'

// Admin Liquid Glass and appearance (docs/admin-liquid-glass-2026-12.md).
const read = (p: string) => readFileSync(p, 'utf8')

describe('appearance model', () => {
  it('five named presets from almost solid to the most glass', () => {
    assert.deepEqual(GLASS_PRESETS.map(p => [p.label, p.value]), [['Minimal', 0], ['Subtle', 25], ['Balanced', 50], ['Strong', 75], ['Maximum', 100]])
    assert.equal(presetFor(75)?.label, 'Strong')
    assert.equal(presetFor(62), null)
    assert.equal(nearestPreset(62).label, 'Balanced')
    assert.equal(nearestPreset(68).label, 'Strong')
  })
  it('anything becomes a valid appearance; bad parts keep the defaults', () => {
    assert.deepEqual(normalizeAppearance(null), DEFAULT_APPEARANCE)
    assert.deepEqual(normalizeAppearance({ theme: 'purple', glass: 250, reflections: 'yes', motion: false }), { ...DEFAULT_APPEARANCE, glass: 100, motion: false })
    assert.equal(normalizeAppearance({ glass: -4 }).glass, 0)
    assert.equal(normalizeAppearance({ glass: 33.6 }).glass, 34)
    assert.equal(parseAppearance('not json'), null)
    assert.deepEqual(parseAppearance('{"theme":"system","glass":75}'), { ...DEFAULT_APPEARANCE, theme: 'system', glass: 75 })
  })
  it('system follows the device', () => {
    assert.equal(resolveTheme('system', true), 'dark')
    assert.equal(resolveTheme('system', false), 'light')
    assert.equal(resolveTheme('dark', false), 'dark')
  })
  it('one saved row per staff member, in the existing Setting table', () => {
    assert.equal(appearanceSettingKey('u1'), 'admin.appearance:u1')
    const route = read('app/api/admin/appearance/route.ts')
    assert.ok(route.includes('const user = await requireStaff()'))
    assert.ok(route.includes('appearanceSettingKey(user.id)'))
    assert.ok(route.includes('normalizeAppearance(body)'))
  })
  it('a real change goes in the activity log with what changed; a first save counts from the defaults', () => {
    const route = read('app/api/admin/appearance/route.ts')
    // A first save (nothing stored) must not crash after saving: it compares with the defaults the person was seeing.
    assert.ok(route.includes('?? DEFAULT_APPEARANCE) as Record<string, unknown>'))
    assert.ok(route.includes("if (changed.length) await audit(user.id, 'appearance.updated', 'User', user.id,"))
    assert.ok(route.indexOf('await db.setting.upsert(') < route.indexOf("audit(user.id, 'appearance.updated'"))
  })
})

describe('applied to the admin only', () => {
  it('the layout reads the person\'s row and wraps the admin in the provider', () => {
    const layout = read('app/admin/layout.tsx')
    assert.ok(layout.includes("import './admin-glass.css'"))
    assert.ok(layout.includes('<AdminAppearanceProvider initial={appearance}>'))
    assert.ok(read('lib/admin-areas.ts').includes("{ href: '/admin/appearance', label: 'Appearance', permission: 'staff', icon: 'theme'"))
  })
  it('the pre-paint script only runs on admin pages and sets the level and effects', () => {
    const root = read('app/layout.tsx')
    const script = root.slice(root.indexOf('const adminThemeScript'), root.indexOf('\n', root.indexOf('const adminThemeScript')))
    // Admin pages, and the POS (its own address or /pos), which wears the admin's look.
    assert.ok(script.includes("if(location.pathname.startsWith('/admin')${posPage ? '||true' : ''})"))
    assert.match(root, /const posPage = isPosHost\(requestHeaders\.get\('host'\)\) \|\| \(requestHeaders\.get\('x-pathname'\) \|\| ''\)\.startsWith\('\/pos'\)/)
    for (const part of ["localStorage.getItem('admin.appearance')", "d.style.setProperty('--lg-i'", "d.dataset.adminReflections='off'", "d.dataset.adminMotion='off'", "d.dataset.adminBg='off'", "matchMedia('(prefers-color-scheme: dark)')"]) assert.ok(script.includes(part), part)
  })
  it('every glass rule is scoped to the admin shell, and the storefront stylesheets never mention the glass', () => {
    const css = read('app/admin/admin-glass.css')
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/^[^{}@]+(?=\{)/gm) || []
    for (const sel of selectors.map(x => x.trim()).filter(Boolean)) {
      // Top-level commas only (":is(.a, .b)" is one selector).
      const parts: string[] = []; let depth = 0, cur = ''
      for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = '' } else cur += ch }
      parts.push(cur)
      for (const part of parts.map(x => x.trim()).filter(Boolean)) assert.match(part, /body:has\(\.adminShell\)/, part)
    }
    for (const f of ['app/storefront-brand.css', 'app/storefront-market.css', 'app/globals.css']) assert.ok(!read(f).includes('--glass-'), f)
  })
})

describe('Liquid Glass tokens', () => {
  const css = read('app/admin/admin-glass.css')
  it('one intensity drives fill, blur, reflections and depth, in light and dark', () => {
    assert.ok(css.includes('--lg: var(--lg-i, .25);'))
    assert.ok(css.includes('--glass-a: calc(.95 - var(--lg) * .33);'), 'light fill never below .62')
    assert.ok(css.includes('--glass-a: calc(.93 - var(--lg) * .3);'), 'dark fill never below .63')
    assert.ok(css.includes('--glass-blur: calc(8px + var(--lg) * 22px);'))
    assert.ok(css.includes("html[data-admin-reflections='off'] body:has(.adminShell) { --glass-reflect: 0; }"))
  })
  it('near-solid without backdrop blur or with reduce transparency', () => {
    assert.ok(css.includes('@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))'))
    assert.ok(css.includes('@media (prefers-reduced-transparency: reduce)'))
  })
  it('the shell, cards, modals and menus read the tokens', () => {
    const nav = read('components/admin-nav.module.css'), ui = read('components/admin-ui.module.css')
    assert.ok(nav.includes('background: var(--glass-sheen), var(--glass-bar, var(--admin-topbar-bg));'))
    assert.ok(nav.includes('background: var(--glass-sheen), var(--glass-sidebar, var(--admin-sidebar-bg));'))
    assert.ok(ui.includes('background: var(--glass-sheen), var(--glass-fill, var(--admin-surface));'))
    assert.ok(ui.includes('background: var(--glass-sheen), var(--glass-fill-strong, var(--admin-surface));\n  -webkit-backdrop-filter: var(--glass-filter);'))
    assert.ok(read('components/admin-dashboard-v2.module.css').includes('background: var(--glass-panel, var(--admin-surface))'))
  })
  it('inputs keep a solid surface for reading and typing', () => {
    const ui = read('components/admin-ui.module.css')
    const input = ui.slice(ui.indexOf('.input,'), ui.indexOf('}', ui.indexOf('.input,')))
    assert.ok(!input.includes('--glass'))
  })
})

describe('Appearance page', () => {
  const page = read('components/admin-appearance-settings.tsx')
  // The glass look was removed (solid surfaces): Appearance keeps the theme, the animations switch, the preview and reset.
  it('theme, the animations switch, live preview and reset; no glass controls', () => {
    assert.ok(page.includes('role="radiogroup"'))
    assert.ok(!page.includes('type="range"'), 'no glass slider')
    assert.ok(!page.includes('GLASS_PRESETS'), 'no glass presets')
    assert.deepEqual(page.match(/key: '(reflections|motion|background)'/g), ["key: 'motion'"])
    assert.ok(page.includes('role="switch"'))
    assert.ok(page.includes('className={s.preview}'))
    assert.ok(page.includes('onClick={reset}'))
  })
  it('the quick toggle and the page share one saved appearance', () => {
    assert.ok(read('components/admin-theme-toggle.tsx').includes('const { resolved, update } = useAdminAppearance()'))
  })
})

describe('solid surfaces (glass removed)', () => {
  it('pins every glass token to a plain value and hides the background light', () => {
    const css = read('app/admin/admin-glass.css')
    const tail = css.slice(css.indexOf('Glass removed (December 2026)'))
    for (const t of ['--glass-fill: var(--admin-surface);', '--glass-filter: none;', '--glass-art: none;', '--glass-panel: var(--admin-surface);']) assert.ok(tail.includes(t), t)
    assert.ok(tail.includes("html[data-admin-theme] body:has(.adminShell)::before { display: none; }"))
  })
  it('smooth motion is loaded last and stops for reduced motion', () => {
    assert.ok(read('app/admin/layout.tsx').includes("import './admin-motion.css'"))
    const motion = read('app/admin/admin-motion.css')
    assert.ok(motion.includes('@media (prefers-reduced-motion: reduce)'))
    assert.ok(/adminStagger \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}/.test(motion), 'page entrances are opacity only')
  })
})

describe('the glow reaches the glass', () => {
  it('the shell and main area no longer paint over the page background', () => {
    assert.ok(read('app/admin/admin-glass.css').includes('html[data-admin-theme] body:has(.adminShell) :is(.adminShell, .adminMain) { background: transparent !important; }'))
  })
})

describe('no request on an ordinary page load', () => {
  it('only a real choice from the old browser-only toggle is saved on load, and only after the page settles', () => {
    const provider = read('components/admin-appearance.tsx')
    assert.ok(provider.includes('if (!initial && local?.legacy && !sameAppearance(normalizeAppearance(local.value), DEFAULT_APPEARANCE)) save(normalizeAppearance(local.value), 2500)'))
    assert.ok(provider.includes('let start = initial ?? (local?.legacy ? local.value : DEFAULT_APPEARANCE)'), 'a browser copy with no saved row is an old default, not a choice')
    assert.ok(!provider.includes('if (!initial && local) save(local)'))
  })
})

describe('phone fixes (December 2026)', () => {
  it('the glow is its own fixed layer, in brand colours only, so it never bands on phones', () => {
    const css = read('app/admin/admin-glass.css')
    assert.ok(css.includes("html[data-admin-theme] body:has(.adminShell)::before { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; background: var(--glass-art); }"))
    assert.ok(!css.includes('background-attachment: fixed'))
    assert.ok(!css.includes('#5b8cff') && !css.includes('#c77dff'))
  })
  it('starts at Subtle', () => {
    assert.equal(DEFAULT_APPEARANCE.glass, 25)
    assert.ok(read('app/layout.tsx').includes('Math.min(100,Math.max(0,g)):25)/100'))
  })
  it('the Sales card fits a phone, and order alert actions fold behind the bell', () => {
    const dash = read('components/admin-dashboard-v2.module.css')
    assert.ok(dash.includes('.cardHead { display: flex; flex-wrap: wrap;'))
    assert.ok(dash.includes('.card > * { min-width: 0; }'))
    const alerts = read('components/order-alerts.tsx')
    assert.ok(alerts.includes(".orderAlertsWrap:not([data-open='true']) .orderAlertsActions{display:none}"))
    assert.ok(alerts.includes("onClick={state === 'enabled' ? () => setActionsOpen(open => !open) : enable}"))
  })
})

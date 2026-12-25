import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_APPEARANCE } from '@/lib/admin-appearance'

// Midnight Pro, the admin's look in dark and light (docs/admin-redesign-2026-12.md).
const read = (p: string) => readFileSync(p, 'utf8')

describe('Midnight Pro', () => {
  const css = read('app/admin/admin-midnight.css')
  it('has a dark and a light theme, each with its own page, panel, text and sidebar colours', () => {
    for (const theme of ['light', 'dark']) {
      const block = css.slice(css.indexOf(`html[data-admin-theme='${theme}'] body:has(.adminShell) {`))
      for (const token of ['--admin-bg:', '--admin-surface:', '--admin-ink:', '--admin-muted:', '--admin-sidebar-bg:', '--admin-nav-active:']) assert.ok(block.slice(0, block.indexOf('}')).includes(token), `${theme} ${token}`)
    }
    assert.match(css, /--admin-bg: #0a0e15;/)
    assert.match(css, /--admin-font-sans: var\(--font-dm-sans\)/)
  })
  it('is loaded after the older layers so it wins, and before motion', () => {
    const layout = read('app/admin/layout.tsx')
    const order = ["import './admin-overhaul.css'", "import './admin-glass.css'", "import './admin-midnight.css'", "import './admin-motion.css'"].map(s => layout.indexOf(s))
    assert.ok(order.every(i => i >= 0) && order.every((v, i) => i === 0 || v > order[i - 1]))
  })
  it('opens dark in the admin by default, keeps a saved choice, and leaves the till light', () => {
    assert.equal(DEFAULT_APPEARANCE.theme, 'dark')
    assert.match(read('app/layout.tsx'), /var m=p\.theme\|\|\(L==='light'\|\|L==='dark'\?L:\(location\.pathname\.startsWith\('\/admin'\)\?'dark':'light'\)\);/)
  })
  it('the sidebar, logo corner and phone drawer follow the theme instead of always being dark', () => {
    const nav = read('components/admin-nav.module.css')
    assert.match(nav, /\.sidebar, \.mobilePanel \{\n  background: var\(--admin-sidebar-bg, var\(--admin-surface\)\);/)
    assert.match(nav, /:global\(html\[data-admin-theme='dark'\]\) \.sidebar, :global\(html\[data-admin-theme='dark'\]\) \.mobilePanel \{/)
  })
  it('shared table headers and danger text buttons read well in dark mode too', () => {
    assert.match(read('app/admin/layout.tsx'), /\.productTable th \{ background:color-mix\(in srgb, var\(--admin-ink\) 2\.5%, var\(--admin-surface\)\);/)
    assert.match(read('components/admin-ui.module.css'), /\.textButtonDanger \{[^}]*background: none;[^}]*color: var\(--admin-danger\); \}/)
  })
  it('fixed status text colours from older screens switch to readable ones in dark mode', () => {
    const css = read('app/admin/admin-midnight.css')
    for (const t of ['--admin-danger-text:', '--admin-success-text:', '--admin-warning-text:', '--admin-muted-text:']) assert.ok(css.includes(t), t)
    assert.match(read('components/admin-orders-board.module.css'), /\.riskHigh \{ color: var\(--admin-danger-text, #b42318\);/)
    assert.match(read('components/admin-payables.module.css'), /\.late \{ color: var\(--admin-danger-text, #b42318\); \}/)
    assert.match(read('components/admin-navigation-editor.module.css'), /\.summary \.statusDraft, \.statusDraft \{/)
    for (const f of ['users', 'assistant', 'searches']) assert.match(read(`components/admin-${f}.module.css`), /\.statWarn span, \.statWarn small \{ color: var\(--admin-ink-soft\); \}/, f)
  })
})

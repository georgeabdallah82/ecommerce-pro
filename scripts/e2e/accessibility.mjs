// Accessibility checks on the running store (the PostgreSQL staging check runs it after write-path.mjs):
// 1. axe-core (WCAG 2.0/2.1/2.2 A and AA) on storefront pages, and on admin pages when SESSION (a staff session
//    cookie) is given, at desktop and phone sizes. Any violation fails the run.
// 2. Keyboard: the skip link, and each storefront pop-up (phone menu, filter sheet, photo zoom, cart drawer) opens
//    from the keyboard, takes focus, keeps Tab inside, closes on Escape and gives focus back to its button.
// See docs/accessibility-2026-12.md. Usage: BASE=http://127.0.0.1:8787 [SESSION=…] [PRODUCT=slug] node scripts/e2e/accessibility.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const B = process.env.BASE || 'http://127.0.0.1:8787'
const PRODUCT = process.env.PRODUCT || 'essential-starter-kit'
const ADMIN_PAGES = (process.env.ADMIN_PAGES || '').split(',').filter(Boolean)
// ADMIN_THEMES=dark,light checks the admin pages once per theme (the staff member's saved appearance is switched
// through /api/admin/appearance for each run, then left on the first). Empty: whatever theme is saved.
const ADMIN_THEMES = (process.env.ADMIN_THEMES || '').split(',').map(t => t.trim()).filter(t => t === 'dark' || t === 'light')
async function saveTheme(session, theme) {
  const res = await fetch(`${B}/api/admin/appearance`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: `session=${session}` }, body: JSON.stringify({ theme }) })
  if (!res.ok) throw new Error(`could not switch the admin to ${theme}: ${res.status}`)
}
// Arabic addresses are included: with the Arabic store off they show the English page (docs/arabic-off-redirect-2026-12.md).
const STORE_PAGES = ['/', '/shop', '/shop?q=kit', '/collections', `/product/${PRODUCT}`, '/cart', '/checkout', '/account/login', '/account/register', '/account/forgot-password', '/orders/lookup', '/blog', '/stores', '/privacy-policy', '/no-such-page', '/ar', '/ar/shop', `/ar/product/${PRODUCT}`]
const SIZES = [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844, hasTouch: true }]

let failures = 0
const step = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  ' + info : ''}`) }

async function axePages(browser, pages, session, label) {
  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: !!size.hasTouch })
    if (session) await ctx.addCookies([{ name: 'session', value: session, domain: new URL(B).hostname, path: '/' }])
    const page = await ctx.newPage()
    const found = []
    for (const path of pages) {
      try {
        await page.goto(B + path, { waitUntil: 'load', timeout: 45000 })
        await page.waitForTimeout(session ? 1500 : 800)
        if (session && /\/admin\/login|admin-login/.test(page.url())) { found.push(`${path}: not signed in`); continue }
        await page.addScriptTag({ content: AXE })
        const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] })).violations)
        for (const v of violations) for (const n of v.nodes) found.push(`${path} ${v.id} ${n.target.join(' ')}`)
      } catch (error) { found.push(`${path}: ${String(error).slice(0, 100)}`) }
    }
    step(`axe: ${label} pages at ${size.name} size have no WCAG A/AA violations (${pages.length} pages)`, found.length === 0, found.slice(0, 10).join(' | '))
    await ctx.close()
  }
}

const inside = (page, selector) => page.evaluate(s => { const d = document.querySelector(s); return !!d && d.contains(document.activeElement) }, selector)
async function popup(page, name, opener, panel) {
  const button = page.locator(opener).first()
  if (!(await button.count()) || !(await button.isVisible())) return step(`keyboard: ${name} button is there`, false, opener)
  await button.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(500)
  const open = await page.locator(panel).first().isVisible().catch(() => false)
  if (!open) return step(`keyboard: ${name} opens from the keyboard`, false)
  const focusedIn = await inside(page, panel)
  let stayed = true
  for (let i = 0; i < 25 && stayed; i++) { await page.keyboard.press('Tab'); stayed = await inside(page, panel) }
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  const closed = !(await page.locator(panel).first().isVisible().catch(() => false))
  const back = closed && await button.evaluate(el => el === document.activeElement)
  step(`keyboard: ${name} takes focus, keeps Tab inside, closes on Escape, returns focus`, focusedIn && stayed && closed && back, `in=${focusedIn} stayed=${stayed} closed=${closed} back=${back}`)
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
try {
  await axePages(browser, STORE_PAGES, '', 'storefront')
  if (process.env.SESSION && ADMIN_PAGES.length) {
    if (!ADMIN_THEMES.length) await axePages(browser, ADMIN_PAGES, process.env.SESSION, 'admin')
    for (const theme of ADMIN_THEMES) {
      await saveTheme(process.env.SESSION, theme)
      await axePages(browser, ADMIN_PAGES, process.env.SESSION, `admin (${theme})`)
    }
    if (ADMIN_THEMES.length > 1) await saveTheme(process.env.SESSION, ADMIN_THEMES[0])
  }

  let ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  let page = await ctx.newPage()
  await page.goto(B + '/', { waitUntil: 'networkidle' })
  await page.keyboard.press('Tab')
  step('keyboard: the first Tab reaches "Skip to content"', await page.evaluate(() => document.activeElement?.classList.contains('skipLink')))
  await popup(page, 'phone menu', 'button.focalNavMobile', '.mkMenu')
  await page.goto(B + '/shop', { waitUntil: 'networkidle' })
  await popup(page, 'filter sheet', 'button.aliSheetToggle', '.aliFilterSheet')
  await page.goto(B + `/product/${PRODUCT}`, { waitUntil: 'networkidle' })
  await popup(page, 'photo zoom', 'button.pdpZoomOpen', '.pdpZoom')
  await ctx.close()

  ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  page = await ctx.newPage()
  await page.goto(B + `/product/${PRODUCT}`, { waitUntil: 'networkidle' })
  const add = page.locator('button:has-text("Add to cart")').first()
  await add.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(900); await page.keyboard.press('Escape')
  await popup(page, 'cart drawer', 'button.focalNavIcon[aria-label^="Cart"]', '.focalCartDrawer')
  await ctx.close()
} finally {
  await browser.close()
}
console.log(failures ? `\n${failures} accessibility check(s) failed` : '\nall accessibility checks passed')
process.exit(failures ? 1 : 0)

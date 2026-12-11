'use client'

// Site-wide pieces of the "market" storefront that sit around every page: the delivery bar and
// category tabs under the header, and the floating WhatsApp button. All three are edited in the
// theme studio (Theme settings › Delivery bar / WhatsApp button; the tabs follow Navigation).
import { isTillPath } from '@/lib/pos-host'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStorePathname } from '@/components/use-store-pathname'
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Heart, LayoutGrid, MapPin, MessageCircle, Package, Search, UserRound, X, Sparkles } from 'lucide-react'
import { whatsappUrl } from '@/lib/links'
import { parseDeliveryAreas } from '@/lib/storefront-market'
import type { Shopper } from './use-shopper'
import { InstallAppRow } from './install-app'
import { LanguageSwitch, useI18n } from './lang-provider'
import { useDialogFocus } from './use-dialog-focus'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { realPhoto } from '@/lib/collection-photo'
import { DepartmentGlyph } from './department-glyph'

export const DELIVERY_AREA_KEY = 'ecom-delivery-area-v1'
// Fired when the shopper picks another area, so the product page's delivery line follows.
export const DELIVERY_AREA_EVENT = 'ecom-delivery-area'

export function readDeliveryArea(): string {
  try { return localStorage.getItem(DELIVERY_AREA_KEY) || '' } catch { return '' }
}

export function DeliveryBar({ theme, variant = 'header' }: { theme: any; variant?: 'header' | 'search' }) {
  const d = theme.delivery || {}
  const areas = parseDeliveryAreas(d.areas)
  const [area, setArea] = useState('')
  const { t } = useI18n()
  const pathname = useStorePathname()
  // The header has one chip and the logo has another (only one shows at a time); both follow the same choice.
  useEffect(() => { const sync = () => setArea(readDeliveryArea()); sync(); window.addEventListener(DELIVERY_AREA_EVENT, sync); return () => window.removeEventListener(DELIVERY_AREA_EVENT, sync) }, [])
  // The cart and checkout have their own delivery details, so the strip would only push them down.
  if (d.enabled === false || !areas.length || /^\/(cart|checkout|order)(\/|$)/.test(pathname || '')) return null
  const current = areas.find(a => a.name === area) || areas[0]
  const choose = (name: string) => { setArea(name); try { localStorage.setItem(DELIVERY_AREA_KEY, name) } catch {} window.dispatchEvent(new Event(DELIVERY_AREA_EVENT)) }
  const small = [current.eta ? `${d.etaLabel || t('Delivery')}: ${current.eta}` : '', d.note || ''].filter(Boolean).join(' · ')
  return (
    <div className={`mkDeliveryChip mkDeliveryChip--${variant}`} role="region" aria-label={t('Delivery')}>
      <MapPin size={14} aria-hidden="true" />
      <label><span className="mkDeliveryLabel">{d.label || t('Delivering to')}</span>{' '}
        <select value={current.name} onChange={e => choose(e.target.value)} aria-label={t('Delivery area')}>
          {areas.map(a => <option key={a.name} value={a.name}>{a.name}</option>)}
        </select>
      </label>
      {small && <small>{small}</small>}
    </div>
  )
}

type NavItem = { id: string; label: string; url?: string | null; parentId?: string | null; imageUrl?: string | null }
type NavNode = NavItem & { children: NavNode[] }
export type MenuCollection = { id: string; name: string; slug: string; imageUrl: string | null; count: number }

function navTree(items: NavItem[]): NavNode[] {
  const byId = new Map((items || []).filter(i => i.label).map(i => [i.id, { ...i, children: [] as NavNode[] }]))
  const roots: NavNode[] = []
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : null
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

// The store's collections for the menus, fetched once per page load and only when a menu
// that shows them is opened. Empty ones are left out (a tap led to "No products in this collection yet"),
// the same as the homepage's category strip.
let collectionsRequest: Promise<MenuCollection[]> | null = null
export function useMenuCollections(active: boolean) {
  const [list, setList] = useState<MenuCollection[] | null>(null)
  useEffect(() => {
    if (!active || list) return
    collectionsRequest ??= fetch('/api/store/collections').then(r => (r.ok ? r.json() : { collections: [] })).then(d => (d.collections || []).filter((c: MenuCollection) => Number(c.count || 0) > 0)).catch(() => [])
    let live = true
    collectionsRequest.then(c => { if (live) setList(c) })
    return () => { live = false }
  }, [active, list])
  return list
}

// A collection picture, or a neutral icon when there is none or it fails to load.
// A category tile's picture: the collection's photo, or its department's glyph (never the stock placeholder).
function MenuImage({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false)
  const photo = realPhoto(src)
  if (!photo || failed) return <span className="mkTileGlyph"><DepartmentGlyph name={name} size={22} strokeWidth={1.6} /></span>
  return <img src={photo} alt="" loading="lazy" onError={() => setFailed(true)} />
}

function isActiveUrl(url: string, pathname: string, here: string) {
  return url !== '#' && (url === here || (url !== '/' && url === pathname))
}

// Category bar under the header. Computers: "All categories" opens a panel with every
// collection (with its picture); menu items with sub-items open their own panel; the bar
// scrolls with arrow buttons when it doesn't fit. Phones: hidden, since the menu button lists
// the same links, unless the theme turns on `phone` (a row of scrollable pills).
export function CategoryTabs({ navigation, phone = false }: { navigation: NavItem[]; phone?: boolean }) {
  const pathname = useStorePathname() || '/'
  const [search, setSearch] = useState('')
  const { t, count, dir } = useI18n()
  const [panel, setPanel] = useState<string | null>(null) // 'all' | root item id
  const [edges, setEdges] = useState({ left: false, right: false })
  const trackRef = useRef<HTMLDivElement>(null)
  const roots = navTree(navigation)
  const collections = useMenuCollections(panel === 'all')
  useEffect(() => { setSearch(window.location.search); setPanel(null) }, [pathname])

  const measure = useCallback(() => {
    const el = trackRef.current
    if (!el) return
    // Right to left (Arabic) the bar starts scrolled to the right and scrollLeft runs negative.
    const max = el.scrollWidth - el.clientWidth
    const fromLeft = getComputedStyle(el).direction === 'rtl' ? el.scrollLeft + max : el.scrollLeft
    setEdges({ left: fromLeft > 4, right: fromLeft < max - 4 })
  }, [])
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure, roots.length])
  // The panel opens on a click or tap (not on hover, which opened it by accident on the way to the page
  // and never on a touch screen), and closes with Escape, a click outside the bar, or the next page.
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!panel) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null) }
    const onDown = (e: PointerEvent) => { if (navRef.current && !navRef.current.contains(e.target as Node)) setPanel(null) }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown) }
  }, [panel])

  if (!roots.length) return null
  const here = pathname + search
  const toggle = (id: string) => setPanel(current => current === id ? null : id)
  // The arrows sit at the left and right edges and scroll that way; right to left (Arabic),
  // "further along" the bar is the left one.
  const scrollBy = (d: number) => trackRef.current?.scrollBy({ left: d * Math.max(240, (trackRef.current?.clientWidth || 600) * 0.6), behavior: 'smooth' })
  const rtl = dir === 'rtl'
  const openItem = panel && panel !== 'all' ? roots.find(r => r.id === panel) : null

  return (
    <nav ref={navRef} className={`mkCats${phone ? '' : ' mkCatsComputerOnly'}`} aria-label={t('Categories')}>
      <div className="mkWrap mkCatsInner">
        <button type="button" className={`mkCatsAll ${panel === 'all' ? 'on' : ''}`} aria-expanded={panel === 'all'} aria-controls="mk-cats-panel" onClick={() => toggle('all')}>
          <LayoutGrid size={16} aria-hidden="true" /> {t('All categories')} <ChevronDown size={14} className="mkCatsChevron" aria-hidden="true" />
        </button>
        <div className={`mkCatsScroller ${edges.left ? 'fadeLeft' : ''} ${edges.right ? 'fadeRight' : ''}`}>
          {edges.left && <button type="button" className="mkCatsArrow left" aria-label={t(rtl ? 'Scroll categories forward' : 'Scroll categories back')} onClick={() => scrollBy(-1)}><ChevronLeft size={16} /></button>}
          <div className="mkCatsTrack" ref={trackRef} onScroll={measure}>
            {roots.map(item => {
              const url = item.url || '#'
              const active = isActiveUrl(url, pathname, here)
              const hasKids = item.children.length > 0
              // An item with sub-items opens its panel; the panel's "Shop all" link goes to the item's own page.
              return hasKids
                ? <button key={item.id} type="button" className={`mkCatsLink ${active ? 'on' : ''} ${panel === item.id ? 'open' : ''}`}
                  aria-expanded={panel === item.id} aria-controls="mk-cats-panel" onClick={() => toggle(item.id)}>
                  {item.label}<ChevronDown size={13} className="mkCatsChevron" aria-hidden="true" />
                </button>
                : <Link key={item.id} href={url} className={`mkCatsLink ${active ? 'on' : ''}`} aria-current={active ? 'page' : undefined}>{item.label}</Link>
            })}
          </div>
          {edges.right && <button type="button" className="mkCatsArrow right" aria-label={t(rtl ? 'Scroll categories back' : 'Scroll categories forward')} onClick={() => scrollBy(1)}><ChevronRight size={16} /></button>}
        </div>
      </div>

      {panel && <div className="mkCatsPanel" id="mk-cats-panel">
        <div className="mkWrap">
          {panel === 'all' ? (
            <>
              <div className="mkCatsPanelHead"><strong>{t('Shop by category')}</strong><Link href="/collections" onClick={() => setPanel(null)}>{t('See all collections')} <ChevronRight size={14} /></Link></div>
              {collections === null ? <div className="mkCatsPanelGrid">{Array.from({ length: 8 }, (_, i) => <span key={i} className="mkCatsTile skeleton" />)}</div>
                : collections.length ? <div className="mkCatsPanelGrid">
                  {collections.slice(0, 16).map(c => <Link key={c.id} href={`/collections/${c.slug}`} className="mkCatsTile" onClick={() => setPanel(null)}>
                    <span className="mkCatsTileImg"><MenuImage src={c.imageUrl} name={c.name} /></span>
                    <span className="mkCatsTileText"><b>{c.name}</b><small>{count(c.count, 'product')}</small></span>
                  </Link>)}
                </div>
                : <div className="mkCatsPanelLinks">{roots.map(r => <Link key={r.id} href={r.url || '#'} onClick={() => setPanel(null)}>{r.label}</Link>)}</div>}
            </>
          ) : openItem ? (
            <>
              <div className="mkCatsPanelHead"><strong>{openItem.label}</strong>{openItem.url && openItem.url !== '#' && <Link href={openItem.url} onClick={() => setPanel(null)}>{t('Shop all {name}', { name: openItem.label })} <ChevronRight size={14} /></Link>}</div>
              <div className="mkCatsPanelCols">
                {openItem.children.map(child => <div key={child.id} className="mkCatsCol">
                  <Link href={child.url || '#'} className="mkCatsColHead" onClick={() => setPanel(null)}>{child.imageUrl && <img src={child.imageUrl} alt="" loading="lazy" />}{child.label}</Link>
                  {child.children.map(g => <Link key={g.id} href={g.url || '#'} onClick={() => setPanel(null)}>{g.label}</Link>)}
                </div>)}
              </div>
            </>
          ) : null}
        </div>
      </div>}
    </nav>
  )
}

// Phone menu: slides in from the left with the brand bar, account, search, every menu item
// (sub-items fold open), the store's collections with pictures, and help links.
export function MarketMenu({ open, onClose, navigation, brand, logo, logoWhite, light, shopper, delivery }: { open: boolean; onClose: () => void; navigation: NavItem[]; brand: string; logo?: string; logoWhite?: boolean; light?: boolean; shopper?: Shopper; delivery?: any }) {
  const pathname = useStorePathname() || '/'
  const roots = navTree(navigation)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [area, setArea] = useState<{ name: string; eta: string } | null>(null)
  const [phone, setPhone] = useState<{ phone: string; country: string } | null>(null)
  const { t } = useI18n()
  const collections = useMenuCollections(open)
  const panelRef = useRef<HTMLElement>(null)
  const [hasAssistant, setHasAssistant] = useState(false)
  useEffect(() => { if (open) setHasAssistant(!!document.querySelector('.assistantDock')) }, [open])
  // Tab stays in the menu and focus returns to the menu button on close (components/use-dialog-focus.ts). Called
  // before the effect below focuses the panel, so the button is what it remembers.
  useDialogFocus(open, panelRef)

  useEffect(() => {
    if (!open) return
    // Lock the page itself: html sets overflow-x, so a lock on body never stopped the page scrolling
    // (and it made body a scroll container, which unsticks the header).
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    panelRef.current?.focus()
    storeSettings().then(data => { const st = data?.settings; if (st?.contact?.phone) setPhone({ phone: st.contact.phone, country: st?.store?.country || 'Lebanon' }) })
    return () => { root.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [open, onClose])
  useEffect(() => { if (open) onClose() }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || delivery?.enabled === false) return
    const areas = parseDeliveryAreas(delivery?.areas)
    const saved = readDeliveryArea()
    const current = areas.find(a => a.name === saved) || areas[0]
    if (current) setArea(current)
  }, [open, delivery])

  if (!open) return null
  const wa = phone ? whatsappUrl(phone.phone, phone.country) : ''
  return (
    <div className="mkMenuOverlay" onClick={onClose}>
      <aside className="mkMenu" role="dialog" aria-modal="true" aria-label={t('Menu')} ref={panelRef} tabIndex={-1} onClick={e => e.stopPropagation()}>
        <div className={`mkMenuHead${light ? ' light' : ''}`}>
          <Link href="/" className="mkMenuBrand" onClick={onClose}>{logo ? <img src={logo} alt={brand} className={logoWhite ? 'mkLogoWhite' : undefined} /> : <span>{brand}</span>}</Link>
          <button type="button" className="mkMenuClose" onClick={onClose} aria-label={t('Close menu')}><X size={20} /></button>
        </div>
        <div className="mkMenuScroll">
          <Link href="/account" className="mkMenuAccount" onClick={onClose}>
            <span className="mkMenuAvatar">{shopper ? shopper.initial : <UserRound size={18} />}</span>
            {shopper
              ? <span><b>{shopper.name}</b><small>{t('My orders, addresses and wallet')}</small></span>
              : <span><b>{t('My account')}</b><small>{t('Sign in, orders and addresses')}</small></span>}
            <ChevronRight size={16} />
          </Link>
          <form className="mkMenuSearch" action="/shop" method="GET" onSubmit={onClose}>
            <Search size={16} aria-hidden="true" />
            <input name="q" placeholder={t('Search products…')} aria-label={t('Search products')} enterKeyHint="search" />
          </form>

          <div className="mkMenuLabel">{t('Menu')}</div>
          <ul className="mkMenuList">
            {roots.map(item => {
              const hasKids = item.children.length > 0
              const isOpen = expanded === item.id
              const active = item.url && isActiveUrl(item.url, pathname, pathname)
              return <li key={item.id}>
                {hasKids ? <>
                  <button type="button" className={`mkMenuRow ${isOpen ? 'open' : ''}`} aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : item.id)}>
                    <span>{item.label}</span><ChevronDown size={16} className="mkMenuChevron" />
                  </button>
                  {isOpen && <ul className="mkMenuSub">
                    {item.url && item.url !== '#' && <li><Link href={item.url} onClick={onClose}>{t('All {name}', { name: item.label })}</Link></li>}
                    {item.children.map(c => <li key={c.id}><Link href={c.url || '#'} onClick={onClose}>{c.label}</Link>
                      {c.children.length > 0 && <ul>{c.children.map(g => <li key={g.id}><Link href={g.url || '#'} onClick={onClose}>{g.label}</Link></li>)}</ul>}
                    </li>)}
                  </ul>}
                </> : <Link href={item.url || '#'} className={`mkMenuRow ${active ? 'on' : ''}`} onClick={onClose}><span>{item.label}</span><ChevronRight size={16} /></Link>}
              </li>
            })}
          </ul>

          {collections && collections.length > 0 && <>
            <div className="mkMenuLabel">{t('Shop by category')}</div>
            <div className="mkMenuTiles">
              {collections.slice(0, 12).map(c => <Link key={c.id} href={`/collections/${c.slug}`} className="mkMenuTile" onClick={onClose}>
                <span className="mkMenuTileImg"><MenuImage src={c.imageUrl} name={c.name} /></span>
                <span>{c.name}</span>
              </Link>)}
            </div>
          </>}

          <div className="mkMenuLabel">{t('Help')}</div>
          <ul className="mkMenuList mkMenuHelp">
            <li><Link href="/orders/lookup" className="mkMenuRow" onClick={onClose}><Package size={17} /><span>{t('Track my order')}</span><ChevronRight size={16} /></Link></li>
            <li><Link href="/wishlist" className="mkMenuRow" onClick={onClose}><Heart size={17} /><span>{t('Wishlist')}</span><ChevronRight size={16} /></Link></li>
            {wa && <li><a href={wa} target="_blank" rel="noopener noreferrer" className="mkMenuRow"><MessageCircle size={17} /><span>{t('WhatsApp us')}</span><ChevronRight size={16} /></a></li>}
            {/* The shopping assistant's bubble is hidden on phones (components/assistant-widget.tsx); it opens from here. */}
            {hasAssistant && <li><button type="button" className="mkMenuRow" onClick={() => { onClose(); window.dispatchEvent(new Event('assistant:open')) }}><Sparkles size={17} /><span>{t('Shopping assistant')}</span><ChevronRight size={16} /></button></li>}
            <li><Link href="/refund-policy" className="mkMenuRow" onClick={onClose}><FileText size={17} /><span>{t('Delivery & refund policy')}</span><ChevronRight size={16} /></Link></li>
            <InstallAppRow storeName={brand} onDone={onClose} />
          </ul>
          <LanguageSwitch className="mkMenuLang" />
        </div>
        {area?.name && <div className="mkMenuFoot"><MapPin size={15} aria-hidden="true" /><span>{t('Delivering to')} <b>{area.name}</b>{area.eta ? <> · {area.eta}</> : null}</span></div>}
      </aside>
    </div>
  )
}

function WhatsAppIcon() {
  return <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.15.16-.25.25-.42.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.28Z" /></svg>
}

// Shared with the header, footer and cart, so the store settings request is made once per page load.
const storeSettings = loadStoreSettings

// Where the WhatsApp button can rest without covering something to click or type in. It never sits on the focused
// element or on a link, button or field, only on the corner of a large one (a product card's photo, an offer tile),
// never its middle. It rises above what is under it, up to twice its own height, and moves out of the way only when
// there is no room ('focus' or 'room'). offsetTop and offsetLeft give its resting place: a fixed element's, without
// the slide-away transform or the rise.
// Plus what must stay readable: a price line of an order or cart summary (its total), or anything marked data-wa-clear.
const CONTROL = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, label, [role="button"], .summaryLine, [data-wa-clear]'
type ButtonPlace = { lift: number; away: '' | 'focus' | 'room' }
function placeButton(el: HTMLElement): ButtonPlace {
  const left = el.offsetLeft, top = el.offsetTop, width = el.offsetWidth, height = el.offsetHeight
  if (!width || !height) return { lift: 0, away: '' }
  const highest = height * 2, right = left + width
  // The links, buttons and fields in its column, from its resting place up to the highest it may rise: what is on top
  // at six points across, edge to edge, every 8 px down, so a product card's photo (it passes clicks to the card's
  // link) counts as that link, and the next card peeking in at the edge of a row is seen.
  const controls = new Set<Element>()
  for (let y = top - highest + 4; y < top + height; y += 8) {
    for (let x = left + 2; x <= right - 2; x += (width - 4) / 5) {
      const hit = document.elementsFromPoint(x, y).find(node => !node.closest('.mkWhatsAppDock'))
      const control = hit?.closest(CONTROL)
      if (control) controls.add(control)
    }
  }
  const boxes = [...controls].map(control => control.getBoundingClientRect()).filter(box => box.width && box.height)
  const active = document.activeElement
  const focused = active instanceof HTMLElement && active !== document.body && !el.contains(active) ? active.getBoundingClientRect() : null
  const hides = (t: number): ButtonPlace['away'] => {
    const bottom = t + height
    const covered = (box: DOMRect) => Math.max(0, Math.min(box.right, right) - Math.max(box.left, left)) * Math.max(0, Math.min(box.bottom, bottom) - Math.max(box.top, t))
    if (focused && focused.width && covered(focused) > 0) return 'focus'
    for (const box of boxes) {
      const large = box.width >= width * 2.5 && box.height >= height * 2.5
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      if (large ? x > left && x < right && y > t && y < bottom : covered(box) > 16) return 'room'
    }
    return ''
  }
  const atRest = hides(top)
  if (!atRest) return { lift: 0, away: '' }
  for (let lift = 8; lift <= highest; lift += 8) if (!hides(top - lift)) return { lift, away: '' }
  return { lift: 0, away: atRest }
}

// The theme studio frame renders its own copy with the draft settings (theme.__preview); the
// root layout's copy (published settings) stays out of it.
export function WhatsAppFloat({ theme }: { theme: any }) {
  const w = theme.whatsapp || {}
  const pathname = useStorePathname() || '/'
  const [store, setStore] = useState<{ phone: string; country: string } | null>(null)
  const { t } = useI18n()
  const enabled = w.enabled === true
  useEffect(() => {
    if (!enabled) return
    let live = true
    storeSettings().then(data => {
      const s = data?.settings
      if (live) setStore({ phone: s?.contact?.phone || '', country: s?.store?.country || 'Lebanon' })
    })
    return () => { live = false }
  }, [enabled])
  // On phones it slides away while the shopper scrolls down, so it never covers a card's button,
  // and comes back as soon as they scroll up.
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      if (y > last + 4 && y > 240) setTucked(true)
      else if (y < last - 4) setTucked(false)
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [enabled])
  // At rest it never hides keyboard focus or something to click or type in, at every width (placeButton): it is placed
  // again whenever the page comes to rest, when focus moves, after a click (an accordion opens), when something stops
  // moving (cards that slide in on the home page) and on a new page.
  const ref = useRef<HTMLAnchorElement>(null)
  const [place, setPlace] = useState<ButtonPlace>({ lift: 0, away: '' })
  useEffect(() => {
    if (!enabled) return
    const update = () => {
      const el = ref.current
      if (!el) return
      const next = placeButton(el)
      setPlace(prev => prev.lift === next.lift && prev.away === next.away ? prev : next)
    }
    let timer = 0
    const after = (ms: number) => () => { window.clearTimeout(timer); timer = window.setTimeout(update, ms) }
    const now = after(0), atRest = after(150), afterClick = after(250)
    // While the page scrolls (a focused field scrolled into view, smoothly), the focused element under the button moves
    // it at once, as before; anything else waits until the page comes to rest.
    const onScroll = () => {
      atRest()
      const el = ref.current, focused = document.activeElement
      if (!el || !(focused instanceof HTMLElement) || focused === document.body || el.contains(focused)) return
      const r = focused.getBoundingClientRect(), b = el.getBoundingClientRect()
      if (r.width && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) update()
    }
    update()
    const late = window.setTimeout(update, 600)
    document.addEventListener('focusin', now)
    document.addEventListener('focusout', now)
    document.addEventListener('click', afterClick)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', atRest)
    window.addEventListener('load', atRest)
    document.addEventListener('transitionend', atRest)
    document.addEventListener('animationend', atRest)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(late)
      document.removeEventListener('focusin', now)
      document.removeEventListener('focusout', now)
      document.removeEventListener('click', afterClick)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', atRest)
      window.removeEventListener('load', atRest)
      document.removeEventListener('transitionend', atRest)
      document.removeEventListener('animationend', atRest)
    }
  }, [enabled, store, pathname])
  if (!enabled || !store) return null
  // Never over the checkout form or inside the admin.
  if (pathname.startsWith('/admin') || pathname.startsWith('/checkout') || pathname.startsWith('/driver/') || isTillPath(pathname)) return null
  // The order confirmation has its own "Send my order on WhatsApp" button; the floating one only covered its text.
  if (pathname.startsWith('/order/success')) return null
  if (pathname === '/theme-editor-preview' && !theme.__preview) return null
  // The number set in the theme studio, or else the store's contact phone (Settings).
  const base = whatsappUrl(String(w.number || '').trim() || store.phone, store.country)
  if (!base) return null
  const href = w.message ? `${base}?text=${encodeURIComponent(String(w.message).slice(0, 500))}` : base
  const label = String(w.label || '').trim()
  // In a landmark of its own, so nothing on the page sits outside one (axe: region).
  return (
    <aside className="mkWhatsAppDock" aria-label={label || t('Chat with us on WhatsApp')}>
      <a
        ref={ref}
        className={`mkWhatsApp ${w.position === 'left' ? 'left' : 'right'} ${w.showOnMobile === false ? 'desktopOnly' : ''} ${label ? 'hasLabel' : ''} ${tucked ? 'tucked' : ''} ${place.away === 'focus' ? 'clearOfFocus' : ''} ${place.away === 'room' ? 'noRoom' : ''}`}
        style={place.lift ? { '--wa-lift': `${place.lift}px` } as React.CSSProperties : undefined}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label || t('Chat with us on WhatsApp')}
      >
        <WhatsAppIcon />
        {label ? <span>{label}</span> : null}
      </a>
    </aside>
  )
}

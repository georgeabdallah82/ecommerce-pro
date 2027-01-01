'use client'

/*
 * The admin's whole navigation surface (docs/admin-enterprise-redesign-2027-01.md): one full-height rail with the
 * store's logo, "Search or jump to…", pinned pages and every area (Home, Sell, Stock, Money, ...), the current area
 * open with its sections; beside it the page column, whose slim top bar holds the breadcrumbs, notifications and the
 * account menu. The map of areas, sections and pages is lib/admin-areas.ts. Below 900px the rail becomes a bottom
 * tab bar plus a menu drawer that switches between areas.
 * A command-palette search opens from the search bar or Ctrl/Cmd+K. Layout comes entirely
 * from CSS Modules (admin-nav.module.css): no global !important rule or body:has() selector,
 * so there is no specificity race to lose.
 */

import Link from '@/components/admin-link'
import { usePathname } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Boxes, LogOut, MoreHorizontal, Palette, Search, Star, Store, X, ChevronLeft, UserRound } from 'lucide-react'
import { iconMap } from '@/lib/admin-icons'
import AdminThemeToggle from '@/components/admin-theme-toggle'
import AdminNotifications from '@/components/admin-notifications'
import AdminTableCards from '@/components/admin-table-cards'
import { areaHref, areaItems, itemMatches, locate, type AdminAction, type AdminArea, type AdminNavItem } from '@/lib/admin-areas'
import { useSavedViews } from '@/components/admin-saved-views'
import { viewPath } from '@/lib/admin-saved-views'
import styles from './admin-nav.module.css'

type AdminSidebarItem = AdminNavItem


// Recent pages are remembered in this browser; pinned pages on the staff member's account (app/api/admin/nav-pins).
// Every read and write is guarded: private windows and blocked storage must never break the menu.
const RECENT_KEY = 'admin.nav.recent'
const RECENT_LIMIT = 6
function readList(key: string): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]')
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string').slice(0, 30) : []
  } catch { return [] }
}
function writeList(key: string, list: string[]) { try { window.localStorage.setItem(key, JSON.stringify(list)) } catch { /* storage unavailable */ } }

function normalizePath(pathname: string) { return pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname }
function isActivePath(pathname: string, href: string) {
  const current = normalizePath(pathname); const target = normalizePath(href)
  return target === '/admin' ? current === '/admin' : current === target || current.startsWith(`${target}/`)
}

function useFocusTrap(active: boolean, containerRef: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { onClose(); return }
      if (event.key !== 'Tab' || !containerRef.current) return
      const focusable = containerRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, containerRef, onClose])
}

const itemActive = itemMatches

function NavLink({ item, active, onNavigate, badge, pinned, onTogglePin }: { item: AdminSidebarItem; active: boolean; onNavigate?: () => void; badge?: string; pinned?: boolean; onTogglePin?: (href: string) => void }) {
  const Icon = iconMap[item.icon] ?? Boxes
  return (
    <div className={styles.linkRow}>
      <Link
        href={item.href}
        className={`${styles.sidebarItem}${active ? ` ${styles.sidebarItemActive}` : ''}`}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
      >
        <Icon size={16} aria-hidden="true" /><span>{item.label}</span>{badge && <span className={styles.navBadge}>{badge}</span>}
      </Link>
      {onTogglePin && <button
        type="button"
        className={`${styles.pinBtn}${pinned ? ` ${styles.pinBtnOn}` : ''}`}
        onClick={() => onTogglePin(item.href)}
        aria-pressed={!!pinned}
        aria-label={`${pinned ? 'Unpin' : 'Pin'} ${item.label}`}
        title={pinned ? 'Unpin from the top of the menu' : 'Pin to the top of the menu'}
      ><Star size={13} aria-hidden="true" fill={pinned ? 'currentColor' : 'none'} /></button>}
    </div>
  )
}

// One area's sidebar: its sections, with this person's pinned pages (from any area) above them and their saved views
// of this area's lists (components/admin-saved-views.tsx).
function AreaNav({ area, pathname, current, onNavigate, badges = {}, pinnedItems = [], pinned = [], onTogglePin, recentItems = [], savedItems = [], showTitle = true }: { area: AdminArea; pathname: string; current: AdminSidebarItem | null; onNavigate?: () => void; badges?: Record<string, string>; pinnedItems?: AdminSidebarItem[]; pinned?: string[]; onTogglePin?: (href: string) => void; recentItems?: AdminSidebarItem[]; savedItems?: (AdminSidebarItem & { areaId: string })[]; showTitle?: boolean }) {
  // Only the page you are on is lit, even where two addresses overlap (Inventory and What to reorder).
  const lit = (item: AdminSidebarItem) => current ? item.href === current.href : itemActive(pathname, item)
  return <>
    {pinnedItems.length > 0 && <div className={`${styles.sidebarGroup} ${styles.pinnedGroup}`} aria-label="Pinned pages">
      <div className={styles.sidebarGroupLabel}>Pinned</div>
      {pinnedItems.map(item => <NavLink key={`pin-${item.href}`} item={item} active={lit(item)} onNavigate={onNavigate} badge={badges[item.href]} pinned onTogglePin={onTogglePin} />)}
    </div>}
    {showTitle && <div className={styles.areaTitle}>{area.label}</div>}
    {savedItems.some(i => i.areaId === area.id) && <div className={styles.sidebarGroup} aria-label="Saved views">
      <div className={styles.sidebarGroupLabel}>Saved views</div>
      {savedItems.filter(i => i.areaId === area.id).map(item => <NavLink key={`view-${item.href}`} item={item} active={false} onNavigate={onNavigate} />)}
    </div>}
    {area.sections.map((section, i) => <div key={section.label ?? i} className={styles.sidebarGroup}>
      {section.label && <div className={styles.sidebarGroupLabel}>{section.label}</div>}
      {section.items.map(item => <NavLink key={item.href} item={item} active={lit(item)} onNavigate={onNavigate} badge={badges[item.href]} pinned={pinned.includes(item.href)} onTogglePin={onTogglePin} />)}
    </div>)}
    {/* Home also lists the pages you opened last, from any area. */}
    {area.id === 'home' && recentItems.length > 0 && <div className={styles.sidebarGroup} aria-label="Recent pages">
      <div className={styles.sidebarGroupLabel}>Recent</div>
      {recentItems.map(item => <NavLink key={`recent-${item.href}`} item={item} active={false} onNavigate={onNavigate} badge={badges[item.href]} pinned={pinned.includes(item.href)} onTogglePin={onTogglePin} />)}
    </div>}
  </>
}

export type AdminBrand = { name: string; logoUrl?: string; logoDarkUrl?: string; iconUrl?: string }

// Phone bottom bar: the four places used most, plus "More" for the full menu.
const TAB_HREFS = [
  { href: '/admin', label: 'Home', icon: 'dashboard' },
  { href: '/admin/orders', label: 'Orders', icon: 'orders' },
  { href: '/admin/products', label: 'Products', icon: 'products' },
  { href: '/admin/customers', label: 'Customers', icon: 'customers' },
]

export default function AdminNav({
  areas, actions = [], initialPinned = [], name, email, role, avatarUrl, vapidPublicKey, brand: storeBrand, ordersToFulfill = 0, teamChatUnread = 0, banner, children,
}: { areas: AdminArea[]; actions?: AdminAction[]; initialPinned?: string[]; name: string | null; email: string; role?: string; avatarUrl?: string | null; vapidPublicKey?: string; brand?: AdminBrand; ordersToFulfill?: number; teamChatUnread?: number; banner?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname()
  const [mounted, setMounted] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pinned, setPinned] = useState<string[]>(initialPinned)
  const [recent, setRecent] = useState<string[]>([])
  const [shortcut, setShortcut] = useState('Ctrl K')
  const accountRef = useRef<HTMLDivElement>(null)
  const searchPanelRef = useRef<HTMLDivElement>(null)
  const mobilePanelRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // A portal needs a document to render into, which only exists after mount.
  useEffect(() => { setMounted(true) }, [])
  // Load what this browser remembers, and show the shortcut key that fits this keyboard.
  useEffect(() => {
    setRecent(readList(RECENT_KEY))
    setShortcut(/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K')
  }, [])

  // App Router keeps this layout mounted across client navigations - close
  // every open panel when the route actually changes underneath it.
  useEffect(() => { setAccountOpen(false); setMobileOpen(false); setSearchOpen(false) }, [pathname])

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node
      if (accountOpen && accountRef.current && !accountRef.current.contains(target)) setAccountOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [accountOpen])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setAccountOpen(false)
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!searchOpen) { setQuery(''); return }
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [searchOpen])

  useEffect(() => {
    if (!mobileOpen && !searchOpen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [mobileOpen, searchOpen])

  useFocusTrap(searchOpen, searchPanelRef, () => setSearchOpen(false))
  useFocusTrap(mobileOpen, mobilePanelRef, () => setMobileOpen(false))

  const allItems = useMemo(() => areas.flatMap(area => areaItems(area).map(item => ({ ...item, group: area.label }))), [areas])
  // Where this page sits: its area (lit in the top bar, shown in the sidebar) and its menu item.
  const here = useMemo(() => locate(areas, pathname), [areas, pathname])
  const currentArea = here.area
  // The phone drawer starts on the current area and can switch to another without leaving the page.
  const [drawerAreaId, setDrawerAreaId] = useState<string | null>(null)
  const drawerArea = areas.find(a => a.id === drawerAreaId) ?? currentArea
  const pinnedItems = useMemo(() => pinned.map(href => allItems.find(item => item.href === href)).filter((item): item is (typeof allItems)[number] => Boolean(item)), [pinned, allItems])
  // Saved views of list pages this person can open, each in the area of its page.
  const { views } = useSavedViews()
  const savedItems = useMemo(() => views.flatMap(v => {
    const page = allItems.find(item => item.href === viewPath(v.href))
    const area = page ? locate(areas, page.href).area : null
    return page && area ? [{ href: v.href, label: v.name, icon: page.icon, permission: page.permission, group: `${page.label} view`, areaId: area.id }] : []
  }), [views, allItems, areas])
  const recentItems = useMemo(() => recent.map(href => allItems.find(item => item.href === href)).filter((item): item is (typeof allItems)[number] => Boolean(item)).slice(0, RECENT_LIMIT), [recent, allItems])

  // Every page you open goes to the top of "Recent" (the most specific menu item for the address).
  useEffect(() => {
    const match = locate(areas, pathname).item
    if (!match) return
    setRecent(list => {
      const next = [match.href, ...list.filter(href => href !== match.href)].slice(0, RECENT_LIMIT)
      writeList(RECENT_KEY, next)
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  // Pinned on the account, so the same pages are pinned on the phone and the computer.
  function togglePin(href: string) {
    const next = pinned.includes(href) ? pinned.filter(x => x !== href) : [...pinned, href]
    setPinned(next)
    void fetch('/api/admin/nav-pins', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pinned: next }) }).catch(() => undefined)
  }
  // The browser tab names the page ("Orders \u00b7 Admin") instead of the store name on every page.
  // After a click between pages Next adds a fresh <title> with the store name in front of the old one
  // and the browser reads the first, so every <title> is kept in step, and again whenever the head changes.
  // A page can name itself more exactly with data-admin-title on an element ("Order #1001"), so several orders
  // open in tabs can be told apart; it is looked for again as the page's content arrives.
  useEffect(() => {
    const current = locate(areas, pathname).item
    if (!current) return
    const wantedTitle = () => `${document.querySelector<HTMLElement>('[data-admin-title]')?.dataset.adminTitle || current.label} \u00b7 Admin`
    const apply = () => {
      const wanted = wantedTitle()
      document.querySelectorAll('title').forEach(el => { if (el.textContent !== wanted) el.textContent = wanted })
      if (document.title !== wanted) document.title = wanted
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    let frame = 0
    const content = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (document.title !== wantedTitle()) apply() }) })
    content.observe(document.body, { childList: true, subtree: true })
    return () => { observer.disconnect(); content.disconnect(); cancelAnimationFrame(frame) }
  }, [areas, pathname])

  const normalizedQuery = query.trim().toLowerCase()
  // Every word typed must appear (in the page's name, its area or its keywords), so "new bill" finds "New supplier bill".
  const words = normalizedQuery.split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every(w => text.toLowerCase().includes(w))
  // Names that contain the words come before matches found only through keywords.
  const rank = (label: string) => (matches(label) ? 0 : 1)
  const results = useMemo(
    () => (!words.length ? [] : allItems.filter(item => matches(`${item.group} ${item.label} ${item.keywords ?? ''}`)).sort((a, b) => rank(a.label) - rank(b.label)).slice(0, 8)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allItems, normalizedQuery],
  )
  const viewResults = useMemo(
    () => (!words.length ? [] : savedItems.filter(v => matches(`${v.label} ${v.group}`)).sort((a, b) => rank(a.label) - rank(b.label)).slice(0, 5)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [savedItems, normalizedQuery],
  )
  const actionResults = useMemo(
    () => (!words.length ? [] : actions.filter(a => matches(`${a.label} ${a.keywords ?? ''}`)).sort((a, b) => rank(a.label) - rank(b.label)).slice(0, 5)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actions, normalizedQuery],
  )
  // Up and down move through the results, Enter opens one (as links do).
  function onSearchKey(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const links = [...(searchPanelRef.current?.querySelectorAll<HTMLAnchorElement>('[data-search-result]') ?? [])]
    if (!links.length) return
    event.preventDefault()
    const at = links.indexOf(document.activeElement as HTMLAnchorElement)
    const next = event.key === 'ArrowDown' ? (at + 1) % links.length : at <= 0 ? links.length - 1 : at - 1
    links[next].focus()
  }

  const storeName = storeBrand?.name || 'Control Center'
  const storeInitials = storeName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'S'
  // The sidebar collapses to an icon rail. The choice is remembered in this browser.
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => { try { setCollapsed(window.localStorage.getItem('admin.sidebar') === 'collapsed') } catch {} }, [])
  function toggleCollapsed() {
    setCollapsed(value => { const next = !value; try { window.localStorage.setItem('admin.sidebar', next ? 'collapsed' : 'open') } catch {} return next })
  }
  const initials = (name || email || 'A').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const allowedHrefs = new Set(allItems.map(item => item.href))
  const tabs = TAB_HREFS.filter(tab => allowedHrefs.has(tab.href))
  const badge = ordersToFulfill > 99 ? '99+' : ordersToFulfill > 0 ? String(ordersToFulfill) : ''
  const chatBadge = teamChatUnread > 99 ? '99+' : teamChatUnread > 0 ? String(teamChatUnread) : ''
  const badges = { '/admin/orders': badge, '/admin/team-chat': chatBadge }
  // Logo for the dark sidebar/drawer (the store's "dark background" logo), and for light surfaces.
  const darkLogo = storeBrand?.logoDarkUrl
    ? <img className={styles.logoImg} src={storeBrand.logoDarkUrl} alt={storeName} />
    : <span className={styles.brandTextDark}>{storeName}</span>
  const lightLogo = storeBrand?.logoUrl
    ? <img className={styles.logoImg} src={storeBrand.logoUrl} alt={storeName} />
    : <span className={styles.brandText}>{storeName}</span>
  // The menu drawer follows the admin theme like the top bar does: the light logo on light surfaces,
  // the dark-background logo only in dark mode.
  const brand = <span className={styles.brand}><span className={styles.drawerLogoLight}>{lightLogo}</span><span className={styles.drawerLogoDark}>{darkLogo}</span></span>

  const accountMenu = (
    <div className={styles.account} ref={accountRef}>
      <button type="button" className={styles.accountBtn} onClick={() => setAccountOpen(value => !value)} aria-expanded={accountOpen} aria-haspopup="menu" aria-label="Account menu">
        {/* The initials are drawn by CSS (data-initials), so "Account menu" is the button's only name, as the
            storefront does with its avatar (components/store-nav-fixed.tsx). */}
        <span className={styles.avatar} aria-hidden="true" data-initials={avatarUrl ? undefined : initials}>{avatarUrl ? <img className={styles.avatarImg} src={avatarUrl} alt="" /> : null}</span>
      </button>
      {accountOpen && (
        <div className={styles.accountPanel} role="menu">
          <div className={styles.accountHead}>
            <strong>{name || 'Administrator'}</strong>
            <span>{email}</span>
            {role && <span className={styles.rolePill}>{role}</span>}
          </div>
          <div className={styles.accountThemeRow}><AdminThemeToggle /></div>
          <Link href="/admin/profile" className={styles.accountItem} role="menuitem"><UserRound size={15} aria-hidden="true" /> My profile</Link>
          <Link href="/admin/appearance" className={styles.accountItem} role="menuitem"><Palette size={15} aria-hidden="true" /> Appearance</Link>
          <Link href="/?view=store" className={styles.accountItem} role="menuitem"><Store size={15} aria-hidden="true" /> View storefront</Link>
          <form action="/api/auth/logout" method="post">
            <button className={styles.accountItem} type="submit" role="menuitem"><LogOut size={15} aria-hidden="true" /> Sign out</button>
          </form>
        </div>
      )}
    </div>
  )

  return (
    <>
      <div className={styles.shell}>
        <div className={styles.body}>
          <aside className={`${styles.sidebar}${collapsed ? ` ${styles.sidebarCollapsed}` : ''}`} aria-label="Admin navigation">
            {/* The store's logo at the top of the rail; its square icon when the rail is collapsed. */}
            <Link href="/admin" className={`${styles.topbarLogo} ${styles.railLogo}${collapsed ? ` ${styles.topbarLogoRail}` : ''}`} aria-label={`${storeName} admin home`}><span className="adminLogoLight">{lightLogo}</span><span className="adminLogoDark">{darkLogo}</span><span className={styles.brandMark} aria-hidden="true">{storeBrand?.iconUrl ? <img src={storeBrand.iconUrl} alt="" /> : storeInitials}</span></Link>
            <button type="button" className={styles.collapseBtn} onClick={toggleCollapsed} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}><ChevronLeft size={14} aria-hidden="true" /></button>
            <button type="button" className={styles.railSearch} onClick={() => setSearchOpen(true)} aria-label={`Search or jump to a page (${shortcut})`}>
              <Search size={15} aria-hidden="true" />
              <span className={styles.railSearchText}>Search or jump to…</span>
              <kbd>{shortcut}</kbd>
            </button>
            <nav className={styles.sidebarNav} aria-label="Admin areas">
              {pinnedItems.length > 0 && <div className={`${styles.sidebarGroup} ${styles.pinnedGroup}`} aria-label="Pinned pages">
                <div className={styles.sidebarGroupLabel}>Pinned</div>
                {pinnedItems.map(item => <NavLink key={`pin-${item.href}`} item={item} active={here.item?.href === item.href} badge={badges[item.href as keyof typeof badges]} pinned onTogglePin={togglePin} />)}
              </div>}
              {areas.map(area => {
                const Icon = iconMap[area.icon] ?? Boxes
                const on = currentArea?.id === area.id
                const areaBadge = areaItems(area).map(i => badges[i.href as keyof typeof badges]).find(Boolean)
                return <div key={area.id} className={`${styles.areaBlock}${on ? ` ${styles.areaBlockOn}` : ''}`}>
                  <Link href={areaHref(area)} className={`${styles.areaRow}${on ? ` ${styles.areaRowOn}` : ''}`} aria-current={on ? 'true' : undefined} title={collapsed ? area.label : undefined}>
                    <Icon size={16} aria-hidden="true" /><span className={styles.areaRowLabel}>{area.label}</span>{areaBadge && !on && <span className={styles.areaBadge} aria-label={`${areaBadge} waiting`}>{areaBadge}</span>}
                  </Link>
                  {on && !collapsed && <div className={styles.areaSections}>
                    <AreaNav area={area} pathname={pathname} current={here.item} badges={badges} pinned={pinned} onTogglePin={togglePin} recentItems={recentItems.filter(i => i.href !== here.item?.href).slice(0, 5)} savedItems={savedItems} showTitle={false} />
                  </div>}
                </div>
              })}
            </nav>
            <div className={styles.userCard}>
              <span className={styles.userAvatar}>{avatarUrl ? <img className={styles.avatarImg} src={avatarUrl} alt="" /> : initials}</span>
              <span className={styles.userText}><strong>{name || 'Administrator'}</strong><small>{role || email}</small></span>
              <form action="/api/auth/logout" method="post">
                <button className={styles.userSignOut} type="submit" aria-label="Sign out" title="Sign out"><LogOut size={15} aria-hidden="true" /></button>
              </form>
            </div>
          </aside>

          <div className={styles.column}>
            <header className={`${styles.topbar} adminTopbar`}>
              {/* Phones have no rail: the logo sits in the top bar there. */}
              <Link href="/admin" className={`${styles.topbarLogo} ${styles.phoneLogo}`} aria-label={`${storeName} admin home`}><span className="adminLogoLight">{lightLogo}</span><span className="adminLogoDark">{darkLogo}</span></Link>
              {/* Where this page is: its area, then the page itself. */}
              <nav className={styles.crumbs} aria-label="Breadcrumb">
                <ol>
                  {currentArea && <li><Link href={areaHref(currentArea)}>{currentArea.label}</Link></li>}
                  {here.item && here.item.label !== currentArea?.label && <li aria-current="page">{here.item.label}</li>}
                </ol>
              </nav>
              <button type="button" className={styles.topbarSearch} onClick={() => setSearchOpen(true)}>
                <Search size={15} aria-hidden="true" />
                <span className={styles.topbarSearchText}>Search admin…</span>
                <kbd>{shortcut}</kbd>
              </button>
              <div className={styles.topbarRight}>
                {/* Notifications: what is waiting, and this device's push alerts (components/admin-notifications.tsx). */}
                <AdminNotifications vapidPublicKey={vapidPublicKey} />
                {accountMenu}
              </div>
            </header>
            {banner}
            <main className={`adminMain ${styles.mainCol}`}><div key={pathname} className={styles.pageEnter}>{children}</div></main>
            {/* Wide tables become cards on phones (components/admin-table-cards.tsx). */}
            <AdminTableCards />
          </div>
        </div>
      </div>

      <nav className={styles.tabbar} aria-label="Quick navigation">
        {tabs.map(tab => {
          const Icon = iconMap[tab.icon] ?? Boxes
          const active = isActivePath(pathname, tab.href)
          return (
            <Link key={tab.href} href={tab.href} className={`${styles.tab}${active ? ` ${styles.tabActive}` : ''}`} aria-current={active ? 'page' : undefined}>
              <span className={styles.tabIcon}><Icon size={19} aria-hidden="true" />{tab.href === '/admin/orders' && badge && <span className={styles.tabBadge}>{badge}</span>}</span>
              {tab.label}
            </Link>
          )
        })}
        <button type="button" className={styles.tab} onClick={() => { setDrawerAreaId(null); setMobileOpen(true) }} aria-label="More admin sections">
          <span className={styles.tabIcon}><MoreHorizontal size={19} aria-hidden="true" /></span>
          More
        </button>
      </nav>

      {mounted && searchOpen && createPortal(
        <div className={styles.searchOverlay} role="dialog" aria-modal="true" aria-label="Search admin">
          <button type="button" className={styles.searchBackdrop} aria-label="Close search" onClick={() => setSearchOpen(false)} />
          <div className={styles.searchPanel} ref={searchPanelRef}>
            <div className={styles.searchInputWrap}>
              <Search size={16} aria-hidden="true" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={onSearchKey}
                placeholder="Search pages and actions…"
                aria-label="Search admin pages and actions"
              />
              <kbd>Esc</kbd>
            </div>
            {(() => {
              const row = (key: string, href: string, icon: string, label: string, note: string) => {
                const Icon = iconMap[icon] ?? Boxes
                return <Link key={key} href={href} data-search-result className={styles.searchResult} onClick={() => setSearchOpen(false)} onKeyDown={onSearchKey}><Icon size={15} aria-hidden="true" /><span>{label}</span><small>{note}</small></Link>
              }
              if (!normalizedQuery) {
                const quick = actions.slice(0, 5)
                const quickViews = savedItems.slice(0, 5)
                if (!pinnedItems.length && !recentItems.length && !quick.length && !quickViews.length) return null
                return <div className={styles.searchResults}>
                  {pinnedItems.length > 0 && <><div className={styles.searchHeading}>Pinned</div>{pinnedItems.map(i => row(`p-${i.href}`, i.href, i.icon, i.label, i.group))}</>}
                  {quickViews.length > 0 && <><div className={styles.searchHeading}>Saved views</div>{quickViews.map(v => row(`v-${v.href}`, v.href, v.icon, v.label, v.group))}</>}
                  {recentItems.length > 0 && <><div className={styles.searchHeading}>Recent</div>{recentItems.map(i => row(`r-${i.href}`, i.href, i.icon, i.label, i.group))}</>}
                  {quick.length > 0 && <><div className={styles.searchHeading}>Quick actions</div>{quick.map(a => row(`a-${a.href}`, a.href, a.icon, a.label, 'Action'))}</>}
                </div>
              }
              if (!results.length && !actionResults.length && !viewResults.length) return <div className={styles.searchEmpty}>Nothing matches &ldquo;{query}&rdquo;.</div>
              return <div className={styles.searchResults}>
                {actionResults.length > 0 && <><div className={styles.searchHeading}>Actions</div>{actionResults.map(a => row(`a-${a.href}`, a.href, a.icon, a.label, 'Action'))}</>}
                {viewResults.length > 0 && <><div className={styles.searchHeading}>Saved views</div>{viewResults.map(v => row(`v-${v.href}`, v.href, v.icon, v.label, v.group))}</>}
                {results.length > 0 && <><div className={styles.searchHeading}>Pages</div>{results.map(i => row(i.href, i.href, i.icon, i.label, i.group))}</>}
              </div>
            })()}
          </div>
        </div>,
        document.body,
      )}

      {mounted && mobileOpen && createPortal(
        <div className={styles.mobileOverlay} role="dialog" aria-modal="true" aria-label="Admin navigation">
          <button type="button" className={styles.mobileBackdrop} aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
          <div className={styles.mobilePanel} ref={mobilePanelRef}>
            <div className={styles.mobileHead}>
              {brand}
              <button type="button" className={styles.mobileClose} aria-label="Close admin navigation" onClick={() => setMobileOpen(false)}><X size={18} aria-hidden="true" /></button>
            </div>
            <button type="button" className={styles.mobileSearchBtn} onClick={() => { setMobileOpen(false); setSearchOpen(true) }}>
              <Search size={15} aria-hidden="true" /> Search admin…
            </button>
            <nav className={styles.mobileNav} aria-label="Admin sections">
              <div className={styles.drawerAreas} role="group" aria-label="Areas">
                {areas.map(area => {
                  const Icon = iconMap[area.icon] ?? Boxes
                  const on = drawerArea?.id === area.id
                  return <button key={area.id} type="button" className={`${styles.drawerArea}${on ? ` ${styles.drawerAreaOn}` : ''}`} aria-pressed={on} onClick={() => setDrawerAreaId(area.id)}><Icon size={16} aria-hidden="true" /><span>{area.label}</span></button>
                })}
              </div>
              {drawerArea && <AreaNav area={drawerArea} pathname={pathname} current={here.item} onNavigate={() => setMobileOpen(false)} badges={badges} pinnedItems={pinnedItems} pinned={pinned} onTogglePin={togglePin} recentItems={recentItems.filter(i => i.href !== here.item?.href).slice(0, 5)} savedItems={savedItems} />}
            </nav>
            <div className={styles.mobileFoot}>
              {role && <span className={styles.rolePill}>{role}</span>}
              <div className={styles.accountThemeRow}><AdminThemeToggle /></div>
              <Link href="/admin/appearance" className={styles.accountItem} onClick={() => setMobileOpen(false)}><Palette size={15} aria-hidden="true" /> Appearance</Link>
              <Link href="/?view=store" className={styles.accountItem} onClick={() => setMobileOpen(false)}><Store size={15} aria-hidden="true" /> View storefront</Link>
              <form action="/api/auth/logout" method="post">
                <button className={styles.accountItem} type="submit"><LogOut size={15} aria-hidden="true" /> Sign out</button>
              </form>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

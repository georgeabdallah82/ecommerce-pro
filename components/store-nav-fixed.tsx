'use client'

import { ArrowRight, Clock, Gift, Heart, Megaphone, Menu, Minus, Plus, Search, ShoppingBag, Sparkles, Tag, Trash2, Truck, UserRound, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStorePathname } from '@/components/use-store-pathname'
import { keyOf, useCart } from './cart-provider'
import { CategoryTabs, DeliveryBar, MarketMenu } from './market-chrome'
import { LanguageSwitch, useI18n } from './lang-provider'
import CartSuggestions from './cart-suggestions'
import { useShopper } from './use-shopper'
import SearchSuggestions from './search-suggestions'
import { firstDeliveryArea, freeDeliveryProgress, useCouponEstimate, useFreeDeliveryFrom, useShopperArea } from './free-delivery'
import { useQuantityDealSaving } from './selling-client'
import CartAddedBar from './cart-added-bar'
import { money as formatMoney } from '@/lib/config'
import { fontCssStack } from '@/lib/font-options'
import { loadStoreSettings } from '@/lib/store-settings-client'
import { siteHeaderSections } from '@/lib/site-header'
import { useFreeDeliveryAmount } from './shipping-note'
import { syncFreeDeliveryAmount } from '@/lib/topbar-amount'
import { useDialogFocus } from '@/components/use-dialog-focus'

type NavItem = { id: string; label: string; url?: string | null; parentId?: string | null; group?: string | null; imageUrl?: string | null }

const ANNOUNCEMENT_ICONS: Record<string, typeof Sparkles> = { spark: Sparkles, truck: Truck, tag: Tag, gift: Gift, clock: Clock, megaphone: Megaphone }

// Reads settings from the section first (what the theme editor's Content
// panel actually edits), falling back to the theme-level announcement
// defaults, then a hardcoded default -- mirrors the fallback chain already
// used for text/link below. Extracted as its own component (not inline JSX)
// because it needs its own rotation-timer state, and it's rendered from two
// different places (header-disabled early return, and above/below the
// header in the normal return).
function AnnouncementBar({ theme, announcementSection, closed, onDismiss, freeDeliveryLabel = '' }: { theme: any; announcementSection: any; closed: boolean; onDismiss: () => void; freeDeliveryLabel?: string }) {
  const { t } = useI18n()
  const s = announcementSection?.settings || {}
  const g = theme.announcement || {}
  const height = Number(s.height ?? g.height ?? 40)
  const speed = Math.max(1, Number(s.speed ?? g.speed ?? 6))
  const autoplay = s.autoplay ?? g.autoplay ?? true
  const dismissible = s.dismissible ?? g.dismissible ?? true
  const showIcon = s.showIcon ?? g.showIcon ?? false
  const iconKey = s.icon ?? g.icon ?? 'spark'
  const uppercase = s.uppercase ?? g.uppercase ?? false
  const blocks = Array.isArray(announcementSection?.blocks) ? announcementSection.blocks : []
  const messages = blocks.length
    ? blocks.map((b: any) => ({ text: b.settings?.text || '', link: b.settings?.link || '' }))
    : [{ text: s.text || g.text || t('Free shipping on orders over $50'), link: s.link || g.link || '' }]
  // The amount checkout applies for this shopper's area, so the bar and the cart agree (components/free-delivery.ts).
  // Until the browser has it (and if fetching it fails), the amount the server worked out for the default area
  // (lib/free-delivery-server.ts), never the theme's own text.
  const free = useFreeDeliveryAmount(firstDeliveryArea(theme)) || freeDeliveryLabel
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (!autoplay || messages.length < 2) return
    const id = setInterval(() => setIndex(i => (i + 1) % messages.length), speed * 1000)
    return () => clearInterval(id)
  }, [autoplay, speed, messages.length])
  if (closed) return null
  const current = messages[index % messages.length] || messages[0]
  const Icon = ANNOUNCEMENT_ICONS[iconKey] || Sparkles
  return (
    <div className="focalAnnouncementGlobal" role="region" aria-label={t('Announcement')}>
      <div className="focalAnnouncementGlobalInner" style={{ '--focal-announcement-height': `${height}px`, textTransform: uppercase ? 'uppercase' : 'none' } as React.CSSProperties}>
        {showIcon && <span className="focalAnnouncementIcon"><Icon size={13}/></span>}
        <span>{syncFreeDeliveryAmount(current.text, free)}</span>
        {current.link && <Link href={current.link}>{t('Learn more')}</Link>}
        {dismissible && <button className="focalAnnouncementDismiss" aria-label={t('Dismiss')} onClick={onDismiss}><X size={13}/></button>}
      </div>
    </div>
  )
}

const css = `
.navAvatar{width:24px;height:24px;border-radius:50%;display:inline-grid;place-items:center;flex:none;background:var(--store-primary,#171717);color:#fff;font-size:12px;font-weight:800;line-height:1}
.navAvatar::before{content:attr(data-initial)}
.focalNav{z-index:50;border-bottom:1px solid var(--focal-line);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);transition:background-color .3s ease}
.focalNavInner{height:76px;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:28px}
.focalLogo{font-size:22px;font-weight:900;letter-spacing:-.045em;display:flex;align-items:center;background:transparent!important;border:0!important;box-shadow:none!important;padding:0!important}
.focalLogo img{display:block;height:auto;max-height:52px;object-fit:contain;background:transparent!important;border:0!important;box-shadow:none!important}
.focalNavActions{display:flex;gap:8px;align-items:center}

.focalNavIcon{width:42px;height:42px;border:1px solid var(--focal-line);background:var(--focal-surface);color:var(--focal-ink);border-radius:12px;display:grid;place-items:center;position:relative;cursor:pointer;transition:transform .15s ease,background-color .15s ease,border-color .15s ease}
.focalNavIcon:hover{transform:translateY(-1px);background:#fff;border-color:rgba(0,0,0,.15)}
.focalNavIcon:active{transform:scale(.95)}
.focalCartCount{position:absolute;top:-4px;right:-4px;min-width:19px;height:19px;border-radius:999px;background:var(--focal-primary);color:#fff;font-size:10px;font-weight:900;display:grid;place-items:center;padding:0 5px;box-shadow:0 2px 6px rgba(0,0,0,.2);animation:focalBadgeBounce .3s cubic-bezier(.16,1,.3,1)}
.focalCartCount::before{content:attr(data-count)}
@keyframes focalBadgeBounce{0%{transform:scale(.6)}70%{transform:scale(1.15)}100%{transform:scale(1)}}
.focalNavMobile{display:none;width:42px;height:42px;border:1px solid var(--focal-line);background:#fff;border-radius:12px;place-items:center;cursor:pointer}
.focalAnnouncementGlobal{background:var(--store-announcement-bg,var(--focal-primary));color:var(--store-announcement-text,#fff)}.focalAnnouncementGlobalInner{display:flex;align-items:center;justify-content:center;gap:10px;padding:0 16px;font-size:12px;font-weight:850;transition:opacity .25s ease}.focalAnnouncementGlobalInner a{text-decoration:underline;text-underline-offset:3px;color:inherit}.focalAnnouncementDismiss{border:0;background:transparent;color:inherit;opacity:.8;cursor:pointer;flex:none}.focalAnnouncementIcon{display:inline-flex;flex:none;opacity:.9}

/* ANIMATED CART DRAWER */
.focalCartOverlay{position:fixed;inset:0;z-index:100;background:rgba(18,16,14,.42);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;justify-content:flex-end;animation:focalFadeIn .22s ease-out forwards}
.focalCartDrawer{width:min(450px,100%);height:100%;background:#fff;display:flex;flex-direction:column;box-shadow:-18px 0 60px rgba(0,0,0,.2);animation:focalSlideIn .32s cubic-bezier(.16,1,.3,1) forwards;position:relative}
@keyframes focalSlideIn{from{transform:translateX(100%)}to{transform:translateX(0)}}
@keyframes focalFadeIn{from{opacity:0}to{opacity:1}}

.focalCartHead{display:flex;align-items:center;justify-content:space-between;padding:20px 22px;border-bottom:1px solid var(--focal-line);background:#fff}
.focalCartHeadTitle{display:flex;align-items:center;gap:10px}
.focalCartHeadTitle strong{font-size:17px;font-weight:850;color:var(--focal-ink)}
.focalCartHeadBadge{font-size:11px;font-weight:700;color:var(--focal-primary);background:var(--focal-soft);padding:3px 9px;border-radius:999px}

/* FREE SHIPPING PROGRESS METER */
.focalShippingMeter{padding:14px 22px;background:#fafaf8;border-bottom:1px solid var(--focal-line);transition:background-color .3s ease}
.focalShippingMeter.isUnlocked{background:#f0fdf4}
.focalShippingText{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:750;color:var(--focal-ink);margin-bottom:9px}
.focalShippingText.isUnlocked{color:#15803d}
.focalShippingTrack{width:100%;height:7px;background:#e5e5df;border-radius:999px;overflow:hidden;position:relative}
.focalShippingBar{height:100%;border-radius:999px;background:var(--focal-primary);transition:width .45s cubic-bezier(.16,1,.3,1)}
.focalShippingBar.isUnlocked{background:#16a34a}

.focalCartItems{flex:1;overflow-y:auto;padding:16px 22px}
.focalCartItem{display:grid;grid-template-columns:82px 1fr auto;gap:14px;padding:14px 0;border-bottom:1px solid var(--focal-line);align-items:start;transition:background-color .15s ease}
.focalCartItem img{width:82px;height:96px;object-fit:cover;border-radius:11px;background:#f4efe9}
.focalCartInfo{display:grid;gap:6px}
.focalCartInfo strong{font-size:13.5px;font-weight:800;color:var(--focal-ink);line-height:1.3}
.focalCartInfo small{font-size:13px;font-weight:750;color:var(--focal-muted)}
.focalCartQty{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--focal-line);border-radius:8px;padding:2px 4px;background:#fff;width:fit-content}
.focalCartQty button{width:36px;height:36px;border:0;background:transparent;border-radius:6px;display:grid;place-items:center;cursor:pointer;color:var(--focal-ink);transition:background-color .12s ease}
.focalCartQty button:hover{background:var(--focal-soft)}
.focalCartQty button:active{transform:scale(.9)}
.focalCartQty span{min-width:20px;text-align:center;font-size:12px;font-weight:800}
.focalCartDeleteBtn{border:0;background:transparent;color:var(--focal-muted);cursor:pointer;padding:10px;min-width:40px;min-height:40px;border-radius:8px;display:grid;place-items:center;transition:all .15s ease}
.focalCartDeleteBtn:hover{color:#dc2626;background:#fee2e2}

.focalCartFoot{border-top:1px solid var(--focal-line);padding:20px 22px;background:#fff;box-shadow:0 -10px 25px rgba(0,0,0,.03)}
.focalCartTotal{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px}
.focalCartTotal span:first-child{font-size:14px;font-weight:700;color:var(--focal-muted)}
.focalCartTotal strong{font-size:20px;font-weight:900;color:var(--focal-ink)}
.focalCartTaxNote{font-size:11.5px;color:var(--focal-muted);margin-bottom:14px}
.focalCartActions{display:grid;gap:8px}
.focalCartEmpty{padding:60px 24px;text-align:center;color:var(--focal-muted);display:grid;gap:12px;place-items:center}
.focalCartEmptyIcon{width:64px;height:64px;border-radius:999px;background:var(--focal-soft);color:var(--focal-primary);display:grid;place-items:center;margin-bottom:6px}

/* LIVE SEARCH OVERLAY */
.focalSearchOverlay{position:fixed;inset:0;z-index:100;background:rgba(18,16,14,.42);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:grid;place-items:start center;padding:32px 16px;animation:focalFadeIn .22s ease-out forwards}
.focalSearchCard{width:min(680px,100%);background:#fff;border-radius:20px;box-shadow:0 30px 90px rgba(0,0,0,.22);overflow:hidden;animation:focalPopIn .25s cubic-bezier(.16,1,.3,1) forwards}
@keyframes focalPopIn{from{opacity:0;transform:scale(.96) translateY(-10px)}to{opacity:1;transform:scale(1) translateY(0)}}
.focalSearchHeader{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid var(--focal-line)}
.focalSearchHeader input{flex:1;height:44px;border:0;outline:none;font-size:16px;font-weight:700;background:transparent;color:var(--focal-ink)}
.focalSearchChips{display:flex;flex-wrap:wrap;gap:8px;padding:12px 20px;background:#fafaf8;border-bottom:1px solid var(--focal-line)}
.focalSearchChip{border:1px solid var(--focal-line);background:#fff;padding:5px 12px;border-radius:999px;font-size:11.5px;font-weight:750;color:var(--focal-ink);cursor:pointer;transition:all .15s ease}
.focalSearchChip:hover{border-color:var(--focal-primary);color:var(--focal-primary);background:var(--focal-soft)}
.focalSearchResults{max-height:420px;overflow-y:auto;padding:12px 20px}
.focalSearchItem{display:grid;grid-template-columns:52px 1fr auto;gap:14px;align-items:center;padding:10px 8px;border-radius:12px;text-decoration:none;color:inherit;transition:background-color .15s ease}
.focalSearchItem:hover,.focalSearchItem.isActive{background:var(--focal-soft)}.focalSearchItem.isActive{outline:2px solid var(--focal-primary,#111);outline-offset:-2px}
.focalSearchItem img{width:52px;height:52px;border-radius:8px;object-fit:cover;background:#f4efe9}
.focalSearchItemInfo{display:grid;gap:2px}
.focalSearchItemInfo strong{font-size:13.5px;font-weight:800;color:var(--focal-ink)}
.focalSearchItemInfo small{font-size:11px;color:var(--focal-muted);font-weight:700}
.focalSearchItemPrice{font-size:13px;font-weight:850;color:var(--focal-primary)}


/* ALIEXPRESS-STYLE INLINE SEARCH BAR (desktop) */
.aliNavSearchWrap{flex:1;max-width:760px;margin:0 24px;position:relative}
.aliNavSearchBar{display:flex;align-items:stretch;height:42px;border:2px solid var(--focal-primary);border-radius:999px;overflow:hidden;background:#fff}
.aliNavSearchBar input{flex:1;min-width:0;border:0;outline:0;padding:0 16px;font-size:13.5px;font-weight:600;background:transparent;color:var(--focal-ink)}
.aliNavSearchSubmit{border:0;background:var(--focal-primary);color:#fff;padding:0 22px;display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;cursor:pointer;flex:none}
.aliNavSearchDropdown{position:absolute;top:calc(100% + 10px);left:0;right:0;background:#fff;border:1px solid var(--focal-line);border-radius:16px;box-shadow:0 20px 50px rgba(25,21,18,.14);max-height:420px;overflow-y:auto;padding:10px;z-index:70;animation:focalMenuPop .18s cubic-bezier(.16,1,.3,1)}
.aliNavSearchIconMobile{display:none}
@media(max-width:900px){.aliNavSearchWrap{display:none}.aliNavSearchIconMobile{display:grid}}


@media(max-width:900px){.focalNavInner{grid-template-columns:auto 1fr auto;gap:12px}.focalNavMobile{display:grid}.focalLogo{justify-content:center}.focalNavActions .focalNavIcon:nth-child(2){display:none}}
@media(max-width:600px){.focalNavInner{height:66px}.focalNavIcon{width:38px;height:38px}.focalLogo{font-size:18px}.focalAnnouncementGlobalInner{font-size:11px;min-height:38px}}
`

export default function StoreNavFixed({ theme, navigation, freeDeliveryLabel = '' }: { theme: any; navigation: NavItem[]; freeDeliveryLabel?: string }) {
  const pathname = useStorePathname() || '/'
  const { t, count: plural } = useI18n()
  // One header and announcement bar for the whole site (lib/site-header.ts): storefront pages
  // send theme.siteHeader; the theme editor preview sends the Home list it is editing.
  const siteSections: any[] = theme.siteHeader ?? siteHeaderSections(theme.editorTemplates)
  const headerSection = siteSections.find((section: any) => section.type === 'header')
  const announcementSection = siteSections.find((section: any) => section.type === 'announcement')
  const headerSettings = { ...(theme.header || {}), ...(headerSection?.settings || {}) }
  const headerEnabled = theme.header?.enabled !== false && headerSection?.enabled !== false
  // The market header is white by default, so the logo shows in its own colours. With the
  // brand-colour header ('brand'), the logo is shown in solid white by default (a coloured logo,
  // even a "dark background" one, can have parts in the same red); switched off, the
  // dark-background logo is used as it is, or else the normal one.
  const lightHeader = headerSettings.style !== 'brand'
  const logoWhite = !lightHeader && theme.logoUrl && headerSettings.whiteLogo !== false
  const logoSrc = !lightHeader && !logoWhite && theme.logoUrlDark ? theme.logoUrlDark : theme.logoUrl
  const announcementEnabled = theme.announcement?.enabled !== false && announcementSection?.enabled !== false && announcementSection?.settings?.enabled !== false
  
  const { items, updateQty, removeItem, subtotal, count, isOpen: isCartOpen, openCart, closeCart, ready: cartReady } = useCart()
  // Keyboard: focus into the cart, Tab stays there, back to the cart button on close (components/use-dialog-focus.ts).
  const cartPanelRef = useRef<HTMLElement>(null)
  useDialogFocus(isCartOpen, cartPanelRef)
  // The cart count pops when something is added (app/storefront-motion.css); not when the saved
  // cart loads, and not when something is removed. The new key restarts the animation.
  const shownCount = useRef<number | null>(null)
  const [bump, setBump] = useState(0)
  useEffect(() => {
    if (!cartReady) return
    if (shownCount.current !== null && count > shownCount.current) setBump(b => b + 1)
    shownCount.current = count
  }, [count, cartReady])
  const shopper = useShopper()
  const [menu, setMenu] = useState(false)
  const closeMenu = useCallback(() => setMenu(false), [])
  const [search, setSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<any[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [announcementClosed, setAnnouncementClosed] = useState(false)
  const [desktopSearchOpen, setDesktopSearchOpen] = useState(false)
  // The highlighted suggestion while the shopper moves through them with ↑ / ↓ (the search box keeps focus, as in a
  // combobox); -1: none, so Enter searches as before.
  const [activeResult, setActiveResult] = useState(-1)
  const router = useRouter()
  const desktopSearchBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Free delivery as checkout charges it for this shopper's area (components/free-delivery.ts): a delivery zone's own
  // "free above" wins over the store-wide amount, so the drawer used to say "free delivery unlocked" for carts
  // checkout still charged delivery on.
  const shopperArea = useShopperArea(firstDeliveryArea(theme))
  const freeShippingThreshold = useFreeDeliveryFrom(shopperArea, isCartOpen)
  const [cashOnDelivery, setCashOnDelivery] = useState(false)
  useEffect(() => {
    let active = true
    loadStoreSettings()
      .then(data => {
        if (!active) return
        setCashOnDelivery(!!data?.settings?.payment?.cod)
      })
      .catch(() => {})
    return () => { active = false }
  }, [])
  // Checkout compares the free-delivery amount with the subtotal after discounts: the quantity-deal saving counts, or,
  // with a saved code, what checkout's quote says the code does (asked only while the drawer is open).
  const dealSaving = useQuantityDealSaving(items)
  const delivery = freeDeliveryProgress(freeShippingThreshold, subtotal, dealSaving, useCouponEstimate(items, shopperArea, isCartOpen))
  const remainingForFreeShipping = delivery.remaining
  const shippingProgress = delivery.progress
  const freeShippingUnlocked = delivery.known && delivery.remaining === 0

  const announcementDismissible = announcementSection?.settings?.dismissible ?? theme.announcement?.dismissible ?? true
  useEffect(() => {
    if (!announcementDismissible) return
    try { setAnnouncementClosed(sessionStorage.getItem('focal-announcement-dismissed') === '1') } catch {}
  }, [announcementDismissible])

  // Escape key listener for modals/drawers
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeCart()
        setSearch(false)
        setMenu(false)
        setDesktopSearchOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closeCart])

  const openDesktopSearch = () => {
    if (desktopSearchBlurTimer.current) clearTimeout(desktopSearchBlurTimer.current)
    setDesktopSearchOpen(true)
  }
  const closeDesktopSearchDeferred = () => {
    desktopSearchBlurTimer.current = setTimeout(() => setDesktopSearchOpen(false), 150)
  }

  // Live predictive search debounce
  useEffect(() => {
    if ((!search && !desktopSearchOpen) || !searchQuery.trim()) {
      setSearchResults([])
      setSearchLoading(false)
      return
    }
    const timer = setTimeout(async () => {
      setSearchLoading(true)
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(searchQuery.trim())}`)
        if (res.ok) {
          const data = await res.json()
          setSearchResults(Array.isArray(data) ? data.slice(0, 6) : [])
          setActiveResult(-1)
        }
      } catch {
        setSearchResults([])
      } finally {
        setSearchLoading(false)
      }
    }, 200)
    return () => clearTimeout(timer)
  }, [search, desktopSearchOpen, searchQuery])

  const money = (v: number) => formatMoney(v, theme.currency || 'USD')
  const announcementPosition = announcementSection?.settings?.position ?? theme.announcement?.position ?? 'above'
  const dismissAnnouncement = () => { setAnnouncementClosed(true); try { sessionStorage.setItem('focal-announcement-dismissed', '1') } catch {} }

  if (!headerEnabled) return announcementEnabled ? <><style dangerouslySetInnerHTML={{ __html: css }} /><AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement} freeDeliveryLabel={freeDeliveryLabel}/></> : null

  return <>
    <style dangerouslySetInnerHTML={{ __html: css }} />
    {announcementEnabled && announcementPosition !== 'below' && <AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement} freeDeliveryLabel={freeDeliveryLabel}/>}

    <header className={`focalNav mkHeader${lightHeader ? ' mkHeaderLight' : ''}${pathname === '/checkout' ? ' mkHeaderCheckout' : ''}${pathname.startsWith('/product/') ? ' mkHeaderProduct' : ''}`} style={{ position: headerSettings.sticky === false ? 'relative' : 'sticky', top: 0, ...(theme.header?.background ? { '--mk-header-bg': theme.header.background } : {}) } as React.CSSProperties}>
      <div className="focalNavInner focalContainer">
        <button className="focalNavMobile" aria-label={t('Menu')} aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={19}/></button>
        <Link href="/" className="focalLogo" style={{ fontFamily: fontCssStack(theme.typography.heading) }}>{logoSrc ? <img src={logoSrc} alt={theme.brandName} className={logoWhite ? 'mkLogoWhite' : undefined} style={{ maxWidth: headerSettings.logoWidth || 160 }} /> : <span>{theme.brandName}</span>}</Link>
        {headerSettings.showSearch !== false && (
          <form className="aliNavSearchWrap" action="/shop" method="GET" role="search" onSubmit={() => setDesktopSearchOpen(false)}>
            <div className="aliNavSearchBar">
              <DeliveryBar theme={theme} variant="search" />
              <input
                name="q"
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setActiveResult(-1) }}
                onFocus={openDesktopSearch}
                onBlur={closeDesktopSearchDeferred}
                // Keyboard: ↓ / ↑ move through the suggestions, Enter opens the highlighted one, Escape closes the list.
                // Before, Tab left the box, the list closed and the suggestions could not be reached without a mouse.
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={desktopSearchOpen && searchResults.length > 0}
                aria-controls="nav-search-results"
                aria-activedescendant={desktopSearchOpen && activeResult >= 0 && searchResults[activeResult] ? `nav-search-result-${activeResult}` : undefined}
                onKeyDown={e => {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    if (!searchResults.length) return
                    e.preventDefault()
                    if (!desktopSearchOpen) setDesktopSearchOpen(true)
                    setActiveResult(i => e.key === 'ArrowDown' ? (i + 1) % searchResults.length : (i <= 0 ? searchResults.length - 1 : i - 1))
                  } else if (e.key === 'Enter' && activeResult >= 0 && searchResults[activeResult]) {
                    e.preventDefault()
                    setDesktopSearchOpen(false)
                    router.push(`/product/${searchResults[activeResult].slug}`)
                  } else if (e.key === 'Escape' && desktopSearchOpen) {
                    e.preventDefault()
                    setDesktopSearchOpen(false)
                    setActiveResult(-1)
                  }
                }}
                placeholder={headerSettings.searchPlaceholder || t('Search products…')}
                aria-label={t('Search store')}
              />
              <button type="submit" className="aliNavSearchSubmit"> {t('Search')}</button>
            </div>
            {desktopSearchOpen && (
              <div className="aliNavSearchDropdown" onMouseDown={e => e.preventDefault()}>
                <span className="srOnly" role="status" aria-live="polite">{!searchLoading && searchQuery.trim() ? (searchResults.length ? t('{count} suggestions, use the up and down arrows', { count: searchResults.length }) : '') : ''}</span>
                {searchLoading && <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 13, color: 'var(--focal-muted)' }}>{t('Searching catalog…')}</div>}
                {!searchLoading && searchQuery.trim() && searchResults.length === 0 && (
                  <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 13, color: 'var(--focal-muted)' }}>{t('No products found for "{query}".', { query: searchQuery })}</div>
                )}
                {!searchLoading && searchResults.length > 0 && <div id="nav-search-results" role="listbox" aria-label={t('Search suggestions')}>{searchResults.map((p, i) => (
                  <Link key={p.id} id={`nav-search-result-${i}`} role="option" aria-selected={i === activeResult} tabIndex={-1} href={`/product/${p.slug}`} className={`focalSearchItem${i === activeResult ? ' isActive' : ''}`} onClick={() => setDesktopSearchOpen(false)} onMouseEnter={() => setActiveResult(i)}>
                    <img src={p.images?.[0]?.url || '/placeholder-product.svg'} alt="" />
                    <div className="focalSearchItemInfo">
                      <strong>{p.name}</strong>
                      <small>{p.vendor || t('In stock')}</small>
                    </div>
                    <div className="focalSearchItemPrice">{money(p.basePrice || 0)}</div>
                  </Link>
                ))}</div>}
                {/* Nothing typed yet: recent searches and categories (empty when there are neither, and then the box hides). */}
                {!searchQuery.trim() && <SearchSuggestions onPick={() => setDesktopSearchOpen(false)}/>}
              </div>
            )}
          </form>
        )}
        <DeliveryBar theme={theme} variant="header" />
        <div className="focalNavActions">
          {headerSettings.showSearch !== false && <button className="focalNavIcon aliNavSearchIconMobile" onClick={() => { setSearch(true); setSearchQuery('') }} aria-label={t('Search')}><Search size={18}/></button>}
          <LanguageSwitch className="mkNavLang" />
          {headerSettings.showAccount !== false && <Link className={`focalNavIcon${shopper ? ' navSignedIn' : ''}`} href="/account" aria-label={shopper ? `${t('Hi, {name}', { name: shopper.firstName })} (${t('My account')})` : t('Account')} title={shopper ? shopper.name : undefined}>{shopper ? <span className="navAvatar" aria-hidden="true" data-initial={shopper.initial} /> : <UserRound size={18}/>}<span className="mkNavLabel">{shopper ? t('Hi, {name}', { name: shopper.firstName }) : t('Account')}</span></Link>}
          {headerSettings.showWishlist && <Link className="focalNavIcon" href="/wishlist" aria-label={t('Wishlist')}><Heart size={18}/><span className="mkNavLabel">{t('Wishlist')}</span></Link>}
          {headerSettings.showCart !== false && <button className="focalNavIcon" onClick={openCart} aria-label={t('Cart with {count}', { count: plural(count, 'item') })}><ShoppingBag size={18}/><span className="mkNavLabel">{t('Cart')}</span><span key={bump} className={bump ? 'focalCartCount isBumped' : 'focalCartCount'} aria-hidden="true" data-count={count > 99 ? '99+' : count} /></button>}
        </div>
      </div>
    </header>
    {pathname !== '/checkout' && headerSettings.showCategoryTabs !== false && <CategoryTabs navigation={navigation} phone={headerSettings.showCategoryTabsPhone === true} />}
    {announcementEnabled && announcementPosition === 'below' && <AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement} freeDeliveryLabel={freeDeliveryLabel}/>}

    {/* PREDICTIVE LIVE SEARCH OVERLAY */}
    {search && <div className="focalSearchOverlay" onClick={() => setSearch(false)}>
      <div className="focalSearchCard" onClick={e => e.stopPropagation()}>
        {/* A real search form: the keyboard's Search / Enter opens the results page (it did nothing before). */}
        <form className="focalSearchHeader" action="/shop" method="GET" role="search" onSubmit={e => {
          // Go to the results first, then close the sheet: closing it on submit removed the form before the browser
          // could follow it, so the keyboard's Search key did nothing.
          e.preventDefault()
          const q = searchQuery.trim()
          router.push(q ? `/shop?q=${encodeURIComponent(q)}` : '/shop')
          setSearch(false)
        }}>
          <Search size={18} color="var(--focal-muted)" aria-hidden="true"/>
          <input
            autoFocus
            name="q"
            type="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={headerSettings.searchPlaceholder || t('Search products…')}
            aria-label={t('Search store')}
          />
          {searchQuery && <button type="button" className="focalCartDeleteBtn" onClick={() => setSearchQuery('')} aria-label={t('Clear')}><X size={15}/></button>}
          <button type="button" className="focalNavIcon" onClick={() => setSearch(false)} aria-label={t('Close search')}><X size={16}/></button>
        </form>
        <div className="focalSearchResults">
          {searchLoading && <div style={{ padding: '24px 0', textAlign: 'center', fontSize: 13, color: 'var(--focal-muted)' }}>{t('Searching catalog…')}</div>}
          {!searchLoading && searchQuery.trim() && searchResults.length === 0 && (
            <div style={{ padding: '24px 0', textAlign: 'center', fontSize: 13, color: 'var(--focal-muted)' }}>{t('No products found for "{query}". Try another term or explore our catalog.', { query: searchQuery })}</div>
          )}
          {!searchLoading && searchResults.map(p => (
            <Link key={p.id} href={`/product/${p.slug}`} className="focalSearchItem" onClick={() => setSearch(false)}>
              <img src={p.images?.[0]?.url || '/placeholder-product.svg'} alt={p.name} />
              <div className="focalSearchItemInfo">
                <strong>{p.name}</strong>
                <small>{p.vendor || t('In stock')}</small>
              </div>
              <div className="focalSearchItemPrice">{money(p.basePrice || 0)}</div>
            </Link>
          ))}
          {!searchQuery.trim() && <SearchSuggestions onPick={() => setSearch(false)}/>}
        </div>
      </div>
    </div>}

    {/* After Add to cart: a small bar with View cart, instead of the drawer taking the screen (components/cart-added-bar.tsx). */}
    {!isCartOpen && <CartAddedBar />}

    {/* ANIMATED SLIDE-OUT CART DRAWER */}
    {isCartOpen && <div className="focalCartOverlay" onClick={closeCart}>
      <aside ref={cartPanelRef} className="focalCartDrawer" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('Your cart')}>
        <div className="focalCartHead">
          <div className="focalCartHeadTitle">
            <strong>{t('Your cart')}</strong>
            <span className="focalCartHeadBadge">{plural(count, 'item')}</span>
          </div>
          <button className="focalNavIcon" onClick={closeCart} aria-label={t('Close cart')}><X size={17}/></button>
        </div>

        {/* FREE SHIPPING PROGRESS BAR -- hidden until the real threshold has loaded, so it
            never flashes a wrong (hardcoded) state before the actual setting is known. */}
        {delivery.known && (
          <div className={`focalShippingMeter ${freeShippingUnlocked ? 'isUnlocked' : ''}`}>
            <div className={`focalShippingText ${freeShippingUnlocked ? 'isUnlocked' : ''}`}>
              {freeShippingUnlocked ? (
                <><Sparkles size={15} color="#16a34a"/> <span>{t('You have')} <strong>{t('free delivery')}</strong></span></>
              ) : (
                <><Truck size={15} color="var(--focal-primary)"/> <span>{t('Add {amount} more for free delivery', { amount: money(remainingForFreeShipping) })}</span></>
              )}
            </div>
            <div className="focalShippingTrack" role="progressbar" aria-valuenow={shippingProgress} aria-valuemin={0} aria-valuemax={100}>
              <div className={`focalShippingBar ${freeShippingUnlocked ? 'isUnlocked' : ''}`} style={{ width: `${shippingProgress}%` }} />
            </div>
          </div>
        )}

        {items.length ? <>
          <div className="focalCartItems">
            {items.map(item => (
              <div className="focalCartItem" key={keyOf(item)}>
                <img src={item.image || '/placeholder-product.svg'} alt={item.name}/>
                <div className="focalCartInfo">
                  <strong>{item.name}</strong>
                  <small>{money(item.price)}</small>
                  {item.bundleId && <small className="cartBundleNote">{t('Bundle price applied at checkout')}</small>}
                  <div className="focalCartQty">
                    <button onClick={() => updateQty(keyOf(item), item.quantity - 1)} aria-label={t('Decrease quantity')}><Minus size={11}/></button>
                    <span>{item.quantity}</span>
                    <button onClick={() => updateQty(keyOf(item), item.quantity + 1)} aria-label={t('Increase quantity')}><Plus size={11}/></button>
                  </div>
                </div>
                <button className="focalCartDeleteBtn" onClick={() => removeItem(keyOf(item))} aria-label={t('Remove {name}', { name: item.name })}><Trash2 size={15}/></button>
              </div>
            ))}
            <CartSuggestions currency={theme.currency || 'USD'} onNavigate={closeCart} />
          </div>

          <div className="focalCartFoot">
            <div className="focalCartTotal">
              <span>{t('Subtotal')}</span>
              <strong>{money(subtotal)}</strong>
            </div>
            {/* Brand wording: we deliver, we don't ship; cash on delivery is a promise worth repeating here. */}
            <div className="focalCartTaxNote">{cashOnDelivery ? t('Delivery calculated at checkout · Pay when your order arrives') : t('Delivery calculated at checkout')}</div>
            <div className="focalCartActions">
              <Link className="focalButton primary wide" href="/checkout" onClick={closeCart} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                {t('Proceed to checkout')} <ArrowRight size={16} className="flipRtl"/>
              </Link>
              <Link className="focalButton secondary wide" href="/cart" onClick={closeCart}>
                {t('View full cart')}
              </Link>
            </div>
          </div>
        </> : (
          <div className="focalCartEmpty">
            <div className="focalCartEmptyIcon"><ShoppingBag size={28}/></div>
            <strong style={{ fontSize: 16, color: 'var(--focal-ink)' }}>{t('Your cart is empty')}</strong>
            <p style={{ fontSize: 13, maxWidth: '28ch', margin: '0 auto', lineHeight: 1.5 }}>
              {t('Discover our signature essentials and premium collections.')}
            </p>
            <div style={{ marginTop: 12 }}>
              <Link className="focalButton primary" href="/shop" onClick={closeCart}>
                {t('Explore All Products')} <ArrowRight size={15} className="flipRtl"/>
              </Link>
            </div>
          </div>
        )}
      </aside>
    </div>}

    <MarketMenu open={menu} onClose={closeMenu} navigation={navigation} brand={theme.brandName} logo={logoSrc} logoWhite={!!logoWhite} light={lightHeader} shopper={shopper} delivery={theme.delivery} />
  </>
}

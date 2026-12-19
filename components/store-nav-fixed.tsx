'use client'

import { ArrowRight, Check, ChevronDown, Clock, Gift, Heart, Megaphone, Menu, Minus, Plus, Search, ShoppingBag, Sparkles, Tag, Trash2, Truck, UserRound, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
type TreeItem = NavItem & { children: TreeItem[] }

const ANNOUNCEMENT_ICONS: Record<string, typeof Sparkles> = { spark: Sparkles, truck: Truck, tag: Tag, gift: Gift, clock: Clock, megaphone: Megaphone }

// Reads settings from the section first (what the theme editor's Content
// panel actually edits), falling back to the theme-level announcement
// defaults, then a hardcoded default -- mirrors the fallback chain already
// used for text/link below. Extracted as its own component (not inline JSX)
// because it needs its own rotation-timer state, and it's rendered from two
// different places (header-disabled early return, and above/below the
// header in the normal return).
function AnnouncementBar({ theme, announcementSection, closed, onDismiss }: { theme: any; announcementSection: any; closed: boolean; onDismiss: () => void }) {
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
  const free = useFreeDeliveryAmount(firstDeliveryArea(theme))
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
.focalNavLinks{display:flex;justify-content:center;gap:24px;height:100%}
.focalNavItem{position:relative;display:flex;align-items:center;height:100%}
.focalNavLink{border:0;background:transparent;color:inherit;font-size:13px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:100%;padding:0}
.focalNavLink a{color:inherit;text-decoration:none;transition:color .18s ease}
.focalNavLink a:hover{color:var(--focal-primary)}
.focalNavChevron{width:28px;height:28px;display:grid;place-items:center;border:0;background:transparent;cursor:pointer;color:inherit;opacity:.7;transition:transform .2s ease}
.focalDropdown{position:absolute;top:calc(100% + 10px);left:50%;transform:translateX(-50%);min-width:250px;background:rgba(255,255,255,.98);border:1px solid var(--focal-line);border-radius:14px;box-shadow:0 20px 50px rgba(25,21,18,.14);padding:8px;backdrop-filter:blur(18px);animation:focalMenuPop .2s cubic-bezier(.16,1,.3,1)}
@keyframes focalMenuPop{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}
.focalDropdown.zaraDropdown{left:0;transform:none;min-width:min(560px,calc(100vw - 32px));max-width:min(680px,calc(100vw - 32px));padding:22px 26px}
.focalDropdownLink{width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 11px;border-radius:9px;color:var(--focal-ink);text-decoration:none;font-size:12px;font-weight:750;transition:background-color .15s ease,color .15s ease}
.focalDropdownLink:hover{background:var(--focal-soft);color:var(--focal-primary)}
.focalNavActions{display:flex;gap:8px;align-items:center}

/* SHARED DEPARTMENT CONTENT (desktop dropdown + mobile menu) -- image tiles
   plus numbered link groups, editorial style */
.zaraTileRow{display:flex;gap:14px;overflow-x:auto;padding-bottom:14px;margin-bottom:14px;border-bottom:1px solid var(--focal-line)}
.zaraTile{flex:0 0 auto;width:118px;display:flex;flex-direction:column;gap:8px;text-decoration:none;color:inherit}
.zaraTileImg{display:block;width:100%;aspect-ratio:3/4;border-radius:4px;background-color:var(--focal-soft);background-size:cover;background-position:center}
.zaraTileLabel{font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--focal-ink)}
.zaraGroupGrid{display:grid;gap:20px}
.zaraGroup{display:grid;grid-template-columns:112px 1fr;gap:18px}
.zaraGroupHead{display:flex;align-items:baseline;gap:8px;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--focal-muted)}
.zaraGroupNum{color:var(--focal-primary)}
.zaraGroupLinks{display:grid;gap:13px;align-content:start}
.zaraGroupLinks a{font-size:14px;font-weight:650;color:var(--focal-ink);text-decoration:none}
.zaraGroupLinks a:hover{color:var(--focal-primary)}
.zaraGroupSub{display:grid;gap:8px;padding:8px 0 0 2px}
.zaraGroupSub a{font-size:12.5px;font-weight:550;color:var(--focal-muted)}
@media(max-width:560px){.zaraGroup{grid-template-columns:88px 1fr}}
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

/* MOBILE MENU -- full-screen editorial panel (image tiles + numbered groups) */
.focalMobileOverlay{position:fixed;inset:0;z-index:100;background:#fff;animation:focalFadeIn .2s ease-out forwards}
.zaraMenuPanel{width:100%;height:100%;background:#fff;display:flex;flex-direction:column;overflow:hidden}
.zaraMenuTop{flex:none;display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid var(--focal-line)}
.zaraMenuTopActions{display:flex;align-items:center;gap:8px}
.zaraDeptTabs{flex:none;display:flex;gap:22px;overflow-x:auto;padding:20px 20px 14px}
.zaraDeptTab{flex:none;border:0;background:transparent;padding:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:400;color:var(--focal-ink);text-decoration:none;cursor:pointer;position:relative;white-space:nowrap}
.zaraDeptTab.active::after{content:'';position:absolute;left:50%;bottom:2px;width:5px;height:5px;border-radius:999px;background:var(--focal-ink);transform:translateX(-50%)}
.zaraDeptBody{flex:1;overflow-y:auto;padding:4px 20px 32px}

/* ALIEXPRESS-STYLE INLINE SEARCH BAR (desktop) */
.aliNavSearchWrap{flex:1;max-width:760px;margin:0 24px;position:relative}
.aliNavSearchBar{display:flex;align-items:stretch;height:42px;border:2px solid var(--focal-primary);border-radius:999px;overflow:hidden;background:#fff}
.aliNavSearchBar input{flex:1;min-width:0;border:0;outline:0;padding:0 16px;font-size:13.5px;font-weight:600;background:transparent;color:var(--focal-ink)}
.aliNavSearchSubmit{border:0;background:var(--focal-primary);color:#fff;padding:0 22px;display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;cursor:pointer;flex:none}
.aliNavSearchDropdown{position:absolute;top:calc(100% + 10px);left:0;right:0;background:#fff;border:1px solid var(--focal-line);border-radius:16px;box-shadow:0 20px 50px rgba(25,21,18,.14);max-height:420px;overflow-y:auto;padding:10px;z-index:70;animation:focalMenuPop .18s cubic-bezier(.16,1,.3,1)}
.aliNavSearchIconMobile{display:none}
@media(max-width:900px){.aliNavSearchWrap{display:none}.aliNavSearchIconMobile{display:grid}}

.focalNavSecondary{border-top:1px solid var(--focal-line)}
.focalNavSecondaryInner{height:46px;display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.focalNavSecondary .focalNavLinks{display:flex;height:100%;gap:22px}
.focalNavSecondary .focalNavItem{height:100%}
.focalNavSecondary .focalNavLink{font-size:12.5px;font-weight:750}
@media(max-width:900px){.focalNavSecondary{display:none}}

@media(max-width:900px){.focalNavInner{grid-template-columns:auto 1fr auto;gap:12px}.focalNavMobile{display:grid}.focalNavLinks{display:none}.focalLogo{justify-content:center}.focalNavActions .focalNavIcon:nth-child(2){display:none}}
@media(max-width:600px){.focalNavInner{height:66px}.focalNavIcon{width:38px;height:38px}.focalLogo{font-size:18px}.focalAnnouncementGlobalInner{font-size:11px;min-height:38px}}
`

function buildTree(items: NavItem[]): TreeItem[] {
  const byId = new Map(items.map(item => [item.id, { ...item, children: [] as TreeItem[] }]))
  const roots: TreeItem[] = []
  for (const item of items) {
    const node = byId.get(item.id)
    if (!node) continue
    const parentId = item.parentId || null
    const parent = parentId ? byId.get(parentId) : null
    if (parent && parent.id !== node.id) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

function hasChildren(item: TreeItem) { return item.children.length > 0 }

// Clusters a department's children by their optional `group` heading (e.g. "New In",
// "Special Prices"), preserving first-appearance order for the auto-numbered headings.
// Children with no group fall into a trailing, heading-less bucket so existing nav
// items (saved before this field existed) keep rendering exactly as before. Image-tile
// children are skipped here -- they already render in the tile row above, and without
// this they'd also show up a second time as a plain link whenever a tile has no group.
function groupChildren(children: TreeItem[]) {
  const groups: { name: string; items: TreeItem[] }[] = []
  const ungrouped: TreeItem[] = []
  for (const child of children) {
    if (child.imageUrl) continue
    const name = child.group?.trim()
    if (!name) { ungrouped.push(child); continue }
    let bucket = groups.find(g => g.name === name)
    if (!bucket) { bucket = { name, items: [] }; groups.push(bucket) }
    bucket.items.push(child)
  }
  return { groups, ungrouped }
}

// Shared department content -- feeds both the desktop dropdown panel and the
// mobile full-screen menu's active department, so a merchant's group/image
// settings look the same in both places.
function DeptContent({ item, close }: { item: TreeItem; close: () => void }) {
  const tiles = item.children.filter(c => c.imageUrl)
  const { groups, ungrouped } = groupChildren(item.children)
  return <>
    {tiles.length > 0 && (
      <div className="zaraTileRow">
        {tiles.map(tile => (
          <Link key={tile.id} href={tile.url || '#'} className="zaraTile" onClick={close}>
            <span className="zaraTileImg" style={{ backgroundImage: `url(${tile.imageUrl})` }} />
            <span className="zaraTileLabel">{tile.label}</span>
          </Link>
        ))}
      </div>
    )}
    <div className="zaraGroupGrid">
      {groups.map((group, i) => (
        <div className="zaraGroup" key={group.name}>
          <div className="zaraGroupHead"><span className="zaraGroupNum">{String(i + 1).padStart(2, '0')}</span><span>{group.name}</span></div>
          <div className="zaraGroupLinks">
            {group.items.map(link => (
              <div key={link.id}>
                <Link href={link.url || '#'} onClick={close}>{link.label}</Link>
                {link.children.length > 0 && <div className="zaraGroupSub">{link.children.map(grand => <Link key={grand.id} href={grand.url || '#'} onClick={close}>{grand.label}</Link>)}</div>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {ungrouped.length > 0 && (
        <div className="zaraGroup">
          <div className="zaraGroupLinks">
            {ungrouped.map(link => (
              <div key={link.id}>
                <Link href={link.url || '#'} onClick={close}>{link.label}</Link>
                {link.children.length > 0 && <div className="zaraGroupSub">{link.children.map(grand => <Link key={grand.id} href={grand.url || '#'} onClick={close}>{grand.label}</Link>)}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  </>
}

function DesktopNode({ item, openId, setOpenId }: { item: TreeItem; openId: string | null; setOpenId: (id: string | null) => void }) {
  const open = openId === item.id
  const { t } = useI18n()
  if (!hasChildren(item)) return <Link className="focalDropdownLink" href={item.url || '#'}>{item.label}</Link>
  return (
    <div className="focalNavItem" onMouseEnter={() => setOpenId(item.id)}>
      <div className="focalNavLink">
        <Link href={item.url || '#'}>{item.label}</Link>
        <button className="focalNavChevron" aria-label={t('Open {name} submenu', { name: item.label })} onClick={(e) => { e.preventDefault(); setOpenId(open ? null : item.id) }}><ChevronDown size={13} /></button>
      </div>
      {open && <div className="focalDropdown zaraDropdown" onMouseLeave={() => setOpenId(null)}><DeptContent item={item} close={() => setOpenId(null)} /></div>}
    </div>
  )
}

export default function StoreNavFixed({ theme, navigation }: { theme: any; navigation: NavItem[] }) {
  const pathname = useStorePathname() || '/'
  const { t, count: plural } = useI18n()
  // One header and announcement bar for the whole site (lib/site-header.ts): storefront pages
  // send theme.siteHeader; the theme editor preview sends the Home list it is editing.
  const siteSections: any[] = theme.siteHeader ?? siteHeaderSections(theme.editorTemplates)
  const headerSection = siteSections.find((section: any) => section.type === 'header')
  const announcementSection = siteSections.find((section: any) => section.type === 'announcement')
  const headerSettings = { ...(theme.header || {}), ...(headerSection?.settings || {}) }
  const headerEnabled = theme.header?.enabled !== false && headerSection?.enabled !== false
  const market = theme.design === 'market'
  // The market header is white by default, so the logo shows in its own colours. With the
  // brand-colour header ('brand'), the logo is shown in solid white by default (a coloured logo,
  // even a "dark background" one, can have parts in the same red); switched off, the
  // dark-background logo is used as it is, or else the normal one.
  const lightHeader = market && headerSettings.style !== 'brand'
  const logoWhite = market && !lightHeader && theme.logoUrl && headerSettings.whiteLogo !== false
  const logoSrc = market && !lightHeader && !logoWhite && theme.logoUrlDark ? theme.logoUrlDark : theme.logoUrl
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
  const [openId, setOpenId] = useState<string | null>(null)
  const [activeRootId, setActiveRootId] = useState<string | null>(null)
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

  const tree = useMemo(() => buildTree(navigation || []), [navigation])
  const money = (v: number) => formatMoney(v, theme.currency || 'USD')
  const transparent = headerSettings.transparent === true || (headerSettings.transparentHome === true && pathname === '/')
  const announcementPosition = announcementSection?.settings?.position ?? theme.announcement?.position ?? 'above'
  const dismissAnnouncement = () => { setAnnouncementClosed(true); try { sessionStorage.setItem('focal-announcement-dismissed', '1') } catch {} }

  const activeDept = tree.find(item => item.id === activeRootId && hasChildren(item)) || tree.find(hasChildren) || null

  if (!headerEnabled) return announcementEnabled ? <><style dangerouslySetInnerHTML={{ __html: css }} /><AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement}/></> : null

  return <>
    <style dangerouslySetInnerHTML={{ __html: css }} />
    {announcementEnabled && announcementPosition !== 'below' && <AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement}/>}

    <header className={`focalNav${market ? ` mkHeader${lightHeader ? ' mkHeaderLight' : ''}${pathname === '/checkout' ? ' mkHeaderCheckout' : ''}${pathname.startsWith('/product/') ? ' mkHeaderProduct' : ''}` : transparent ? ' focalNavTransparent' : ''}`} style={market ? { position: headerSettings.sticky === false ? 'relative' : 'sticky', top: 0, ...(theme.header?.background ? { '--mk-header-bg': theme.header.background } : {}) } as React.CSSProperties : { background: transparent ? 'transparent' : theme.colors.surface, borderColor: theme.colors.border, position: headerSettings.sticky ? 'sticky' : 'relative', top: 0 }}>
      <div className="focalNavInner focalContainer">
        <button className="focalNavMobile" aria-label={t('Menu')} aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={19}/></button>
        <Link href="/" className="focalLogo" style={{ fontFamily: fontCssStack(theme.typography.heading) }}>{logoSrc ? <img src={logoSrc} alt={theme.brandName} className={logoWhite ? 'mkLogoWhite' : undefined} style={{ maxWidth: headerSettings.logoWidth || 160 }} /> : <span>{theme.brandName}</span>}</Link>
        {headerSettings.showSearch !== false && (
          <form className="aliNavSearchWrap" action="/shop" method="GET" role="search" onSubmit={() => setDesktopSearchOpen(false)}>
            <div className="aliNavSearchBar">
              {market && <DeliveryBar theme={theme} variant="search" />}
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
                placeholder={market ? (headerSettings.searchPlaceholder || t('Search products…')) : t('Search products, collections, or materials...')}
                aria-label={t('Search store')}
              />
              <button type="submit" className="aliNavSearchSubmit">{market ? null : <Search size={15}/>} {t('Search')}</button>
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
        {market && <DeliveryBar theme={theme} variant="header" />}
        <div className="focalNavActions">
          {headerSettings.showSearch !== false && <button className="focalNavIcon aliNavSearchIconMobile" onClick={() => { setSearch(true); setSearchQuery('') }} aria-label={t('Search')}><Search size={18}/></button>}
          {market && <LanguageSwitch className="mkNavLang" />}
          {headerSettings.showAccount !== false && <Link className={`focalNavIcon${shopper ? ' navSignedIn' : ''}`} href="/account" aria-label={shopper ? `${t('Hi, {name}', { name: shopper.firstName })} (${t('My account')})` : t('Account')} title={shopper ? shopper.name : undefined}>{shopper ? <span className="navAvatar" aria-hidden="true" data-initial={shopper.initial} /> : <UserRound size={18}/>}{market && <span className="mkNavLabel">{shopper ? t('Hi, {name}', { name: shopper.firstName }) : t('Account')}</span>}</Link>}
          {headerSettings.showWishlist && <Link className="focalNavIcon" href="/wishlist" aria-label={t('Wishlist')}><Heart size={18}/>{market && <span className="mkNavLabel">{t('Wishlist')}</span>}</Link>}
          {headerSettings.showCart !== false && <button className="focalNavIcon" onClick={openCart} aria-label={t('Cart with {count}', { count: plural(count, 'item') })}><ShoppingBag size={18}/>{market && <span className="mkNavLabel">{t('Cart')}</span>}{(count > 0 || market) && <span key={bump} className={bump ? 'focalCartCount isBumped' : 'focalCartCount'} aria-hidden="true" data-count={count > 99 ? '99+' : count} />}</button>}
        </div>
      </div>
      {!market && <div className="focalNavSecondary focalContainer">
        <div className="focalNavSecondaryInner">
          <nav className="focalNavLinks" aria-label={t('Main navigation')}>
            {tree.map(item => <DesktopNode key={item.id} item={item} openId={openId} setOpenId={setOpenId} />)}
          </nav>
        </div>
      </div>}
    </header>
    {market && pathname !== '/checkout' && headerSettings.showCategoryTabs !== false && <CategoryTabs navigation={navigation} phone={headerSettings.showCategoryTabsPhone === true} />}
    {announcementEnabled && announcementPosition === 'below' && <AnnouncementBar theme={theme} announcementSection={announcementSection} closed={announcementClosed} onDismiss={dismissAnnouncement}/>}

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
            placeholder={market ? (headerSettings.searchPlaceholder || t('Search products…')) : t('Search products, collections, or materials...')}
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

    {market && <MarketMenu open={menu} onClose={closeMenu} navigation={navigation} brand={theme.brandName} logo={logoSrc} logoWhite={!!logoWhite} light={lightHeader} shopper={shopper} delivery={theme.delivery} />}
    {menu && !market && <div className="focalMobileOverlay">
      <div className="zaraMenuPanel">
        <div className="zaraMenuTop">
          <button className="focalNavIcon" onClick={() => setMenu(false)} aria-label={t('Close menu')}><X size={19}/></button>
          <div className="zaraMenuTopActions">
            <LanguageSwitch className="mkNavLang" />
            {headerSettings.showSearch !== false && <button className="focalNavIcon" onClick={() => { setMenu(false); setSearch(true); setSearchQuery('') }} aria-label={t('Search')}><Search size={17}/></button>}
            {headerSettings.showAccount !== false && <Link className="focalNavIcon" href="/account" onClick={() => setMenu(false)} aria-label={t('Account')}><UserRound size={17}/></Link>}
            {headerSettings.showCart !== false && <button className="focalNavIcon" onClick={() => { setMenu(false); openCart() }} aria-label={t('Cart with {count}', { count: plural(count, 'item') })}><ShoppingBag size={17}/>{count > 0 && <span className="focalCartCount" aria-hidden="true" data-count={count > 99 ? '99+' : count} />}</button>}
          </div>
        </div>
        <div className="zaraDeptTabs">
          {tree.map(item => hasChildren(item) ? (
            <button key={item.id} className={`zaraDeptTab ${activeDept?.id === item.id ? 'active' : ''}`} onClick={() => setActiveRootId(item.id)}>{item.label}</button>
          ) : (
            <Link key={item.id} className="zaraDeptTab" href={item.url || '#'} onClick={() => setMenu(false)}>{item.label}</Link>
          ))}
        </div>
        {activeDept && <div className="zaraDeptBody"><DeptContent item={activeDept} close={() => setMenu(false)} /></div>}
      </div>
    </div>}
  </>
}

'use client'

// Homepage sections of the "market" storefront (see lib/storefront-market.ts). Each one is
// edited in the theme studio like any other section, and every product row hides itself
// (on the live store) until there are enough products to fill it, so a small catalog never
// shows half-empty rows.
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { ProductCard, StoreImage, img, money } from '@/components/storefront-sections'
import { responsiveImage } from '@/lib/image-url'

// A <source> for phones: right-sized copies when resizing is on (lib/image-url.ts), else the image itself.
const sourceSet = (src: string) => { const r = responsiveImage(src, 'hero'); return r.srcSet ? { srcSet: r.srcSet, sizes: r.sizes } : { srcSet: src } }
import { useCart } from '@/components/cart-provider'
import { useI18n } from '@/components/lang-provider'
import { useStoreWhatsapp } from '@/components/use-store-whatsapp'

type AnyMap = Record<string, any>
type Common = {
  section: AnyMap
  theme: AnyMap
  products: AnyMap[]
  collections: AnyMap[]
  preview?: boolean
  selected?: boolean
  click: (id: string, e: React.MouseEvent) => void
  onQuickView: (p: AnyMap) => void
  onSelect?: () => void
  wishlist: Record<string, boolean>
  toggleWish: (id: string) => void
  // The homepage sections above this one (StorefrontSections), so a row never repeats a list already shown.
  earlier?: AnyMap[]
}

const n = (v: any, d: number) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d)
const sold = (p: AnyMap) => Number(p.soldCount || 0)
const onSale = (p: AnyMap) => Number(p.compareAtPrice || 0) > Number(p.basePrice || 0)
const newest = (list: AnyMap[]) => [...list].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
const bestOf = (list: AnyMap[]) => [...list].filter(p => sold(p) > 0).sort((a, b) => sold(b) - sold(a))
// Which product list an earlier section already shows in full: the newest products or the ones on sale.
const on = (x: AnyMap) => x && x.enabled !== false && x.settings?.enabled !== false
export function listsShownAbove(earlier: AnyMap[] = []) {
  const shown = new Set<'new' | 'sale'>()
  for (const x of earlier.filter(on)) {
    if (x.type === 'new_arrivals' || (x.type === 'product_rail' && x.settings?.source === 'new')) shown.add('new')
    if (x.type === 'flash_deals' || (x.type === 'product_rail' && x.settings?.source === 'sale')) shown.add('sale')
  }
  return shown
}
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
// Focus from the keyboard, not from a click (older browsers without :focus-visible count every focus).
const keyboardFocus = (el: Element) => { try { return el.matches(':focus-visible') } catch { return true } }

function Hidden({ preview, name, reason, id, selected, click }: { preview?: boolean; name: string; reason: string; id: string; selected?: boolean; click: Common['click'] }) {
  if (!preview) return null
  return <section className={`themeEmptyNotice ${selected ? 'isSelected' : ''}`} onClick={e => click(id, e)}><div className="focalContainer"><strong>{name} is hidden on your store</strong><span>{reason}</span><em>It appears automatically once there are enough products.</em></div></section>
}

function Head({ heading, sub, right }: { heading: string; sub?: string; right?: React.ReactNode }) {
  return <div className="mkHead"><div><h2>{heading}</h2>{sub ? <p>{sub}</p> : null}</div>{right}</div>
}

/* ---------------- Hero slider (full photo, or split) ---------------- */
export function HeroSlider({ section, preview, selected, click }: Pick<Common, 'section' | 'preview' | 'selected' | 'click'>) {
  const s = section.settings || {}
  const slides: AnyMap[] = (section.blocks || []).filter((b: AnyMap) => b && (b.settings?.heading || b.settings?.imageUrl))
  const layout = s.layout === 'split' ? 'split' : 'full'
  const [index, setIndex] = useState(0)
  const { t: tr, dir } = useI18n()
  const count = slides.length
  const go = (i: number) => setIndex(((i % count) + count) % count)
  // Rotation (WCAG 2.2.2): the pause button stops it, and it holds while a mouse is over the hero,
  // while keyboard focus is inside it, and while the hero is off screen or the tab is hidden. It
  // never runs in the theme editor (the slide being edited stays on screen) and starts stopped for
  // visitors who ask for less motion; they can still press play. Pressing play from the keyboard
  // starts it at once (the focus hold comes back when focus moves to another control).
  const auto = count > 1 && s.autoplay !== false && !preview
  const speed = Math.max(3, n(s.speed, 5)) * 1000
  const [stopped, setStopped] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [away, setAway] = useState(false)
  const running = auto && !stopped && !hovered && !focused && !away
  const heroRef = useRef<HTMLElement>(null)
  useEffect(() => { if (reduceMotion()) setStopped(true) }, [])
  useEffect(() => {
    const hero = heroRef.current
    if (!auto || !hero) return
    let offscreen = false
    const sync = () => setAway(offscreen || document.hidden)
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => { offscreen = !entry.isIntersecting; sync() })
    io?.observe(hero)
    document.addEventListener('visibilitychange', sync)
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', sync) }
  }, [auto])
  // A hold keeps the time left on the slide, so the progress bar on the active dot (a CSS animation
  // paused with it) and the timer stay together; a new slide gets the full time.
  const left = useRef(speed)
  useEffect(() => { left.current = speed }, [index, speed])
  useEffect(() => {
    if (!running) return
    const started = Date.now()
    const timer = window.setTimeout(() => setIndex(i => (i + 1) % count), left.current)
    return () => { window.clearTimeout(timer); left.current = Math.max(0, left.current - (Date.now() - started)) }
  }, [running, index, count])
  const touch = useRef<number | null>(null)
  if (!count) return <Hidden preview={preview} name="Hero slider" reason="It has no slides." id={section.id} selected={selected} click={click} />
  const style = { '--mk-hero-h': `${n(s.height, 560)}px`, '--mk-hero-hm': `${n(s.mobileHeight, 460)}px`, '--mk-hero-speed': `${speed}ms` } as React.CSSProperties
  const timing = auto && !stopped
  return (
    <section
      ref={heroRef}
      className={`mkHero mkHero-${layout} ${selected ? 'isSelected' : ''}`}
      style={style}
      data-paused={timing && !running ? '' : undefined}
      onClick={e => click(section.id, e)}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true) }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setHovered(false) }}
      onFocus={e => setFocused(keyboardFocus(e.target))}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false) }}
      onTouchStart={e => { touch.current = e.touches[0].clientX }}
      onTouchEnd={e => { if (touch.current == null) return; const dx = e.changedTouches[0].clientX - touch.current; if (Math.abs(dx) > 40) go(index + (dx < 0 ? 1 : -1)); touch.current = null }}
      aria-roledescription="carousel"
      aria-label={tr('Featured')}
    >
      <div className="mkHeroFrame">
        {/* Screen readers hear a slide the visitor moves to, but not each automatic change. */}
        <div className="mkHeroTrack" aria-live={running ? 'off' : 'polite'} style={{ transform: `translateX(${dir === 'rtl' ? '' : '-'}${index * 100}%)` }}>
          {slides.map((b, i) => {
            const t = b.settings || {}
            const copy = (
              <div className="mkSlideCopy">
                {t.tag ? <span className="mkTag">{t.tag}</span> : null}
                {/* The first slide's heading is the page's main heading. */}
                {i === 0
                  ? <h1>{t.heading}{t.highlight ? <> <span>{t.highlight}</span></> : null}</h1>
                  : <h2>{t.heading}{t.highlight ? <> <span>{t.highlight}</span></> : null}</h2>}
                {t.text ? <p>{t.text}</p> : null}
                {(t.buttonLabel || t.secondaryLabel) && (
                  <div className="mkBtns">
                    {t.buttonLabel ? <Link className="mkBtn mkBtnPrimary" href={t.buttonUrl || '/shop'}>{t.buttonLabel}</Link> : null}
                    {t.secondaryLabel ? <Link className="mkBtn mkBtnGhost" href={t.secondaryUrl || '/collections'}>{t.secondaryLabel}</Link> : null}
                  </div>
                )}
              </div>
            )
            const picture = t.imageUrl ? (
              <picture className="mkSlidePic">
                {t.mobileImageUrl ? <source media="(max-width: 760px)" {...sourceSet(img(t.mobileImageUrl))} /> : null}
                <img src={img(t.imageUrl)} {...responsiveImage(img(t.imageUrl), 'hero')} alt={t.imageAlt || ''} loading={i === 0 ? 'eager' : 'lazy'} fetchPriority={i === 0 ? 'high' : 'auto'} decoding="async" />
              </picture>
            ) : <div className="mkSlidePic mkSlidePicEmpty" />
            return (
              <div className="mkSlide" key={b.id || i} role="group" aria-roledescription="slide" aria-label={tr('{n} of {total}', { n: i + 1, total: count })} aria-hidden={i !== index} inert={i !== index}>
                {layout === 'full'
                  ? <>{picture}<span className="mkSlideShade" /><div className="mkWrap mkSlideInner">{copy}</div>{t.badge ? <span className="mkSlideBadge">{t.badge}</span> : null}</>
                  : <><div className="mkSplitCopy">{copy}</div><div className="mkSplitPic">{picture}{t.badge ? <span className="mkSlideBadge">{t.badge}</span> : null}</div></>}
              </div>
            )
          })}
        </div>
        {count > 1 && <>
          <button type="button" className="mkArrow mkArrowPrev" aria-label={tr('Previous slide')} onClick={e => { e.stopPropagation(); go(index - 1) }}><ChevronLeft size={20} className="flipRtl" /></button>
          <button type="button" className="mkArrow mkArrowNext" aria-label={tr('Next slide')} onClick={e => { e.stopPropagation(); go(index + 1) }}><ChevronRight size={20} className="flipRtl" /></button>
          <div className="mkDots">
            {auto ? (
              <button type="button" className="mkHeroToggle" aria-label={stopped ? tr('Play slides') : tr('Pause slides')} onClick={e => { e.stopPropagation(); if (stopped) { left.current = speed; setFocused(false) } setStopped(!stopped) }}>
                {stopped ? <Play size={14} fill="currentColor" aria-hidden="true" /> : <Pause size={14} fill="currentColor" aria-hidden="true" />}
              </button>
            ) : null}
            {slides.map((b, i) => {
              const live = timing && i === index
              return (
                <button type="button" key={b.id || i} className={live ? 'isTiming' : undefined} aria-label={tr('Show slide {n}', { n: i + 1 })} aria-current={i === index} onClick={e => { e.stopPropagation(); go(i) }}>
                  {live ? <span className="mkDotFill" aria-hidden="true" /> : null}
                </button>
              )
            })}
          </div>
        </>}
      </div>
    </section>
  )
}

/* ---------------- Offer banners ---------------- */
export function OfferBanners({ section, preview, selected, click }: Pick<Common, 'section' | 'preview' | 'selected' | 'click'>) {
  const offers: AnyMap[] = (section.blocks || []).filter((b: AnyMap) => b?.settings?.heading || b?.settings?.imageUrl)
  if (!offers.length) return <Hidden preview={preview} name="Offer banners" reason="It has no banners." id={section.id} selected={selected} click={click} />
  return (
    <section className={`mkSection mkOffersSec ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className={`mkWrap mkOffers mkOffers-${Math.min(offers.length, 3)}`}>
        {offers.map((b, i) => {
          const t = b.settings || {}
          return (
            <Link key={b.id || i} className="mkOffer" href={t.url || '/shop'}>
              {t.imageUrl ? <StoreImage className="mkCover" src={t.imageUrl} alt="" /> : null}
              <span className="mkOfferText">
                {t.kicker ? <small>{t.kicker}</small> : null}
                <b>{t.heading}</b>
                {t.linkLabel ? <u>{t.linkLabel}</u> : null}
              </span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

function Cards({ items, c, rank }: { items: AnyMap[]; c: Common; rank?: boolean }) {
  return <>{items.map((p, i) => (
    <div className="mkCardSlot" key={p.id}>
      {rank ? <span className="mkRank">#{i + 1}</span> : null}
      <ProductCard p={p} theme={c.theme} onQuickView={c.onQuickView} preview={c.preview} onSelect={c.onSelect} wishlist={c.wishlist} toggleWish={c.toggleWish} />
    </div>
  ))}</>
}

/* ---------------- Product tabs: deals / best sellers / new ---------------- */
// With only the New tab to show (no sales or discounts yet), the standard heading "Today's deals" would be wrong,
// so it reads "New arrivals". A heading the owner wrote is kept: it used to be replaced too, so editing it did nothing.
const ownHeading = (heading: unknown) => { const h = String(heading || '').trim(); return h === "Today's deals" ? '' : h }
export function ProductTabs(c: Common) {
  const { section, products, preview, selected, click } = c
  const s = section.settings || {}
  const limit = n(s.limit, 10)
  const { t: tr } = useI18n()
  const lists = useMemo(() => {
    const out: { key: string; label: string; items: AnyMap[] }[] = []
    const deals = products.filter(onSale).sort((a, b) => (Number(b.compareAtPrice) - Number(b.basePrice)) / Number(b.compareAtPrice) - (Number(a.compareAtPrice) - Number(a.basePrice)) / Number(a.compareAtPrice))
    const best = bestOf(products)
    const above = listsShownAbove(c.earlier)
    if (s.showDeals !== false && deals.length && !above.has('sale')) out.push({ key: 'deals', label: s.dealsLabel || tr('Deals'), items: deals })
    // Before the first sale there is no best-seller list; a "Popular" tab would only repeat the New tab.
    if (s.showBest !== false && best.length) out.push({ key: 'best', label: s.bestLabel || tr('Best sellers'), items: best })
    // A row above already lists the newest products (e.g. "Latest drops"): the same tab here would repeat it.
    if (s.showNew !== false && !above.has('new')) out.push({ key: 'new', label: s.newLabel || tr('New'), items: newest(products) })
    // A tab shows only when it can fill a row: one card reads as unfinished, so a shorter list is left out.
    return out.filter(l => l.items.length >= n(s.minProducts, 4))
  }, [products, s.showDeals, s.showBest, s.showNew, s.dealsLabel, s.bestLabel, s.newLabel, tr, c.earlier])
  const [tab, setTab] = useState(0)
  const active = lists[Math.min(tab, lists.length - 1)]
  if (!lists.length && products.length >= n(s.minProducts, 4)) return <Hidden preview={preview} name={s.heading || 'Product tabs'} reason="Every tab it would show is already a row above it on this page." id={section.id} selected={selected} click={click} />
  if (!lists.length || products.length < n(s.minProducts, 4)) return <Hidden preview={preview} name={s.heading || 'Product tabs'} reason={`Your store has ${products.length} product${products.length === 1 ? '' : 's'}; this row needs ${n(s.minProducts, 4)}.`} id={section.id} selected={selected} click={click} />
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={lists.length === 1 && active.key === 'new' && !s.newOnlyKeepHeading && ownHeading(s.heading) === '' ? tr('New arrivals') : (s.heading || tr("Today's deals"))} sub={s.subheading} right={lists.length > 1 ? (
          <div className="mkTabs" role="tablist">
            {lists.map((l, i) => <button type="button" role="tab" key={l.key} aria-selected={l === active} onClick={e => { e.stopPropagation(); setTab(i) }}>{l.label}</button>)}
          </div>
        ) : <Link className="mkLink" href={active.key === 'new' ? '/shop?sort=newest' : active.key === 'best' ? '/shop?sort=bestselling' : '/shop'}>{tr('Shop all')}</Link>} />
        <div className="mkGrid"><Cards items={active.items.slice(0, limit)} c={c} /></div>
      </div>
    </section>
  )
}

/* ---------------- Product rail (sliding row) ---------------- */
export function ProductRail(c: Common) {
  const { section, products, collections, preview, selected, click } = c
  const s = section.settings || {}
  const source = s.source || 'best'
  const { items, ranked } = useMemo(() => {
    if (source === 'new') return { items: newest(products), ranked: false }
    if (source === 'sale') return { items: products.filter(onSale), ranked: false }
    if (source === 'collection' && s.collection) {
      const col = collections.find((x: AnyMap) => x.id === s.collection || x.slug === s.collection)
      const ids = new Set((col?.products || []).map((x: AnyMap) => x.productId))
      return { items: products.filter(p => ids.has(p.id) || (p.collections || []).some((x: AnyMap) => x.collection?.id === s.collection || x.collection?.slug === s.collection || x.collectionId === s.collection)), ranked: false }
    }
    // Until enough products have sold to fill the row, it shows "Popular right now" instead.
    const best = bestOf(products)
    return best.length >= n(s.minProducts, 4) ? { items: best, ranked: s.showRank !== false } : { items: products, ranked: false }
  }, [products, collections, source, s.collection, s.showRank, s.minProducts])
  const track = useRef<HTMLDivElement>(null)
  const { t: tr, dir: textDir } = useI18n()
  const list = items.slice(0, n(s.limit, 12))
  // Before the first sale this row would show the same products as the row above it; it stays
  // hidden unless the merchant wrote a heading for that time ("Heading before the first sale").
  const shownAbove = (source === 'new' || source === 'sale') && listsShownAbove(c.earlier).has(source)
  if (shownAbove) return <Hidden preview={preview} name={s.heading || 'Product row'} reason={source === 'new' ? 'A row above already shows the newest products.' : 'A row above already shows the products on sale.'} id={section.id} selected={selected} click={click} />
  const repeatsRowAbove = source === 'best' && !ranked && !String(s.emptyHeading || '').trim()
  if (repeatsRowAbove) return <Hidden preview={preview} name={s.heading || 'Product row'} reason="No sales yet, so this row would repeat the row above. It appears after the first sales." id={section.id} selected={selected} click={click} />
  if (list.length < n(s.minProducts, 4)) return <Hidden preview={preview} name={s.heading || 'Product row'} reason={`It has ${list.length} product${list.length === 1 ? '' : 's'}; it needs ${n(s.minProducts, 4)}.`} id={section.id} selected={selected} click={click} />
  const noSalesYet = source === 'best' && !ranked
  const heading = noSalesYet ? (s.emptyHeading || tr('Popular right now')) : (s.heading || tr('Best sellers'))
  const scroll = (dir: number) => { const el = track.current; if (el) el.scrollBy({ left: (textDir === 'rtl' ? -dir : dir) * el.clientWidth * 0.85, behavior: reduceMotion() ? 'auto' : 'smooth' }) }
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={heading} sub={noSalesYet ? undefined : s.subheading} right={
          <div className="mkRailNav">
            <button type="button" aria-label={tr('Scroll back')} onClick={e => { e.stopPropagation(); scroll(-1) }}><ChevronLeft size={18} className="flipRtl" /></button>
            <button type="button" aria-label={tr('Scroll forward')} onClick={e => { e.stopPropagation(); scroll(1) }}><ChevronRight size={18} className="flipRtl" /></button>
          </div>
        } />
        <div className="mkRail" ref={track}><Cards items={list} c={c} rank={ranked} /></div>
      </div>
    </section>
  )
}

/* ---------------- Category spotlight: banner + that collection's products ---------------- */
export function CategorySpotlight(c: Common) {
  const { section, products, collections, preview, selected, click } = c
  const s = section.settings || {}
  const { t: tr } = useI18n()
  const need = n(s.minProducts, 2)
  const membersOf = (col: AnyMap | undefined) => {
    if (!col) return []
    const ids = new Set((col.products || []).map((x: AnyMap) => x.productId))
    return products.filter(p => ids.has(p.id) || (p.collections || []).some((x: AnyMap) => x.collection?.id === col.id || x.collectionId === col.id))
  }
  const chosen = s.collection ? collections.find((x: AnyMap) => x.id === s.collection || x.slug === s.collection) : collections.find((x: AnyMap) => membersOf(x).length >= need)
  const limit = n(s.limit, 4)
  const items = membersOf(chosen).slice(0, limit)
  if (!chosen || items.length < need) return <Hidden preview={preview} name="Category spotlight" reason={chosen ? `"${chosen.name}" has ${items.length} product${items.length === 1 ? '' : 's'}; it needs ${need}.` : 'No collection has enough products yet.'} id={section.id} selected={selected} click={click} />
  const href = `/collections/${chosen.slug}`
  const banner = (
    <Link className="mkSpotBanner" href={href}>
      <StoreImage className="mkCover" src={s.imageUrl || chosen.imageUrl || '/placeholder-product.svg'} alt="" />
      <span className="mkSpotText">
        {s.kicker ? <small>{s.kicker}</small> : null}
        <b>{s.bannerHeading || chosen.name}</b>
        <span className="mkBtn mkBtnWhite">{s.buttonLabel || tr('Shop now')}</span>
      </span>
    </Link>
  )
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={s.heading || chosen.name} right={<Link className="mkLink" href={href}>{tr('Shop all')}</Link>} />
        <div className={`mkSpot ${s.bannerPosition === 'right' ? 'mkSpotRight' : ''}`}>
          {banner}
          {/* A collection with fewer products than the row has slots ends with a "Shop all" tile instead of a gap. */}
          <div className="mkSpotGrid"><Cards items={items} c={c} />{items.length < limit ? (
            <div className="mkCardSlot">
              <Link className="mkSpotMore" href={href}>
                <span className="mkSpotMoreIcon" aria-hidden="true"><ChevronRight size={20} className="flipRtl" /></span>
                <b>{tr('Shop all')}</b>
                <span>{chosen.name}</span>
              </Link>
            </div>
          ) : null}</div>
        </div>
      </div>
    </section>
  )
}

/* ---------------- Shop by price ---------------- */
export function ShopByPrice(c: Common) {
  const { section, products, preview, selected, click } = c
  const s = section.settings || {}
  const bands: AnyMap[] = (section.blocks || []).map((b: AnyMap) => b.settings || {}).filter((b: AnyMap) => b.label)
  const [active, setActive] = useState(0)
  const { t: tr } = useI18n()
  const band = bands[Math.min(active, bands.length - 1)]
  const items = band ? products.filter(p => { const price = Number(p.basePrice || 0) / 100; const min = n(band.min, 0); const max = n(band.max, 0); return price >= min && (max <= 0 || price < max) }) : []
  if (!bands.length || products.length < n(s.minProducts, 2)) return <Hidden preview={preview} name="Shop by price" reason="There are not enough products yet." id={section.id} selected={selected} click={click} />
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={s.heading || tr('Shop by price')} />
        <div className="mkChips" role="group" aria-label={tr('Price range')}>
          {bands.map((b, i) => <button type="button" key={i} aria-pressed={i === active} onClick={e => { e.stopPropagation(); setActive(i) }}>{b.label}</button>)}
        </div>
        {items.length ? <div className="mkRail"><Cards items={items.slice(0, n(s.limit, 10))} c={c} /></div> : <p className="mkEmpty">{tr('Nothing in this price range yet.')}</p>}
      </div>
    </section>
  )
}

/* ---------------- Recently viewed (this browser only) ---------------- */
export function RecentlyViewed({ section, theme, products, preview, selected, click }: Common) {
  const s = section.settings || {}
  const [ids, setIds] = useState<string[]>([])
  const { t: tr } = useI18n()
  useEffect(() => { try { const raw = JSON.parse(localStorage.getItem('ecom-recent-products-v1') || '[]'); if (Array.isArray(raw)) setIds(raw.map(String)) } catch {} }, [])
  const items = ids.map(id => products.find(p => p.id === id)).filter(Boolean).slice(0, n(s.limit, 6)) as AnyMap[]
  if (items.length < 2) return <Hidden preview={preview} name="Recently viewed" reason="It only shows to shoppers who have viewed at least two products." id={section.id} selected={selected} click={click} />
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={s.heading || tr('Recently viewed')} />
        <div className="mkRecent">
          {items.map(p => (
            <Link key={p.id} className="mkRecentItem" href={`/product/${p.slug}`}>
              <StoreImage src={p.images?.[0]?.url} alt="" />
              <span><b>{p.name}</b><span>{money(p.basePrice, theme.currency || 'USD')}</span></span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ---------------- Bundles (only when the merchant has switched bundles on) ---------------- */
type Bundle = { id: string; name: string; description?: string | null; imageUrl?: string | null; price: number; fullPrice: number; items: { productId: string; variantId?: string | null; quantity: number; name: string; sku: string; price: number; image?: string | null; slug?: string }[] }
export function BundlesSection({ section, theme, preview, selected, click }: Common) {
  const s = section.settings || {}
  const { addItem } = useCart()
  const [bundles, setBundles] = useState<Bundle[] | null>(null)
  const [added, setAdded] = useState('')
  const { t: tr } = useI18n()
  useEffect(() => {
    let live = true
    fetch('/api/bundles', { cache: 'no-store' }).then(r => (r.ok ? r.json() : { bundles: [] })).then(d => { if (live) setBundles(Array.isArray(d?.bundles) ? d.bundles : []) }).catch(() => { if (live) setBundles([]) })
    return () => { live = false }
  }, [])
  if (bundles === null) return null
  if (!bundles.length) return <Hidden preview={preview} name="Bundle & save" reason="Bundles are switched off, or none are active (Products › Bundles)." id={section.id} selected={selected} click={click} />
  const add = (b: Bundle, e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    if (preview) return
    for (const item of b.items) addItem({ productId: item.productId, variantId: item.variantId || null, name: item.name, sku: item.sku, price: item.price, image: item.image ? img(item.image) : undefined, quantity: item.quantity, bundleId: b.id }, false)
    setAdded(b.id); window.setTimeout(() => setAdded(''), 1600)
  }
  const cur = theme.currency || 'USD'
  return (
    <section className={`mkSection ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        <Head heading={s.heading || tr('Bundle & save')} sub={s.subheading} />
        <div className="mkBundles">
          {bundles.slice(0, n(s.limit, 6)).map(b => (
            <article className="mkBundle" key={b.id}>
              <div className="mkBundleThumbs">{b.items.slice(0, 3).map((it, i) => <StoreImage key={i} src={it.image} alt="" />)}</div>
              <h3>{b.name}</h3>
              <ul>{b.items.map((it, i) => <li key={i}>{it.quantity > 1 ? `${it.quantity} × ` : ''}{it.name}</li>)}</ul>
              <div className="mkBundlePrice"><span><b>{money(b.price, cur)}</b>{b.fullPrice > b.price ? <s>{money(b.fullPrice, cur)}</s> : null}</span>{b.fullPrice > b.price ? <em>{tr('Save {amount}', { amount: money(b.fullPrice - b.price, cur) })}</em> : null}</div>
              <button type="button" className="mkAdd" onClick={e => add(b, e)}>{added === b.id ? tr('Added to cart') : tr('Add bundle to cart')}</button>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ---------------- How ordering works: numbered steps + "Order on WhatsApp" ---------------- */
// For a cash-on-delivery store the question before the first order is "how does this work?": order here (or on
// WhatsApp), we confirm, you pay at the door. The WhatsApp button uses the store's number (Settings › Phone /
// WhatsApp) and only shows when one is set.
export function OrderSteps({ section, preview, selected, click }: Pick<Common, 'section' | 'preview' | 'selected' | 'click'>) {
  const s = section.settings || {}
  const { t: tr } = useI18n()
  const steps: AnyMap[] = (section.blocks || []).filter((b: AnyMap) => b?.settings?.heading)
  const whatsapp = useStoreWhatsapp()
  if (!steps.length) return <Hidden preview={preview} name="How ordering works" reason="It has no steps." id={section.id} selected={selected} click={click} />
  const message = String(s.whatsappMessage || '').trim()
  const href = whatsapp && (message ? `${whatsapp}?text=${encodeURIComponent(message)}` : whatsapp)
  return (
    <section className={`mkSection mkSteps ${selected ? 'isSelected' : ''}`} onClick={e => click(section.id, e)}>
      <div className="mkWrap">
        {/* One panel: heading (and the WhatsApp button beside it on computers), then the steps joined by a line.
            On phones the button moves under the steps, full width. */}
        <div className="mkStepsPanel">
          <div className="mkStepsHead">
            <h2>{s.heading || tr('How ordering works')}</h2>
            {s.subheading ? <p>{s.subheading}</p> : null}
          </div>
          <ol className="mkStepList">
            {steps.map((b, i) => (
              <li key={b.id || i}>
                <span className="mkStepNum" aria-hidden="true">{i + 1}</span>
                <b>{b.settings.heading}</b>
                {b.settings.text ? <span className="mkStepText">{b.settings.text}</span> : null}
              </li>
            ))}
          </ol>
          {href && s.whatsappLabel !== '' ? (
            <a className="mkStepsWhatsapp" href={href} target="_blank" rel="noopener noreferrer" onClick={preview ? e => e.preventDefault() : undefined}>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.6-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg>
              {s.whatsappLabel || tr('Order on WhatsApp')}
            </a>
          ) : null}
        </div>
      </div>
    </section>
  )
}

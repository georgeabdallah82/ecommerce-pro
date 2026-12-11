'use client'

import { useEffect, useRef, useState } from 'react'
import { useDialogFocus } from '@/components/use-dialog-focus'
import Link from 'next/link'
import { useI18n } from '@/components/lang-provider'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import StorefrontSections, { ProductCard, QuickView } from '@/components/storefront-sections'
import { useWishlist } from '@/components/use-wishlist'
import { SearchTracker } from '@/components/search-tracker'
import ListingFilters from '@/components/listing-filters'

type AnyMap = Record<string, any>

export default function AliExpressShop({ theme, products, collections, query, sections = [], pagination, suggestion = null, brands = [] }: { theme: AnyMap; products: AnyMap[]; collections: AnyMap[]; query: { q?: string; collection?: string; min?: string; max?: string; sort?: string; page?: string; brand?: string; stock?: string; deal?: string }; sections?: AnyMap[]; pagination?: { page: number; pages: number; total: number }; suggestion?: string | null; brands?: Array<{ name: string; count: number }> }) {
  const { t, count: plural } = useI18n()
  const { wishlist, toggleWish } = useWishlist()
  const [quickProduct, setQuickProduct] = useState<AnyMap | null>(null)
  // On phones the price filter folds away behind a button so products show on the first screen;
  // an active price shows as a chip above the results, so the panel stays closed until asked for.
  const priceActive = Boolean(query.min || query.max)
  const [priceOpen, setPriceOpen] = useState(false)
  // Phones: one "Filter · Sort" row; the filters open in a sheet from the bottom (the price chips, in stock,
  // on sale, brand and a price range), so the first products show on the first screen.
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheetRef = useRef<HTMLDivElement>(null)
  useDialogFocus(sheetOpen, sheetRef)
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheetOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sheetOpen])
  const sort = query.sort || 'newest'
  const cp = theme.collectionPage || {}
  const showFilters = cp.showFilters !== false
  const showSort = cp.showSort !== false
  // Market stores show the page title above the results; the classic design keeps it for screen readers.
  const market = theme.design === 'market'

  // Sorted (and paginated) on the server across the whole catalog.
  const sorted = products
  const total = pagination?.total ?? products.length
  const pageHref = (n: number) => {
    const params = new URLSearchParams(Object.entries(query).filter(([k, v]) => k !== 'page' && v) as [string, string][])
    if (n > 1) params.set('page', String(n))
    const qs = params.toString()
    return qs ? `/shop?${qs}` : '/shop'
  }

  // What is narrowing the list right now, each with a link that drops just that one.
  const without = (...keys: string[]) => {
    const params = new URLSearchParams(Object.entries(query).filter(([k, v]) => v && k !== 'page' && !keys.includes(k)) as [string, string][])
    const qs = params.toString()
    return qs ? `/shop?${qs}` : '/shop'
  }
  const filterHref = (next: { brand?: string; min?: string; max?: string; stock?: string; deal?: string }) => {
    const params = new URLSearchParams()
    const merged: Record<string, string | undefined> = { q: query.q, collection: query.collection, sort: query.sort, ...next }
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v)
    const qs = params.toString()
    return qs ? `/shop?${qs}` : '/shop'
  }
  const activeCollection = collections.find(c => c.slug === query.collection)
  const shownCollections = collections.filter(c => c.count === undefined || Number(c.count) > 0).slice(0, 8)
  const activeFilters = [
    query.q ? { label: t('Search: {query}', { query: query.q }), href: without('q') } : null,
    activeCollection ? { label: activeCollection.name, href: without('collection') } : null,
    priceActive ? { label: t('Price: {min} to {max}', { min: query.min || '0', max: query.max || t('any') }), href: without('min', 'max') } : null,
    query.brand ? { label: t('Brand: {name}', { name: query.brand }), href: without('brand') } : null,
    query.stock === 'in' ? { label: t('In stock'), href: without('stock') } : null,
    query.deal === '1' ? { label: t('On sale'), href: without('deal') } : null,
  ].filter(Boolean) as { label: string; href: string }[]
  // Filters the sheet sets (search and collection have their own places on the page).
  const filterCount = [priceActive, query.brand, query.stock === 'in', query.deal === '1'].filter(Boolean).length

  const priceForm = (sidebar: boolean) => (
    <form method="GET" id={sidebar ? 'shop-price-filter' : undefined} className={sidebar ? `aliPriceFilter ${priceOpen ? 'open' : ''}` : 'aliPriceFilter open aliSheetPrice'}>
      {query.collection && <input type="hidden" name="collection" value={query.collection} />}
      {query.q && <input type="hidden" name="q" value={query.q} />}
      {(['sort', 'brand', 'stock', 'deal'] as const).map(k => query[k] ? <input key={k} type="hidden" name={k} value={query[k]} /> : null)}
      <h3>{t('Price')}</h3>
      <div className="aliPriceInputs">
        <input type="number" name="min" aria-label={t('Minimum price')} placeholder={t('Min')} defaultValue={query.min} min={0} />
        <span>-</span>
        <input type="number" name="max" aria-label={t('Maximum price')} placeholder={t('Max')} defaultValue={query.max} min={0} />
      </div>
      <button type="submit" className="focalButton primary aliPriceApply">{t('Apply')}</button>
    </form>
  )

  return (
    <main className="focalStorefront aliShopPage">
      {query.q ? <SearchTracker query={query.q} /> : null}
      <h1 className={market ? 'aliContainer aliShopTitle' : 'srOnly'}>{query.q ? t('Search results for {query}', { query: query.q }) : collections.find(c => c.slug === query.collection)?.name || t('Shop all products')}</h1>
      <div className={`aliContainer aliShopLayout ${showFilters ? '' : 'noSidebar'}`}>
        {showFilters && (
          <aside className="aliShopSidebar">
            <div className="aliShopCollections">
              <h2>{t('Collections')}</h2>
              <ul className="aliCategoryList">
                <li><Link href="/shop" className={!query.collection ? 'active' : ''}>{t('All collections')}</Link></li>
                {collections.map(c => (
                  <li key={c.id}><Link href={`/shop?collection=${c.slug}`} className={query.collection === c.slug ? 'active' : ''}>{c.name}</Link></li>
                ))}
              </ul>
            </div>
            <button type="button" className={`aliFilterToggle ${priceActive ? 'active' : ''}`} aria-expanded={priceOpen} aria-controls="shop-price-filter" onClick={() => setPriceOpen(open => !open)}>
              <SlidersHorizontal size={15} /> {priceActive ? t('Price: {min} to {max}', { min: query.min || '0', max: query.max || t('any') }) : t('Filter by price')}
            </button>
            {priceForm(true)}
          </aside>
        )}

        <div className="aliShopMain">
          <form method="GET" className="aliShopToolbar">
            {/* Sorting keeps every filter in place. */}
            {(['collection', 'min', 'max', 'q', 'brand', 'stock', 'deal'] as const).map(k => query[k] ? <input key={k} type="hidden" name={k} value={query[k]} /> : null)}
            {showFilters && (
              <button type="button" className={`aliSheetToggle${activeFilters.length ? ' active' : ''}`} aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
                <SlidersHorizontal size={16} aria-hidden="true" /> {t('Filter')}{filterCount > 0 && <span className="aliSheetCount">{filterCount}</span>}
              </button>
            )}
            {showSort && (
              <select name="sort" aria-label={t('Sort products')} defaultValue={sort} onChange={e => e.currentTarget.form?.submit()}>
                <option value="newest">{t('Newest')}</option>
                <option value="bestselling">{t('Best Selling')}</option>
                <option value="rating">{t('Top Rated')}</option>
                <option value="price_asc">{t('Price: low to high')}</option>
                <option value="price_desc">{t('Price: high to low')}</option>
              </select>
            )}          </form>

          {showFilters && <ListingFilters value={query} brands={brands} currency={theme.currency || 'USD'} hrefFor={filterHref} />}
          {activeFilters.length > 0 && (
            <div className="shopActiveFilters">
              {activeFilters.map(f => <Link key={f.href} href={f.href} className="shopFilterChip" aria-label={t('Remove filter: {name}', { name: f.label })}>{f.label} <X size={14} aria-hidden="true" /></Link>)}
              {activeFilters.length > 1 && <Link href="/shop" className="shopFilterClear">{t('Clear all')}</Link>}
            </div>
          )}
          {/* The empty state already says nothing matched; "0 products" above it said it twice. */}
          {total > 0 && <p className="aliResultCount">{plural(total, 'product')}</p>}

          {sorted.length > 0 ? (
            <div className="aliDenseGrid aliShopGrid">
              {sorted.map((p, index) => (
                <ProductCard key={p.id} p={p} theme={theme} onQuickView={setQuickProduct} wishlist={wishlist} toggleWish={toggleWish} eager={index < 4} priority={index === 0} />
              ))}
            </div>
          ) : (
            // No result: say what was searched and offer the way out (a shorter word, or everything).
            <div className="aliEmptyState shopEmpty">
              <Search size={28} aria-hidden="true" />
              <strong>{query.q ? t('No results for "{query}"', { query: query.q }) : t('No products match your filters.')}</strong>
              <p>{query.q ? t('Check the spelling or try a shorter word.') : t('Try another collection or price range.')}</p>
              {query.q && suggestion && <p><Link className="textLink" href={`/shop?q=${encodeURIComponent(suggestion)}`}>{t('Did you mean "{word}"?', { word: suggestion })}</Link></p>}
              <Link className="focalButton primary" href="/shop">{t('See all products')}</Link>
              {/* Not a dead end: the store's categories, one tap away. */}
              {shownCollections.length > 0 && (
                <nav className="shopEmptyCats" aria-label={t('Shop by category')}>
                  {shownCollections.map(c => <Link key={c.id} href={`/collections/${c.slug}`} className="listingChip">{c.name}</Link>)}
                </nav>
              )}
            </div>
          )}

          {pagination && pagination.pages > 1 && (
            <nav aria-label={t('Pages')} style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'center', margin: '28px 0 8px', flexWrap: 'wrap' }}>
              {pagination.page > 1 && <Link className="focalButton secondary" href={pageHref(pagination.page - 1)} rel="prev">{t('Previous')}</Link>}
              <span style={{ fontSize: 14 }}>{t('Page {page} of {pages}', { page: pagination.page, pages: pagination.pages })}</span>
              {pagination.page < pagination.pages && <Link className="focalButton secondary" href={pageHref(pagination.page + 1)} rel="next">{t('Next')}</Link>}
            </nav>
          )}
        </div>
      </div>

      {/* Merchant-addable content appended below the fixed shop layout above --
          see the matching comment in components/aliexpress-product.tsx for
          the pattern this follows. Shared with /collections/[slug]
          (components/aliexpress-collection-detail.tsx), same as their
          settings already are under the Theme tab's "Collection & shop
          pages" category. Reuses this page's own already-fetched
          products/collections, so a product_grid or collection_grid section
          added here needs no extra data fetching of its own. */}
      {sections.length > 0 && <StorefrontSections theme={theme} sections={sections} products={products} collections={collections} />}

      {sheetOpen && showFilters && (
        <div className="aliSheetOverlay" onClick={() => setSheetOpen(false)}>
          <div ref={sheetRef} className="aliFilterSheet" role="dialog" aria-modal="true" aria-label={t('Filter products')} onClick={e => e.stopPropagation()}>
            <div className="aliSheetHead">
              <strong>{t('Filter products')}</strong>
              <button type="button" className="aliSheetClose" onClick={() => setSheetOpen(false)} aria-label={t('Close')}><X size={18} /></button>
            </div>
            <div className="aliSheetBody">
              <ListingFilters value={query} brands={brands} currency={theme.currency || 'USD'} hrefFor={filterHref} />
              {priceForm(false)}
            </div>
            <div className="aliSheetFoot">
              {filterCount > 0 && <Link href={without('min', 'max', 'brand', 'stock', 'deal')} className="aliSheetClear" scroll={false}>{t('Clear all')}</Link>}
              <button type="button" className="focalButton primary aliSheetDone" onClick={() => setSheetOpen(false)}>{t('Show {count}', { count: plural(total, 'product') })}</button>
            </div>
          </div>
        </div>
      )}
      {quickProduct && <QuickView product={quickProduct} theme={theme} onClose={() => setQuickProduct(null)} />}
    </main>
  )
}

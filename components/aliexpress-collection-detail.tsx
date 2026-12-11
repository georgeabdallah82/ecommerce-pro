'use client'

import Link from 'next/link'
import { useI18n } from '@/components/lang-provider'
import { useMemo, useState } from 'react'
import ListingFilters from '@/components/listing-filters'
import { brandFacets, inPriceRange, listingPriceCents, matchesListingFilters, type ListingFilterValue } from '@/lib/listing-filters'
import { ChevronRight } from 'lucide-react'
import StorefrontSections, { ProductCard, QuickView, StoreImage } from '@/components/storefront-sections'
import { useWishlist } from '@/components/use-wishlist'
import { realPhoto } from '@/lib/collection-photo'

type AnyMap = Record<string, any>

export default function AliExpressCollectionDetail({ theme, collection, products, sections = [], zoneCollections = [] }: { theme: AnyMap; collection: AnyMap; products: AnyMap[]; sections?: AnyMap[]; zoneCollections?: AnyMap[] }) {
  const { t, count: plural } = useI18n()
  const { wishlist, toggleWish } = useWishlist()
  const [quickProduct, setQuickProduct] = useState<AnyMap | null>(null)
  const [sort, setSort] = useState('curated')
  const cp = theme.collectionPage || {}
  const showBreadcrumbs = cp.showBreadcrumbs !== false
  const showDescription = cp.showDescription !== false
  const showImage = cp.showImage !== false
  const showSort = cp.showSort !== false

  // Same chips as /shop, filtered here in the browser (the whole collection is already on the page).
  const [filters, setFilters] = useState<ListingFilterValue>({})
  const brands = useMemo(() => brandFacets(products), [products])
  const filtered = useMemo(() => products.filter(p => matchesListingFilters(p, filters) && inPriceRange(listingPriceCents(p), filters)), [products, filters])
  const sorted = useMemo(() => {
    const products = filtered
    if (sort === 'price_asc') return [...products].sort((a, b) => Number(a.basePrice || 0) - Number(b.basePrice || 0))
    if (sort === 'price_desc') return [...products].sort((a, b) => Number(b.basePrice || 0) - Number(a.basePrice || 0))
    if (sort === 'bestselling') return [...products].sort((a, b) => Number(b.soldCount || 0) - Number(a.soldCount || 0))
    if (sort === 'rating') return [...products].sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0))
    return products
  }, [filtered, sort])

  return (
    <main className="focalStorefront aliCollectionPage">
      {showBreadcrumbs && (
        <div className="aliContainer aliBreadcrumbs">
          <Link href="/">{t('Home')}</Link><ChevronRight size={12} className="flipRtl" />
          <Link href="/collections">{t('Collections')}</Link><ChevronRight size={12} className="flipRtl" />
          <span>{collection.name}</span>
        </div>
      )}
      {/* The photo banner needs a photo: without one (or with the stock placeholder) the title stands on its own.
          The product count is in the toolbar below (it was in both places). */}
      {showImage && realPhoto(collection.imageUrl) ? (
        <div className="aliCollectionBanner">
          <StoreImage src={collection.imageUrl} alt={collection.name} eager />
          <div className="aliCollectionBannerOverlay">
            <div className="aliContainer">
              <span className="focalEyebrow">{t('COLLECTION')}</span>
              <h1>{collection.name}</h1>
              {showDescription && collection.description && <p>{collection.description}</p>}
            </div>
          </div>
        </div>
      ) : (
        <header className="aliContainer aliCollectionsHead">
          <span className="focalEyebrow">{t('COLLECTION')}</span>
          <h1>{collection.name}</h1>
          {showDescription && collection.description && <p>{collection.description}</p>}
        </header>
      )}

      <div className="aliContainer">
        <div className="aliCollectionToolbar">
          <span className="focalResultCount" aria-live="polite">{plural(filtered.length, 'product')}</span>
          {showSort && (
            <select value={sort} onChange={e => setSort(e.target.value)} aria-label={t('Sort products')}>
              <option value="curated">{t('Featured')}</option>
              <option value="price_asc">{t('Price: low to high')}</option>
              <option value="price_desc">{t('Price: high to low')}</option>
              <option value="bestselling">{t('Best Selling')}</option>
              <option value="rating">{t('Rating')}</option>
            </select>
          )}
        </div>

        {products.length > 1 && <ListingFilters value={filters} brands={brands} currency={theme.currency || 'USD'} onChange={setFilters} />}
        {/* The product names are h3: this is the level between them and the page's h1, for screen readers. */}
        <h2 className="srOnly">{t('Products')}</h2>
        {sorted.length ? (
          <div className="aliDenseGrid">
            {sorted.map((p, index) => (
              <ProductCard key={p.id} p={p} theme={theme} onQuickView={setQuickProduct} wishlist={wishlist} toggleWish={toggleWish} eager={index < 4} priority={index === 0} />
            ))}
          </div>
        ) : (
          products.length
            ? <p className="aliEmptyState">{t('No products match your filters.')} <button type="button" className="textLink" onClick={() => setFilters({})}>{t('Clear all')}</button></p>
            : <p className="aliEmptyState">{t('No products in this collection yet.')}</p>
        )}
      </div>

      {/* Merchant-addable content appended below the fixed collection layout
          above -- see the matching comment in components/aliexpress-product.tsx
          for the pattern this follows. Shared with /shop (components/
          aliexpress-shop.tsx), same as their settings already are under the
          Theme tab's "Collection & shop pages" category. */}
      {sections.length > 0 && <StorefrontSections theme={theme} sections={sections} products={products} collections={zoneCollections} />}

      {quickProduct && <QuickView product={quickProduct} theme={theme} onClose={() => setQuickProduct(null)} />}
    </main>
  )
}

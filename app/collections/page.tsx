import { db } from '@/lib/prisma'
import { storeAlternates } from '@/lib/lang-alternates'
import { getThemeState } from '@/lib/theme'
import { getUnpublishedProductIds } from '@/lib/sales-channels'
import { Footer } from '@/components/footer'
import AliExpressCollections from '@/components/aliexpress-collections'
import { collectionPhoto } from '@/lib/collection-photo'
import { getSiteSeo, metaText, shareMeta } from '@/lib/seo'
import type { Metadata } from 'next'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function generateMetadata(): Promise<Metadata> {
  const seo = await getSiteSeo().catch(() => null)
  const description = metaText(`Shop by collection at ${seo?.brand || 'our store'}.`)
  return { title: 'Collections', description, alternates: await storeAlternates('/collections'), ...shareMeta({ title: 'Collections', description, url: '/collections', image: seo?.image }) }
}

export default async function Collections() {
  const [{ theme }, unpublishedIds, rawCollections] = await Promise.all([
    getThemeState(),
    getUnpublishedProductIds(),
    db.collection.findMany({
      where: { isActive: true },
      include: { products: { include: { product: { select: { status: true, images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } } } } } } },
      orderBy: { sortOrder: 'asc' },
    }),
  ])
  const unpublished = new Set(unpublishedIds)
  // The admin collection editor lets staff attach any product with no status check, so a
  // DRAFT/ARCHIVED or unpublished-from-storefront product left in a collection must be
  // excluded from the tile count -- the detail page (app/collections/[slug]/page.tsx)
  // already hides these same items, so the index must not advertise a count it can't show.
  const collections = rawCollections.map(({ products, ...c }) => {
    const visible = products.filter(x => x.product?.status === 'ACTIVE' && !unpublished.has(x.productId))
    // A collection without its own picture shows its first product's photo, and with neither, its department's
    // glyph (lib/collection-photo.ts): never the stock placeholder.
    const imageUrl = collectionPhoto(c.imageUrl, visible.map(x => (x.product as any)?.images?.[0]?.url))
    return { ...c, imageUrl, _count: { products: visible.length } }
  })
  return (
    <>
      <AliExpressCollections collections={collections} />
      <Footer theme={theme} />
    </>
  )
}

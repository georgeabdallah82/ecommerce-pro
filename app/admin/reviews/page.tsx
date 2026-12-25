import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import ReviewsAdminShopify from '@/components/reviews-admin-shopify'

export default async function Reviews({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('reviews.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/reviews', await searchParams)
  const rows = await db.review.findMany({ include: { product: { select: { id: true, name: true, slug: true } }, user: { select: { id: true, name: true, email: true } }, order: { select: { id: true, orderNumber: true } } }, orderBy: { createdAt: 'desc' }, take: 500 })
  return <ReviewsAdminShopify key={filtersQuery('/admin/reviews', filters)} filters={filters} initial={JSON.parse(JSON.stringify(rows))} />
}

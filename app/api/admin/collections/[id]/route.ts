import { routeError } from '@/lib/api-error'
import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { json, slugify } from '@/lib/utils'

const IMAGE_ORDER = { sortOrder: 'asc' } as const

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission('collections.view')
    const { id } = await params
    const collection = await db.collection.findUnique({
      where: { id },
      include: {
        products: {
          orderBy: { sortOrder: 'asc' },
          // Only what the collection editor shows (components/collection-editor-shopify.tsx) and the staff app reads:
          // never the cost price, stock or anything else a "view collections" permission should not reveal.
          include: { product: { select: { id: true, name: true, slug: true, sku: true, status: true, basePrice: true, images: { select: { url: true }, orderBy: IMAGE_ORDER, take: 1 } } } },
        },
      },
    })
    if (!collection) return json({ error: 'Collection not found' }, { status: 404 })
    return json({ collection })
  } catch (e) {
    return routeError(e, 'Forbidden', 403)
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('collections.manage')
    const { id } = await params
    const b = await req.json()
    const existing = await db.collection.findUnique({ where: { id } })
    if (!existing) return json({ error: 'Collection not found' }, { status: 404 })

    const data: any = {}
    if (b.name !== undefined) {
      const name = String(b.name).trim()
      if (!name) return json({ error: 'Name required' }, { status: 400 })
      data.name = name
    }
    // An unchanged handle is kept as-is so a live address never moves on its own; a typed one is
    // cleaned, falling back to the name when it cleans to nothing (non-Latin names used to).
    if (b.slug !== undefined && !(String(b.slug) === existing.slug && slugify(existing.slug))) data.slug = slugify(String(b.slug || '')) || slugify(String(b.name || existing.name)) || existing.slug
    if (b.description !== undefined) data.description = b.description ? String(b.description) : null
    if (b.imageUrl !== undefined) data.imageUrl = b.imageUrl ? String(b.imageUrl) : null
    // Search listing: what Google and social previews show for the collection.
    if (b.seoTitle !== undefined) data.seoTitle = String(b.seoTitle || '').trim().slice(0, 120) || null
    if (b.seoDescription !== undefined) data.seoDescription = String(b.seoDescription || '').trim().slice(0, 320) || null
    if (b.isActive !== undefined) data.isActive = Boolean(b.isActive)
    if (b.sortOrder !== undefined) data.sortOrder = Math.trunc(Number(b.sortOrder) || 0)

    const collection = await db.$transaction(async tx => {
      const c = await tx.collection.update({ where: { id }, data })
      if (Array.isArray(b.productIds)) {
        const ids: string[] = Array.from(new Set<string>(b.productIds.map((x: unknown) => String(x)).filter((x: string) => x.length > 0)))
        await tx.collectionProduct.deleteMany({ where: { collectionId: id } })
        if (ids.length) {
          await tx.collectionProduct.createMany({ data: ids.map((productId: string, i: number) => ({ collectionId: id, productId, sortOrder: i })) })
        }
      }
      return c
    })

    await audit(actor.id, 'collection.updated', 'Collection', id, { fields: Object.keys(data), productCount: Array.isArray(b.productIds) ? b.productIds.length : undefined })
    return json({ collection })
  } catch (e) {
    if (e instanceof Error && e.message.includes('Unique constraint')) return json({ error: 'A collection with this handle already exists.' }, { status: 409 })
    return routeError(e, 'Unable to update collection', 400)
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('collections.manage')
    const { id } = await params
    const existing = await db.collection.findUnique({ where: { id } })
    if (!existing) return json({ error: 'Collection not found' }, { status: 404 })
    // CollectionProduct.collectionId is a required field with a declared
    // onDelete: Cascade that MongoDB's schema conversion strips to NoAction
    // (no native FK support) -- clear the join rows ourselves first, matching
    // the intended Cascade semantics, instead of leaving orphaned rows or
    // hitting Prisma's emulated referential-integrity error on delete.
    await db.$transaction(async tx => {
      await tx.collectionProduct.deleteMany({ where: { collectionId: id } })
      await tx.collection.delete({ where: { id } })
    })
    await audit(actor.id, 'collection.deleted', 'Collection', id, { name: existing.name })
    return json({ ok: true })
  } catch (e) {
    return routeError(e, 'Unable to delete collection', 400)
  }
}

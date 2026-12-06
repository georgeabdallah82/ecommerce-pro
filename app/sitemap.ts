import type { MetadataRoute } from 'next'
import { db } from '@/lib/prisma'
import { getUnpublishedProductIds } from '@/lib/sales-channels'
import { languageSettings } from '@/lib/message-lang'
import { localePath } from '@/lib/lang-path'

export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '')
  const unpublishedIds = await getUnpublishedProductIds()
  const [products, collections, pages, posts, languages] = await Promise.all([
    db.product.findMany({ where: { status: 'ACTIVE', id: { notIn: unpublishedIds } }, select: { slug: true, updatedAt: true } }),
    db.collection.findMany({ where: { isActive: true }, select: { slug: true, updatedAt: true } }),
    db.page.findMany({ where: { status: 'PUBLISHED' }, select: { handle: true, updatedAt: true } }),
    db.blogPost.findMany({ where: { status: 'PUBLISHED' }, select: { handle: true, updatedAt: true } }),
    languageSettings(),
  ])
  const entries: { path: string; lastModified: Date }[] = [
    { path: '/', lastModified: new Date() },
    { path: `/shop`, lastModified: new Date() },
    ...(collections.length ? [{ path: `/collections`, lastModified: new Date() }] : []),
    ...(posts.length ? [{ path: `/blog`, lastModified: new Date() }] : []),
    { path: `/privacy-policy`, lastModified: new Date() },
    { path: `/terms-of-service`, lastModified: new Date() },
    { path: `/refund-policy`, lastModified: new Date() },
    ...products.map(p => ({ path: `/product/${p.slug}`, lastModified: p.updatedAt })),
    ...collections.map(c => ({ path: `/collections/${c.slug}`, lastModified: c.updatedAt })),
    ...pages.map(p => ({ path: `/${p.handle}`, lastModified: p.updatedAt })),
    ...posts.map(p => ({ path: `/blog/${p.handle}`, lastModified: p.updatedAt })),
  ]
  // With the Arabic store on, every page is listed twice: its English address and its Arabic one (/ar/...,
  // lib/lang-path.ts), each naming the other, so search engines index both languages.
  if (languages?.arabic !== true) return entries.map(e => ({ url: `${base}${e.path === '/' ? '' : e.path}`, lastModified: e.lastModified }))
  return entries.flatMap(e => {
    const en = `${base}${e.path === '/' ? '' : e.path}`
    const ar = `${base}${localePath(e.path, 'ar')}`
    const alternates = { languages: { en, ar, 'x-default': en } }
    return [{ url: en, lastModified: e.lastModified, alternates }, { url: ar, lastModified: e.lastModified, alternates }]
  })
}

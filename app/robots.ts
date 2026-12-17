import type { MetadataRoute } from 'next'
import { robotsDisallow } from '@/lib/private-paths'

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: robotsDisallow() }],
    sitemap: `${base.replace(/\/$/, '')}/sitemap.xml`,
  }
}

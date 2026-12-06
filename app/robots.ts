import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin/', '/api/', '/account/', '/review/', '/theme-editor-preview', '/ar/account/', '/ar/review/'] }],
    sitemap: `${base.replace(/\/$/, '')}/sitemap.xml`,
  }
}

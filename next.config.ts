import type { NextConfig } from "next"
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare"

// Security headers (nosniff, Referrer-Policy, Permissions-Policy, HSTS, X-Frame-Options) are set
// once, by proxy.ts (lib/security-headers.ts): setting them here as well sent each one twice.
const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
  // node-postgres (lib/prisma.ts uses it for non-Neon databases: local development and CI) loads
  // pg-cloudflare under workerd, but file tracing only copies that package's Node stub, so the
  // Cloudflare build couldn't resolve it. Ship the whole package.
  outputFileTracingIncludes: { '/*': ['./node_modules/pg-cloudflare/**/*'] },
  poweredByHeader: false,
  // Old admin pages that only redirected. Their links and bookmarks keep working through these.
  async redirects() {
    return [
      { source: '/admin/content', destination: '/admin/online-store/theme-editor', permanent: false },
      { source: '/admin/data-transfer', destination: '/admin/products/import', permanent: false },
    ]
  },
}

// Lets `next dev` and `next build` read Cloudflare bindings through a stand-in Worker. That stand-in is not worker.ts,
// so during the build wrangler warns that LIVE_CHAT's class "LiveChatHub" is not exported. It is (worker.ts), and the
// real deploy binds it: harmless, checked 2026-12-24 (docs/deploy-check-2026-12.md).
initOpenNextCloudflareForDev()

export default nextConfig

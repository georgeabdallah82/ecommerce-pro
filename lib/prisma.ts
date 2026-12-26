import { PrismaClient } from '@prisma/client'
import { PrismaNeon, PrismaNeonHTTP } from '@prisma/adapter-neon'
import { PrismaPg } from '@prisma/adapter-pg'
import { dbStatsFor, queryEnded, queryStarted, type DbRequestStats } from '@/lib/db-request-stats'
import { DatabaseTimeoutError, isDatabaseTimeout } from '@/lib/db-timeout'
export { DatabaseTimeoutError, isDatabaseTimeout }
import type { SqlDriverAdapter, SqlDriverAdapterFactory, SqlQuery, Transaction } from '@prisma/driver-adapter-utils'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { defaultTheme, defaultSections, defaultNavigation } from './theme-defaults'

const globalForPrisma = globalThis as unknown as { prisma?: any }

// Pre-seeded in-memory mock store for resilient operation when database is offline or unprovisioned
const mockProducts = [
  {
    id: 'prod-1',
    name: 'Essential Starter Kit',
    slug: 'essential-starter-kit',
    basePrice: 3900,
    compareAtPrice: 4900,
    sku: 'SKU-001',
    status: 'ACTIVE',
    featured: true,
    shortDescription: 'Thoughtfully selected essentials with a clean, premium presentation.',
    description: 'Designed for modern lifestyles, the Essential Starter Kit brings together elevated craftsmanship and daily utility.',
    images: [
      { id: 'img-1', url: 'https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=800&q=80', alt: 'Essential Starter Kit', sortOrder: 0 },
      { id: 'img-1b', url: 'https://images.unsplash.com/photo-1583394838336-acd977736f90?auto=format&fit=crop&w=800&q=80', alt: 'Essential Starter Kit Detail', sortOrder: 1 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-1', quantity: 48, lowStockThreshold: 5, locationId: null, location: null }],
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  },
  {
    id: 'prod-2',
    name: 'Everyday Home Set',
    slug: 'everyday-home-set',
    basePrice: 5900,
    compareAtPrice: 6900,
    sku: 'SKU-002',
    status: 'ACTIVE',
    featured: true,
    shortDescription: 'Practical and elegant home goods built for timeless aesthetics.',
    description: 'A curated suite of functional accents designed to enrich your space with organic textures and thoughtful details.',
    images: [
      { id: 'img-2', url: 'https://images.unsplash.com/photo-1583394838336-acd977736f90?auto=format&fit=crop&w=800&q=80', alt: 'Everyday Home Set', sortOrder: 0 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-2', quantity: 36, lowStockThreshold: 5, locationId: null, location: null }],
    createdAt: new Date('2025-01-02'),
    updatedAt: new Date('2025-01-02'),
  },
  {
    id: 'prod-3',
    name: 'Premium Care Bundle',
    slug: 'premium-care-bundle',
    basePrice: 7900,
    compareAtPrice: 9500,
    sku: 'SKU-003',
    status: 'ACTIVE',
    featured: false,
    shortDescription: 'An exclusive collection of personal care essentials for discerning users.',
    description: 'Formulated with sustainable ingredients and packaged in refillable, minimalist vessels.',
    images: [
      { id: 'img-3', url: 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=800&q=80', alt: 'Premium Care Bundle', sortOrder: 0 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-3', quantity: 24, lowStockThreshold: 5, locationId: null, location: null }],
    createdAt: new Date('2025-01-03'),
    updatedAt: new Date('2025-01-03'),
  },
  {
    id: 'prod-4',
    name: 'Smart Organizer',
    slug: 'smart-organizer',
    basePrice: 2900,
    compareAtPrice: null,
    sku: 'SKU-004',
    status: 'ACTIVE',
    featured: false,
    shortDescription: 'Streamlined desktop and home organizer with minimalist finish.',
    description: 'Precision-machined compartments keep workspaces uncluttered and essentials always within reach.',
    images: [
      { id: 'img-4', url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=80', alt: 'Smart Organizer', sortOrder: 0 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-4', quantity: 50, lowStockThreshold: 10, locationId: null, location: null }],
    createdAt: new Date('2025-01-04'),
    updatedAt: new Date('2025-01-04'),
  },
  {
    id: 'prod-5',
    name: 'Daily Essentials Pack',
    slug: 'daily-essentials-pack',
    basePrice: 4500,
    compareAtPrice: 5500,
    sku: 'SKU-005',
    status: 'ACTIVE',
    featured: true,
    shortDescription: 'Everyday carry essentials packaged in a sustainable compact case.',
    description: 'Durable, weather-resistant materials built to endure daily transit while looking effortless.',
    images: [
      { id: 'img-5', url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80', alt: 'Daily Essentials Pack', sortOrder: 0 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-5', quantity: 30, lowStockThreshold: 5, locationId: null, location: null }],
    createdAt: new Date('2025-01-05'),
    updatedAt: new Date('2025-01-05'),
  },
  {
    id: 'prod-6',
    name: 'Signature Value Box',
    slug: 'signature-value-box',
    basePrice: 9900,
    compareAtPrice: 12000,
    sku: 'SKU-006',
    status: 'ACTIVE',
    featured: false,
    shortDescription: 'Our signature flagship package with all essentials included.',
    description: 'The ultimate gift set containing our entire range of award-winning staples.',
    images: [
      { id: 'img-6', url: 'https://images.unsplash.com/photo-1572635196237-14b3f281503f?auto=format&fit=crop&w=800&q=80', alt: 'Signature Value Box', sortOrder: 0 },
    ],
    collections: [],
    variants: [],
    inventory: [{ id: 'inv-6', quantity: 15, lowStockThreshold: 3, locationId: null, location: null }],
    createdAt: new Date('2025-01-06'),
    updatedAt: new Date('2025-01-06'),
  },
]

const mockCollections: any[] = [
  {
    id: 'col-best-sellers',
    name: 'Best Sellers',
    slug: 'best-sellers',
    description: 'Our most popular essentials',
    sortOrder: 0,
    imageUrl: 'https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=800&q=80',
    isActive: true,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  },
  {
    id: 'col-featured',
    name: 'Featured',
    slug: 'featured',
    description: 'Curated products',
    sortOrder: 1,
    imageUrl: null,
    isActive: true,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  },
  {
    id: 'col-home-essentials',
    name: 'Home Essentials',
    slug: 'home-essentials',
    description: 'Practical everyday products',
    sortOrder: 2,
    imageUrl: null,
    isActive: true,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  },
]
// CollectionProduct join rows live in their own top-level array with collectionId/productId
// foreign keys, joined back onto whichever side asked for it at read time (see
// deriveCollectionProducts/deriveProductCollections below) -- the same pattern
// deriveMockProductVariants/derivePurchaseOrderItems already use -- rather than the
// previous static, once-computed `products` array embedded on the seed collection, which
// never changed when a product's `featured` flag changed or a collectionProduct row was
// written (it never was, since collectionProduct itself had zero mock backing before this).
const mockCollectionProducts: any[] = [
  ...mockProducts.filter((p: any) => p.featured).map((p: any, i: number) => ({ id: `colprod-seed-${i}`, collectionId: 'col-best-sellers', productId: p.id, sortOrder: i })),
  ...['prod-1', 'prod-3', 'prod-5', 'prod-6'].map((id, i) => ({ id: `colprod-featured-${i}`, collectionId: 'col-featured', productId: id, sortOrder: i })),
  ...['prod-2', 'prod-4'].map((id, i) => ({ id: `colprod-home-${i}`, collectionId: 'col-home-essentials', productId: id, sortOrder: i })),
]
function deriveCollectionProducts(collectionId: string) {
  return mockCollectionProducts.filter((cp: any) => cp.collectionId === collectionId).sort((a: any, b: any) => a.sortOrder - b.sortOrder)
}
function deriveProductCollections(productId: string) {
  return mockCollectionProducts.filter((cp: any) => cp.productId === productId)
}
function withMockProductJoin(product: any) {
  return {
    ...product,
    images: [...(product.images || [])].sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    variants: deriveMockProductVariants(product.id),
    inventory: deriveMockProductInventory(product.id, false),
    collections: joinProductCollections(product.id, { include: { collection: true } }),
  }
}
// Shared by collection.findMany/findUnique's `include.products` -- joins each CollectionProduct
// row's `.product` (the full product, same shape product.findUnique already returns) only when
// actually requested, and honors the `where.productId.notIn` filter the storefront collection
// page uses to hide unpublished products from a collection listing.
function joinCollectionProducts(collectionId: string, productsArg: any) {
  let rows = deriveCollectionProducts(collectionId)
  const notIn: string[] | undefined = productsArg?.where?.productId?.notIn
  if (notIn) { const excluded = new Set(notIn); rows = rows.filter((r: any) => !excluded.has(r.productId)) }
  const wantsProduct = productsArg && typeof productsArg === 'object' && (productsArg.include?.product || productsArg.select?.product)
  if (!wantsProduct) return rows.map((r: any) => ({ ...r }))
  return rows.map((r: any) => {
    const product = mockProducts.find((p: any) => p.id === r.productId)
    return { ...r, product: product ? withMockProductJoin(product) : null }
  })
}
// Shared by product.findMany/findUnique's `include.collections` -- the reverse join, used by
// the theme editor's collection-filtered product_grid/product_carousel sections.
function joinProductCollections(productId: string, collectionsArg: any) {
  const rows = deriveProductCollections(productId)
  const wantsCollection = collectionsArg && typeof collectionsArg === 'object' && (collectionsArg.include?.collection || collectionsArg.select?.collection)
  if (!wantsCollection) return rows.map((r: any) => ({ ...r }))
  return rows.map((r: any) => ({ ...r, collection: mockCollections.find((c: any) => c.id === r.collectionId) || null }))
}

// Hash for the README-documented default seed password 'ChangeMe123!'. The
// previous hash here didn't actually match either candidate password it
// claimed to, so the mock admin account was never loginable in local dev.
const defaultAdminHash = '$2b$10$/W2erNHQLpGmyCqMv3V6/O1YUf.kibZXLWMXM0jT4rCmES1z8xMpe'

const mockUsers = [
  {
    id: 'usr-admin-1',
    name: 'Store Admin',
    email: 'admin@example.com',
    role: 'SUPER_ADMIN',
    isActive: true,
    passwordHash: defaultAdminHash,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    lastLoginAt: new Date(),
  },
  {
    id: 'usr-customer-1',
    name: 'Demo Customer',
    email: 'customer@example.com',
    role: 'CUSTOMER',
    isActive: true,
    passwordHash: defaultAdminHash,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    lastLoginAt: null,
  },
]

const mockSettings = new Map<string, string>([
  ['theme.config', JSON.stringify(defaultTheme)],
  ['theme.sections', JSON.stringify(defaultSections)],
  ['navigation.main', JSON.stringify(defaultNavigation)],
  ['store.name', process.env.NEXT_PUBLIC_BRAND_NAME || 'Ecommerce Pro'],
  ['store.currency', process.env.NEXT_PUBLIC_CURRENCY || 'USD'],
  ['store.country', process.env.NEXT_PUBLIC_COUNTRY || 'US'],
  ['checkout.freeShippingThreshold', '50'],
  ['checkout.taxRatePercent', '0'],
  ['storefront_note', 'Free shipping on orders over $50.'],
])

const mockOrders: any[] = []
// PaymentTransaction has no standalone backing array -- every real row lives nested on its
// parent order's `.paymentTransactions` (the same array `order.findUnique({include:
// {paymentTransactions:true}})` already reads), matching how the order-nested `create`
// shorthand expands them at order-creation time. A standalone `tx.paymentTransaction.create/
// findFirst/findUnique/update()` -- used throughout checkout, refunds, returns, order-edits,
// cancellation and the areeba gateway integration -- searches/mutates that same array rather
// than a second, easily-desynced source of truth.
function findMockPaymentTransaction(where: any) {
  for (const order of mockOrders) {
    const list: any[] = order.paymentTransactions || []
    for (const t of list) {
      if (where.id !== undefined && t.id !== where.id) continue
      if (where.orderId !== undefined && t.orderId !== where.orderId) continue
      if (where.provider !== undefined && t.provider !== where.provider) continue
      if (where.externalId !== undefined && t.externalId !== where.externalId) continue
      if (where.status?.in && !where.status.in.includes(t.status)) continue
      return { order, transaction: t }
    }
  }
  return null
}
function findMockPaymentTransactions(where: any) {
  const results: { order: any; transaction: any }[] = []
  for (const order of mockOrders) {
    const list: any[] = order.paymentTransactions || []
    for (const t of list) {
      if (where.id !== undefined && t.id !== where.id) continue
      if (where.orderId !== undefined && t.orderId !== where.orderId) continue
      if (where.provider !== undefined && t.provider !== where.provider) continue
      if (where.externalId !== undefined && t.externalId !== where.externalId) continue
      if (where.status?.in && !where.status.in.includes(t.status)) continue
      results.push({ order, transaction: t })
    }
  }
  return results
}
const mockCoupons = [
  {
    id: 'cp-welcome10',
    code: 'WELCOME10',
    isAutomatic: false,
    type: 'PERCENTAGE',
    value: 10,
    maxUses: 100,
    usedCount: 0,
    isActive: true,
    firstOrderOnly: true,
    createdAt: new Date('2025-01-01'),
  },
]

const mockShippingZones: any[] = [
  {
    id: 'zone-standard',
    name: 'Standard Worldwide',
    countries: '*',
    regions: null,
    isActive: true,
    createdAt: new Date('2025-01-01'),
    rates: [
      { id: 'rate-1', zoneId: 'zone-standard', name: 'Standard delivery', price: 500, freeAbove: 5000, estimatedDays: 3, isActive: true },
    ],
  },
]

const mockRateLimitBuckets = new Map<string, { id: string; key: string; count: number; resetAt: Date }>()
const mockAdminLoginLockouts = new Map<string, { id: string; email: string; failedCount: number; lockedUntil: Date | null; updatedAt: Date }>()
const mockThemeVersions: Array<{ id: string; theme: string; sections: string; navigation: string; createdAt: Date; createdBy: string | null }> = []
// Locations/sales channels/webhooks/API credentials all start empty (no seed
// data) and are populated only through their admin CRUD routes -- unlike the
// generic fallback below, these arrays are actually mutated on create/update/
// delete so the admin operations hub's forms round-trip in local dev.
const mockStoreLocations: any[] = []
const mockSalesChannels: any[] = []
const mockWebhookEndpoints: any[] = []
const mockApiCredentials: any[] = []
const mockTaxRates: any[] = []
const mockFulfillments: any[] = []
const mockFulfillmentLines: any[] = []
const mockCustomerTags: any[] = []
const mockCustomerTagMembers: any[] = []
const mockCustomerSegments: any[] = []
const mockCustomerSegmentMembers: any[] = []
const mockWalletTransactions: any[] = []
const mockAbandonedCheckouts: any[] = []
const mockCoinTransactions: any[] = []
const mockGiftCards: any[] = []
const mockInventoryItems: any[] = []
// product.create/update/delete now derive `inventory`/`variants` dynamically from
// mockInventoryItems/mockProductVariants (source of truth, same as mockReviews already
// was for `reviews`) instead of a static array embedded on the product row -- seed this
// from the seed products' own embedded `inventory` so their stock numbers don't regress
// to empty the moment that derivation replaces the old always-stale embedded field.
for (const seedProduct of mockProducts) {
  for (const inv of seedProduct.inventory || []) mockInventoryItems.push({ ...inv, productId: seedProduct.id, variantId: (inv as any).variantId ?? null, reserved: (inv as any).reserved ?? 0 })
}
const mockProductVariants: any[] = []
const mockWishlistItems: any[] = []
const mockReviews: any[] = []
const mockBlogs: any[] = []
const mockBlogPosts: any[] = []
const mockPages: any[] = []
const mockRedirects: any[] = []
const mockOrderEdits: any[] = []
const mockDeliveryTracking: any[] = []
const mockProductPublications: any[] = []
const mockMetafieldDefinitions: any[] = []
const mockMetafieldValues: any[] = []
const mockMediaAssets: any[] = []
const mockInventoryTransfers: any[] = []
const mockPasswordResetTokens: any[] = []
// order.items/.events already generate ids with this prefix (see order.create's/order.update's
// own nested-write expansion below) -- orderItem/orderEvent, as standalone top-level model
// accessors used by the order-edit commit flow (and, for orderItem, the sold-count/verified-
// purchase features), operate on those SAME embedded arrays rather than a separate array, so
// reads through either path (db.order.findUnique's .items/.events or db.orderItem/orderEvent
// directly) always agree.
function genOrderChildId() { return `orderitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }
const mockAuditLogs: any[] = []
const mockInventoryMovements: any[] = []
const mockAddresses: any[] = []
const mockReturnRequests: any[] = []
const mockNotifications: any[] = []
const mockDraftOrders: any[] = []
// PurchaseOrderItem rows live in their own top-level array with a `purchaseOrderId` foreign
// key, joined back onto the parent at read time (see derivePurchaseOrderItems below) -- the
// same pattern deriveMockProductVariants/deriveMockProductInventory already use, rather than
// embedding items on the parent -- because purchaseOrderItem.update is called with only the
// item's own id (never a purchaseOrderId), and purchaseOrderItem.findMany is called directly
// with a `where.purchaseOrderId` filter, both of which a real top-level array serves naturally.
const mockPurchaseOrders: any[] = []
const mockPurchaseOrderItems: any[] = []
function derivePurchaseOrderItems(purchaseOrderId: string) {
  return mockPurchaseOrderItems.filter((x: any) => x.purchaseOrderId === purchaseOrderId)
}
// Mirrors the two rows prisma/seed.ts actually seeds -- unlike the operational arrays above,
// this is real storefront content (the announcement bar / trust strip the homepage renders),
// so it starts populated instead of empty, matching mockSettings' theme.config/theme.sections.
const mockHomepageBlocks: any[] = [
  { id: 'block-announcement-1', type: 'announcement', title: 'Free delivery on qualifying orders.', subtitle: null, contentJson: JSON.stringify({ text: 'Free delivery on qualifying orders.' }), isActive: true, sortOrder: 0, createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01') },
  { id: 'block-trust-1', type: 'trust', title: 'Built for a better everyday', subtitle: 'Fast delivery, simple checkout, helpful support.', contentJson: JSON.stringify({}), isActive: true, sortOrder: 1, createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01') },
]

// Matches the storefront's product text-search field filters -- {contains, mode?} --
// against a single mock product field. Real Prisma/Mongo does this server-side;
// the mock has to reimplement it by hand since it never reaches a real database.
function mockFieldContains(value: unknown, condition: any): boolean {
  const contains = condition?.contains
  if (typeof contains !== 'string' || typeof value !== 'string') return false
  return condition?.mode === 'insensitive'
    ? value.toLowerCase().includes(contains.toLowerCase())
    : value.includes(contains)
}

// Shared by product findMany/findUnique -- inventoryItem.create/update already have real
// mock backing (mockInventoryItems), but nothing joined them back onto a product's own
// `.inventory`/`.variants` fields, which stayed whatever was embedded at seed time and
// never changed. Deriving them fresh on every read is what actually makes a newly created
// or edited product's stock/variants show up again, mirroring how `reviews` already works.
function withMockLocation(inv: any) {
  return { ...inv, location: inv.locationId ? mockStoreLocations.find((l: any) => l.id === inv.locationId) || null : null }
}
// Shared by inventoryItem's findUnique/findUniqueOrThrow/findMany -- the admin Inventory
// page and the manual-adjustment route's post-write re-read both request product/variant/
// location/movements the same way, so a single item's relations are joined once here rather
// than duplicating the logic (and risking it drifting) across each dispatch method.
function joinMockInventoryItem(item: any, includeOrSelect: any) {
  const arg = includeOrSelect || {}
  const result: any = { ...item }
  if (arg.product) result.product = mockProducts.find((p: any) => p.id === item.productId) || null
  if (arg.variant) result.variant = item.variantId ? mockProductVariants.find((v: any) => v.id === item.variantId) || null : null
  if (arg.location) result.location = item.locationId ? mockStoreLocations.find((l: any) => l.id === item.locationId) || null : null
  if (arg.movements) {
    let moves = mockInventoryMovements.filter((m: any) => m.inventoryId === item.id)
    const movementsArg = arg.movements
    if (movementsArg?.orderBy?.createdAt === 'desc') moves = moves.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
    else if (movementsArg?.orderBy?.createdAt === 'asc') moves = moves.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
    if (movementsArg?.take) moves = moves.slice(0, movementsArg.take)
    result.movements = moves
  }
  return result
}
function deriveMockProductVariants(productId: string) {
  return mockProductVariants
    .filter((v: any) => v.productId === productId)
    .map((v: any) => ({ ...v, inventory: mockInventoryItems.filter((i: any) => i.variantId === v.id).map(withMockLocation) }))
}
function deriveMockProductInventory(productId: string, sharedOnly: boolean) {
  let rows = mockInventoryItems.filter((i: any) => i.productId === productId)
  if (sharedOnly) rows = rows.filter((i: any) => i.variantId == null)
  return rows.map(withMockLocation)
}

// Shared by auditLog findMany/count so the activity log's search box and its total count
// (used for pagination) always agree on what matches. `actor: { is: { email/name: ... } } }`
// is a nested-relation filter -- there's no separate mockAuditLogs.actor field to filter on
// directly, so it has to resolve the actor from mockUsers first, same idea as the inventoryItem
// findMany branch already does for its own `include.product`/`include.variant`.
function filterMockAuditLogs(where: any) {
  let list = [...mockAuditLogs]
  if (where?.entity) list = list.filter((x: any) => x.entity === where.entity)
  if (Array.isArray(where?.OR)) {
    list = list.filter((x: any) => where.OR.some((cond: any) => {
      if (cond.actor?.is) {
        const actor = mockUsers.find((u: any) => u.id === x.actorId)
        return Object.entries(cond.actor.is).some(([field, sub]) => mockFieldContains((actor as any)?.[field], sub))
      }
      return Object.entries(cond).some(([field, sub]) => mockFieldContains((x as any)[field], sub))
    }))
  }
  return list
}

function getMockHandler(model: string) {
  const handler = {
    findMany: async (args?: any) => {
      if (model === 'product') {
        let list = [...mockProducts]
        if (args?.where?.status) list = list.filter((p) => p.status === args.where.status)
        if (args?.where?.featured !== undefined) list = list.filter((p) => p.featured === args.where.featured)
        if (args?.where?.slug) list = list.filter((p) => p.slug === args.where.slug)
        if (args?.where?.id?.in) { const ids = new Set(args.where.id.in); list = list.filter((p) => ids.has(p.id)) }
        // The storefront's unpublished-product exclusion (getUnpublishedProductIds) and checkout's
        // availability re-check both key off this -- without it, a product hidden from every sales
        // channel stayed fully purchasable and visible on the homepage/shop/PDP/sitemap/related
        // products.
        if (args?.where?.id?.notIn) { const ids = new Set(args.where.id.notIn); list = list.filter((p) => !ids.has(p.id)) }
        if (args?.where?.id?.not !== undefined) list = list.filter((p) => p.id !== args.where.id.not)
        if (args?.where?.giftCard !== undefined) list = list.filter((p) => Boolean((p as any).giftCard) === args.where.giftCard)
        if (args?.where?.publishedAt === null) list = list.filter((p: any) => p.publishedAt == null)
        if (args?.where?.basePrice?.gte !== undefined) list = list.filter((p) => p.basePrice >= args.where.basePrice.gte)
        if (args?.where?.basePrice?.lte !== undefined) list = list.filter((p) => p.basePrice <= args.where.basePrice.lte)
        if (Array.isArray(args?.where?.OR)) {
          const conditions: any[] = args.where.OR
          list = list.filter((p) => conditions.some((cond) => Object.entries(cond).some(([field, sub]) => mockFieldContains((p as any)[field], sub))))
        }
        // The admin products list's sort dropdown (name/price/created/updated, asc or desc)
        // passes a single {field: dir} clause, but the homepage, /api/products, and the
        // product-detail page's related-products rail all pass Prisma's array-clause shorthand
        // (e.g. [{featured:'desc'},{createdAt:'desc'}]) -- treating that array as a single
        // object made `Object.entries(orderBy)[0]` read the index '0' as the field (never a
        // real property, so always undefined on both sides) and the clause object itself as
        // `dir` (never `=== 'desc'`), degenerating the whole sort into a no-op. Normalizing to
        // an array of clauses and applying them least-significant-first (stable sort) is the
        // same pattern collection findMany already uses for real multi-key sorts.
        const orderClauses = Array.isArray(args?.orderBy) ? args.orderBy : args?.orderBy ? [args.orderBy] : []
        for (const clause of [...orderClauses].reverse()) {
          const [field, dir] = Object.entries(clause)[0] as [string, string]
          list = [...list].sort((a: any, b: any) => {
            const av = a[field]; const bv = b[field]
            const cmp = av instanceof Date && bv instanceof Date ? av.getTime() - bv.getTime() : av < bv ? -1 : av > bv ? 1 : 0
            return dir === 'desc' ? -cmp : cmp
          })
        }
        // The admin products list's pagination relies on this -- without it, every page past
        // page 1 returned the same first `take` products instead of the next slice.
        if (args?.skip) list = list.slice(args.skip)
        if (args?.take) list = list.slice(0, args.take)
        // The public /api/products and /api/v1/products routes request these via `select`
        // (Prisma's other, equally valid way to request a relation) rather than `include` --
        // without also checking select here, both routes silently got back whatever stale
        // variants/collections were embedded on the product at creation time instead of a real
        // join, so the theme editor's collection-filtered sections and the partner product feed
        // both saw empty collections/variants for every product.
        const wantsVariants = args?.include?.variants || args?.select?.variants
        const wantsInventory = args?.include?.inventory || args?.select?.inventory
        if (wantsVariants || wantsInventory) {
          list = list.map((p: any) => ({
            ...p,
            variants: wantsVariants ? deriveMockProductVariants(p.id) : p.variants,
            inventory: wantsInventory ? deriveMockProductInventory(p.id, false) : p.inventory,
          }))
        }
        const collectionsArg = args?.include?.collections || args?.select?.collections
        if (collectionsArg) list = list.map((p: any) => ({ ...p, collections: joinProductCollections(p.id, collectionsArg) }))
        return list
      }
      if (model === 'metafieldDefinition') {
        let list = [...mockMetafieldDefinitions]
        if (args?.where?.ownerType) list = list.filter((x: any) => x.ownerType === args.where.ownerType)
        const orderBy = args?.orderBy
        const orderKeys = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []
        for (const key of [...orderKeys].reverse()) {
          if (key.ownerType === 'asc') list = [...list].sort((a: any, b: any) => a.ownerType.localeCompare(b.ownerType))
          else if (key.namespace === 'asc') list = [...list].sort((a: any, b: any) => a.namespace.localeCompare(b.namespace))
          else if (key.key === 'asc') list = [...list].sort((a: any, b: any) => a.key.localeCompare(b.key))
        }
        return list
      }
      if (model === 'mediaAsset') {
        let list = [...mockMediaAssets]
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        return list
      }
      if (model === 'inventoryTransfer') {
        let list = [...mockInventoryTransfers]
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        const includeArg = args?.include
        if (includeArg?.fromLocation) list = list.map((t: any) => ({ ...t, fromLocation: t.fromLocationId ? mockStoreLocations.find((l: any) => l.id === t.fromLocationId) || null : null }))
        if (includeArg?.toLocation) list = list.map((t: any) => ({ ...t, toLocation: t.toLocationId ? mockStoreLocations.find((l: any) => l.id === t.toLocationId) || null : null }))
        return list
      }
      if (model === 'collection') {
        let list = [...mockCollections]
        const w = args?.where || {}
        if (w.isActive !== undefined) list = list.filter((c: any) => c.isActive === w.isActive)
        if (w.id?.in) { const ids = new Set(w.id.in); list = list.filter((c: any) => ids.has(c.id)) }
        const orderBy = args?.orderBy
        const orderKeys = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []
        for (const key of [...orderKeys].reverse()) {
          if (key.sortOrder === 'asc') list = [...list].sort((a: any, b: any) => a.sortOrder - b.sortOrder)
          else if (key.updatedAt === 'desc') list = [...list].sort((a: any, b: any) => b.updatedAt.getTime() - a.updatedAt.getTime())
          else if (key.name === 'asc') list = [...list].sort((a: any, b: any) => a.name.localeCompare(b.name))
        }
        if (args?.include?._count?.select?.products) list = list.map((c: any) => ({ ...c, _count: { ...(c._count || {}), products: deriveCollectionProducts(c.id).length } }))
        if (args?.include?.products) list = list.map((c: any) => ({ ...c, products: joinCollectionProducts(c.id, args.include.products) }))
        return list
      }
      if (model === 'order') {
        let list = [...mockOrders]
        const w = args?.where || {}
        if (w.createdAt?.gte) list = list.filter((o) => new Date(o.createdAt) >= new Date(w.createdAt.gte))
        if (w.createdAt?.lt) list = list.filter((o) => new Date(o.createdAt) < new Date(w.createdAt.lt))
        if (w.status?.not) list = list.filter((o) => o.status !== w.status.not)
        else if (typeof w.status === 'string') list = list.filter((o) => o.status === w.status)
        // The reservation-expiry cron (app/api/internal/release-expired-reservations) leans on
        // this to exclude orders whose payment already resolved (PAID/PARTIALLY_REFUNDED/
        // REFUNDED) from its cancellation candidates -- without it every PENDING order looked
        // eligible regardless of whether it had actually been paid.
        if (w.paymentStatus?.notIn) { const excluded = new Set(w.paymentStatus.notIn); list = list.filter((o) => !excluded.has(o.paymentStatus)) }
        else if (typeof w.paymentStatus === 'string') list = list.filter((o) => o.paymentStatus === w.paymentStatus)
        if (w.couponCode?.not === null) list = list.filter((o) => o.couponCode != null)
        if (w.userId?.in) { const ids = new Set(w.userId.in); list = list.filter((o) => ids.has(o.userId)) }
        if (typeof w.userId === 'string') list = list.filter((o) => o.userId === w.userId)
        // The admin orders list's search box builds where.OR over orderNumber/email/phone plus
        // a nested user.is.name relation filter -- without this, typing anything into the
        // search box returned the full unfiltered order list instead of matches.
        if (Array.isArray(w.OR)) {
          list = list.filter((o: any) => w.OR.some((cond: any) => {
            if (cond.user?.is?.name) {
              const user = mockUsers.find((u: any) => u.id === o.userId)
              return mockFieldContains(user?.name, cond.user.is.name)
            }
            return Object.entries(cond).some(([field, sub]) => mockFieldContains(o[field], sub))
          }))
        }
        if (args?.distinct?.includes('userId')) { const seen = new Set(); list = list.filter((o) => { if (seen.has(o.userId)) return false; seen.add(o.userId); return true }) }
        if (args?.orderBy?.createdAt === 'asc') list = list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        else if (args?.orderBy?.createdAt === 'desc') list = list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        // The admin orders list's pagination relies on this -- without it, every page past
        // page 1 returned the same first `take` orders instead of the next slice.
        if (args?.skip) list = list.slice(args.skip)
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'coupon') {
        let list = [...mockCoupons]
        if (args?.where?.isActive !== undefined) list = list.filter((x) => x.isActive === args.where.isActive)
        if (args?.where?.isAutomatic !== undefined) list = list.filter((x) => Boolean(x.isAutomatic) === args.where.isAutomatic)
        if (args?.where?.code?.in) { const codes = new Set(args.where.code.in); list = list.filter((x) => codes.has(x.code)) }
        return list
      }
      if (model === 'shippingZone') {
        let list = [...mockShippingZones]
        const w = args?.where || {}
        if (w.isActive !== undefined) list = list.filter((x: any) => x.isActive === w.isActive)
        if (args?.orderBy?.name === 'asc') list = list.sort((a: any, b: any) => a.name.localeCompare(b.name))
        const ratesArg = args?.include?.rates
        if (ratesArg) {
          list = list.map((z: any) => {
            let rates = [...(z.rates || [])]
            if (ratesArg?.where?.isActive !== undefined) rates = rates.filter((r: any) => r.isActive === ratesArg.where.isActive)
            if (ratesArg?.orderBy?.price === 'asc') rates = rates.sort((a: any, b: any) => a.price - b.price)
            return { ...z, rates }
          })
        }
        return list
      }
      if (model === 'user') {
        let list = [...mockUsers]
        // The admin Users page, its API, and lib/push's staff-alert targeting all pass
        // role: { not: 'CUSTOMER' } to find staff accounts -- without this, the plain-equality
        // check below always compared a string role to that object and matched nothing, so
        // every one of those silently returned an empty staff list.
        if (args?.where?.role?.not !== undefined) list = list.filter((u) => u.role !== args.where.role.not)
        else if (args?.where?.role !== undefined) list = list.filter((u) => u.role === args.where.role)
        if (args?.where?.isActive !== undefined) list = list.filter((u) => u.isActive === args.where.isActive)
        if (args?.where?.id?.in) { const ids = new Set(args.where.id.in); list = list.filter((u) => ids.has(u.id)) }
        if (args?.where?.createdAt?.gte) list = list.filter((u) => new Date(u.createdAt) >= new Date(args.where.createdAt.gte))
        if (args?.where?.createdAt?.lt) list = list.filter((u) => new Date(u.createdAt) < new Date(args.where.createdAt.lt))
        // The admin Customers list's search box builds where.OR over name/email/phone --
        // without this, typing anything into the search box returned the full unfiltered
        // customer list instead of matches, same gap order's own findMany already had to fix.
        if (Array.isArray(args?.where?.OR)) {
          list = list.filter((u: any) => args.where.OR.some((cond: any) => Object.entries(cond).some(([field, sub]) => mockFieldContains(u[field], sub))))
        }
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        else if (args?.orderBy?.createdAt === 'asc') list = list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        // The admin customers list's pagination relies on this -- without it, every page past
        // page 1 returned the same first `take` customers instead of the next slice.
        if (args?.skip) list = list.slice(args.skip)
        if (args?.take) list = list.slice(0, args.take)
        // The admin customers list's Orders/Reviews columns and its "repeat customers" stat both
        // read _count off each row -- without deriving it from the real mockOrders/mockReviews
        // arrays, every customer showed 0 orders and 0 reviews no matter their real history.
        const countArg = args?.select?._count?.select || args?.include?._count?.select
        if (countArg) list = list.map((u) => ({ ...u, _count: { orders: mockOrders.filter((o: any) => o.userId === u.id).length, reviews: mockReviews.filter((r: any) => r.userId === u.id).length } }))
        return list
      }
      // Ignored args.where entirely -- every caller narrows this to a specific whitelist of keys
      // (payment config, public store settings, tracking pixels, the admin settings page's own
      // client-safe key list) and trusts that whitelist to keep secrets/other-user data out of
      // what it hands to the browser, so an unfiltered dump here was a real data-exposure gap in
      // mock/dev mode, not just a correctness nit.
      if (model === 'setting') {
        let list = Array.from(mockSettings.entries()).map(([key, value]) => ({ id: `set-${key}`, key, value }))
        const w = args?.where || {}
        if (w.key?.in) { const keys = new Set(w.key.in); list = list.filter((x) => keys.has(x.key)) }
        if (w.key?.startsWith) list = list.filter((x) => x.key.startsWith(w.key.startsWith))
        if (Array.isArray(w.NOT?.OR)) {
          const prefixes = w.NOT.OR.map((cond: any) => cond.key?.startsWith).filter((p: any) => typeof p === 'string')
          list = list.filter((x) => !prefixes.some((p: string) => x.key.startsWith(p)))
        }
        if (args?.orderBy?.key === 'asc') list = [...list].sort((a, b) => a.key.localeCompare(b.key))
        return list
      }
      if (model === 'themeVersion') {
        let list = [...mockThemeVersions].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      // The 'New Purchase Order' and 'New Inventory Transfer' location pickers both scope this to
      // where: { status: 'ACTIVE' } -- without it, a location an admin disabled (the location-
      // delete flow's own "disable it instead" guidance) kept showing up as selectable on new POs
      // and transfers.
      if (model === 'storeLocation') {
        let list = [...mockStoreLocations]
        if (args?.where?.status !== undefined) list = list.filter((l: any) => l.status === args.where.status)
        return list.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
      }
      // The admin sales-channels list and the Operations Hub's "N products" summary both read
      // _count.publications off each row -- without deriving it from the real
      // mockProductPublications array (already filtered by channelId a few branches below for
      // productPublication.findMany), every channel showed 0 products even after a merchant
      // published products to it.
      if (model === 'salesChannel') return [...mockSalesChannels].map(c => ({ ...c, _count: { publications: mockProductPublications.filter((p: any) => p.channelId === c.id).length } }))
      if (model === 'webhookEndpoint') {
        let list = [...mockWebhookEndpoints]
        if (args?.where?.topic !== undefined) list = list.filter((x) => x.topic === args.where.topic)
        if (args?.where?.status !== undefined) list = list.filter((x) => x.status === args.where.status)
        return list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      }
      if (model === 'apiCredential') return [...mockApiCredentials].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      if (model === 'fulfillment') {
        let list = [...mockFulfillments]
        if (args?.where?.orderId) list = list.filter((x) => x.orderId === args.where.orderId)
        list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.include?.lines) list = list.map((f) => ({ ...f, lines: mockFulfillmentLines.filter((l) => l.fulfillmentId === f.id) }))
        return list
      }
      if (model === 'taxRate') {
        let list = [...mockTaxRates]
        if (args?.where?.isActive !== undefined) list = list.filter((x) => x.isActive === args.where.isActive)
        return list.sort((a, b) => a.name.localeCompare(b.name))
      }
      if (model === 'walletTransaction') {
        let list = [...mockWalletTransactions]
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.currency) list = list.filter((x) => x.currency === w.currency)
        if (w.type) list = list.filter((x) => x.type === w.type)
        if (w.referenceId) list = list.filter((x) => x.referenceId === w.referenceId)
        list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'abandonedCheckout') {
        let list = [...mockAbandonedCheckouts]
        if (args?.where?.status) list = list.filter((x) => x.status === args.where.status)
        list = list.sort((a, b) => b.lastActivity.getTime() - a.lastActivity.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'coinTransaction') {
        let list = [...mockCoinTransactions]
        if (args?.where?.userId) list = list.filter((x) => x.userId === args.where.userId)
        list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'giftCard') {
        let list = [...mockGiftCards]
        if (args?.where?.note) list = list.filter((x) => x.note === args.where.note)
        return list
      }
      if (model === 'inventoryItem') {
        let list = [...mockInventoryItems]
        const w = args?.where || {}
        if (w.productId) list = list.filter((x) => x.productId === w.productId)
        // variantId is used both ways here -- a specific id (this variant's own rows) and
        // null (the product-level pool, explicitly excluding every variant's rows) -- so
        // `undefined` (not filtering on it at all) has to stay distinguishable from `null`.
        if (w.variantId !== undefined) list = list.filter((x) => x.variantId === w.variantId)
        if (w.id?.in) { const ids = new Set(w.id.in); list = list.filter((x) => ids.has(x.id)) }
        // The admin Inventory page's lowest-stock-first triage sort -- without it, rows came
        // back in raw insertion order regardless of `orderBy`.
        const orderClauses = Array.isArray(args?.orderBy) ? args.orderBy : args?.orderBy ? [args.orderBy] : []
        for (const clause of [...orderClauses].reverse()) {
          const [field, dir] = Object.entries(clause)[0] as [string, string]
          list = [...list].sort((a: any, b: any) => {
            const av = (a as any)[field]; const bv = (b as any)[field]
            const cmp = av < bv ? -1 : av > bv ? 1 : 0
            return dir === 'desc' ? -cmp : cmp
          })
        }
        // Every real caller (admin inventory list, low-stock push alerts, the analytics
        // report's valuation/lowStock cards) asks for product/variant/location/movements via
        // include or select -- join them the same way findUnique/findUniqueOrThrow now do,
        // rather than leaving them undefined and showing every row as "Unassigned" with no
        // movement history.
        const relationsArg = args?.include || args?.select
        if (relationsArg?.product || relationsArg?.variant || relationsArg?.location || relationsArg?.movements) {
          list = list.map((x) => joinMockInventoryItem(x, relationsArg))
        }
        return list
      }
      if (model === 'customerTag') return [...mockCustomerTags].sort((a, b) => a.value.localeCompare(b.value))
      if (model === 'customerTagMember') {
        let list = [...mockCustomerTagMembers]
        const w = args?.where || {}
        if (w.tagId) list = list.filter((x) => x.tagId === w.tagId)
        if (typeof w.customerId === 'string') list = list.filter((x) => x.customerId === w.customerId)
        if (w.customerId?.in) { const ids = new Set(w.customerId.in); list = list.filter((x) => ids.has(x.customerId)) }
        list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.include?.tag) list = list.map((x) => ({ ...x, tag: mockCustomerTags.find((t) => t.id === x.tagId) || null }))
        return list
      }
      if (model === 'customerSegment') return [...mockCustomerSegments].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      if (model === 'customerSegmentMember') {
        let list = [...mockCustomerSegmentMembers]
        const w = args?.where || {}
        if (w.segmentId) list = list.filter((x) => x.segmentId === w.segmentId)
        if (typeof w.customerId === 'string') list = list.filter((x) => x.customerId === w.customerId)
        if (w.customerId?.in) { const ids = new Set(w.customerId.in); list = list.filter((x) => ids.has(x.customerId)) }
        if (args?.orderBy?.addedAt === 'desc') list = list.sort((a, b) => (b.addedAt ?? b.createdAt).getTime() - (a.addedAt ?? a.createdAt).getTime())
        // The admin customer-detail page's `segments: segmentMembers.map(x => x.segment)` relies
        // on this include, the same way customerTagMember's `include.tag` already does above --
        // without it, every row's `.segment` was undefined, which serialized to `null` in the
        // response array and crashed the client component the moment it called `.id` on that null
        // entry, for any customer belonging to at least one segment.
        if (args?.include?.segment) list = list.map((x) => ({ ...x, segment: mockCustomerSegments.find((s) => s.id === x.segmentId) || null }))
        return list
      }
      // lib/sales-channels.ts's getUnpublishedProductIds() calls this unscoped on every
      // storefront/checkout/sitemap request with a nested `channel.handle` filter -- without
      // a real branch here it always returned [], so unpublishing a product from the admin
      // toggle silently never hid it anywhere despite the toggle reporting success.
      if (model === 'productPublication') {
        let list = [...mockProductPublications]
        const w = args?.where || {}
        if (w.productId) list = list.filter((x) => x.productId === w.productId)
        if (w.channelId) list = list.filter((x) => x.channelId === w.channelId)
        if (w.available !== undefined) list = list.filter((x) => x.available === w.available)
        if (w.channel?.handle) list = list.filter((x) => mockSalesChannels.find((c) => c.id === x.channelId)?.handle === w.channel.handle)
        if (args?.include?.channel) list = list.map((x) => ({ ...x, channel: mockSalesChannels.find((c) => c.id === x.channelId) || null }))
        if (args?.orderBy?.channel?.name) {
          const dir = args.orderBy.channel.name === 'desc' ? -1 : 1
          list = list.sort((a, b) => dir * String(mockSalesChannels.find((c) => c.id === a.channelId)?.name || '').localeCompare(String(mockSalesChannels.find((c) => c.id === b.channelId)?.name || '')))
        }
        return list
      }
      if (model === 'homepageBlock') {
        let list = [...mockHomepageBlocks]
        const w = args?.where || {}
        if (w.isActive !== undefined) list = list.filter((x) => x.isActive === w.isActive)
        if (w.type?.in) { const types = new Set(w.type.in); list = list.filter((x) => types.has(x.type)) }
        list.sort((a, b) => a.sortOrder - b.sortOrder)
        return list
      }
      if (model === 'review') {
        let list = [...mockReviews]
        const w = args?.where || {}
        if (w.approved !== undefined) list = list.filter((r) => r.approved === w.approved)
        if (w.productId) list = list.filter((r) => r.productId === w.productId)
        if (w.userId) list = list.filter((r) => r.userId === w.userId)
        if (args?.orderBy?.featured === 'desc') list = list.sort((a, b) => Number(b.featured) - Number(a.featured) || b.createdAt.getTime() - a.createdAt.getTime())
        else list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        if (args?.include?.product) list = list.map((r) => ({ ...r, product: mockProducts.find((p) => p.id === r.productId) || null }))
        if (args?.include?.user) list = list.map((r) => ({ ...r, user: mockUsers.find((u) => u.id === r.userId) || null }))
        return list
      }
      if (model === 'wishlistItem') {
        let list = [...mockWishlistItems]
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.product?.status) list = list.filter((x) => mockProducts.find((p) => p.id === x.productId)?.status === w.product.status)
        if (w.productId?.notIn) { const excluded = new Set(w.productId.notIn); list = list.filter((x) => !excluded.has(x.productId)) }
        list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.include?.product || args?.select?.product) list = list.map((x) => ({ ...x, product: mockProducts.find((p) => p.id === x.productId) || null }))
        return list
      }
      if (model === 'blog') return [...mockBlogs]
      if (model === 'blogPost') {
        let list = [...mockBlogPosts]
        const w = args?.where || {}
        if (w.status) list = list.filter((x) => x.status === w.status)
        if (args?.orderBy?.publishedAt === 'desc') list = list.sort((a, b) => (b.publishedAt?.getTime() || 0) - (a.publishedAt?.getTime() || 0))
        else list = list.sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0))
        return list
      }
      if (model === 'page') {
        let list = [...mockPages]
        const w = args?.where || {}
        if (w.status) list = list.filter((x: any) => x.status === w.status)
        if (args?.orderBy?.updatedAt === 'desc') list = list.sort((a: any, b: any) => b.updatedAt.getTime() - a.updatedAt.getTime())
        return list
      }
      if (model === 'redirect') {
        let list = [...mockRedirects]
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        return list
      }
      if (model === 'auditLog') {
        let list = filterMockAuditLogs(args?.where).sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.distinct?.includes('entity')) {
          const seen = new Set<string>()
          list = list.filter((x: any) => { if (seen.has(x.entity)) return false; seen.add(x.entity); return true }).sort((a: any, b: any) => a.entity.localeCompare(b.entity))
          return list.map((x: any) => ({ entity: x.entity }))
        }
        if (args?.skip) list = list.slice(args.skip)
        if (args?.take) list = list.slice(0, args.take)
        if (args?.include?.actor) list = list.map((x: any) => ({ ...x, actor: mockUsers.find((u: any) => u.id === x.actorId) || null }))
        return list
      }
      if (model === 'inventoryMovement') {
        let list = [...mockInventoryMovements]
        const w = args?.where || {}
        if (w.type) list = list.filter((x: any) => x.type === w.type)
        if (w.referenceId) list = list.filter((x: any) => x.referenceId === w.referenceId)
        if (w.inventoryId) list = list.filter((x: any) => x.inventoryId === w.inventoryId)
        if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        return list
      }
      if (model === 'address') {
        let list = mockAddresses.filter((x: any) => x.userId === args?.where?.userId)
        if (args?.orderBy?.isDefault === 'desc') list = list.sort((a: any, b: any) => Number(b.isDefault) - Number(a.isDefault))
        return list
      }
      if (model === 'returnRequest') {
        let list = [...mockReturnRequests]
        const w = args?.where || {}
        if (w.orderId) list = list.filter((x: any) => x.orderId === w.orderId)
        if (typeof w.status === 'string') list = list.filter((x: any) => x.status === w.status)
        if (w.status?.notIn) { const excluded = new Set(w.status.notIn); list = list.filter((x: any) => !excluded.has(x.status)) }
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'notification') {
        let list = mockNotifications.filter((x: any) => x.userId === args?.where?.userId)
        list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.skip) list = list.slice(args.skip)
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'draftOrder') {
        let list = [...mockDraftOrders]
        const w = args?.where || {}
        if (typeof w.status === 'string') list = list.filter((x: any) => x.status === w.status)
        if (Array.isArray(w.OR)) {
          const conditions: any[] = w.OR
          list = list.filter((x: any) => conditions.some((cond) => Object.entries(cond).some(([field, sub]) => mockFieldContains((x as any)[field], sub))))
        }
        list = list.sort((a: any, b: any) => b.updatedAt.getTime() - a.updatedAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'purchaseOrder') {
        let list = [...mockPurchaseOrders]
        const w = args?.where || {}
        if (typeof w.status === 'string') list = list.filter((x: any) => x.status === w.status)
        list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        if (args?.include?.items) list = list.map((po: any) => ({ ...po, items: derivePurchaseOrderItems(po.id) }))
        if (args?.include?.location) list = list.map((po: any) => ({ ...po, location: po.locationId ? mockStoreLocations.find((l: any) => l.id === po.locationId) || null : null }))
        return list
      }
      if (model === 'purchaseOrderItem') {
        let list = [...mockPurchaseOrderItems]
        if (args?.where?.purchaseOrderId) list = list.filter((x: any) => x.purchaseOrderId === args.where.purchaseOrderId)
        return list
      }
      if (model === 'orderEdit') {
        let list = [...mockOrderEdits]
        if (args?.where?.orderId) list = list.filter((x: any) => x.orderId === args.where.orderId)
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        if (args?.take) list = list.slice(0, args.take)
        return list
      }
      if (model === 'orderItem') {
        const w = args?.where || {}
        if (w.orderId) return [...(mockOrders.find((o: any) => o.id === w.orderId)?.items || [])]
        // The product page's "Verified purchase" check: items of one product, from orders by
        // given customers in given statuses, with the order's userId selected.
        if (w.productId !== undefined || w.order) {
          const userIds = w.order?.userId?.in ? new Set(w.order.userId.in) : null
          return mockOrders
            .filter((o: any) => (!userIds || userIds.has(o.userId)) && (!w.order?.status?.in || w.order.status.in.includes(o.status)))
            .flatMap((o: any) => (o.items || []).filter((it: any) => w.productId === undefined || it.productId === w.productId).map((it: any) => ({ ...it, order: { userId: o.userId } })))
        }
        return mockOrders.flatMap((o: any) => o.items || [])
      }
      if (model === 'productVariant') {
        let list = [...mockProductVariants]
        const w = args?.where || {}
        if (w.id?.in) { const ids = new Set(w.id.in); list = list.filter((v: any) => ids.has(v.id)) }
        else if (typeof w.id === 'string') list = list.filter((v: any) => v.id === w.id)
        if (w.productId?.in) { const ids = new Set(w.productId.in); list = list.filter((v: any) => ids.has(v.productId)) }
        else if (typeof w.productId === 'string') list = list.filter((v: any) => v.productId === w.productId)
        return list
      }
      return []
    },
    findUnique: async (args: any) => {
      const where = args?.where || {}
      if (model === 'mediaAsset' && where.id) return mockMediaAssets.find((x: any) => x.id === where.id) || null
      if (model === 'paymentTransaction' && where.id) {
        return findMockPaymentTransaction(where)?.transaction || null
      }
      if (model === 'setting' && where.key) {
        const val = mockSettings.get(where.key)
        return val ? { id: `set-${where.key}`, key: where.key, value: val } : null
      }
      if (model === 'product') {
        const found = where.id
          ? mockProducts.find((p) => p.id === where.id)
          : where.slug
            ? mockProducts.find((p) => p.slug === where.slug)
            : where.sku
              ? mockProducts.find((p) => p.sku === where.sku)
              : where.barcode
                ? mockProducts.find((p) => (p as any).barcode === where.barcode)
                : undefined
        if (!found) return null
        // mockProducts entries don't carry every relation Prisma's `include` can ask
        // for (e.g. reviews, tags, metafields) -- default those to empty arrays so callers
        // that assume Prisma's always-an-array shape (never undefined) don't crash (the PDP's
        // `product.metafields.filter(...)` has no optional chaining and would throw outright).
        // reviews/variants/inventory are real lookups against their own mock arrays (rather
        // than a stale embedded stub) so create/update actually round-trip in mock/dev mode.
        let reviews: any[] = []
        const reviewsArg = args?.include?.reviews
        if (reviewsArg) {
          reviews = mockReviews.filter((r) => r.productId === found.id && (reviewsArg.where?.approved === undefined || r.approved === reviewsArg.where.approved))
          if (reviewsArg.orderBy?.featured === 'desc') reviews = reviews.sort((a, b) => Number(b.featured) - Number(a.featured) || b.createdAt.getTime() - a.createdAt.getTime())
          else reviews = reviews.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          if (reviewsArg.take) reviews = reviews.slice(0, reviewsArg.take)
          if (reviewsArg.include?.user) reviews = reviews.map((r) => ({ ...r, user: mockUsers.find((u) => u.id === r.userId) || null }))
        }
        const inventoryArg = args?.include?.inventory
        const sharedOnly = Boolean(inventoryArg && typeof inventoryArg === 'object' && inventoryArg.where?.variantId === null)
        const collectionsArg = args?.include?.collections
        const metafieldsArg = args?.include?.metafields
        let metafields: any[] = []
        if (metafieldsArg) {
          metafields = mockMetafieldValues.filter((v: any) => v.ownerType === 'PRODUCT' && v.ownerId === found.id)
          if (metafieldsArg.include?.definition) metafields = metafields.map((v: any) => ({ ...v, definition: mockMetafieldDefinitions.find((d: any) => d.id === v.definitionId) || null }))
        }
        return {
          reviews, tags: [], metafields, ...found,
          images: [...(found.images || [])].sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
          variants: deriveMockProductVariants(found.id),
          inventory: deriveMockProductInventory(found.id, sharedOnly),
          ...(collectionsArg ? { collections: joinProductCollections(found.id, collectionsArg) } : {}),
        }
      }
      if (model === 'user') {
        if (where.email) return mockUsers.find((u) => u.email.toLowerCase() === String(where.email).toLowerCase()) || null
        if (where.id) return mockUsers.find((u) => u.id === where.id) || null
      }
      if (model === 'collection') {
        const found = where.slug ? mockCollections.find((c: any) => c.slug === where.slug) : where.id ? mockCollections.find((c: any) => c.id === where.id) : undefined
        if (!found) return null
        if (args?.include?.products) return { ...found, products: joinCollectionProducts(found.id, args.include.products) }
        return found
      }
      if (model === 'coupon' && where.code) return mockCoupons.find((c) => c.code.toUpperCase() === String(where.code).toUpperCase()) || null
      if (model === 'coupon' && where.id) return mockCoupons.find((c: any) => c.id === where.id) || null
      if (model === 'adminLoginLockout' && where.email) return mockAdminLoginLockouts.get(where.email) || null
      if (model === 'themeVersion' && where.id) return mockThemeVersions.find((v) => v.id === where.id) || null
      if (model === 'storeLocation') return (where.id ? mockStoreLocations.find((x) => x.id === where.id) : where.handle ? mockStoreLocations.find((x) => x.handle === where.handle) : null) || null
      if (model === 'salesChannel') return (where.id ? mockSalesChannels.find((x) => x.id === where.id) : where.handle ? mockSalesChannels.find((x) => x.handle === where.handle) : null) || null
      if (model === 'webhookEndpoint' && where.id) return mockWebhookEndpoints.find((x) => x.id === where.id) || null
      if (model === 'apiCredential') return (where.id ? mockApiCredentials.find((x) => x.id === where.id) : where.keyHash ? mockApiCredentials.find((x) => x.keyHash === where.keyHash) : null) || null
      if (model === 'taxRate' && where.id) return mockTaxRates.find((x) => x.id === where.id) || null
      if (model === 'abandonedCheckout') return (where.id ? mockAbandonedCheckouts.find((x) => x.id === where.id) : where.token ? mockAbandonedCheckouts.find((x) => x.token === where.token) : null) || null
      if (model === 'coinTransaction' && where.id) return mockCoinTransactions.find((x) => x.id === where.id) || null
      if (model === 'giftCard') return (where.id ? mockGiftCards.find((x) => x.id === where.id) : where.code ? mockGiftCards.find((x) => x.code.toUpperCase() === String(where.code).toUpperCase()) : null) || null
      if (model === 'productVariant') return (where.id ? mockProductVariants.find((x) => x.id === where.id) : where.sku ? mockProductVariants.find((x) => x.sku === where.sku) : where.barcode ? mockProductVariants.find((x) => x.barcode === where.barcode) : null) || null
      if (model === 'inventoryItem' && where.id) {
        const found = mockInventoryItems.find((x) => x.id === where.id)
        if (!found) return null
        // The manual-adjustment route's post-write re-read (and findUniqueOrThrow below) asks
        // for product/variant/location/movements the same way -- without joining them here,
        // every field beyond the bare row stayed undefined.
        return joinMockInventoryItem(found, args?.include || args?.select)
      }
      if (model === 'homepageBlock' && where.id) return mockHomepageBlocks.find((x) => x.id === where.id) || null
      if (model === 'blogPost') return (where.id ? mockBlogPosts.find((x) => x.id === where.id) : where.handle ? mockBlogPosts.find((x) => x.handle === where.handle) : null) || null
      if (model === 'page') return (where.id ? mockPages.find((x: any) => x.id === where.id) : where.handle ? mockPages.find((x: any) => x.handle === where.handle) : null) || null
      // The single highest-traffic lookup on this model: proxy.ts's request-routing middleware
      // calls this by fromPath on every single storefront request to decide whether to 308
      // redirect -- without a real branch here it always returned null, so no merchant-configured
      // redirect ever actually fired on the live site.
      if (model === 'redirect') return (where.id ? mockRedirects.find((x: any) => x.id === where.id) : where.fromPath ? mockRedirects.find((x: any) => x.fromPath === where.fromPath) : null) || null
      if (model === 'wishlistItem') {
        if (where.id) return mockWishlistItems.find((x) => x.id === where.id) || null
        if (where.userId_productId) { const { userId, productId } = where.userId_productId; return mockWishlistItems.find((x) => x.userId === userId && x.productId === productId) || null }
        return null
      }
      if (model === 'customerTag') return (where.id ? mockCustomerTags.find((x) => x.id === where.id) : where.value ? mockCustomerTags.find((x) => x.value === where.value) : null) || null
      if (model === 'customerTagMember' && where.tagId_customerId) {
        const { tagId, customerId } = where.tagId_customerId
        return mockCustomerTagMembers.find((x) => x.tagId === tagId && x.customerId === customerId) || null
      }
      if (model === 'customerSegment' && where.id) return mockCustomerSegments.find((x) => x.id === where.id) || null
      if (model === 'customerSegmentMember' && where.segmentId_customerId) {
        const { segmentId, customerId } = where.segmentId_customerId
        return mockCustomerSegmentMembers.find((x) => x.segmentId === segmentId && x.customerId === customerId) || null
      }
      if (model === 'fulfillment' && where.id) {
        const f = mockFulfillments.find((x) => x.id === where.id)
        return f ? { ...f, lines: mockFulfillmentLines.filter((l) => l.fulfillmentId === f.id) } : null
      }
      if (model === 'order') {
        const found = where.orderNumber
          ? mockOrders.find((o) => o.orderNumber === where.orderNumber)
          : where.id
            ? mockOrders.find((o) => o.id === where.id)
            : undefined
        if (!found) return null
        // fulfillOrderStock (lib/inventory.ts) needs each item's own product (for
        // trackInventory/continueSellingWhenOutOfStock) -- order.items are embedded plain
        // rows from order.create's own nested-write expansion, so joining `.product` in only
        // has to happen when actually requested, same idea as product's own derived relations.
        const itemsArg = args?.include?.items
        const items = (itemsArg?.include?.product || itemsArg?.include?.variant)
          ? (found.items || []).map((it: any) => ({
              ...it,
              ...(itemsArg.include.product ? { product: mockProducts.find((p: any) => p.id === it.productId) || null } : {}),
              ...(itemsArg.include.variant ? { variant: it.variantId ? mockProductVariants.find((v: any) => v.id === it.variantId) || null : null } : {}),
            }))
          : found.items
        // notesHistory is embedded on the order row by orderNote.create (see below) -- join
        // `.user` in and honor createdAt orderBy only when actually requested, same as items above.
        const notesArg = args?.include?.notesHistory
        let notesHistory = found.notesHistory || []
        if (notesArg) {
          if (notesArg.include?.user) notesHistory = notesHistory.map((n: any) => ({ ...n, user: mockUsers.find((u: any) => u.id === n.userId) || null }))
          if (notesArg.orderBy?.createdAt === 'desc') notesHistory = [...notesHistory].sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
          else if (notesArg.orderBy?.createdAt === 'asc') notesHistory = [...notesHistory].sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        }
        return { events: [], paymentTransactions: [], ...found, items, notesHistory }
      }
      if (model === 'returnRequest' && where.id) return mockReturnRequests.find((x: any) => x.id === where.id) || null
      if (model === 'draftOrder' && where.id) return mockDraftOrders.find((x: any) => x.id === where.id) || null
      if (model === 'inventoryTransfer' && where.id) {
        const found = mockInventoryTransfers.find((x: any) => x.id === where.id)
        if (!found) return null
        const includeArg = args?.include
        return {
          ...found,
          ...(includeArg?.fromLocation ? { fromLocation: found.fromLocationId ? mockStoreLocations.find((l: any) => l.id === found.fromLocationId) || null : null } : {}),
          ...(includeArg?.toLocation ? { toLocation: found.toLocationId ? mockStoreLocations.find((l: any) => l.id === found.toLocationId) || null : null } : {}),
        }
      }
      if (model === 'passwordResetToken' && where.tokenHash) return mockPasswordResetTokens.find((x: any) => x.tokenHash === where.tokenHash) || null
      if (model === 'shippingZone' && where.id) {
        const zone = mockShippingZones.find((x: any) => x.id === where.id)
        if (!zone) return null
        const ratesArg = args?.include?.rates
        if (!ratesArg) return zone
        let rates = [...(zone.rates || [])]
        if (ratesArg?.where?.isActive !== undefined) rates = rates.filter((r: any) => r.isActive === ratesArg.where.isActive)
        if (ratesArg?.orderBy?.price === 'asc') rates = rates.sort((a: any, b: any) => a.price - b.price)
        return { ...zone, rates }
      }
      if (model === 'purchaseOrder' && where.id) {
        const po = mockPurchaseOrders.find((x: any) => x.id === where.id)
        if (!po) return null
        const result: any = { ...po }
        if (args?.include?.items) result.items = derivePurchaseOrderItems(po.id)
        if (args?.include?.location) result.location = po.locationId ? mockStoreLocations.find((l: any) => l.id === po.locationId) || null : null
        return result
      }
      if (model === 'orderEdit' && where.id) return mockOrderEdits.find((x: any) => x.id === where.id) || null
      // The single highest-traffic lookup on this model: the customer-facing /track/[token]
      // page and its polling API call this by trackingToken on every page load/poll to decide
      // whether to show live position -- without a real branch here it always returned null,
      // so the public tracking link staff shared with a customer always 404'd.
      if (model === 'deliveryTracking') {
        if (where.trackingToken) return mockDeliveryTracking.find((x: any) => x.trackingToken === where.trackingToken) || null
        if (where.orderId) return mockDeliveryTracking.find((x: any) => x.orderId === where.orderId) || null
        return null
      }
      return null
    },
    findFirst: async (args?: any) => {
      const where = args?.where || {}
      if (model === 'review') {
        const list = mockReviews.filter((r) => (where.productId === undefined || r.productId === where.productId) && (where.userId === undefined || r.userId === where.userId) && (where.approved === undefined || r.approved === where.approved))
        return list[0] || null
      }
      if (model === 'blog') return mockBlogs[0] || null
      // lib/sales-channels.ts's isProductPublished() -- the product detail page's own
      // gate, checked separately from the list-wide getUnpublishedProductIds() above.
      if (model === 'productPublication') {
        let list = mockProductPublications.filter((x: any) => (where.productId === undefined || x.productId === where.productId) && (where.available === undefined || x.available === where.available))
        if (where.channel?.handle) list = list.filter((x: any) => mockSalesChannels.find((c) => c.id === x.channelId)?.handle === where.channel.handle)
        return list[0] || null
      }
      if (model === 'order') {
        // No findFirst branch existed for 'order' at all -- every caller (the return-request
        // create/cancel routes' orderNumber+userId ownership lookup, checkout's own
        // userId+status.not duplicate-pending-order check, order cancel's ownership lookup)
        // always got null back, regardless of include, matching this mock's own generic
        // fallback. items/paymentTransactions are already embedded on the row from
        // order.create/paymentTransaction.create, same as order.findUnique already returns.
        let list = [...mockOrders]
        if (where.orderNumber) list = list.filter((o: any) => o.orderNumber === where.orderNumber)
        if (where.id) list = list.filter((o: any) => o.id === where.id)
        if (where.userId) list = list.filter((o: any) => o.userId === where.userId)
        if (where.status?.not) list = list.filter((o: any) => o.status !== where.status.not)
        else if (typeof where.status === 'string') list = list.filter((o: any) => o.status === where.status)
        const found = list[0]
        return found ? { events: [], notesHistory: [], paymentTransactions: [], ...found } : null
      }
      if (model === 'address') {
        let list = mockAddresses.filter((x: any) => (where.id === undefined || x.id === where.id) && (where.userId === undefined || x.userId === where.userId))
        if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        return list[0] || null
      }
      if (model === 'notification') {
        return mockNotifications.find((x: any) => (where.id === undefined || x.id === where.id) && (where.userId === undefined || x.userId === where.userId)) || null
      }
      if (model === 'inventoryMovement') {
        let list = mockInventoryMovements.filter((x: any) => (where.type === undefined || x.type === where.type) && (where.referenceId === undefined || x.referenceId === where.referenceId) && (where.inventoryId === undefined || x.inventoryId === where.inventoryId))
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'asc') list = list.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        return list[0] || null
      }
      // Used by app/api/reviews/route.ts's verified-purchase check -- without this, every
      // review submission was silently rejected as "not a verified purchase" regardless of
      // whether the customer actually bought the product.
      if (model === 'orderItem') {
        const w = where || {}
        const matchingOrders = mockOrders.filter((o: any) => (w.order?.userId === undefined || o.userId === w.order.userId) && (!w.order?.status?.in || w.order.status.in.includes(o.status)))
        for (const o of matchingOrders) {
          const item = (o.items || []).find((it: any) => w.productId === undefined || it.productId === w.productId)
          if (item) return item
        }
        return null
      }
      if (model === 'paymentTransaction') {
        let matches = findMockPaymentTransactions(where)
        if (args?.orderBy?.createdAt === 'desc') matches = matches.sort((a, b) => b.transaction.createdAt.getTime() - a.transaction.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'asc') matches = matches.sort((a, b) => a.transaction.createdAt.getTime() - b.transaction.createdAt.getTime())
        const match = matches[0]
        if (!match) return null
        if (args?.include?.order) return { ...match.transaction, order: match.order }
        return match.transaction
      }
      if (model === 'setting' && where.key) {
        const val = mockSettings.get(where.key)
        return val ? { id: `set-${where.key}`, key: where.key, value: val } : null
      }
      if (model === 'user') {
        const user = where.email
          ? mockUsers.find((u) => u.email.toLowerCase() === String(where.email).toLowerCase())
          : where.id
            ? mockUsers.find((u) => u.id === where.id)
            : mockUsers[0]
        if (!user) return null
        // OrderNote.userId is the staff author, not the order's customer -- notes are embedded
        // per-order (see orderNote.create above), so "notes this user authored" means scanning
        // every order's notesHistory for rows with this userId, same reverse-lookup shape as
        // orderItem.groupBy scanning every order's items below.
        const notesArg = args?.select?.orderNotes || args?.include?.orderNotes
        let orderNotes: any[] = notesArg ? mockOrders.flatMap((o: any) => (o.notesHistory || []).filter((n: any) => n.userId === user.id)) : []
        if (notesArg?.orderBy?.createdAt === 'desc') orderNotes = orderNotes.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (notesArg?.orderBy?.createdAt === 'asc') orderNotes = orderNotes.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        if (notesArg?.take) orderNotes = orderNotes.slice(0, notesArg.take)
        if (notesArg?.select?.user) orderNotes = orderNotes.map((n) => ({ ...n, user: { name: mockUsers.find((u) => u.id === n.userId)?.name ?? null } }))
        // The admin customer-detail page joins orders/addresses/reviews/_count in on this exact
        // call -- without actually deriving them from the real mockOrders/mockAddresses/
        // mockReviews arrays (items/paymentTransactions are already embedded per-order by
        // order.create, so no further join is needed there), every customer showed $0 total
        // spent, no order history, no addresses, and no reviews, and _count always read 0.
        const ordersArg = args?.select?.orders || args?.include?.orders
        let orders: any[] = ordersArg ? mockOrders.filter((o: any) => o.userId === user.id) : []
        if (ordersArg?.orderBy?.createdAt === 'desc') orders = orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        else if (ordersArg?.orderBy?.createdAt === 'asc') orders = orders.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())

        const addressesArg = args?.select?.addresses || args?.include?.addresses
        let addresses: any[] = addressesArg ? mockAddresses.filter((a: any) => a.userId === user.id) : []
        const addressOrderBy = Array.isArray(addressesArg?.orderBy) ? addressesArg.orderBy : addressesArg?.orderBy ? [addressesArg.orderBy] : []
        for (const key of [...addressOrderBy].reverse()) {
          if (key.createdAt === 'desc') addresses = [...addresses].sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime())
          else if (key.createdAt === 'asc') addresses = [...addresses].sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
          else if (key.isDefault === 'desc') addresses = [...addresses].sort((a: any, b: any) => Number(b.isDefault) - Number(a.isDefault))
        }

        const reviewsArg = args?.select?.reviews || args?.include?.reviews
        let reviews: any[] = reviewsArg ? mockReviews.filter((r: any) => r.userId === user.id) : []
        if (reviewsArg?.orderBy?.createdAt === 'desc') reviews = reviews.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        else if (reviewsArg?.orderBy?.createdAt === 'asc') reviews = reviews.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        if (reviewsArg?.include?.product || reviewsArg?.select?.product) reviews = reviews.map((r) => ({ ...r, product: mockProducts.find((p: any) => p.id === r.productId) || null }))

        const countArg = args?.select?._count?.select || args?.include?._count?.select
        const orderCount = mockOrders.filter((o: any) => o.userId === user.id).length
        const reviewCount = mockReviews.filter((r: any) => r.userId === user.id).length
        const _count = countArg ? { orders: orderCount, reviews: reviewCount } : { orders: 0, reviews: 0 }

        // Included relations must come back as arrays, never undefined, or every caller that
        // reduces/maps over them (e.g. sumCustomerSpend on the customer detail page) crashes --
        // the real Prisma client always returns an empty array for an included relation with no
        // rows.
        return { orders, addresses, reviews, _count, ...user, orderNotes }
      }
      if (model === 'walletTransaction') {
        let list = [...mockWalletTransactions]
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.currency) list = list.filter((x) => x.currency === w.currency)
        if (w.type) list = list.filter((x) => x.type === w.type)
        if (w.referenceId) list = list.filter((x) => x.referenceId === w.referenceId)
        if (args?.orderBy?.createdAt === 'desc') list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        return list[0] || null
      }
      if (model === 'shippingZone') {
        if (where.name !== undefined) return mockShippingZones.find((x: any) => x.name === where.name) || null
        if (where.id !== undefined) return mockShippingZones.find((x: any) => x.id === where.id) || null
        return mockShippingZones[0] || null
      }
      // Both real callers use this as an idempotency guard before crediting/debiting coins --
      // checkout's restoreCheckoutCoins (userId+referenceId+type: 'REVERSAL') before reversing a
      // failed payment-init spend, and the admin manual coin-adjustment endpoint
      // (userId+referenceId+type: CREDIT/DEBIT) before applying a retried request. Without a real
      // branch this always returned null, so a retried failed payment or a double-click admin
      // adjustment created a second coinTransaction instead of being deduped -- coins credited or
      // debited twice for what should have been a single change.
      if (model === 'coinTransaction') {
        let list = [...mockCoinTransactions]
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.referenceId) list = list.filter((x) => x.referenceId === w.referenceId)
        if (w.type) list = list.filter((x) => x.type === w.type)
        if (args?.orderBy?.createdAt === 'asc') list = list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        else if (args?.orderBy?.createdAt === 'desc') list = list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        return list[0] || null
      }
      // Used by the public product-detail endpoint's findPublicProduct() (id/slug + status:
      // 'ACTIVE') and by the review/wishlist "product exists and is active" gates (id + status)
      // -- without real where/status filtering here, every product page resolved to whichever
      // product happened to be mockProducts[0], and the review/wishlist existence checks always
      // passed for any productId as long as any product existed, letting reviews/wishlist rows
      // attach to a nonexistent or inactive productId.
      if (model === 'product') {
        let candidates: any[] = mockProducts
        if (where.id) candidates = candidates.filter((p: any) => p.id === where.id)
        else if (where.slug) candidates = candidates.filter((p: any) => p.slug === where.slug)
        else if (where.sku) candidates = candidates.filter((p: any) => p.sku === where.sku)
        else if (where.barcode) candidates = candidates.filter((p: any) => p.barcode === where.barcode)
        if (where.status) candidates = candidates.filter((p: any) => p.status === where.status)
        const found = candidates[0]
        if (!found) return null
        // Same include-vs-select gap as product.findMany above -- the public product API's
        // findPublicProduct() requests collections via `select`, not `include`.
        const collectionsArg = args?.include?.collections || args?.select?.collections
        return {
          tags: [], metafields: [], ...found,
          images: [...(found.images || [])].sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
          variants: deriveMockProductVariants(found.id),
          inventory: deriveMockProductInventory(found.id, false),
          ...(collectionsArg ? { collections: joinProductCollections(found.id, collectionsArg) } : {}),
        }
      }
      if (model === 'inventoryItem') {
        const w = args?.where || {}
        // locationId must be honored, not just productId/variantId -- the purchase-order
        // receiving flow looks up the row for a specific receiving location, and matching the
        // wrong location's row here would credit stock to the wrong place.
        return mockInventoryItems.find((x) => x.productId === w.productId && (w.variantId === undefined || x.variantId === w.variantId) && (w.locationId === undefined || x.locationId === w.locationId)) || null
      }
      return null
    },
    upsert: async (args: any) => {
      if (model === 'setting' && args.where?.key) {
        const val = args.update?.value ?? args.create?.value ?? ''
        mockSettings.set(args.where.key, val)
        return { key: args.where.key, value: val }
      }
      if (model === 'collection' && args.where?.slug) {
        const existing = mockCollections.find((c: any) => c.slug === args.where.slug)
        if (existing) { Object.assign(existing, args.update || {}); return existing }
        const created = { id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, isActive: true, description: null, imageUrl: null, sortOrder: 0, createdAt: new Date(), updatedAt: new Date(), ...(args.create || {}) }
        mockCollections.push(created)
        return created
      }
      if (model === 'deliveryTracking' && args.where?.orderId) {
        const existing = mockDeliveryTracking.find((x: any) => x.orderId === args.where.orderId)
        if (existing) { Object.assign(existing, args.update || {}, { updatedAt: new Date() }); return existing }
        // The route always supplies its own id/trackingToken in `create` -- respect those
        // rather than generating new ones, since the tracking token is what the customer-facing
        // /track/[token] URL is built from.
        const created = { active: false, latitude: null, longitude: null, etaMinutes: null, lastLocationUpdatedAt: null, createdAt: new Date(), updatedAt: new Date(), ...(args.create || {}) }
        mockDeliveryTracking.push(created)
        return created
      }
      if (model === 'user' && args.where?.email) {
        const existing = mockUsers.find((u) => u.email === args.where.email)
        if (existing) {
          Object.assign(existing, args.update || {})
          return existing
        }
        const created = { id: `usr-${Date.now()}`, ...args.create }
        mockUsers.push(created)
        return created
      }
      if (model === 'rateLimitBucket' && args.where?.key) {
        const existing = mockRateLimitBuckets.get(args.where.key)
        const increment = args.update?.count?.increment
        const record = existing
          ? { ...existing, count: existing.count + (typeof increment === 'number' ? increment : 0) }
          : { id: `ratelimit-${Date.now()}`, key: args.where.key, count: 0, resetAt: new Date(), ...(args.create || {}) }
        mockRateLimitBuckets.set(args.where.key, record)
        return { ...record }
      }
      if (model === 'adminLoginLockout' && args.where?.email) {
        const existing = mockAdminLoginLockouts.get(args.where.email)
        const record = existing
          ? { ...existing, ...(args.update || {}), updatedAt: new Date() }
          : { id: `lockout-${Date.now()}`, email: args.where.email, failedCount: 0, lockedUntil: null, ...(args.create || {}), updatedAt: new Date() }
        mockAdminLoginLockouts.set(args.where.email, record)
        return record
      }
      if (model === 'abandonedCheckout' && args.where?.token) {
        const existing = mockAbandonedCheckouts.find((x) => x.token === args.where.token)
        if (existing) { Object.assign(existing, args.update || {}, { updatedAt: new Date() }); return existing }
        const created = { id: `abandoned-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, token: args.where.token, status: 'OPEN', lastActivity: new Date(), createdAt: new Date(), updatedAt: new Date(), ...(args.create || {}) }
        mockAbandonedCheckouts.push(created)
        return created
      }
      if (model === 'coinTransaction' && args.where?.id) {
        const existing = mockCoinTransactions.find((x) => x.id === args.where.id)
        if (existing) return existing
        const created = { id: args.where.id, createdAt: new Date(), ...(args.create || {}) }
        mockCoinTransactions.push(created)
        return created
      }
      if (model === 'customerSegmentMember' && args.where?.segmentId_customerId) {
        const { segmentId, customerId } = args.where.segmentId_customerId
        const existing = mockCustomerSegmentMembers.find((x) => x.segmentId === segmentId && x.customerId === customerId)
        if (existing) { Object.assign(existing, args.update || {}); return existing }
        const created = { id: `csm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, segmentId, customerId, createdAt: new Date(), addedAt: new Date(), ...(args.create || {}) }
        mockCustomerSegmentMembers.push(created)
        return created
      }
      if (model === 'giftCard' && args.where?.id) {
        const existing = mockGiftCards.find((x) => x.id === args.where.id)
        if (existing) return existing
        const created = { id: args.where.id, createdAt: new Date(), updatedAt: new Date(), status: 'ACTIVE', ...(args.create || {}) }
        created.balance ??= created.initialAmount ?? 0
        mockGiftCards.push(created)
        return created
      }
      if (model === 'customerTag' && args.where?.value) {
        const existing = mockCustomerTags.find((x) => x.value === args.where.value)
        if (existing) { Object.assign(existing, args.update || {}); return existing }
        const created = { id: `tag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, value: args.where.value, createdAt: new Date(), ...(args.create || {}) }
        mockCustomerTags.push(created)
        return created
      }
      if (model === 'customerTagMember' && args.where?.tagId_customerId) {
        const { tagId, customerId } = args.where.tagId_customerId
        const existing = mockCustomerTagMembers.find((x) => x.tagId === tagId && x.customerId === customerId)
        if (existing) { Object.assign(existing, args.update || {}); return existing }
        const created = { tagId, customerId, createdAt: new Date(), ...(args.create || {}) }
        mockCustomerTagMembers.push(created)
        return created
      }
      if (model === 'productPublication' && args.where?.productId_channelId) {
        const { productId, channelId } = args.where.productId_channelId
        const existing = mockProductPublications.find((x) => x.productId === productId && x.channelId === channelId)
        if (existing) { Object.assign(existing, args.update || {}); return { ...existing, channel: mockSalesChannels.find((c) => c.id === existing.channelId) || null } }
        const created = { id: `pub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, productId, channelId, available: true, publishedAt: new Date(), ...(args.create || {}) }
        mockProductPublications.push(created)
        return { ...created, channel: mockSalesChannels.find((c) => c.id === created.channelId) || null }
      }
      return args?.create || args?.update || {}
    },
    create: async (args: any) => {
      const item = { id: `${model}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date(), updatedAt: new Date(), ...(args?.data || {}) }
      if (model === 'order') {
        // Prisma's nested relation-write shorthand (`items: { create: [...] }`,
        // `paymentTransactions: { create: {...} }`) isn't a plain field value --
        // the generic spread above leaves it as a raw `{create: ...}` wrapper
        // instead of the array of rows every real Prisma client would return.
        // Any code iterating order.items/.events/.paymentTransactions as
        // arrays (this mock's own findMany included, since it returns these
        // same stored objects) would crash on that wrapper the moment a real
        // order existed -- expand it into real rows with their own ids here.
        const expandCreate = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `${model}item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date(), ...row }))
        }
        item.items = expandCreate(item.items)
        item.events = expandCreate(item.events)
        item.paymentTransactions = expandCreate(item.paymentTransactions)
        mockOrders.unshift(item)
      }
      if (model === 'themeVersion') mockThemeVersions.unshift(item)
      if (model === 'storeLocation') { if (item.isDefault) for (const x of mockStoreLocations) x.isDefault = false; mockStoreLocations.push(item) }
      if (model === 'salesChannel') mockSalesChannels.push(item)
      if (model === 'webhookEndpoint') mockWebhookEndpoints.push(item)
      if (model === 'apiCredential') { if (item.status === undefined) item.status = 'ACTIVE'; mockApiCredentials.push(item) }
      if (model === 'taxRate') mockTaxRates.push(item)
      if (model === 'coupon') { item.usedCount ??= 0; mockCoupons.push(item) }
      if (model === 'fulfillment') mockFulfillments.unshift(item)
      if (model === 'fulfillmentLine') mockFulfillmentLines.push(item)
      if (model === 'walletTransaction') mockWalletTransactions.unshift(item)
      if (model === 'coinTransaction') mockCoinTransactions.unshift(item)
      if (model === 'giftCard') { item.balance ??= item.initialAmount ?? 0; item.status ??= 'ACTIVE'; mockGiftCards.push(item) }
      if (model === 'inventoryItem') { item.variantId ??= null; item.reserved ??= 0; item.lowStockThreshold ??= 5; mockInventoryItems.push(item) }
      if (model === 'productVariant') {
        // The product-duplication route's per-variant inventory write
        // (app/api/admin/products/[id]/duplicate/route.ts) arrives as a raw
        // `inventory: { create: {...} } }` wrapper, same nested relation-write shorthand
        // already expanded for 'product'/'order' above -- without expanding it here too, the
        // wrapper stayed an inert object on the variant and no row was ever pushed into
        // mockInventoryItems, leaving the duplicated variant with no inventory row at all
        // (rather than one present at quantity 0).
        if (item.inventory && typeof item.inventory === 'object') {
          const rows = Array.isArray(item.inventory) ? item.inventory : item.inventory.create ? (Array.isArray(item.inventory.create) ? item.inventory.create : [item.inventory.create]) : []
          const inventoryRows = rows.map((row: any) => ({ id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, variantId: item.id, reserved: 0, lowStockThreshold: 5, ...row }))
          item.inventory = inventoryRows
          for (const inv of inventoryRows) mockInventoryItems.push(inv)
        }
        mockProductVariants.push(item)
      }
      if (model === 'product') {
        // Same nested relation-write problem as 'order' above -- `images`/`inventory`/`tags`
        // arrive as raw {create: ...} wrappers from the admin create route's nested shorthand,
        // not plain arrays, and need their own generated ids. inventory (the product-level,
        // non-variant row) is pushed into mockInventoryItems -- the same array inventoryItem.create
        // already uses -- rather than embedded directly, so it's picked up by the dynamic
        // derivation every product read now uses (see deriveMockProductInventory above).
        const expandNested = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `productchild-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date(), updatedAt: new Date(), ...row }))
        }
        item.images = expandNested(item.images)
        item.tags = expandNested(item.tags).map((row: any) => ({ ...row, productId: item.id }))
        const inventoryRows = expandNested(item.inventory).map((row: any) => ({ productId: item.id, variantId: null, reserved: 0, ...row }))
        item.inventory = inventoryRows
        item.variants = []
        mockProducts.push(item)
        for (const inv of inventoryRows) mockInventoryItems.push(inv)
      }
      if (model === 'user') { item.role ??= 'CUSTOMER'; item.isActive ??= true; mockUsers.push(item) }
      if (model === 'customerSegment') mockCustomerSegments.push(item)
      if (model === 'customerSegmentMember') mockCustomerSegmentMembers.push(item)
      if (model === 'homepageBlock') mockHomepageBlocks.push(item)
      if (model === 'wishlistItem') mockWishlistItems.push(item)
      if (model === 'review') { item.approved ??= false; item.featured ??= false; mockReviews.push(item) }
      if (model === 'productImage' && item.productId) {
        const product = mockProducts.find((p: any) => p.id === item.productId)
        if (product) { product.images = product.images || []; product.images.push(item) }
      }
      if (model === 'blog') mockBlogs.push(item)
      if (model === 'blogPost') { item.status ??= 'DRAFT'; item.tagsJson ??= null; mockBlogPosts.push(item) }
      if (model === 'page') { item.status ??= 'DRAFT'; item.template ??= 'page'; item.bodyHtml ??= null; item.seoTitle ??= null; item.seoDescription ??= null; item.publishedAt ??= null; mockPages.push(item) }
      if (model === 'redirect') { item.hits ??= 0; mockRedirects.push(item) }
      if (model === 'collection') { item.isActive ??= true; item.description ??= null; item.imageUrl ??= null; item.sortOrder ??= 0; mockCollections.push(item) }
      if (model === 'collectionProduct' && item.collectionId && item.productId) mockCollectionProducts.push(item)
      if (model === 'metafieldDefinition') { item.description ??= null; item.isList ??= false; mockMetafieldDefinitions.push(item) }
      if (model === 'mediaAsset') { item.alt ??= null; item.mimeType ??= null; item.width ??= null; item.height ??= null; item.sizeBytes ??= null; mockMediaAssets.push(item) }
      if (model === 'inventoryTransfer') {
        // Same nested relation-write problem as returnRequest/orderEdit above -- `items:
        // {create: [...]}}` arrives as a raw wrapper. InventoryTransferItem rows are embedded
        // directly on the parent row (every real caller only ever reaches them through their
        // parent transfer), matching returnRequest's own `items` convention.
        const expandItems = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `transferitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, inventoryId: null, variantId: null, received: 0, ...row }))
        }
        item.items = expandItems(item.items)
        item.notes ??= null
        item.shippedAt ??= null
        item.receivedAt ??= null
        mockInventoryTransfers.unshift(item)
      }
      if (model === 'passwordResetToken') mockPasswordResetTokens.push(item)
      if (model === 'orderEdit') {
        // Same nested relation-write problem as returnRequest/draftOrder above -- `items:
        // {create: [...]}}` arrives as a raw wrapper. OrderEditItem rows are embedded directly
        // on the parent row (same convention as returnItem), since every real caller only ever
        // reaches them through their parent order edit.
        const expandItems = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: genOrderChildId(), ...row }))
        }
        item.items = expandItems(item.items)
        item.committedAt ??= null
        mockOrderEdits.unshift(item)
      }
      if (model === 'orderItem' && item.orderId) {
        const order = mockOrders.find((o: any) => o.id === item.orderId)
        if (order) { order.items = order.items || []; order.items.push(item) }
      }
      if (model === 'orderEvent' && item.orderId) {
        const order = mockOrders.find((o: any) => o.id === item.orderId)
        if (order) { order.events = order.events || []; order.events.push(item) }
      }
      if (model === 'orderNote' && item.orderId) {
        const order = mockOrders.find((o: any) => o.id === item.orderId)
        if (order) { order.notesHistory = order.notesHistory || []; order.notesHistory.push(item) }
      }
      if (model === 'auditLog') mockAuditLogs.unshift(item)
      if (model === 'inventoryMovement') mockInventoryMovements.push(item)
      if (model === 'address') mockAddresses.push(item)
      if (model === 'returnRequest') {
        // Same nested relation-write problem as 'order'/'product' above -- `items: {create: [...]}}`
        // arrives as a raw wrapper, not an array, and each ReturnItem needs its own generated id.
        // ReturnItem rows are embedded directly on the parent row (rather than a separate
        // mockReturnItems array) since every real caller only ever reaches them through their
        // parent returnRequest -- matching product.images' embedded-relation convention.
        const expandItems = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `returnitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, condition: null, ...row }))
        }
        item.items = expandItems(item.items)
        item.notes ??= null
        item.refundAmount ??= 0
        item.restock ??= true
        item.receivedAt ??= null
        item.refundedAt ??= null
        mockReturnRequests.unshift(item)
      }
      if (model === 'notification') { item.readAt ??= null; mockNotifications.unshift(item) }
      if (model === 'shippingZone') {
        // Same nested relation-write problem as 'order'/'product'/'returnRequest'/'draftOrder'
        // above -- `rates: {create: {...}}}` (a single object here, not an array) arrives as a
        // raw wrapper and needs its own generated id, with zoneId set for shippingRate.update's
        // cross-zone lookup below.
        const expandRates = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `rate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, zoneId: item.id, isActive: true, ...row }))
        }
        item.regions ??= null
        item.isActive ??= true
        item.rates = expandRates(item.rates)
        mockShippingZones.push(item)
      }
      if (model === 'draftOrder') {
        // Same nested relation-write problem as 'order'/'product'/'returnRequest' above --
        // `items: {create: [...]}}` arrives as a raw wrapper, not an array. Without expanding
        // it here, the POST response's `draft.items` comes back as that raw object instead of
        // an array, which throws the moment the admin UI tries to `.map()`/render it -- an
        // actual crash, not just silent data loss.
        const expandItems = (value: any) => {
          if (!value || typeof value !== 'object') return []
          const rows = Array.isArray(value) ? value : value.create ? (Array.isArray(value.create) ? value.create : [value.create]) : []
          return rows.map((row: any) => ({ id: `draftitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...row }))
        }
        item.items = expandItems(item.items)
        item.status ??= 'DRAFT'
        item.invoiceSentAt ??= null
        item.completedOrderId ??= null
        mockDraftOrders.unshift(item)
      }
      if (model === 'purchaseOrder') {
        // Same nested relation-write problem as draftOrder/returnRequest above -- `items:
        // {create: [...]}}` arrives as a raw wrapper -- but unlike those, items go into the
        // separate mockPurchaseOrderItems array (see the comment on that array's declaration)
        // rather than embedded on this row, so `item.items` is deleted rather than kept.
        const rawItems = item.items
        delete item.items
        item.status ??= 'DRAFT'
        item.locationId ??= null
        item.supplierName ??= null
        item.notes ??= null
        item.orderedAt ??= null
        item.receivedAt ??= null
        mockPurchaseOrders.push(item)
        const rows = Array.isArray(rawItems) ? rawItems : rawItems?.create ? (Array.isArray(rawItems.create) ? rawItems.create : [rawItems.create]) : []
        for (const row of rows) mockPurchaseOrderItems.push({ id: `poitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, purchaseOrderId: item.id, quantityReceived: 0, ...row })
        // Return a separate object carrying the requested includes -- `item` itself (the row
        // stored in mockPurchaseOrders above) stays free of an `items`/`location` snapshot that
        // would go stale the moment an item is received or the PO's location changes.
        const result: any = { ...item }
        if (args?.include?.items) result.items = derivePurchaseOrderItems(item.id)
        if (args?.include?.location) result.location = item.locationId ? mockStoreLocations.find((l: any) => l.id === item.locationId) || null : null
        return result
      }
      if (model === 'paymentTransaction' && item.orderId) {
        const order = mockOrders.find((o) => o.id === item.orderId)
        if (order) { order.paymentTransactions ??= []; order.paymentTransactions.push(item) }
      }
      if (model === 'orderNote' && args?.include?.user) return { ...item, user: mockUsers.find((u: any) => u.id === item.userId) || null }
      return item
    },
    update: async (args: any) => {
      if (model === 'paymentTransaction' && args.where?.id) {
        const found = findMockPaymentTransaction({ id: args.where.id })
        if (!found) throw new Error('Record to update not found')
        Object.assign(found.transaction, args.data || {})
        return found.transaction
      }
      if (model === 'user' && args.where?.id) {
        const u = mockUsers.find((x) => x.id === args.where.id)
        if (u) Object.assign(u, args.data || {})
        return u || args.data
      }
      // productImage rows are embedded on their parent product's `.images` array rather than
      // their own top-level mock array (matching mockProducts' existing seed-data shape), so a
      // singular update (no productId in `where`, just the image's own id) has to search across
      // every product for it -- same idea as findMockPaymentTransaction above.
      if (model === 'productImage' && args.where?.id) {
        for (const p of mockProducts) {
          const img = (p.images || []).find((x: any) => x.id === args.where.id)
          if (img) { Object.assign(img, args.data || {}); return img }
        }
        throw new Error('Record to update not found')
      }
      // returnItem rows are embedded on their parent returnRequest's `.items` array (same
      // convention as productImage above), so the 'receive' admin action's per-item condition
      // update (id alone, no returnRequestId in `where`) has to search across every return.
      if (model === 'returnItem' && args.where?.id) {
        for (const r of mockReturnRequests) {
          const it = (r.items || []).find((x: any) => x.id === args.where.id)
          if (it) { Object.assign(it, args.data || {}); return it }
        }
        throw new Error('Record to update not found')
      }
      // shippingRate rows are embedded on their parent zone's `.rates` array (same convention
      // as productImage/returnItem above), so a singular update (no zoneId in `where`, just the
      // rate's own id) has to search across every zone for it.
      if (model === 'shippingRate' && args.where?.id) {
        for (const z of mockShippingZones) {
          const r = (z.rates || []).find((x: any) => x.id === args.where.id)
          if (r) { Object.assign(r, args.data || {}); return r }
        }
        throw new Error('Record to update not found')
      }
      // order.items/.events rows are embedded on their parent order (same convention as
      // shippingRate/returnItem above), so a singular update (no orderId in `where`, just the
      // item's own id) has to search across every order for it -- used by the order-edit commit
      // flow's tx.orderItem.update calls.
      if (model === 'orderItem' && args.where?.id) {
        for (const o of mockOrders) {
          const it = (o.items || []).find((x: any) => x.id === args.where.id)
          if (it) { Object.assign(it, args.data || {}); return it }
        }
        throw new Error('Record to update not found')
      }
      // inventoryTransferItem rows are embedded on their parent transfer's `.items` array (same
      // convention as orderItem/returnItem above) -- the receive-transfer flow's per-item
      // `received` update (id alone, no transferId in `where`) has to search across every transfer.
      if (model === 'inventoryTransferItem' && args.where?.id) {
        for (const t of mockInventoryTransfers) {
          const it = (t.items || []).find((x: any) => x.id === args.where.id)
          if (it) { Object.assign(it, args.data || {}); return it }
        }
        throw new Error('Record to update not found')
      }
      const byId: Record<string, any[]> = { storeLocation: mockStoreLocations, salesChannel: mockSalesChannels, webhookEndpoint: mockWebhookEndpoints, apiCredential: mockApiCredentials, taxRate: mockTaxRates, coupon: mockCoupons, fulfillment: mockFulfillments, giftCard: mockGiftCards, productVariant: mockProductVariants, inventoryItem: mockInventoryItems, homepageBlock: mockHomepageBlocks, review: mockReviews, blogPost: mockBlogPosts, product: mockProducts, order: mockOrders, address: mockAddresses, returnRequest: mockReturnRequests, notification: mockNotifications, draftOrder: mockDraftOrders, shippingZone: mockShippingZones, purchaseOrder: mockPurchaseOrders, purchaseOrderItem: mockPurchaseOrderItems, page: mockPages, redirect: mockRedirects, collection: mockCollections, orderEdit: mockOrderEdits, inventoryTransfer: mockInventoryTransfers }
      if (byId[model] && args.where?.id) {
        const row = byId[model].find((x) => x.id === args.where.id)
        if (!row) throw new Error('Record to update not found')
        if (model === 'storeLocation' && args.data?.isDefault === true) for (const x of mockStoreLocations) x.isDefault = false
        for (const [key, value] of Object.entries(args.data || {})) {
          // order.update is called throughout checkout/refunds/returns/cancellation/webhooks
          // with a nested `events: { create: {...} } }` alongside plain status fields, to log
          // what just happened -- same nested-write shorthand as order.create's own `events`,
          // except here it must APPEND to the order's existing event history, not replace it
          // (a plain `row[key] = value` would overwrite that array with the raw {create} wrapper).
          if (model === 'order' && key === 'events' && value && typeof value === 'object') {
            const rows = Array.isArray(value) ? value : (value as any).create ? (Array.isArray((value as any).create) ? (value as any).create : [(value as any).create]) : []
            const expanded = rows.map((r: any) => ({ id: `orderitem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date(), ...r }))
            row.events = [...(row.events || []), ...expanded]
          } else if (value && typeof value === 'object' && ('increment' in value || 'decrement' in value)) {
            const delta = (value as any).increment ?? -(value as any).decrement
            row[key] = (row[key] || 0) + delta
          } else {
            row[key] = value
          }
        }
        row.updatedAt = new Date()
        if (model === 'fulfillment' && args?.include?.lines) return { ...row, lines: mockFulfillmentLines.filter((l) => l.fulfillmentId === row.id) }
        if (model === 'purchaseOrder' && (args?.include?.items || args?.include?.location)) {
          const result: any = { ...row }
          if (args.include.items) result.items = derivePurchaseOrderItems(row.id)
          if (args.include.location) result.location = row.locationId ? mockStoreLocations.find((l: any) => l.id === row.locationId) || null : null
          return result
        }
        return row
      }
      return args?.data || {}
    },
    delete: async (args?: any) => {
      if (model === 'mediaAsset' && args?.where?.id) {
        const i = mockMediaAssets.findIndex((x: any) => x.id === args.where.id)
        return i >= 0 ? mockMediaAssets.splice(i, 1)[0] : {}
      }
      if (model === 'coupon' && args?.where?.id) {
        const i = mockCoupons.findIndex((x: any) => x.id === args.where.id)
        return i >= 0 ? mockCoupons.splice(i, 1)[0] : {}
      }
      if (model === 'customerTagMember' && args?.where?.tagId_customerId) {
        const { tagId, customerId } = args.where.tagId_customerId
        const i = mockCustomerTagMembers.findIndex((x) => x.tagId === tagId && x.customerId === customerId)
        if (i >= 0) return mockCustomerTagMembers.splice(i, 1)[0]
        return {}
      }
      if (model === 'customerSegmentMember' && args?.where?.segmentId_customerId) {
        const { segmentId, customerId } = args.where.segmentId_customerId
        const i = mockCustomerSegmentMembers.findIndex((x) => x.segmentId === segmentId && x.customerId === customerId)
        if (i >= 0) return mockCustomerSegmentMembers.splice(i, 1)[0]
        return {}
      }
      if (model === 'productPublication' && args?.where?.productId_channelId) {
        const { productId, channelId } = args.where.productId_channelId
        const i = mockProductPublications.findIndex((x) => x.productId === productId && x.channelId === channelId)
        if (i >= 0) return mockProductPublications.splice(i, 1)[0]
        return {}
      }
      // Had a deleteMany branch (keyed by args.where.key) but no branch for singular delete at
      // all, which this mock's `id` convention (`set-${key}`, see setting.findUnique above) makes
      // easy to add -- without it, the theme-publish route's `setting.delete({where:{key:
      // 'theme.draft'}})` calls silently no-op, so the editor's "unpublished changes" flag never
      // clears after a real publish, and lib/push.ts's dead-subscription cleanup
      // (`delete({where:{id:saved.settingId}})`) never actually prunes a rejected endpoint.
      if (model === 'setting' && args?.where?.key) {
        const value = mockSettings.get(args.where.key)
        if (value === undefined) return {}
        mockSettings.delete(args.where.key)
        return { id: `set-${args.where.key}`, key: args.where.key, value }
      }
      if (model === 'setting' && args?.where?.id) {
        for (const key of mockSettings.keys()) {
          if (`set-${key}` === args.where.id) {
            const value = mockSettings.get(key)!
            mockSettings.delete(key)
            return { id: args.where.id, key, value }
          }
        }
        return {}
      }
      // The product editor's variant-removal and shared-pool-conversion flows both call this by id
      // (app/api/admin/products/[id]/route.ts) -- without a real branch, the row was never removed
      // from mockInventoryItems, leaving orphaned/duplicate stock rows that inflate the unfiltered
      // low-stock dashboard tile and the admin inventory list.
      const byId: Record<string, any[]> = { storeLocation: mockStoreLocations, salesChannel: mockSalesChannels, webhookEndpoint: mockWebhookEndpoints, apiCredential: mockApiCredentials, taxRate: mockTaxRates, user: mockUsers, homepageBlock: mockHomepageBlocks, wishlistItem: mockWishlistItems, blogPost: mockBlogPosts, product: mockProducts, productVariant: mockProductVariants, address: mockAddresses, shippingZone: mockShippingZones, page: mockPages, redirect: mockRedirects, collection: mockCollections, metafieldDefinition: mockMetafieldDefinitions, inventoryItem: mockInventoryItems }
      const list = byId[model]
      if (list && args?.where?.id) { const i = list.findIndex((x) => x.id === args.where.id); if (i >= 0) return list.splice(i, 1)[0] }
      return {}
    },
    count: async (args?: any) => {
      // The admin products list's pagination total and the platform-health dashboard's
      // "active products missing a publish date" metric both rely on this being real --
      // without where filtering, count() always returned the full unfiltered catalog size,
      // so a filtered list of 3 results still reported pages worth of the full 500-product
      // table, and the health metric never matched the actual repairable set.
      if (model === 'product') {
        const w = args?.where || {}
        let list = mockProducts
        if (w.status) list = list.filter((p: any) => p.status === w.status)
        if (w.featured !== undefined) list = list.filter((p: any) => p.featured === w.featured)
        if (w.publishedAt === null) list = list.filter((p: any) => p.publishedAt == null)
        if (w.giftCard !== undefined) list = list.filter((p: any) => Boolean(p.giftCard) === w.giftCard)
        if (Array.isArray(w.OR)) list = list.filter((p: any) => w.OR.some((cond: any) => Object.entries(cond).some(([field, sub]) => mockFieldContains(p[field], sub))))
        return list.length
      }
      // Real callers span the admin orders list (status + search OR), the admin dashboard
      // ("orders today", "pending orders"), and account pages ("my orders" count, all scoped
      // to where.userId) -- without where filtering here, every one of these always got back
      // the full unfiltered order count regardless of what was actually asked for (a customer's
      // "my orders" count showed the whole store's order total, admin's filtered order list
      // showed a pagination total for the unfiltered set, etc).
      if (model === 'order') {
        const w = args?.where || {}
        let list = mockOrders
        if (w.userId) list = list.filter((o: any) => o.userId === w.userId)
        if (w.createdAt?.gte) list = list.filter((o: any) => new Date(o.createdAt) >= new Date(w.createdAt.gte))
        if (w.createdAt?.lt) list = list.filter((o: any) => new Date(o.createdAt) < new Date(w.createdAt.lt))
        if (w.status?.notIn) { const statuses = new Set(w.status.notIn); list = list.filter((o: any) => !statuses.has(o.status)) }
        else if (w.status?.in) { const statuses = new Set(w.status.in); list = list.filter((o: any) => statuses.has(o.status)) }
        else if (typeof w.status === 'string') list = list.filter((o: any) => o.status === w.status)
        if (Array.isArray(w.OR)) {
          list = list.filter((o: any) => w.OR.some((cond: any) => {
            if (cond.user?.is?.name) {
              const user = mockUsers.find((u: any) => u.id === o.userId)
              return mockFieldContains(user?.name, cond.user.is.name)
            }
            return Object.entries(cond).some(([field, sub]) => mockFieldContains(o[field], sub))
          }))
        }
        return list.length
      }
      if (model === 'auditLog') return filterMockAuditLogs(args?.where).length
      // The admin location-delete route's referential-integrity guard checks this too -- without
      // it, a location with open fulfillments reported zero references and the delete silently
      // proceeded, orphaning those fulfillments' locationId.
      if (model === 'fulfillment') { const w = args?.where || {}; return w.locationId !== undefined ? mockFulfillments.filter((x: any) => x.locationId === w.locationId).length : mockFulfillments.length }
      if (model === 'page') return mockPages.length
      if (model === 'address') return mockAddresses.filter((x: any) => x.userId === args?.where?.userId).length
      if (model === 'notification') {
        const w = args?.where || {}
        return mockNotifications.filter((x: any) => x.userId === w.userId && (w.readAt !== null || x.readAt === null)).length
      }
      if (model === 'draftOrder') {
        const w = args?.where || {}
        if (w.status?.in) { const statuses = new Set(w.status.in); return mockDraftOrders.filter((x: any) => statuses.has(x.status)).length }
        return mockDraftOrders.length
      }
      // The admin location-delete route's referential-integrity guard -- without this, deleting
      // a StoreLocation that still has active inbound/outbound transfers always silently
      // reported zero, letting the delete proceed despite in-flight transfers referencing it.
      if (model === 'inventoryTransfer') {
        const w = args?.where || {}
        if (Array.isArray(w.OR)) return mockInventoryTransfers.filter((t: any) => w.OR.some((cond: any) => (cond.fromLocationId !== undefined && t.fromLocationId === cond.fromLocationId) || (cond.toLocationId !== undefined && t.toLocationId === cond.toLocationId))).length
        return mockInventoryTransfers.length
      }
      if (model === 'purchaseOrder') {
        let list = mockPurchaseOrders
        const w = args?.where || {}
        if (w.status?.in) { const statuses = new Set(w.status.in); list = list.filter((x: any) => statuses.has(x.status)) }
        // The admin location-delete route's referential-integrity guard checks this too --
        // without it, a location with open purchase orders reported zero references and the
        // delete silently proceeded, orphaning those purchase orders' locationId.
        if (w.locationId !== undefined) list = list.filter((x: any) => x.locationId === w.locationId)
        return list.length
      }
      if (model === 'shippingZone') {
        const w = args?.where || {}
        let list = mockShippingZones
        if (w.isActive !== undefined) list = list.filter((x: any) => x.isActive === w.isActive)
        if (w.rates?.none?.isActive !== undefined) list = list.filter((x: any) => !(x.rates || []).some((r: any) => r.isActive === w.rates.none.isActive))
        return list.length
      }
      if (model === 'shippingRate') {
        const w = args?.where || {}
        let rates = mockShippingZones.flatMap((z: any) => z.rates || [])
        if (w.isActive !== undefined) rates = rates.filter((r: any) => r.isActive === w.isActive)
        return rates.length
      }
      // Used by fulfillOrderStock to tell a dedicated-variant inventory row apart from the
      // shared product-level pool.
      if (model === 'inventoryItem') {
        let list = mockInventoryItems
        const w = args?.where || {}
        if (w.productId) list = list.filter((x: any) => x.productId === w.productId)
        if (w.variantId !== undefined) list = list.filter((x: any) => x.variantId === w.variantId)
        // The admin location-delete route's referential-integrity guard checks this too --
        // without it, a location with real stock rows reported zero references and the delete
        // silently proceeded, orphaning those inventory items' locationId.
        if (w.locationId !== undefined) list = list.filter((x: any) => x.locationId === w.locationId)
        return list.length
      }
      if (model === 'customerTagMember') {
        let list = mockCustomerTagMembers
        if (args?.where?.tagId) list = list.filter((x) => x.tagId === args.where.tagId)
        return list.length
      }
      if (model === 'abandonedCheckout') {
        let list = mockAbandonedCheckouts
        if (args?.where?.status) list = list.filter((x) => x.status === args.where.status)
        return list.length
      }
      if (model === 'user') {
        let list = mockUsers
        // lib/platform-health.ts's "Staff access" critical check counts role: { not: 'CUSTOMER' }
        // -- without this, it always fell through to the plain-equality branch below (which never
        // matches an object), returning 0 and falsely reporting no staff account exists.
        if (args?.where?.role?.not !== undefined) list = list.filter((u) => u.role !== args.where.role.not)
        else if (args?.where?.role !== undefined) list = list.filter((u) => u.role === args.where.role)
        if (args?.where?.isActive !== undefined) list = list.filter((u) => u.isActive === args.where.isActive)
        if (args?.where?.id?.in) { const ids = new Set(args.where.id.in); list = list.filter((u) => ids.has(u.id)) }
        // The admin Reports page's "new customers" KPI counts role: 'CUSTOMER' scoped to
        // createdAt.gte(since) -- without this, the date window was silently dropped and the
        // stat always equalled the store's total customer count regardless of the selected range.
        if (args?.where?.createdAt?.gte) list = list.filter((u) => new Date(u.createdAt) >= new Date(args.where.createdAt.gte))
        if (args?.where?.createdAt?.lt) list = list.filter((u) => new Date(u.createdAt) < new Date(args.where.createdAt.lt))
        // Must match findMany's where.OR handling above -- the admin Customers list's pagination
        // total and its Active/Disabled tiles all call count() with the same search clause, and
        // without this they disagreed with (or ignored) whatever the search box actually matched.
        if (Array.isArray(args?.where?.OR)) {
          list = list.filter((u: any) => args.where.OR.some((cond: any) => Object.entries(cond).some(([field, sub]) => mockFieldContains(u[field], sub))))
        }
        return list.length
      }
      // The admin Platform Health dashboard's stat tiles all lean on these being real -- without
      // them, roughly a third of the tiles (active gift cards, active coupons, webhook
      // endpoints, API credentials, sales channels, open order edits, blog posts, media assets,
      // store locations) fell to the generic `return 0` fallback below and showed 0 regardless
      // of actual data.
      if (model === 'coupon') {
        let list = mockCoupons
        if (args?.where?.isActive !== undefined) list = list.filter((x: any) => x.isActive === args.where.isActive)
        return list.length
      }
      if (model === 'giftCard') {
        let list = mockGiftCards
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'storeLocation') {
        let list = mockStoreLocations
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'webhookEndpoint') {
        let list = mockWebhookEndpoints
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'apiCredential') {
        let list = mockApiCredentials
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'salesChannel') {
        let list = mockSalesChannels
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'orderEdit') {
        let list = mockOrderEdits
        if (args?.where?.status !== undefined) list = list.filter((x: any) => x.status === args.where.status)
        return list.length
      }
      if (model === 'blogPost') return mockBlogPosts.length
      if (model === 'mediaAsset') return args?.where?.url !== undefined ? mockMediaAssets.filter((x: any) => x.url === args.where.url).length : mockMediaAssets.length
      // The admin dashboard's "pending reviews" stat tile relies on this -- without where
      // filtering it fell to the generic return 0 below and always showed 0 regardless of how
      // many reviews were actually awaiting moderation.
      if (model === 'review') {
        let list = mockReviews
        if (args?.where?.approved !== undefined) list = list.filter((x: any) => x.approved === args.where.approved)
        return list.length
      }
      // lib/platform-health.ts's variant-count tile calls this bare (no where) -- it fell to the
      // generic return 0 below and always showed 0 regardless of how many variants existed.
      if (model === 'productVariant') return mockProductVariants.length
      if (model === 'setting') {
        const w = args?.where || {}
        if (w.key?.in) { const keys = new Set(w.key.in); return Array.from(mockSettings.keys()).filter((k) => keys.has(k)).length }
        if (typeof w.key === 'string') return mockSettings.has(w.key) ? 1 : 0
        return mockSettings.size
      }
      return 0
    },
    createMany: async (args: any) => {
      const rows: any[] = args?.data || []
      if (model === 'productTag') {
        for (const row of rows) {
          const product = mockProducts.find((p: any) => p.id === row.productId) as any
          if (product) { product.tags = product.tags || []; product.tags.push({ id: `productchild-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date(), updatedAt: new Date(), ...row }) }
        }
      }
      if (model === 'shippingRate') {
        for (const row of rows) {
          const zone = mockShippingZones.find((z: any) => z.id === row.zoneId)
          if (zone) { zone.rates = zone.rates || []; zone.rates.push({ id: `rate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, isActive: true, ...row }) }
        }
      }
      if (model === 'collectionProduct') {
        for (const row of rows) mockCollectionProducts.push({ id: `colprod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...row })
      }
      if (model === 'metafieldValue') {
        for (const row of rows) mockMetafieldValues.push({ id: `metafieldvalue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...row })
      }
      return { count: rows.length }
    },
    updateMany: async (args?: any) => {
      if (model === 'rateLimitBucket' && args?.where?.key) {
        const row = mockRateLimitBuckets.get(args.where.key)
        const lte = args.where.resetAt?.lte
        if (!row || (lte && !(row.resetAt <= lte))) return { count: 0 }
        Object.assign(row, args.data || {})
        return { count: 1 }
      }
      // lib/inventory.ts's whole reservation/release/fulfillment ledger leans on this being a
      // real optimistic-concurrency guard: e.g. reserveStock's
      // `where: { id, reserved: { lte: quantity - canReserve } }` must return count 0 (not the
      // generic fallback's unconditional count: 1) when another reservation already ate the
      // headroom, or reserved would silently over-commit past actual quantity.
      if (model === 'inventoryItem') {
        const w = args?.where || {}
        let targets = mockInventoryItems
        if (typeof w.id === 'string') targets = targets.filter((x: any) => x.id === w.id)
        if (w.id?.in) { const ids = new Set(w.id.in); targets = targets.filter((x: any) => ids.has(x.id)) }
        if (w.reserved?.lte !== undefined) targets = targets.filter((x: any) => x.reserved <= w.reserved.lte)
        if (w.reserved?.gte !== undefined) targets = targets.filter((x: any) => x.reserved >= w.reserved.gte)
        if (w.quantity?.gte !== undefined) targets = targets.filter((x: any) => x.quantity >= w.quantity.gte)
        for (const target of targets) {
          for (const [key, value] of Object.entries(args?.data || {})) {
            if (value && typeof value === 'object' && ('increment' in value || 'decrement' in value)) {
              const delta = (value as any).increment ?? -(value as any).decrement
              target[key] = (target[key] || 0) + delta
            } else {
              target[key] = value
            }
          }
          target.updatedAt = new Date()
        }
        return { count: targets.length }
      }
      if (model === 'abandonedCheckout') {
        let targets = mockAbandonedCheckouts
        if (args?.where?.token) targets = targets.filter((x) => x.token === args.where.token)
        if (args?.where?.status) targets = targets.filter((x) => x.status === args.where.status)
        for (const target of targets) Object.assign(target, args?.data || {}, { updatedAt: new Date() })
        return { count: targets.length }
      }
      // Checkout's gift-card redemption leans on this being a real optimistic-concurrency guard
      // the same way inventoryItem's above already is: `where: { id, status: 'ACTIVE',
      // balance: { gte: amount } }` must return count 0 (not the generic fallback's unconditional
      // count: 1) once the balance can't cover the redemption, or the same gift card could be
      // spent for its full value an unlimited number of times without ever actually decrementing.
      // expireGiftCards (lib/gift-cards.ts) also depends on this to actually flip stale cards to
      // EXPIRED rather than leaving them ACTIVE forever.
      if (model === 'giftCard') {
        const w = args?.where || {}
        let targets = mockGiftCards
        if (typeof w.id === 'string') targets = targets.filter((x: any) => x.id === w.id)
        if (w.status) targets = targets.filter((x: any) => x.status === w.status)
        if (w.balance?.gte !== undefined) targets = targets.filter((x: any) => x.balance >= w.balance.gte)
        // The admin balance-adjustment route leans on this being a real optimistic-concurrency
        // guard the same way order's own updatedAt-bounded updateMany already is: an exact-value
        // `balance` (not the {gte: ...} threshold above) must return count 0 once a concurrent
        // adjustment already changed the balance since it was read, or two concurrent adjustments
        // could both read the same starting balance and the second would silently clobber the
        // first's effect (a lost update) instead of being rejected.
        if (typeof w.balance === 'number') targets = targets.filter((x: any) => x.balance === w.balance)
        if (w.expiresAt?.lt !== undefined) targets = targets.filter((x: any) => x.expiresAt && new Date(x.expiresAt) < new Date(w.expiresAt.lt))
        for (const target of targets) {
          for (const [key, value] of Object.entries(args?.data || {})) {
            if (value && typeof value === 'object' && ('increment' in value || 'decrement' in value)) {
              const delta = (value as any).increment ?? -(value as any).decrement
              target[key] = (target[key] || 0) + delta
            } else {
              target[key] = value
            }
          }
          target.updatedAt = new Date()
        }
        return { count: targets.length }
      }
      // Powers the notification bell's "mark all read" action.
      if (model === 'notification') {
        const w = args?.where || {}
        let targets = mockNotifications.filter((x: any) => x.userId === w.userId)
        if (w.readAt === null) targets = targets.filter((x: any) => x.readAt === null)
        for (const target of targets) Object.assign(target, args?.data || {})
        return { count: targets.length }
      }
      // Clears isDefault on a user's other addresses when a new/edited one becomes the default.
      if (model === 'address') {
        const w = args?.where || {}
        let targets = mockAddresses.filter((x: any) => x.userId === w.userId)
        if (w.NOT?.id) targets = targets.filter((x: any) => x.id !== w.NOT.id)
        for (const target of targets) Object.assign(target, args?.data || {}, { updatedAt: new Date() })
        return { count: targets.length }
      }
      if (model === 'storeLocation') {
        const excludeId = args?.where?.id?.not
        let count = 0
        for (const x of mockStoreLocations) { if (excludeId && x.id === excludeId) continue; Object.assign(x, args?.data || {}); count++ }
        return { count }
      }
      // The admin returns POST (direct create) and PATCH 'receive' actions both lean on this
      // being a real optimistic-concurrency guard -- `where: { id, updatedAt: order.updatedAt }`
      // must return count 0 (not the generic fallback's unconditional count: 1) when the order
      // changed since it was read, or both branch on `guarded.count !== 1` to throw
      // RETURN_CONFLICT_MESSAGE, a check that can never trip against the generic fallback.
      if (model === 'order') {
        const w = args?.where || {}
        let targets = mockOrders
        if (w.id) targets = targets.filter((x: any) => x.id === w.id)
        if (w.updatedAt) targets = targets.filter((x: any) => x.updatedAt.getTime() === new Date(w.updatedAt).getTime())
        // deleteCustomerCascade (lib/customers.ts) calls this with only `where: { userId }` to
        // null out the FK before deleting the user -- without this filter, targets stayed
        // unfiltered (neither w.id nor w.updatedAt is set) and every order in the store, not just
        // this customer's, had its userId wiped.
        if (w.userId !== undefined) targets = targets.filter((x: any) => x.userId === w.userId)
        // Conditional claims (lib/payment-outcome.ts, the expiry job): `where: { id, paymentStatus: { notIn: [...] } }`
        // must answer count 0 once another request already moved the order on, as PostgreSQL does.
        for (const field of ['status', 'paymentStatus', 'paymentMethod'] as const) {
          const c = w[field]
          if (c === undefined) continue
          if (typeof c === 'string') targets = targets.filter((x: any) => x[field] === c)
          else {
            if (c.in) targets = targets.filter((x: any) => c.in.includes(x[field]))
            if (c.notIn) targets = targets.filter((x: any) => !c.notIn.includes(x[field]))
            if (typeof c.not === 'string') targets = targets.filter((x: any) => x[field] !== c.not)
          }
        }
        for (const target of targets) Object.assign(target, args?.data || {}, { updatedAt: new Date() })
        return { count: targets.length }
      }
      // completeDraftOrder (lib/draft-orders.ts) leans on this being a real optimistic-concurrency
      // guard the same way order's updateMany above already is -- `where: { id, status: { in: [...] } }`
      // must return count 0 (not the generic fallback's unconditional count: 1) once a concurrent
      // completion has already flipped the draft to COMPLETED, or two requests could both pass and
      // each create a full real Order (double-reserving stock and double-charging) from one draft.
      if (model === 'draftOrder') {
        const w = args?.where || {}
        let targets = mockDraftOrders
        if (w.id) targets = targets.filter((x: any) => x.id === w.id)
        if (w.status?.in) { const statuses = new Set(w.status.in); targets = targets.filter((x: any) => statuses.has(x.status)) }
        else if (typeof w.status === 'string') targets = targets.filter((x: any) => x.status === w.status)
        for (const target of targets) Object.assign(target, args?.data || {}, { updatedAt: new Date() })
        return { count: targets.length }
      }
      // app/api/admin/order-edits/[id]/route.ts leans on this being a real optimistic-concurrency
      // guard the same way draftOrder's updateMany above already is -- `where: { id, status:
      // 'OPEN' }` (the status read before the transaction started) must return count 0 once a
      // concurrent commit has already flipped the edit to COMMITTED, or two requests could both
      // pass and each reconcile inventory reservations and create a refund/charge transaction for
      // the same edit. Without a real branch this fell to the generic fallback (an unconditional
      // count: 1 with no mutation applied), so status never actually flipped and the guard could
      // never trip.
      if (model === 'orderEdit') {
        const w = args?.where || {}
        let targets = mockOrderEdits
        if (w.id) targets = targets.filter((x: any) => x.id === w.id)
        if (typeof w.status === 'string') targets = targets.filter((x: any) => x.status === w.status)
        for (const target of targets) Object.assign(target, args?.data || {}, { updatedAt: new Date() })
        return { count: targets.length }
      }
      // deleteCustomerCascade (lib/customers.ts) calls this with `where: { actorId }` to null out
      // the FK before deleting the actor's user row -- without a real branch this fell to the
      // generic fallback below (an unconditional count: 1 with no mutation applied), leaving audit
      // log rows pointing at a since-deleted user id.
      if (model === 'auditLog') {
        const w = args?.where || {}
        let targets = mockAuditLogs
        if (w.actorId !== undefined) targets = targets.filter((x: any) => x.actorId === w.actorId)
        for (const target of targets) Object.assign(target, args?.data || {})
        return { count: targets.length }
      }
      // Backs two real call sites: the admin products list's bulk toolbar (Activate/Draft/
      // Archive/Feature, `where: { id: { in: ids } } }`) and the "Repair Platform State" action
      // (`where: { status: 'ACTIVE', publishedAt: null } }`). Without a real branch this fell to
      // the generic fallback below (an unconditional count: 1 with no mutation applied) -- bulk
      // actions silently changed nothing and always reported count: 1 regardless of selection size.
      if (model === 'product') {
        const w = args?.where || {}
        let targets: any[] = mockProducts
        if (w.id?.in) { const ids = new Set(w.id.in); targets = targets.filter((x: any) => ids.has(x.id)) }
        if (typeof w.id === 'string') targets = targets.filter((x: any) => x.id === w.id)
        if (w.status !== undefined) targets = targets.filter((x: any) => x.status === w.status)
        if (w.publishedAt === null) targets = targets.filter((x: any) => x.publishedAt == null)
        for (const target of targets) {
          for (const [key, value] of Object.entries(args?.data || {})) {
            if (value && typeof value === 'object' && ('increment' in value || 'decrement' in value)) {
              const delta = (value as any).increment ?? -(value as any).decrement
              target[key] = (target[key] || 0) + delta
            } else {
              target[key] = value
            }
          }
          target.updatedAt = new Date()
        }
        return { count: targets.length }
      }
      // Purchase-order receiving leans on this being a real optimistic-concurrency guard the same
      // way order/giftCard's updateMany above already are -- `where: { id, quantityReceived }`
      // (the value read before the transaction started) must return count 0 once a concurrent
      // receive already advanced quantityReceived, or two concurrent receives could both compute
      // the same increment from the same stale value and both apply it, double-crediting
      // inventory for a single physical receipt.
      if (model === 'purchaseOrderItem') {
        const w = args?.where || {}
        let targets = mockPurchaseOrderItems
        if (typeof w.id === 'string') targets = targets.filter((x: any) => x.id === w.id)
        if (typeof w.quantityReceived === 'number') targets = targets.filter((x: any) => x.quantityReceived === w.quantityReceived)
        for (const target of targets) Object.assign(target, args?.data || {})
        return { count: targets.length }
      }
      // Inventory transfer ship/receive both lean on this being a real optimistic-concurrency
      // guard the same way purchaseOrderItem/order's updateMany above already are -- `where: {
      // id, status }` (the status read before the transaction started) must return count 0 once
      // a concurrent ship or receive already advanced the transfer's status, or two concurrent
      // requests could both pass and both decrement/increment inventory for the same transfer.
      if (model === 'inventoryTransfer') {
        const w = args?.where || {}
        let targets = mockInventoryTransfers
        if (typeof w.id === 'string') targets = targets.filter((x: any) => x.id === w.id)
        if (typeof w.status === 'string') targets = targets.filter((x: any) => x.status === w.status)
        for (const target of targets) Object.assign(target, args?.data || {})
        return { count: targets.length }
      }
      const byModel: Record<string, any[]> = { user: mockUsers, collection: mockCollections, coupon: mockCoupons }
      const list = byModel[model]
      if (list) {
        let targets = list
        if (args?.where?.id?.in) { const ids = new Set(args.where.id.in); targets = targets.filter((x) => ids.has(x.id)) }
        if (args?.where?.id !== undefined && typeof args.where.id === 'string') targets = targets.filter((x) => x.id === args.where.id)
        if (args?.where?.role !== undefined) targets = targets.filter((x) => x.role === args.where.role)
        if (args?.where?.isActive !== undefined) targets = targets.filter((x) => x.isActive === args.where.isActive)
        if (args?.where?.code !== undefined) targets = targets.filter((x) => x.code === args.where.code)
        if (args?.where?.usedCount?.lt !== undefined) targets = targets.filter((x) => (x.usedCount || 0) < args.where.usedCount.lt)
        if (args?.where?.usedCount?.gt !== undefined) targets = targets.filter((x) => (x.usedCount || 0) > args.where.usedCount.gt)
        // The admin "repair platform state" action's `where: { isActive: true, expiresAt: {
        // lt: now } }` leans on this being real -- without it, that expiresAt condition was
        // silently dropped and the action matched (and deactivated) every active coupon in the
        // store, not just the expired ones.
        if (args?.where?.expiresAt?.lt !== undefined) targets = targets.filter((x) => x.expiresAt && new Date(x.expiresAt).getTime() < new Date(args.where.expiresAt.lt).getTime())
        for (const target of targets) {
          for (const [key, value] of Object.entries(args?.data || {})) {
            if (value && typeof value === 'object' && ('increment' in value || 'decrement' in value)) {
              const delta = (value as any).increment ?? -(value as any).decrement
              target[key] = (target[key] || 0) + delta
            } else {
              target[key] = value
            }
          }
        }
        return { count: targets.length }
      }
      return { count: 1 }
    },
    // Generic aggregation fallbacks -- an empty group list / all-zero
    // aggregate is always a safe shape for callers that only ever consume
    // real data when a database is actually connected (dashboards, reports).
    groupBy: async (args?: any) => {
      if (model === 'customerSegmentMember' && args?.by?.includes('segmentId')) {
        let list = [...mockCustomerSegmentMembers]
        if (args?.where?.segmentId?.in) { const ids = new Set(args.where.segmentId.in); list = list.filter((x) => ids.has(x.segmentId)) }
        const counts = new Map<string, number>()
        for (const x of list) counts.set(x.segmentId, (counts.get(x.segmentId) || 0) + 1)
        return Array.from(counts, ([segmentId, count]) => ({ segmentId, _count: { _all: count } }))
      }
      // Powers the star-rating + review-count badge on product cards (lib/product-stats.ts's
      // getProductStats) -- without this, every product's rating/reviewCount was silently 0
      // regardless of how many approved reviews actually existed for it.
      if (model === 'review' && args?.by?.includes('productId')) {
        const w = args?.where || {}
        const idsFilter: Set<string> | undefined = w.productId?.in ? new Set(w.productId.in) : undefined
        const sums = new Map<string, { total: number; count: number }>()
        for (const r of mockReviews) {
          if (idsFilter && !idsFilter.has(r.productId)) continue
          if (w.approved !== undefined && r.approved !== w.approved) continue
          const entry = sums.get(r.productId) || { total: 0, count: 0 }
          entry.total += r.rating
          entry.count += 1
          sums.set(r.productId, entry)
        }
        return Array.from(sums, ([productId, { total, count }]) => ({ productId, _avg: { rating: count ? total / count : null }, _count: { rating: count } }))
      }
      // Powers the "sold count" badge on product cards (lib/product-stats.ts) and the admin
      // dashboard's "Top products" panel (app/admin/page.tsx). The latter also passes
      // where.order.status.notIn/createdAt.gte plus orderBy/take -- without honoring those, the
      // panel silently included cancelled/refunded orders and all-time (not this-month) sales,
      // unsorted and uncapped, instead of this month's actual top 5 sellers.
      if (model === 'orderItem' && args?.by?.includes('productId')) {
        const w = args?.where || {}
        const idsFilter: Set<string> | undefined = w.productId?.in ? new Set(w.productId.in) : undefined
        const excludedStatuses: Set<string> | undefined = w.order?.status?.notIn ? new Set(w.order.status.notIn) : undefined
        const sums = new Map<string, number>()
        for (const o of mockOrders) {
          if (w.order?.paymentStatus !== undefined && o.paymentStatus !== w.order.paymentStatus) continue
          if (excludedStatuses && excludedStatuses.has(o.status)) continue
          if (w.order?.createdAt?.gte && new Date(o.createdAt) < new Date(w.order.createdAt.gte)) continue
          for (const it of o.items || []) {
            if (idsFilter && !idsFilter.has(it.productId)) continue
            sums.set(it.productId, (sums.get(it.productId) || 0) + it.quantity)
          }
        }
        let rows = Array.from(sums, ([productId, quantity]) => ({ productId, _sum: { quantity } }))
        const sumDir = args?.orderBy?._sum?.quantity
        if (sumDir === 'asc' || sumDir === 'desc') {
          rows = rows.sort((a, b) => sumDir === 'desc' ? b._sum.quantity - a._sum.quantity : a._sum.quantity - b._sum.quantity)
        }
        if (args?.take) rows = rows.slice(0, args.take)
        return rows
      }
      return []
    },
    aggregate: async (args?: any) => {
      if (model === 'inventoryMovement') {
        const w = args?.where || {}
        let list = mockInventoryMovements
        if (w.type) list = list.filter((x: any) => x.type === w.type)
        if (w.referenceId) list = list.filter((x: any) => x.referenceId === w.referenceId)
        if (w.inventoryId) list = list.filter((x: any) => x.inventoryId === w.inventoryId)
        const sum = list.reduce((s: number, x: any) => s + (x.quantity || 0), 0)
        return { _sum: { quantity: sum }, _count: { _all: list.length }, _avg: {}, _min: {}, _max: {} }
      }
      if (model === 'walletTransaction') {
        let list = mockWalletTransactions
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.currency) list = list.filter((x) => x.currency === w.currency)
        const sum = list.reduce((s, x) => s + (x.amount || 0), 0)
        return { _sum: { amount: sum }, _count: { _all: list.length }, _avg: {}, _min: {}, _max: {} }
      }
      if (model === 'coinTransaction') {
        let list = mockCoinTransactions
        const w = args?.where || {}
        if (w.userId) list = list.filter((x) => x.userId === w.userId)
        if (w.type) list = list.filter((x) => x.type === w.type)
        if (w.referenceId?.startsWith) list = list.filter((x) => typeof x.referenceId === 'string' && x.referenceId.startsWith(w.referenceId.startsWith))
        const sum = list.reduce((s, x) => s + (x.amount || 0), 0)
        return { _sum: { amount: sum }, _count: { _all: list.length }, _avg: {}, _min: {}, _max: {} }
      }
      // The payment-status webhook's refund-limit check leans on this to compute how much of an
      // order has already been refunded (`where: { orderId, status: { in: ['refunded',
      // 'partially_refunded'] } }`) before validating a new partial/final refund against the
      // remaining balance -- without a real branch this fell to the generic fallback below,
      // whose _sum.amount is undefined (not 0), so refundedSoFar was always computed as 0 and a
      // second refund webhook could push total refunds past the order's grand total.
      if (model === 'paymentTransaction') {
        const matches = findMockPaymentTransactions(args?.where || {})
        const sum = matches.reduce((s, m) => s + (m.transaction.amount || 0), 0)
        return { _sum: { amount: sum }, _count: { _all: matches.length }, _avg: {}, _min: {}, _max: {} }
      }
      return { _sum: {}, _count: {}, _avg: {}, _min: {}, _max: {} }
    },
    deleteMany: async (args?: any) => {
      if (model === 'rateLimitBucket') {
        if (args?.where?.key) return { count: mockRateLimitBuckets.delete(args.where.key) ? 1 : 0 }
        const lt = args?.where?.resetAt?.lt
        let count = 0
        for (const [key, row] of mockRateLimitBuckets) if (!lt || row.resetAt < lt) { mockRateLimitBuckets.delete(key); count++ }
        return { count }
      }
      if (model === 'setting' && args?.where?.key) {
        return { count: mockSettings.delete(args.where.key) ? 1 : 0 }
      }
      // Product delete's cascade cleanup and the CSV import's reassign-a-product's-collections
      // path both key this off productId, not collectionId -- without that branch, deleting a
      // product (or re-importing it with different collectionSlugs) left it stuck joined into
      // every collection it was ever in, since deriveCollectionProducts/joinCollectionProducts
      // still filter the (never-cleaned) mockCollectionProducts array by productId.
      if (model === 'collectionProduct' && (args?.where?.collectionId || args?.where?.productId)) {
        const before = mockCollectionProducts.length
        for (let i = mockCollectionProducts.length - 1; i >= 0; i--) {
          const row = mockCollectionProducts[i]
          if ((args.where.collectionId && row.collectionId === args.where.collectionId) || (args.where.productId && row.productId === args.where.productId)) mockCollectionProducts.splice(i, 1)
        }
        return { count: before - mockCollectionProducts.length }
      }
      if (model === 'metafieldValue' && args?.where?.ownerId) {
        const before = mockMetafieldValues.length
        for (let i = mockMetafieldValues.length - 1; i >= 0; i--) {
          const v = mockMetafieldValues[i]
          if (v.ownerId === args.where.ownerId && (args.where.ownerType === undefined || v.ownerType === args.where.ownerType)) mockMetafieldValues.splice(i, 1)
        }
        return { count: before - mockMetafieldValues.length }
      }
      if (model === 'walletTransaction' && args?.where?.userId) {
        const before = mockWalletTransactions.length
        for (let i = mockWalletTransactions.length - 1; i >= 0; i--) if (mockWalletTransactions[i].userId === args.where.userId) mockWalletTransactions.splice(i, 1)
        return { count: before - mockWalletTransactions.length }
      }
      // reset-password's atomic-consume guard leans on this being real: `where: { id,
      // expiresAt: { gt: now } }` must return count 0 (not the generic fallback's unconditional
      // count: 1) once the token has expired or was already consumed, or an expired/reused token
      // could still reset the account's password.
      if (model === 'passwordResetToken' && args?.where?.id) {
        const w = args.where
        const i = mockPasswordResetTokens.findIndex((x: any) => x.id === w.id && (w.expiresAt?.gt === undefined || x.expiresAt > w.expiresAt.gt))
        if (i >= 0) { mockPasswordResetTokens.splice(i, 1); return { count: 1 } }
        return { count: 0 }
      }
      if (model === 'passwordResetToken' && args?.where?.userId) {
        const before = mockPasswordResetTokens.length
        for (let i = mockPasswordResetTokens.length - 1; i >= 0; i--) if (mockPasswordResetTokens[i].userId === args.where.userId) mockPasswordResetTokens.splice(i, 1)
        return { count: before - mockPasswordResetTokens.length }
      }
      // orderNote rows are embedded per-order (see orderNote.create above), not a single top-level
      // array -- deleteCustomerCascade (lib/customers.ts) needs every note this user authored gone
      // across every order, not just one.
      if (model === 'orderNote' && args?.where?.userId) {
        let count = 0
        for (const o of mockOrders) {
          if (!o.notesHistory?.length) continue
          const before = o.notesHistory.length
          o.notesHistory = o.notesHistory.filter((n: any) => n.userId !== args.where.userId)
          count += before - o.notesHistory.length
        }
        return { count }
      }
      if (model === 'themeVersion' && args?.where?.id?.in) {
        const ids = new Set<string>(args.where.id.in)
        const before = mockThemeVersions.length
        for (let i = mockThemeVersions.length - 1; i >= 0; i--) if (ids.has(mockThemeVersions[i].id)) mockThemeVersions.splice(i, 1)
        return { count: before - mockThemeVersions.length }
      }
      // images/tags are embedded on the parent product row, so deleting them means mutating
      // that product's own array rather than splicing a top-level mock array.
      if (model === 'productImage' && args?.where?.productId) {
        const product = mockProducts.find((p: any) => p.id === args.where.productId)
        if (!product) return { count: 0 }
        const before = (product.images || []).length
        const notIn: string[] | undefined = args.where.id?.notIn
        product.images = notIn ? (product.images || []).filter((x: any) => notIn.includes(x.id)) : []
        return { count: before - product.images.length }
      }
      if (model === 'productTag' && args?.where?.productId) {
        const product = mockProducts.find((p: any) => p.id === args.where.productId) as any
        if (!product) return { count: 0 }
        const before = (product.tags || []).length
        product.tags = []
        return { count: before }
      }
      if (model === 'productVariant' && args?.where?.productId) {
        const before = mockProductVariants.length
        for (let i = mockProductVariants.length - 1; i >= 0; i--) if (mockProductVariants[i].productId === args.where.productId) mockProductVariants.splice(i, 1)
        return { count: before - mockProductVariants.length }
      }
      // Cleans up mockInventoryItems after a product delete so a since-derived (rather than
      // embedded) `product.inventory` doesn't leave orphaned rows visible on an admin-wide
      // inventory listing that queries inventoryItem directly by a now-deleted productId.
      if (model === 'inventoryItem' && args?.where?.productId) {
        const before = mockInventoryItems.length
        for (let i = mockInventoryItems.length - 1; i >= 0; i--) if (mockInventoryItems[i].productId === args.where.productId) mockInventoryItems.splice(i, 1)
        return { count: before - mockInventoryItems.length }
      }
      // deleteCustomerCascade (lib/customers.ts) leans on each of these being real -- MongoDB has
      // no native FK support, so scripts/prepare-mongodb-schema.mjs forces every @relation's
      // onDelete to NoAction at runtime regardless of what prisma/schema.prisma declares, meaning
      // deleteCustomerCascade is the only thing actually enforcing cascade-delete semantics.
      // Without these branches, deleting a customer silently left their address book, reviews,
      // wishlist, notifications, coin ledger, and tag/segment memberships all orphaned in place.
      if (model === 'address' && args?.where?.userId) {
        const before = mockAddresses.length
        for (let i = mockAddresses.length - 1; i >= 0; i--) if (mockAddresses[i].userId === args.where.userId) mockAddresses.splice(i, 1)
        return { count: before - mockAddresses.length }
      }
      // Product delete's cascade cleanup (app/api/admin/products/[id]/route.ts) also calls both
      // of these by productId, not userId -- without that branch, deleting a product left its
      // reviews and wishlist entries stranded in mockReviews/mockWishlistItems pointing at a
      // productId that no longer resolves to anything.
      if (model === 'review' && (args?.where?.userId || args?.where?.productId)) {
        const before = mockReviews.length
        for (let i = mockReviews.length - 1; i >= 0; i--) {
          const row = mockReviews[i]
          if ((args.where.userId && row.userId === args.where.userId) || (args.where.productId && row.productId === args.where.productId)) mockReviews.splice(i, 1)
        }
        return { count: before - mockReviews.length }
      }
      if (model === 'wishlistItem' && (args?.where?.userId || args?.where?.productId)) {
        const before = mockWishlistItems.length
        for (let i = mockWishlistItems.length - 1; i >= 0; i--) {
          const row = mockWishlistItems[i]
          if ((args.where.userId && row.userId === args.where.userId) || (args.where.productId && row.productId === args.where.productId)) mockWishlistItems.splice(i, 1)
        }
        return { count: before - mockWishlistItems.length }
      }
      if (model === 'notification' && args?.where?.userId) {
        const before = mockNotifications.length
        for (let i = mockNotifications.length - 1; i >= 0; i--) if (mockNotifications[i].userId === args.where.userId) mockNotifications.splice(i, 1)
        return { count: before - mockNotifications.length }
      }
      if (model === 'coinTransaction' && args?.where?.userId) {
        const before = mockCoinTransactions.length
        for (let i = mockCoinTransactions.length - 1; i >= 0; i--) if (mockCoinTransactions[i].userId === args.where.userId) mockCoinTransactions.splice(i, 1)
        return { count: before - mockCoinTransactions.length }
      }
      if (model === 'customerTagMember' && args?.where?.customerId) {
        const before = mockCustomerTagMembers.length
        for (let i = mockCustomerTagMembers.length - 1; i >= 0; i--) if (mockCustomerTagMembers[i].customerId === args.where.customerId) mockCustomerTagMembers.splice(i, 1)
        return { count: before - mockCustomerTagMembers.length }
      }
      if (model === 'customerSegmentMember' && args?.where?.customerId) {
        const before = mockCustomerSegmentMembers.length
        for (let i = mockCustomerSegmentMembers.length - 1; i >= 0; i--) if (mockCustomerSegmentMembers[i].customerId === args.where.customerId) mockCustomerSegmentMembers.splice(i, 1)
        return { count: before - mockCustomerSegmentMembers.length }
      }
      return { count: 0 }
    },
  }
  return {
    ...handler,
    // The manual inventory-adjustment route calls this inside a $transaction right after
    // writing the stock change and movement log -- nothing in this mock ever defined it, so
    // the call threw `TypeError: ... is not a function` after the mutation had already taken
    // effect, meaning the route reported a 500 while the adjustment (and a retry) silently
    // double-applied. Real Prisma's own semantics: same as findUnique, but throw instead of
    // returning null.
    findUniqueOrThrow: async (args?: any) => {
      const found = await handler.findUnique(args)
      if (!found) throw new Error(`No ${model} found for the given where clause.`)
      return found
    },
  }
}

// ---- Database connection ------------------------------------------------------------------
// Production runs on Cloudflare Workers against Neon (PostgreSQL), through Prisma's driver
// adapters (engineType = "client": no Rust engine, a WebAssembly query compiler). Two runtime
// limits shape this:
// - Memory. Every Prisma client carries its own query compiler (about 1 MB), and WebAssembly memory
//   never shrinks. A client per request left isolates near the 128 MB limit after a burst of
//   traffic and they failed with error 1102, so a Worker isolate has exactly one client.
// - I/O isolation. A Worker may not use a connection opened while handling another request, and a
//   request must never wait on another's I/O (the runtime cancels it as hung). So the shared
//   client's adapter (requestScopedAdapter) sends every query through the current request's own
//   connections, opened on first use and closed when the request ends (worker.ts):
//   - Neon: plain queries over Neon's HTTP endpoint (one HTTPS request per query); transactions
//     (Prisma also wraps nested writes in one) on a WebSocket pool.
//   - Any other PostgreSQL URL (local development, CI): a node-postgres pool for both.
//   Prisma also batches findUnique calls made within the same timer tick into one query, which
//   would run one request's lookup inside another request's I/O; unique lookups are therefore
//   sent as findFirst (see modelDelegate).
// NEON_DATABASE_URL is read first so the Worker's old DATABASE_URL (the retired Prisma
// Accelerate prisma:// address) can't be picked up by mistake.
const databaseUrl = [process.env.NEON_DATABASE_URL, process.env.DATABASE_URL].find(url => !!url && /^postgres(ql)?:\/\//.test(url)) || ''
const isNeon = (() => { try { return new URL(databaseUrl).hostname.endsWith('.neon.tech') } catch { return false } })()
const onWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'

// worker.ts (the Worker entry) runs these once a request has completely finished: response body
// sent and every waitUntil() task (after(), background emails and webhooks) settled.
const REQUEST_END_HOOKS = Symbol.for('yallahaul.requestEndHooks')
function onRequestEnd(ctx: object, hook: () => unknown) {
  const hooks: WeakMap<object, Array<() => unknown>> = ((globalThis as any)[REQUEST_END_HOOKS] ??= new WeakMap())
  const list = hooks.get(ctx)
  if (list) list.push(hook)
  else hooks.set(ctx, [hook])
}

// Kept on globalThis like `db` below: Next bundles routes separately, and every bundle's copy of
// this module must see the same client and counts.
const shared: { client: PrismaClient | null; poolsOpened: number; poolsClosed: number } = ((globalThis as any).__yallahaulDb ??= { client: null, poolsOpened: 0, poolsClosed: 0 })

type Connections = { http?: Promise<SqlDriverAdapter>; pool?: Promise<SqlDriverAdapter> }
const processConnections: Connections = {}
const requestConnections = new WeakMap<object, Connections>()
let warnedNoContext = false
// On Workers: the current request's connections, opened on first use and closed when it ends.
// Elsewhere (Node: local development, scripts): one set per process.
function currentConnections(): Connections {
  if (!onWorkers) return processConnections
  let ctx: object | null = null
  try { ctx = getCloudflareContext().ctx as object } catch { ctx = null }
  if (!ctx) {
    // Not expected: every request runs inside OpenNext's request context.
    if (!warnedNoContext) { warnedNoContext = true; console.warn('[db] database used outside a request context; sharing one set of connections') }
    return processConnections
  }
  let connections = requestConnections.get(ctx)
  if (!connections) {
    const opened: Connections = (connections = {})
    requestConnections.set(ctx, opened)
    onRequestEnd(ctx, async () => {
      requestConnections.delete(ctx)
      if (opened.pool) {
        shared.poolsClosed++
        await opened.pool.then(pool => pool.dispose()).catch(() => undefined)
      }
    })
  }
  return connections
}
function poolConnection(): Promise<SqlDriverAdapter> {
  const connections = currentConnections()
  if (!connections.pool) {
    shared.poolsOpened++
    // A request rarely needs more than a few connections at once; node-postgres' default of 10 per
    // request ran a 100-connection database out under bursts of concurrent requests.
    connections.pool = (isNeon ? new PrismaNeon({ connectionString: databaseUrl, max: 3 }) : new PrismaPg({ connectionString: databaseUrl, max: 3 })).connect()
  }
  return connections.pool
}
function queryConnection(): Promise<SqlDriverAdapter> {
  if (!isNeon) return poolConnection()
  const connections = currentConnections()
  return (connections.http ??= new PrismaNeonHTTP(databaseUrl, {}).connect())
}

// ---- Time limits ------------------------------------------------------------------------------
// A database call that never answers (a stalled connection to Neon) used to hold the request until the
// visitor gave up, and the production watch reported it as hung (20 seconds). Single queries now have a
// time limit. A plain read (a SELECT that locks nothing) that runs out is tried once more on a fresh
// connection, so a short stall heals itself well inside the 20 seconds; anything that may write (INSERT,
// UPDATE, DELETE, also when Prisma reads the row back with RETURNING) is never repeated, since the first
// attempt may already have landed, and fails with a clear error instead. Transactions keep Prisma's own
// limits (maxWait, timeout).
export const READ_TIMEOUT_MS = 8_000
export const WRITE_TIMEOUT_MS = 15_000
export function withTimeLimit<T>(work: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DatabaseTimeoutError(ms)), ms) })
  return Promise.race([Promise.resolve().then(work), limit]).finally(() => clearTimeout(timer))
}
export const isPlainRead = (sql: string) => /^\s*select\b/i.test(sql) && !/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(sql)
// The next query opens a new connection instead of the one that stalled.
function dropQueryConnection() {
  const connections = currentConnections()
  if (isNeon) connections.http = undefined
}
// The current request's database stats (lib/db-request-stats.ts); a throwaway set outside a Worker request.
function requestStats(): DbRequestStats {
  if (!onWorkers) return processStats
  try { return dbStatsFor(getCloudflareContext().ctx as object) } catch { return processStats }
}
const processStats: DbRequestStats = { queries: 0, ms: 0, retries: 0, timeouts: 0, inFlight: 0 }
export async function timedQuery<T>(sql: string, run: () => Promise<T>, onRetry: () => void = dropQueryConnection, stats: DbRequestStats = requestStats()): Promise<T> {
  const read = isPlainRead(sql)
  stats.queries++
  queryStarted(stats)
  try {
    return await withTimeLimit(run, read ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)
  } catch (error) {
    if (!(error instanceof DatabaseTimeoutError)) throw error
    if (!read) { stats.timeouts++; throw error }
    console.warn('[db] a read got no answer in time; trying once more on a new connection')
    stats.retries++
    onRetry()
    try {
      return await withTimeLimit(run, READ_TIMEOUT_MS)
    } catch (again) {
      if (again instanceof DatabaseTimeoutError) stats.timeouts++
      throw again
    }
  } finally {
    queryEnded(stats)
  }
}

// Postgres text cannot hold the NUL character (U+0000): a query with one in any value fails with
// "invalid byte sequence for encoding UTF8: 0x00" (22021), and so does the request. People never type
// it; it comes from broken or hostile requests (an input fuzz had it crash the newsletter, password
// reset and delivery tracking, docs/input-hardening-2026-11.md). So it is dropped from every text
// value on its way to the database, in single queries and inside transactions alike.
const hasNul = (value: unknown): boolean => typeof value === 'string' ? value.includes('\u0000') : Array.isArray(value) && value.some(hasNul)
const dropNul = (value: unknown): unknown => typeof value === 'string' ? value.replace(/\u0000/g, '') : Array.isArray(value) ? value.map(dropNul) : value
export function withoutNul<Q extends SqlQuery>(query: Q): Q {
  return query.args.some(hasNul) ? { ...query, args: query.args.map(dropNul) } : query
}
// A transaction whose queries go through withoutNul; everything else is the transaction's own.
export function nulFreeTransaction(tx: Transaction): Transaction {
  return new Proxy(tx, {
    get(target, prop) {
      if (prop === 'queryRaw') return (query: SqlQuery) => target.queryRaw(withoutNul(query))
      if (prop === 'executeRaw') return (query: SqlQuery) => target.executeRaw(withoutNul(query))
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

// The adapter the shared client is built with: each call goes to the calling request's own
// connection (Prisma runs a query's I/O in the caller's async context).
const requestScopedAdapter: SqlDriverAdapter = {
  provider: 'postgres',
  adapterName: isNeon ? '@prisma/adapter-neon' : '@prisma/adapter-pg',
  queryRaw: async query => { const q = withoutNul(query); return timedQuery(q.sql, async () => (await queryConnection()).queryRaw(q)) },
  executeRaw: async query => { const q = withoutNul(query); return timedQuery(q.sql, async () => (await queryConnection()).executeRaw(q)) },
  executeScript: async script => (await poolConnection()).executeScript(script),
  startTransaction: async isolationLevel => nulFreeTransaction(await (await poolConnection()).startTransaction(isolationLevel)),
  // What the underlying query adapter reports: Neon's HTTP adapter reports nothing, node-postgres
  // supports relation joins.
  ...(isNeon ? {} : { getConnectionInfo: () => ({ supportsRelationJoins: true }) }),
  dispose: async () => {},
}
const requestScopedAdapterFactory: SqlDriverAdapterFactory = {
  provider: 'postgres',
  adapterName: requestScopedAdapter.adapterName,
  connect: async () => requestScopedAdapter,
}

// Prisma also reads DATABASE_URL (the schema's datasource) when a client is created, and refuses
// to start when that is a prisma:// (Accelerate) address next to a driver adapter. The live
// Worker still carries the retired Accelerate address under that name (kept so a rollback to the
// MongoDB version keeps working), so it is pointed at the database actually used first.
// Rehearsal diagnostics (only on a preview uploaded with REHEARSAL_ERROR_DETAILS=1): keep a handle
// on the query compiler's WebAssembly memory so its size can be reported.
function watchWasmMemory() {
  const g = globalThis as any
  if (process.env.REHEARSAL_ERROR_DETAILS !== '1' || g.__yallahaulWasmMemories) return
  g.__yallahaulWasmMemories = []
  const Instance = WebAssembly.Instance
  const Watched: any = function (module: WebAssembly.Module, imports?: WebAssembly.Imports) {
    const instance = new Instance(module, imports)
    if (instance.exports.memory instanceof WebAssembly.Memory) g.__yallahaulWasmMemories.push(instance.exports.memory)
    return instance
  }
  Watched.prototype = Instance.prototype
  ;(WebAssembly as any).Instance = Watched
}

function getClient(): PrismaClient {
  watchWasmMemory()
  if (!shared.client) {
    if (process.env.DATABASE_URL !== databaseUrl) process.env.DATABASE_URL = databaseUrl
    shared.client = new PrismaClient({ adapter: requestScopedAdapterFactory })
  }
  return shared.client
}

// For the internal runtime-stats endpoint: per-request connection pools opened and closed.
export function databaseClientStats() {
  const requests = (globalThis as any)[Symbol.for('yallahaul.requestCounts')] as { started: number; finished: number } | undefined
  const wasm = (globalThis as any).__yallahaulWasmMemories as WebAssembly.Memory[] | undefined
  return {
    clients: shared.client ? 1 : 0, poolsOpened: shared.poolsOpened, poolsClosed: shared.poolsClosed, open: shared.poolsOpened - shared.poolsClosed,
    ...(requests ? { requestsStarted: requests.started, requestsUnfinished: requests.started - requests.finished } : {}),
    ...(wasm ? { wasmMemoryMB: Math.round(wasm.reduce((n, m) => n + m.buffer.byteLength, 0) / 104857.6) / 10 } : {}),
  }
}

// A findUnique `where` as the same filter for findFirst, or null when it can't be one: a key left
// undefined or null (findUnique rejects that, findFirst would match any row) or nothing to filter
// on. Compound keys ({ userId_productId: { userId, productId } }) become their fields.
export function uniqueWhereAsFilter(where: unknown): Record<string, unknown> | null {
  if (!isPlainObject(where)) return null
  const filter: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined || value === null) return null
    const parts = key.split('_')
    if (parts.length > 1 && isPlainObject(value) && Object.keys(value).length === parts.length && parts.every(part => part in value)) {
      for (const part of parts) {
        const fieldValue = (value as Record<string, unknown>)[part]
        if (fieldValue === undefined || fieldValue === null) return null
        filter[part] = fieldValue
      }
    } else {
      filter[key] = value
    }
  }
  return Object.keys(filter).length ? filter : null
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// A model on the shared client, with unique lookups sent as findFirst (never batched, see above).
const UNIQUE_AS_FIRST: Record<string, string> = { findUnique: 'findFirst', findUniqueOrThrow: 'findFirstOrThrow' }
const modelDelegates = new Map<string, any>()
function modelDelegate(model: string) {
  let proxied = modelDelegates.get(model)
  if (!proxied) {
    proxied = new Proxy({}, {
      get(_target, operation: string | symbol) {
        if (typeof operation !== 'string') return undefined
        const delegate = (getClient() as any)[model]
        const asFirst = UNIQUE_AS_FIRST[operation]
        if (asFirst && delegate) {
          return (args: any) => {
            const filter = uniqueWhereAsFilter(args?.where)
            return filter ? delegate[asFirst]({ ...args, where: filter }) : delegate[operation](args)
          }
        }
        const value = delegate?.[operation]
        return typeof value === 'function' ? value.bind(delegate) : value
      },
    })
    modelDelegates.set(model, proxied)
  }
  return proxied
}

const isProduction = process.env.NODE_ENV === 'production'
// A production deployment without a database fails loudly instead of silently serving the
// in-memory mock store (and its well-known mock admin login).
if (!databaseUrl && isProduction) {
  throw new Error('Failed to initialize the database client. NEON_DATABASE_URL (or DATABASE_URL) must be a PostgreSQL connection string in production.')
}
if (!databaseUrl) console.warn('[AI Studio] No PostgreSQL DATABASE_URL -- using the in-memory mock store for local development')

// ---- All-or-nothing writes ($transaction) ----------------------------------------------------
// `db.$transaction(async tx => ...)` runs as one real database transaction: if anything inside throws, every write it
// made is undone. It is ALWAYS all or nothing (docs/remediation-2026-12.md). It used to fall back to running the same
// steps one at a time, outside any transaction, when a transaction could not start or timed out, and to stop using
// transactions altogether for 10 minutes after one failed start: orders, stock and money could then be half written.
// Now:
//   - a transaction that could not start, or lost a write conflict, was rolled back: it is tried again, at most
//     TX_ATTEMPTS times in all, a moment apart;
//   - one that timed out part-way was rolled back too, but is not run again (it would likely time out again);
//   - one whose commit answer was lost may have been saved: it is never run again (the error reaches the caller);
//   - when it still cannot run, TransactionUnavailableError ("please try again", HTTP 503) is thrown. Nothing was kept.
// After a transaction failed to start on every attempt, others fail at once for TX_FAIL_FAST_MS instead of each waiting
// through its own attempts while the database is unreachable.
const TX_OPTIONS = { maxWait: 5_000, timeout: 15_000 }
const TX_ATTEMPTS = 3
const TX_RETRY_DELAY_MS = [0, 60, 250]
const TX_FAIL_FAST_MS = 5_000
let customTimeoutRejected = false
let transactionsUnavailableUntil = 0

const errorCode = (error: unknown) => (error && typeof error === 'object' && 'code' in error ? String((error as any).code) : '')
// Failures of the transaction machinery itself (timed out, closed, couldn't start, the proxy
// refused it), as opposed to errors thrown by the work inside it (bad input, out of stock, a
// unique-constraint clash), which must reach the caller unchanged.
function isTransactionInfrastructureError(error: unknown) {
  const code = errorCode(error)
  if (code === 'P2028' || code === 'P2031' || /^P[56]\d{3}$/.test(code)) return true
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : ''
  return name.startsWith('PrismaClient') && !code && /transaction/i.test(message)
}

// Thrown when a transaction that must not run one step at a time (requireTransaction) cannot run.
// Nothing it did was kept, so the caller can ask the shopper to try again.
export class TransactionUnavailableError extends Error {
  constructor() {
    super('The store could not complete this safely. Please try again in a moment.')
    this.name = 'TransactionUnavailableError'
  }
}

// ---- One request's transactions at a time, per Worker isolate ----
// Inside a transaction Prisma queues every query by transaction id, and all queues share ONE process.nextTick
// dispatcher (its DataLoader: `batchBy: transaction-<id>`). When two requests' transactions queue queries in the
// same tick, the dispatcher runs both in whichever request scheduled the tick, so one request's query runs on its
// own connection but from the other request's context. Workers never deliver I/O across requests: that request
// hangs (cancelled as hung in production) and its transaction stays open. Two shoppers checking out at the same
// moment on one isolate triggered it (docs/checkout-stall-2026-12.md).
// So on Workers only one request's transactions run at a time in an isolate. A request may run several (nested or
// side by side): they all stay in its own context. Others wait by checking on a timer, never on a promise another
// request settles (that would hang the same way). A holder that dies mid-transaction frees the lock after
// TX_LOCK_STALE_MS (longer than any transaction may run).
const TX_LOCK_STALE_MS = 20_000
const TX_LOCK_POLL_MS = 5
type TxLock = { owner: object; holders: number; since: number }
const txLockState: { lock: TxLock | null } = ((globalThis as any).__yallahaulTxLock ??= { lock: null })
function requestOwner(): object | null {
  try { return (getCloudflareContext().ctx as object) || null } catch { return null }
}
export async function withRequestTransactionLock<T>(work: () => Promise<T>, owner: object | null = onWorkers ? requestOwner() : null): Promise<T> {
  if (!owner) return work()
  for (;;) {
    const held = txLockState.lock
    if (!held || held.owner === owner || Date.now() - held.since > TX_LOCK_STALE_MS) break
    await new Promise(resolve => setTimeout(resolve, TX_LOCK_POLL_MS))
  }
  // No await between the check above and taking the lock: nothing else runs in between.
  if (!txLockState.lock || txLockState.lock.owner !== owner) txLockState.lock = { owner, holders: 0, since: Date.now() }
  const mine = txLockState.lock
  mine.holders++
  mine.since = Date.now()
  try {
    return await work()
  } finally {
    mine.holders--
    if (mine.holders <= 0 && txLockState.lock === mine) txLockState.lock = null
  }
}

export async function runInteractiveTransaction(client: any, fn: (tx: any) => Promise<any>, options?: any): Promise<any> {
  // requireTransaction is still accepted (many callers pass it); every transaction now behaves that way.
  const { requireTransaction: _required, ...prismaOptions } = options || {}
  if (Date.now() < transactionsUnavailableUntil) throw new TransactionUnavailableError()
  let lastError: unknown = null
  let startFailures = 0
  for (let attempt = 0; attempt < TX_ATTEMPTS; attempt++) {
    const delay = TX_RETRY_DELAY_MS[attempt] ?? 250
    if (delay) await new Promise(resolve => setTimeout(resolve, delay + Math.floor(Math.random() * delay)))
    let started = false
    let finished = false
    try {
      return await withRequestTransactionLock(() => client.$transaction(async (tx: any) => {
        started = true
        const result = await fn(tx)
        finished = true
        return result
      }, { ...(customTimeoutRejected ? {} : TX_OPTIONS), ...prismaOptions }))
    } catch (error) {
      lastError = error
      // Two transactions touched the same record: the loser was rolled back, so it may run again.
      if (errorCode(error) === 'P2034') continue
      if (!isTransactionInfrastructureError(error)) throw error
      // The work completed but the commit's answer was lost: it may have been saved, so it must not run again.
      // (An expired transaction, P2028, was never committed.)
      if (finished && errorCode(error) !== 'P2028') throw error
      if (!started) startFailures++
      if (!started && !customTimeoutRejected && !options?.timeout) {
        // The database refused to start it, possibly over the 15 s limit: use the default limit from now on.
        customTimeoutRejected = true
        console.warn('[db] transaction refused with a 15 s limit; using the default limit', errorCode(error))
        continue
      }
      if (!started) continue
      // Timed out part-way: rolled back, and not run again.
      break
    }
  }
  if (startFailures >= TX_ATTEMPTS) transactionsUnavailableUntil = Date.now() + TX_FAIL_FAST_MS
  console.error('[db] a transaction could not run; nothing it did was saved', errorCode(lastError) || (lastError as Error)?.message)
  throw new TransactionUnavailableError()
}

// For tests: forget a remembered refusal or cool-down.
export function resetTransactionState() { customTimeoutRejected = false; transactionsUnavailableUntil = 0 }

// The exported `db`: real queries (reads and writes routed as described above) when a database is
// configured, or the in-memory mock store in local development without one. The mock (and its
// seeded mock admin account) is never reachable in production -- a missing database URL there
// fails the deployment loudly instead of silently serving fake data behind a known login.
function createResilientPrismaClient(): any {
  return new Proxy({}, {
    get(_target, prop: string | symbol) {
      if (typeof prop !== 'string') return undefined
      if (prop === '$connect' || prop === '$disconnect') return async () => {}

      if (!databaseUrl) {
        // Local development without a database: the in-memory mock store.
        if (prop === '$transaction') {
          return async (arg: any) => {
            if (typeof arg === 'function') return arg(createResilientPrismaClient())
            if (Array.isArray(arg)) return Promise.all(arg)
            return []
          }
        }
        // Every model gets a generic in-memory mock. This used to be an explicit allowlist
        // that had to be updated by hand every time a route queried a new Prisma model, and
        // every miss was the same "Cannot read properties of undefined" crash. getMockHandler's
        // generic fallbacks (empty list / null / create-or-update echo) are always safe for a
        // model with no special-cased mock data.
        return getMockHandler(prop)
      }

      if (prop === '$transaction') {
        return (arg: any, options?: any) => typeof arg === 'function'
          ? runInteractiveTransaction(getClient(), arg, options)
          : withRequestTransactionLock(() => (getClient() as any).$transaction(arg, options))
      }
      if (prop.startsWith('$')) {
        const client: any = getClient()
        const value = client[prop]
        return typeof value === 'function' ? value.bind(client) : value
      }
      return modelDelegate(prop)
    },
  })
}

const db: PrismaClient = (globalForPrisma.prisma ?? createResilientPrismaClient()) as PrismaClient
globalForPrisma.prisma = db

// Whether queries reach a real PostgreSQL database (not the in-memory development mock): raw SQL only works there.
export const hasRealDatabase = () => !!databaseUrl
export const prisma = db
export { db }
export default db

import { db } from '@/lib/prisma'
import { getThemeState } from '@/lib/theme'
import { hasPushSubscription } from '@/lib/push'
import { HEAVY_PHOTO_KB, LAUNCH_MANUAL_KEY, MANUAL_IDS, type LaunchFacts } from '@/lib/launch-checklist'
import { loadDatabaseHoursAdvice } from '@/lib/database-hours-server'

const KEYS = ['contact.phone', 'payment.cod', 'payment.card', 'payment.bank', 'payment.wallet', 'payment.areeba.merchantId', 'payment.areeba.apiPassword', 'checkout.freeShippingThreshold', 'maintenance.enabled', LAUNCH_MANUAL_KEY, 'tracking.metaPixelId', 'tracking.gaMeasurementId', 'tracking.googleAdsId', 'tracking.tiktokPixelId', 'whatsapp.cloud.enabled', 'whatsapp.cloud.phoneNumberId', 'whatsapp.cloud.accessToken']

// Active products' photos that are heavier than HEAVY_PHOTO_KB, from the sizes Files recorded
// at upload. Photos linked from elsewhere have no recorded size and are not counted.
async function heavyProductPhotos(): Promise<Array<{ product: string; kb: number }>> {
  const images = await db.productImage.findMany({ where: { product: { status: 'ACTIVE' } }, select: { url: true, product: { select: { name: true } } }, take: 2000 })
  if (!images.length) return []
  const heavy = await db.mediaAsset.findMany({ where: { url: { in: [...new Set(images.map(i => i.url))] }, sizeBytes: { gt: HEAVY_PHOTO_KB * 1024 } }, select: { url: true, sizeBytes: true } })
  const size = new Map(heavy.map(h => [h.url, Math.round(Number(h.sizeBytes || 0) / 1024)]))
  const seen = new Set<string>()
  return images.filter(i => size.has(i.url) && !seen.has(i.url) && seen.add(i.url)).map(i => ({ product: i.product.name, kb: size.get(i.url)! })).sort((a, b) => b.kb - a.kb)
}

export function parseManual(raw: string | null | undefined): Record<string, string> {
  try {
    const value = JSON.parse(raw || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([id, at]) => MANUAL_IDS.includes(id) && typeof at === 'string').map(([id, at]) => [id, String(at)]))
  } catch { return {} }
}

// Everything the checklist looks at, read from the store as it is right now (Admin > Launch
// checklist). Nothing here writes, and nothing leaves the database or the environment.
export async function launchFacts(user: { id: string; totpEnabledAt: Date | null }): Promise<LaunchFacts> {
  const [settings, themeState, shippingZones, activeProducts, productsWithoutPhoto, productsWithoutPrice, orderCount, phoneAlertsOn, hoursAdvice, heavyPhotos, paidCardOrders] = await Promise.all([
    db.setting.findMany({ where: { key: { in: KEYS } }, select: { key: true, value: true } }),
    getThemeState(),
    db.shippingZone.count({ where: { isActive: true, rates: { some: { isActive: true } } } }),
    db.product.count({ where: { status: 'ACTIVE' } }),
    db.product.count({ where: { status: 'ACTIVE', images: { none: {} } } }),
    db.product.count({ where: { status: 'ACTIVE', basePrice: { lte: 0 } } }),
    db.order.count(),
    hasPushSubscription(user.id).catch(() => false),
    loadDatabaseHoursAdvice(4000),
    heavyProductPhotos().catch(() => undefined),
    db.order.count({ where: { paymentMethod: 'CARD', paymentStatus: { in: ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] } } }).catch(() => 0),
  ])
  const map = new Map(settings.map(s => [s.key, s.value]))
  const theme: any = themeState.theme || {}
  const announcement = (Array.isArray(theme.siteHeader) ? theme.siteHeader : []).find((section: any) => section?.type === 'announcement')
  const announcementText = String(announcement?.blocks?.[0]?.settings?.text || announcement?.settings?.text || theme.announcement?.text || '')
  const threshold = Number(map.get('checkout.freeShippingThreshold'))
  return {
    storeName: String(theme.brandName || ''),
    logoUrl: String(theme.logoUrl || ''),
    contactPhone: String(map.get('contact.phone') || ''),
    whatsappNumber: String(theme.whatsapp?.number || ''),
    codOn: map.get('payment.cod') !== 'false',
    cardOn: map.get('payment.card') === 'true',
    bankOn: map.get('payment.bank') === 'true',
    walletOn: map.get('payment.wallet') === 'true',
    // Only whether each is there: the API password stays sealed, and the secret is never read out.
    card: { merchant: !!(map.get('payment.areeba.merchantId') || '').trim() && !!(map.get('payment.areeba.apiPassword') || '').trim(), webhookSecret: !!(process.env.AREEBA_WEBHOOK_SECRET || '').trim(), paidOrders: paidCardOrders },
    freeShippingThreshold: Number.isFinite(threshold) && threshold > 0 ? threshold : null,
    announcementText,
    shippingZones,
    activeProducts,
    productsWithoutPhoto,
    productsWithoutPrice,
    twoStepOn: Boolean(user.totpEnabledAt),
    phoneAlertsOn,
    emailConfigured: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
    maintenanceOn: map.get('maintenance.enabled') === 'true',
    orderCount,
    arabicOn: theme.languages?.arabic === true,
    socialLinks: ['instagram', 'facebook', 'tiktok', 'twitter', 'youtube'].filter(k => String(theme.social?.[k] || '').trim()).length,
    adTracking: ['tracking.metaPixelId', 'tracking.gaMeasurementId', 'tracking.tiktokPixelId', 'tracking.googleAdsId'].some(k => String(map.get(k) || '').trim()),
    footerText: String(theme.footer?.text || ''),
    // On, with the number's ID and a key saved (only whether they are there; the key is never opened here).
    whatsappOn: map.get('whatsapp.cloud.enabled') === 'true' && /\d/.test(map.get('whatsapp.cloud.phoneNumberId') || '') && !!(map.get('whatsapp.cloud.accessToken') || '').trim(),
    manual: parseManual(map.get(LAUNCH_MANUAL_KEY)),
    databaseHours: hoursAdvice?.short,
    heavyPhotos,
  }
}

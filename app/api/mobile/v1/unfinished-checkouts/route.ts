import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { money } from '@/lib/config'
import { getStoreIdentity } from '@/lib/store-identity'
import { placeLine } from '@/lib/checkout-place'
import { pinMapUrl } from '@/lib/location-pin'
import { cartLines, displayPhone, unfinishedCheckoutMessage, whatsappChatLink } from '@/lib/checkout-followup'

const noStore = { 'Cache-Control': 'private, no-store' }
const DAYS = 14

// Admin > Orders > Unfinished checkouts for the Android app: the same list as the web page (app/admin/orders/unfinished),
// with the WhatsApp reminder already written by the same helper, so the message is identical. Read only; the app marks
// "WhatsApp opened" / "dismissed" through PATCH /api/admin/abandoned-checkouts and sends the email through
// /api/admin/abandoned-checkouts/send-email.
export async function GET() {
  try {
    await requirePermission('abandonedCheckouts.view')
    const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000)
    const [rows, recovered, store] = await Promise.all([
      db.abandonedCheckout.findMany({
        where: { status: 'OPEN', lastActivity: { gte: since }, OR: [{ phone: { not: null } }, { email: { not: null } }] },
        select: { id: true, name: true, phone: true, email: true, cartJson: true, subtotal: true, currency: true, recoveryUrl: true, lastActivity: true, whatsappAt: true, reminderState: true, reminderAt: true, city: true, area: true, pinLat: true, pinLng: true },
        orderBy: { lastActivity: 'desc' },
        take: 200,
      }),
      db.abandonedCheckout.count({ where: { status: 'RECOVERED', recoveredAt: { gte: since } } }),
      getStoreIdentity(),
    ])
    return json({
      days: DAYS,
      recovered,
      rows: rows.map(r => ({
        id: r.id, name: r.name, phone: r.phone ? displayPhone(r.phone) : null, email: r.email,
        lines: cartLines(r.cartJson), subtotal: r.subtotal, currency: r.currency,
        place: placeLine(r) || null,
        mapUrl: r.pinLat != null && r.pinLng != null ? pinMapUrl({ lat: r.pinLat, lng: r.pinLng }) : null,
        lastActivity: r.lastActivity.toISOString(), whatsappAt: r.whatsappAt?.toISOString() ?? null,
        emailSent: r.reminderState === 'sent', emailSentAt: r.reminderAt?.toISOString() ?? null,
        whatsappUrl: whatsappChatLink(r.phone, unfinishedCheckoutMessage({ storeName: store.name, name: r.name, cartJson: r.cartJson, subtotal: r.subtotal, currency: r.currency, recoveryUrl: r.recoveryUrl }, money)) || null,
      })),
    }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load unfinished checkouts', 400, noStore) }
}

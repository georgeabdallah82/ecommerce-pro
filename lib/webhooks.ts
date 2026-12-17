import { createHmac, randomUUID } from 'node:crypto'
import { db } from '@/lib/prisma'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'
import { queueRetry, type DeliveryResult } from '@/lib/outbox'
import { OutboundBlockedError, assertPublicDestination, checkOutboundUrl } from '@/lib/outbound-url'

const MAX_DELIVERY_ATTEMPTS = 3
const RETRY_DELAY_MS = 200

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Retries a handful of times with a short backoff before giving up -- covers the
// brief-outage case (a receiver mid-deploy, a transient DNS/network blip); a longer
// one is left to the hourly retries (lib/outbox.ts). lastPayload is only ever populated after every attempt
// has failed, and only ever cleared on a subsequent success, so it always reflects
// "the exact body that still needs to be redelivered" (or nothing, if none does).
async function deliver(endpoint: { id: string; endpointUrl: string; secret: string }, body: string, options: { attempts?: number; queue?: boolean } = {}): Promise<DeliveryResult> {
  // X-Webhook-Signature: the body's HMAC-SHA256, as before. X-Webhook-Signature-V2 signs "<timestamp>.<body>" with the
  // X-Webhook-Timestamp (Unix seconds) sent beside it, so a receiver can refuse a delivery replayed later.
  const signature = createHmac('sha256', endpoint.secret).update(body).digest('hex')
  let lastStatus: number | null = null
  let lastError: string | null = null

  const tries = options.attempts ?? MAX_DELIVERY_ATTEMPTS
  for (let attempt = 1; attempt <= tries; attempt++) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signatureV2 = createHmac('sha256', endpoint.secret).update(`${timestamp}.${body}`).digest('hex')
    try {
      // Checked again before every delivery: the address must still be public, by name and by what it resolves to now
      // (a name re-pointed at a private address after it was saved is refused), and redirects are never followed
      // (lib/outbound-url.ts, docs/remediation-2026-12.md).
      const check = checkOutboundUrl(endpoint.endpointUrl)
      if (!check.ok) throw new OutboundBlockedError(check.reason)
      await assertPublicDestination(check.url)
      const response = await fetch(check.url.toString(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': timestamp, 'x-webhook-signature-v2': signatureV2 },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      })
      if (response.status >= 300 && response.status < 400) throw new OutboundBlockedError(`The endpoint answered with a redirect (HTTP ${response.status}); redirects are not followed.`)
      if (response.ok) {
        await db.webhookEndpoint.update({
          where: { id: endpoint.id },
          data: { lastStatus: response.status, lastSentAt: new Date(), lastError: null, lastPayload: null },
        }).catch(() => undefined)
        return { ok: true }
      }
      lastStatus = response.status
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastStatus = null
      lastError = (error instanceof Error ? error.message : 'Delivery failed').slice(0, 500)
    }
    if (attempt < tries) await delay(RETRY_DELAY_MS * attempt)
  }

  await db.webhookEndpoint.update({
    where: { id: endpoint.id },
    data: { lastStatus, lastSentAt: new Date(), lastError, lastPayload: body },
  }).catch(() => undefined)
  // Still failing after the quick retries: the hourly job tries again for about a day (lib/outbox.ts).
  if (options.queue !== false) await queueRetry('webhook', { endpointId: endpoint.id, body }, lastError || 'Delivery failed')
  return { ok: false, error: lastError }
}

// Manually re-sends the body captured from an endpoint's last failed delivery
// (admin-triggered, from the Webhooks panel). Throws when there's nothing to
// retry -- the endpoint doesn't exist, or its last delivery already succeeded.
export async function redeliverWebhook(endpointId: string) {
  const endpoint = await db.webhookEndpoint.findUnique({ where: { id: endpointId } })
  if (!endpoint) throw userError('Webhook endpoint not found', 404)
  if (!endpoint.lastPayload) throw userError('This endpoint has no failed delivery to retry')
  await deliver(endpoint, endpoint.lastPayload, { queue: false })
}

// A queued delivery's next try (lib/outbox.ts): one try, to an endpoint that is still there and on.
export async function retryQueuedWebhook(message: { endpointId?: unknown; body?: unknown }): Promise<DeliveryResult> {
  const endpoint = typeof message?.endpointId === 'string' ? await db.webhookEndpoint.findUnique({ where: { id: message.endpointId } }) : null
  if (!endpoint || endpoint.status !== 'ACTIVE' || typeof message.body !== 'string') return { ok: false, error: 'The endpoint was removed or turned off', permanent: true }
  return deliver(endpoint, message.body, { attempts: 1, queue: false })
}

/**
 * Fires a webhook event to every ACTIVE endpoint subscribed to `topic`.
 * Non-blocking by design: callers should `void` this and log failures
 * themselves rather than let a slow/unreachable third-party endpoint
 * hold up the request that triggered the event.
 */
export async function dispatchWebhookEvent(topic: string, payload: Record<string, unknown>) {
  const endpoints = await db.webhookEndpoint.findMany({ where: { topic, status: 'ACTIVE' } })
  if (!endpoints.length) return
  // Each event has an id, the same on every try, so a receiver can skip one it already has.
  const body = JSON.stringify({ id: randomUUID(), topic, payload, sentAt: new Date().toISOString() })
  await Promise.all(endpoints.map((endpoint) => deliver(endpoint, body)))
}

/**
 * Dispatches inventory.updated for each inventory item id, re-reading its
 * current state first (callers pass ids collected during a transaction,
 * not the row data itself, since the row may have changed further within
 * that same transaction after the id was noted). Fire-and-forget, like
 * dispatchWebhookEvent itself -- callers don't need to `void`/catch this.
 */
export function dispatchInventoryUpdated(inventoryIds: Iterable<string>) {
  const ids = [...inventoryIds]
  for (const id of ids) {
    runInBackground(db.inventoryItem.findUnique({ where: { id } })
      .then(item => item && dispatchWebhookEvent('inventory.updated', { id: item.id, productId: item.productId, variantId: item.variantId, quantity: item.quantity, reserved: item.reserved, locationId: item.locationId }))
      .catch(error => console.error('[webhook] inventory.updated dispatch failed', error)))
  }
  // Stock came back (purchase order received, return restocked, order cancelled): tell customers
  // who asked to be notified. Imported here so this module keeps no static dependency on email.
  if (ids.length) runInBackground(import('@/lib/back-in-stock').then(m => m.sendBackInStockForInventory(ids))
    .catch(error => console.error('[back-in-stock] alerts failed', error)))
}

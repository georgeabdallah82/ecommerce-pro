import { randomBytes } from 'node:crypto'
import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { cappedJson, LIST_CAP } from '@/lib/admin-list'
import { routeError } from '@/lib/api-error'
import { OutboundBlockedError, assertPublicDestination, checkOutboundUrl } from '@/lib/outbound-url'

const webhookStatuses = new Set(['ACTIVE', 'DISABLED'])

// A webhook only goes to a public HTTPS address: never a private, local, internal or metadata one, by name or by what
// the name resolves to (lib/outbound-url.ts, docs/remediation-2026-12.md). The reason is shown to the person.
async function endpointProblem(value: string): Promise<string | null> {
  if (value.length > 2048) return 'The address is too long.'
  const check = checkOutboundUrl(value)
  if (!check.ok) return check.reason
  try { await assertPublicDestination(check.url) } catch (e) { return e instanceof OutboundBlockedError ? e.message : 'That address could not be checked.' }
  return null
}

export async function GET() {
  try {
    await requirePermission('settings.view')
    const rows = await db.webhookEndpoint.findMany({ orderBy: { createdAt: 'desc' }, take: LIST_CAP + 1 })
    return cappedJson(rows.map(({ secret: _secret, lastPayload, ...r }) => ({ ...r, secretConfigured: true, hasFailedDelivery: !!lastPayload })), LIST_CAP)
  } catch (e) {
    return routeError(e, 'Unable to load webhooks', 400)
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('settings.manage')
    const b = await req.json()
    const topic = String(b.topic || '').trim()
    const endpointUrl = String(b.endpointUrl || '').trim()
    if (!topic || topic.length > 120) return json({ error: 'A valid topic is required' }, { status: 400 })
    const problem = await endpointProblem(endpointUrl)
    if (problem) return json({ error: problem }, { status: 400 })

    const providedSecret = typeof b.secret === 'string' ? b.secret.trim() : ''
    const secret = providedSecret || randomBytes(24).toString('hex')
    if (secret.length < 16 || secret.length > 255) return json({ error: 'Webhook secret must be between 16 and 255 characters' }, { status: 400 })

    const webhook = await db.webhookEndpoint.create({ data: { topic, endpointUrl, secret, status: 'ACTIVE' } })
    await audit(actor.id, 'webhook.created', 'WebhookEndpoint', webhook.id, { topic, endpointUrl })
    // Unlike every other response from this route, the create response includes
    // the cleartext secret once (matching /api/admin/api-credentials' pattern) --
    // it's otherwise unrecoverable, since GET and PATCH always strip it.
    return json({ webhook: { ...webhook, secretConfigured: true } }, { status: 201 })
  } catch (e) {
    return routeError(e, 'Unable to create webhook endpoint', 400)
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requirePermission('settings.manage')
    const b = await req.json()
    const id = typeof b.id === 'string' ? b.id.trim() : ''
    if (!id) return json({ error: 'Webhook id is required' }, { status: 400 })

    const data: { status?: 'ACTIVE' | 'DISABLED'; endpointUrl?: string; topic?: string } = {}
    if (b.status !== undefined) {
      const status = String(b.status).trim()
      if (!webhookStatuses.has(status)) return json({ error: 'Invalid webhook status' }, { status: 400 })
      data.status = status as 'ACTIVE' | 'DISABLED'
    }
    if (b.endpointUrl !== undefined) {
      const endpointUrl = String(b.endpointUrl).trim()
      const problem = await endpointProblem(endpointUrl)
      if (problem) return json({ error: problem }, { status: 400 })
      data.endpointUrl = endpointUrl
    }
    if (b.topic !== undefined) {
      const topic = String(b.topic).trim()
      if (!topic || topic.length > 120) return json({ error: 'A valid topic is required' }, { status: 400 })
      data.topic = topic
    }
    if (!Object.keys(data).length) return json({ error: 'No valid webhook fields supplied' }, { status: 400 })

    const webhook = await db.webhookEndpoint.update({ where: { id }, data })
    await audit(actor.id, 'webhook.updated', 'WebhookEndpoint', id, { fields: Object.keys(data) })
    return json({ webhook: { ...webhook, secret: undefined, lastPayload: undefined, secretConfigured: true } })
  } catch (e) {
    if (e instanceof Error && e.message.includes('Record to update not found')) return json({ error: 'That webhook endpoint no longer exists.' }, { status: 404 })
    return routeError(e, 'Unable to update webhook endpoint', 400)
  }
}

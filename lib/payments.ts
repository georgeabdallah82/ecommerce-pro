import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { db } from '@/lib/prisma'
import { decryptPaymentSecret } from '@/lib/payment-config'
import { userError } from '@/lib/user-error'

export type PaymentStatus = 'created' | 'pending' | 'paid' | 'failed'
export type PaymentCreateInput = { orderId: string; amount: number; currency: string; email?: string; returnUrl?: string }
export type PaymentCreateResult = { provider: string; externalId?: string; checkoutUrl?: string; clientCheckout?: { type: 'mpgs'; merchantId: string; sessionId: string; scriptUrl: string; successIndicator?: string }; status: PaymentStatus }
// 'review': the gateway holds or took money that does not match the order (authorized only, partly captured, another
// amount or currency). Never treated as paid; staff decide (lib/payment-outcome.ts flagPaymentForReview).
export type VerifiedPaymentStatus = 'pending' | 'paid' | 'failed' | 'review'
export type ExpectedPayment = { amount: number; currency: string }
export interface PaymentProvider { readonly name: string; createPayment(input: PaymentCreateInput): Promise<PaymentCreateResult>; getPaymentStatus(externalId: string, orderId: string, expected: ExpectedPayment): Promise<VerifiedPaymentStatus>; refundPayment?(externalId: string, amount: number, currency: string): Promise<'pending' | 'refunded'> }

export const manualPaymentProvider: PaymentProvider = { name: 'manual', async createPayment() { return { provider: 'manual', status: 'created' } }, async getPaymentStatus() { return 'pending' } }
function setting(map: Map<string, string>, key: string, fallback = '') { return map.get(key) || fallback }
function authDerivedToken(prefix: string, value: string) { const secret = process.env.AUTH_SECRET; if (!secret) throw new Error('AUTH_SECRET is required'); return createHash('sha256').update(`${prefix}:${secret}:${value}`).digest('hex') }
export function areebaWebhookToken() { return authDerivedToken('areeba-webhook', '') }
// The notification secret Merchant Administration shows once webhooks are enabled. The gateway sends it in the
// X-Notification-Secret header of each notification. Until AREEBA_WEBHOOK_SECRET holds it, payment sessions keep
// the token in their notification URL, as they always have. Not PAYMENT_WEBHOOK_SECRET, which guards another route.
export function areebaWebhookSecret() { return (process.env.AREEBA_WEBHOOK_SECRET || '').trim() }
// Which credential lets a notification in: the gateway's header, or the token in the URL of an order placed before
// the switch. An empty value never matches.
export function webhookCallerFor(input: { header: string | null; urlToken: string | null; secret: string; expectedUrlToken: string }) {
  const header = (input.header || '').trim()
  if (input.secret && header && safeTokenEqual(header, input.secret)) return 'header' as const
  const urlToken = (input.urlToken || '').trim()
  if (input.expectedUrlToken && urlToken && safeTokenEqual(urlToken, input.expectedUrlToken)) return 'url-token' as const
  return null
}
export function paymentReturnToken(orderNumber: string) { return authDerivedToken('areeba-return', orderNumber) }
export function draftInvoiceToken(draftOrderId: string) { return authDerivedToken('draft-invoice', draftOrderId) }
export function safeTokenEqual(a: string, b: string) { try { const left=Buffer.from(a,'utf8'); const right=Buffer.from(b,'utf8'); return left.length===right.length && timingSafeEqual(left,right) } catch { return false } }

async function getAreebaConfig() {
  const rows = await db.setting.findMany({ where: { key: { in: ['payment.areeba.merchantId','payment.areeba.merchantName','payment.areeba.apiBaseUrl','payment.areeba.apiVersion','payment.areeba.checkoutScriptUrl','payment.areeba.apiPassword'] } } })
  const map = new Map(rows.map(row => [row.key, row.value]))
  const encrypted = setting(map, 'payment.areeba.apiPassword')
  if (!encrypted) throw new Error('Areeba API password is not configured')
  const base = new URL(setting(map, 'payment.areeba.apiBaseUrl','https://epayment.areeba.com/api/rest'))
  if (base.protocol !== 'https:' || base.hostname !== 'epayment.areeba.com') throw new Error('Areeba API base URL must use the trusted Areeba host')
  const script = new URL(setting(map, 'payment.areeba.checkoutScriptUrl', 'https://epayment.areeba.com/static/checkout/checkout.min.js'))
  if (script.protocol !== 'https:' || script.hostname !== 'epayment.areeba.com') throw new Error('Areeba checkout script URL must use the trusted Areeba host')
  return { merchantId: setting(map,'payment.areeba.merchantId'), merchantName: setting(map,'payment.areeba.merchantName'), apiBaseUrl: base.toString().replace(/\/$/,''), apiVersion: setting(map,'payment.areeba.apiVersion','78'), checkoutScriptUrl: script.toString(), apiPassword: decryptPaymentSecret(encrypted) }
}

const safeError = (body: unknown) => { if (!body || typeof body !== 'object') return 'Payment gateway rejected the request'; const record=body as Record<string,any>; if(typeof record.error?.explanation==='string')return record.error.explanation; if(typeof record.error?.message==='string')return record.error.message; if(typeof record.message==='string')return record.message; return 'Payment gateway rejected the request' }

// The gateway's own copy of an order: its status (upper case), the order's amount and currency, and what was captured,
// authorized and refunded so far, in major units (as the gateway reports them).
export type GatewayOrder = { status: string; totalRefunded: number; amount: number | null; currency: string; totalCaptured: number | null; totalAuthorized: number | null }
const majorOrNull = (value: unknown) => { const n = Number(value); return value === undefined || value === null || value === '' || !Number.isFinite(n) ? null : n }
export function gatewayOrderFrom(body: Record<string, any>): GatewayOrder {
  // The response is the order itself; some versions wrap it in "order".
  const o = body.order && typeof body.order === 'object' ? body.order : body
  return { status: String(o.status || '').toUpperCase(), totalRefunded: Number(o.totalRefundedAmount), amount: majorOrNull(o.amount), currency: String(o.currency || '').toUpperCase(), totalCaptured: majorOrNull(o.totalCapturedAmount), totalAuthorized: majorOrNull(o.totalAuthorizedAmount) }
}
async function fetchGatewayOrder(orderId: string): Promise<GatewayOrder> {
  const config=await getAreebaConfig(); const endpoint=`${config.apiBaseUrl}/version/${encodeURIComponent(config.apiVersion)}/merchant/${encodeURIComponent(config.merchantId)}/order/${encodeURIComponent(orderId)}`
  const response=await fetch(endpoint,{headers:{authorization:`Basic ${Buffer.from(`merchant.${config.merchantId}:${config.apiPassword}`).toString('base64')}`},cache:'no-store'})
  const body=await response.json().catch(()=>({})) as Record<string,any>; if(!response.ok)throw userError(safeError(body))
  return gatewayOrderFrom(body)
}

// Whether the gateway's order is really paid for this store order (docs/remediation-2026-12.md). Paid only when the
// gateway says CAPTURED and the amount captured, and the order's own amount, equal the store's total exactly, in the
// store's currency (amounts in minor units, as the store keeps them; the session is created with amount/100).
// AUTHORIZED (held, not taken), PARTIALLY_CAPTURED, or a capture of another amount or currency: 'review', never paid.
const FAILED_STATUSES = ['FAILED', 'CANCELLED', 'AUTHENTICATION_UNSUCCESSFUL', 'REFUNDED', 'EXCESSIVELY_REFUNDED']
const REVIEW_STATUSES = ['AUTHORIZED', 'PARTIALLY_CAPTURED', 'PARTIALLY_REFUNDED', 'CHARGEBACK_PROCESSED', 'DISPUTED']
export const toMinorUnits = (major: number) => Math.round(major * 100)
export function verifyGatewayPayment(gateway: GatewayOrder, expected: ExpectedPayment): { status: VerifiedPaymentStatus; reason: string } {
  const want = `${(expected.amount / 100).toFixed(2)} ${expected.currency}`
  if (!Number.isInteger(expected.amount) || expected.amount <= 0 || !expected.currency) return { status: 'review', reason: `the store order has no amount to pay (${want})` }
  if (gateway.status === 'CAPTURED') {
    const captured = gateway.totalCaptured ?? gateway.amount
    if (gateway.currency !== expected.currency.toUpperCase()) return { status: 'review', reason: `the gateway took ${captured ?? '?'} ${gateway.currency || '(no currency)'}, the order is ${want}` }
    if (captured === null || toMinorUnits(captured) !== expected.amount) return { status: 'review', reason: `the gateway captured ${captured ?? 'an unknown amount'} ${gateway.currency}, the order is ${want}` }
    if (gateway.amount !== null && toMinorUnits(gateway.amount) !== expected.amount) return { status: 'review', reason: `the gateway order is for ${gateway.amount} ${gateway.currency}, the store order is ${want}` }
    return { status: 'paid', reason: '' }
  }
  if (FAILED_STATUSES.includes(gateway.status)) return { status: 'failed', reason: gateway.status.toLowerCase() }
  if (REVIEW_STATUSES.includes(gateway.status)) {
    const held = gateway.status === 'AUTHORIZED' ? `authorized ${gateway.totalAuthorized ?? gateway.amount ?? '?'} ${gateway.currency} but did not capture it` : gateway.status === 'PARTIALLY_CAPTURED' ? `captured only ${gateway.totalCaptured ?? '?'} ${gateway.currency} of ${want}` : `reports ${gateway.status.toLowerCase().replace(/_/g, ' ')}`
    return { status: 'review', reason: `the gateway ${held}` }
  }
  return { status: 'pending', reason: '' }
}

// Refund reconciliation reads the refunds from the gateway, never from a webhook body: a body only says
// that something happened, and the gateway has the amounts.
export async function areebaOrderRefunds(orderId: string) {
  return fetchGatewayOrder(orderId)
}

export const areebaMpgsPaymentProvider: PaymentProvider & { verifyPayment(orderId: string, expected: ExpectedPayment): Promise<{ status: VerifiedPaymentStatus; reason: string }> } = {
  name: 'areeba_mpgs',
  async createPayment(input) {
    // A card session is only ever for a real amount, in whole minor units (no 0, negative or fractional total).
    if(!Number.isInteger(input.amount)||input.amount<=0||!input.currency)throw userError('There is no amount to pay by card.')
    const config=await getAreebaConfig(); if(!config.merchantId||!config.merchantName)throw new Error('Areeba merchant configuration is incomplete')
    const siteUrl=process.env.NEXT_PUBLIC_SITE_URL; if(!siteUrl)throw new Error('NEXT_PUBLIC_SITE_URL is required for online payments')
    // With the gateway's secret set, the notification URL carries no token: the gateway sends the secret in its header.
    const webhookBase=`${siteUrl}/api/payments/areeba/webhook`
    const webhookUrl=areebaWebhookSecret()?webhookBase:`${webhookBase}?token=${areebaWebhookToken()}`
    const endpoint=`${config.apiBaseUrl}/version/${encodeURIComponent(config.apiVersion)}/merchant/${encodeURIComponent(config.merchantId)}/session`
    const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Basic ${Buffer.from(`merchant.${config.merchantId}:${config.apiPassword}`).toString('base64')}`},body:JSON.stringify({apiOperation:'INITIATE_CHECKOUT',checkoutMode:'WEBSITE',interaction:{operation:'PURCHASE',merchant:{name:config.merchantName,url:siteUrl},returnUrl:input.returnUrl||`${siteUrl}/api/payments/areeba/return?order=${encodeURIComponent(input.orderId)}&token=${encodeURIComponent(paymentReturnToken(input.orderId))}`},order:{id:input.orderId,amount:(input.amount/100).toFixed(2),currency:input.currency,description:`Order ${input.orderId}`,notificationUrl:webhookUrl}})})
    const body=await response.json().catch(()=>({})) as Record<string,any>; const sessionId=typeof body.session?.id==='string'?body.session.id:''; const successIndicator=typeof body.successIndicator==='string'?body.successIndicator:''
    if(!response.ok||body.result==='ERROR'||!sessionId)throw userError(safeError(body))
    return {provider:this.name,externalId:sessionId,clientCheckout:{type:'mpgs',merchantId:config.merchantId,sessionId,scriptUrl:config.checkoutScriptUrl,successIndicator:successIndicator||undefined},status:'pending'}
  },
  async getPaymentStatus(_externalId,orderId,expected) {
    const verdict = verifyGatewayPayment(await fetchGatewayOrder(orderId), expected)
    if (verdict.status === 'review') console.warn('[areeba] payment needs review', orderId, verdict.reason)
    return verdict.status
  },
  // The same check, with the reason a payment needs review (shown to staff on the order).
  async verifyPayment(orderId: string, expected: ExpectedPayment) {
    return verifyGatewayPayment(await fetchGatewayOrder(orderId), expected)
  },
  async refundPayment(externalId, amount, currency) {
    // Extended (Accelerate) client payload inference doesn't always widen nested `include`
    // relations correctly, so the result is asserted to the shape actually queried.
    const localTransaction = await db.paymentTransaction.findFirst({ where: { externalId, provider: 'areeba_mpgs', status: { in: ['paid', 'captured', 'authorized'] } }, include: { order: { select: { orderNumber: true, grandTotal: true, currency: true } } } }) as { currency: string; amount: number; order: { orderNumber: string; grandTotal: number; currency: string } } | null
    if (!localTransaction) throw userError('Areeba payment transaction not found')
    if (localTransaction.currency !== currency || amount <= 0 || amount > localTransaction.amount) throw userError('Invalid refund amount or currency')
    const config=await getAreebaConfig()
    const orderEndpoint=`${config.apiBaseUrl}/version/${encodeURIComponent(config.apiVersion)}/merchant/${encodeURIComponent(config.merchantId)}/order/${encodeURIComponent(localTransaction.order.orderNumber)}`
    const auth={authorization:`Basic ${Buffer.from(`merchant.${config.merchantId}:${config.apiPassword}`).toString('base64')}`}
    const orderResponse=await fetch(orderEndpoint,{headers:auth,cache:'no-store'}); const orderBody=await orderResponse.json().catch(()=>({})) as Record<string,any>
    if(!orderResponse.ok)throw userError(safeError(orderBody))
    const transactions=Array.isArray(orderBody.transaction)?orderBody.transaction as Array<Record<string,any>>:[]
    const refundable=transactions.filter(tx=>['PAYMENT','CAPTURE'].includes(String(tx.transaction?.type||'').toUpperCase())&&['APPROVED','APPROVED_PENDING_SETTLEMENT'].includes(String(tx.response?.gatewayCode||'').toUpperCase())).sort((a,b)=>String(b.transaction?.time||'').localeCompare(String(a.transaction?.time||'')))[0]
    const targetId=typeof refundable?.transaction?.id==='string'?refundable.transaction.id:''
    if(!targetId)throw userError('No captured Areeba transaction is available for refund')
    const refundTransactionId=`refund-${randomUUID().replace(/-/g,'').slice(0,24)}`
    const refundEndpoint=`${config.apiBaseUrl}/version/${encodeURIComponent(config.apiVersion)}/merchant/${encodeURIComponent(config.merchantId)}/order/${encodeURIComponent(localTransaction.order.orderNumber)}/transaction/${encodeURIComponent(refundTransactionId)}`
    const response=await fetch(refundEndpoint,{method:'PUT',headers:{...auth,'content-type':'application/json'},body:JSON.stringify({apiOperation:'REFUND',transaction:{amount:(amount/100).toFixed(2),currency,targetTransactionId:targetId}})})
    const body=await response.json().catch(()=>({})) as Record<string,any>; const result=String(body.result||'').toUpperCase()
    if(!response.ok||body.result==='ERROR'||!['SUCCESS','PENDING'].includes(result))throw userError(safeError(body))
    return result==='PENDING'?'pending':'refunded'
  },
}

export async function getPaymentProvider(requestedName?: string): Promise<PaymentProvider> {
  if (requestedName === 'manual') return manualPaymentProvider
  if (requestedName === 'areeba_mpgs') return areebaMpgsPaymentProvider
  const rows=await db.setting.findMany({where:{key:{in:['payment.provider','payment.card']}}}); const map=new Map(rows.map(row=>[row.key,row.value])); const name=(map.get('payment.provider')||process.env.PAYMENT_PROVIDER||'manual').toLowerCase(); const enabled=map.get('payment.card')!=='false'
  if(!enabled||name==='manual')return manualPaymentProvider; if(name==='areeba_mpgs')return areebaMpgsPaymentProvider; throw new Error(`Payment provider ${name} is not configured`)
}

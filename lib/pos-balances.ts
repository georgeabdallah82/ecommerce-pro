import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { giftCardProblem } from '@/lib/gift-cards'
import { internationalPhone } from '@/lib/phone'
import { getStoreIdentity } from '@/lib/store-identity'

// Gift cards, store credit and customers at the POS (docs/pos-retail-2026-12.md), on the store's own records: a
// gift card's balance (GiftCard), a customer's store credit (their wallet, WalletTransaction), the customer's account.
// Every spend is checked and written inside the sale's one transaction, so a balance can never be spent twice.

// ---- Customers: found by their exact phone or email; the POS sees only a short name and masked contact ----
export function shortName(name: string | null | undefined) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'Customer'
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0]
}
export function maskEmail(email: string) {
  const [user, domain] = email.split('@')
  if (!domain) return ''
  return `${user.slice(0, 1)}•••@${domain}`
}
export function maskTail(phone: string | null | undefined) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? `•• ••• ${digits.slice(-3)}` : ''
}

export async function storeCredit(client: any, userId: string, currency: string): Promise<number> {
  const sum = await client.walletTransaction.aggregate({ where: { userId, currency }, _sum: { amount: true } })
  return Math.max(0, Number(sum._sum.amount || 0))
}

export async function findCustomers(raw: unknown, currency: string) {
  const q = String(raw ?? '').trim().slice(0, 120)
  if (q.length < 3) throw userError('Type the customer’s whole phone number or email.')
  let users: { id: string; name: string; email: string; phone: string | null }[] = []
  if (q.includes('@')) {
    users = await db.user.findMany({ where: { email: q.toLowerCase(), role: 'CUSTOMER', isActive: true }, select: { id: true, name: true, email: true, phone: true }, take: 1 })
  } else {
    const country = (await getStoreIdentity().catch(() => ({ country: 'Lebanon' }))).country
    const wanted = internationalPhone(q, country)
    if (!wanted) throw userError('Type the customer’s whole phone number or email.')
    // Phones are stored as typed; the last 6 digits narrow the search, then the whole number must match.
    const tail = wanted.slice(-6)
    const candidates = await db.user.findMany({ where: { role: 'CUSTOMER', isActive: true, phone: { contains: tail.slice(-3) } }, select: { id: true, name: true, email: true, phone: true }, take: 500 })
    users = candidates.filter(u => internationalPhone(u.phone, country) === wanted).slice(0, 5)
  }
  return Promise.all(users.map(async u => ({ id: u.id, name: shortName(u.name), email: maskEmail(u.email), phone: maskTail(u.phone), storeCredit: await storeCredit(db, u.id, currency) })))
}

export async function customerById(id: unknown, currency: string) {
  const u = await saleCustomer(id)
  return u ? [{ id: u.id, name: shortName(u.name), email: maskEmail(u.email), phone: maskTail(u.phone), storeCredit: await storeCredit(db, u.id, currency) }] : []
}

// The customer a POS sale is for: an active customer account, never a staff account.
export async function saleCustomer(accountId: unknown) {
  const id = String(accountId ?? '').slice(0, 64)
  if (!id) return null
  const user = await db.user.findFirst({ where: { id, role: 'CUSTOMER', isActive: true }, select: { id: true, name: true, email: true, phone: true } })
  if (!user) throw userError('That customer account is not available. Find the customer again.', 409)
  return user
}

// Two payments from the same customer's credit at the same moment: touching the customer's row first makes the second
// wait for the first, then read the balance it left.
export async function lockCustomer(tx: any, userId: string) {
  const touched = await tx.user.updateMany({ where: { id: userId }, data: { updatedAt: new Date() } })
  if (touched.count !== 1) throw userError('That customer account is not available.', 409)
}

export async function spendStoreCredit(tx: any, p: { userId: string; amount: number; currency: string; orderNumber: string }) {
  await lockCustomer(tx, p.userId)
  const balance = await storeCredit(tx, p.userId, p.currency)
  if (balance < p.amount) throw userError(`The customer has only ${(balance / 100).toFixed(2)} of store credit.`, 409, 'BALANCE_CHANGED')
  await tx.walletTransaction.create({ data: { id: `wal_pos_${p.orderNumber}_payment`, userId: p.userId, amount: -p.amount, currency: p.currency, type: 'PAYMENT', reason: `Paid at the shop, sale #${p.orderNumber}`, referenceId: p.orderNumber } })
}

export async function creditStoreCredit(tx: any, p: { userId: string; amount: number; currency: string; returnId: string; orderNumber: string }) {
  await lockCustomer(tx, p.userId)
  await tx.walletTransaction.create({ data: { id: `wal_pos_${p.returnId}_refund`, userId: p.userId, amount: p.amount, currency: p.currency, type: 'REFUND', reason: `Refund at the shop, sale #${p.orderNumber}`, referenceId: `pos-return:${p.returnId}` } })
}

// ---- Gift cards ----
// A code as printed ("A1B2C-3D4E5-..."), typed with or without dashes or spaces, in any case.
export function normalizeGiftCode(raw: unknown): string {
  const plain = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)
  return plain.length === 20 ? plain.match(/.{5}/g)!.join('-') : plain
}

export async function giftCardInfo(rawCode: unknown, currency: string) {
  const code = normalizeGiftCode(rawCode)
  if (code.length < 8) throw userError('Type or scan the gift card code.')
  const card = await db.giftCard.findUnique({ where: { code } })
  if (!card) throw userError('No gift card has that code.', 404)
  return { last4: card.last4, balance: card.balance, currency: card.currency, problem: giftCardProblem(card, currency) }
}

// Takes `amount` off the card in one guarded update: a card spent elsewhere a moment ago, expired or stopped, is refused.
export async function spendGiftCard(tx: any, p: { code: unknown; amount: number; currency: string }) {
  const card = await tx.giftCard.findUnique({ where: { code: normalizeGiftCode(p.code) } })
  if (!card) throw userError('No gift card has that code.', 404)
  const problem = giftCardProblem(card, p.currency)
  if (problem) throw userError(`${problem}.`, 409, 'BALANCE_CHANGED')
  const taken = await tx.giftCard.updateMany({ where: { id: card.id, status: 'ACTIVE', balance: { gte: p.amount } }, data: { balance: { decrement: p.amount } } })
  if (taken.count !== 1) throw userError(`The gift card has only ${(card.balance / 100).toFixed(2)} left.`, 409, 'BALANCE_CHANGED')
  return { giftCardId: card.id, last4: card.last4 }
}

export async function creditGiftCard(tx: any, p: { giftCardId: string; amount: number }) {
  const back = await tx.giftCard.updateMany({ where: { id: p.giftCardId }, data: { balance: { increment: p.amount } } })
  if (back.count !== 1) throw userError('That gift card no longer exists. Refund another way.', 409)
}

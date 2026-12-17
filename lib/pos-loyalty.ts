import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockCustomer } from '@/lib/pos-balances'

// The loyalty program at the POS (docs/pos-coupons-loyalty-2026-12.md), on the store's existing coins (CoinTransaction):
// 1 coin is worth 0.01 of the store currency, the same as online.
// - Earning: a customer whose account is on the sale earns coins on what they paid with money (cash, card, transfer, on
//   account). Not on what they paid with coins, store credit, a gift card or exchange credit. The rate is the owner's
//   setting (coins per 1 of the currency); 0, the default, means no coins are earned at the POS.
// - Spending: coins pay at the POS like store credit, 1 coin per cent, never more than the customer has.
// - Returns: coins paid come back as coins; coins earned on what comes back are taken off again, never below zero.
export const LOYALTY_RATE_KEY = 'loyalty.pos.coinsPerDollar'
export const MAX_LOYALTY_RATE = 100
export const EARN_EXCLUDED = new Set(['COINS', 'GIFT_CARD', 'STORE_CREDIT', 'EXCHANGE'])

export function parseLoyaltyRate(raw: unknown): number {
  const n = Number(raw)
  return raw === undefined || raw === null || raw === '' || !Number.isFinite(n) || n < 0 ? 0 : Math.min(MAX_LOYALTY_RATE, Math.round(n * 100) / 100)
}
export async function getLoyaltyRate() {
  const row = await db.setting.findUnique({ where: { key: LOYALTY_RATE_KEY } }).catch(() => null)
  return parseLoyaltyRate(row?.value)
}

export async function coinBalance(client: any, userId: string): Promise<number> {
  const r = await client.coinTransaction.aggregate({ where: { userId }, _sum: { amount: true } })
  return Math.max(0, Number(r._sum.amount || 0))
}

// Coins earned on a sale: the money part of it, at the rate, rounded down.
export function coinsEarned(tenders: { method: string; amount: number }[], rate: number) {
  if (!rate) return { base: 0, coins: 0 }
  const base = tenders.filter(t => !EARN_EXCLUDED.has(t.method)).reduce((n, t) => n + t.amount, 0)
  return { base, coins: Math.floor(base / 100 * rate) }
}

export async function spendCoins(tx: any, p: { userId: string; coins: number; orderNumber: string }) {
  await lockCustomer(tx, p.userId)
  const balance = await coinBalance(tx, p.userId)
  if (balance < p.coins) throw userError(`The customer has only ${balance.toLocaleString('en-US')} coins.`, 409, 'BALANCE_CHANGED')
  await tx.coinTransaction.create({ data: { id: `coin_pos_${p.orderNumber}_redemption`, userId: p.userId, amount: -p.coins, type: 'REDEMPTION', reason: `Paid at the shop, sale #${p.orderNumber}`, referenceId: `pos:${p.orderNumber}` } })
}

export async function earnCoins(tx: any, p: { userId: string; coins: number; orderNumber: string }) {
  if (p.coins <= 0) return
  await tx.coinTransaction.create({ data: { id: `coin_pos_${p.orderNumber}_earned`, userId: p.userId, amount: p.coins, type: 'EARNED', reason: `Earned at the shop, sale #${p.orderNumber}`, referenceId: `pos:${p.orderNumber}` } })
}

// A return: coins paid come back (refundCoins), and the coins earned on the value returned are taken off (clawback),
// in proportion to the share of the sale returned (earnBase: the sale total), never more than were earned on the sale
// and never below the customer's balance.
export async function refundCoins(tx: any, p: { userId: string; coins: number; returnId: string; orderNumber: string }) {
  if (p.coins <= 0) return
  await lockCustomer(tx, p.userId)
  await tx.coinTransaction.create({ data: { id: `coin_pos_${p.returnId}_refund`, userId: p.userId, amount: p.coins, type: 'REFUND', reason: `Refund at the shop, sale #${p.orderNumber}`, referenceId: `pos-return:${p.returnId}` } })
}

export async function clawBackEarned(tx: any, p: { userId: string; returnId: string; orderNumber: string; earned: number; earnBase: number; returnedValue: number }) {
  if (!p.earned || !p.earnBase || p.returnedValue <= 0) return 0
  await lockCustomer(tx, p.userId)
  const taken = Math.abs(Number((await tx.coinTransaction.aggregate({ where: { userId: p.userId, type: 'CLAWBACK', referenceId: { startsWith: `pos-earned:${p.orderNumber}:` } }, _sum: { amount: true } }))._sum.amount || 0))
  const due = Math.min(p.earned - taken, Math.round(p.earned * Math.min(1, p.returnedValue / p.earnBase)))
  const take = Math.min(due, await coinBalance(tx, p.userId))
  if (take <= 0) return 0
  await tx.coinTransaction.create({ data: { id: `coin_pos_${p.returnId}_clawback`, userId: p.userId, amount: -take, type: 'CLAWBACK', reason: `Coins earned on items returned, sale #${p.orderNumber}`, referenceId: `pos-earned:${p.orderNumber}:${p.returnId}` } })
  return take
}

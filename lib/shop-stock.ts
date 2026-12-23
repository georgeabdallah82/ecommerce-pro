// Shop stock apart from online stock (docs/till-2026-12.md, round 4).
//
// Settings key pos.shopLocationId names one StoreLocation as the shop. When it is set:
// - the POS sells, shows and restocks only that location's stock rows;
// - the website (checkout, cart, product pages, staff-made orders, feeds) never sees those rows.
// Stock moves between the shop and the warehouse with inventory transfers. When it is empty (the default), the POS and
// the website share every row, as before.
//
// Which rows a product or option sells from is still decided on ALL its rows first (an option with stock rows of its
// own sells from them, otherwise from the product's shared rows); only then are the rows narrowed to the channel. An
// option with rows of its own only at the warehouse is out of stock at the shop, never quietly sold from shared rows.
import { db } from '@/lib/prisma'

import { SHOP_LOCATION_KEY } from '@/lib/shop-stock-key'
export { SHOP_LOCATION_KEY }

export type StockChannel = 'online' | 'shop'

type Located = { locationId?: string | null }

// The shop location's id, or null when the shop and the website share stock. A key naming a location that no longer
// exists counts as shared. client: a transaction, when called inside one: read fresh, as taking stock must be exact.
// Page reads (no client) reuse the answer for 30 seconds, so a storefront page costs no extra query most of the time;
// a change in Admin › POS shows on product pages within that time, and checkout always uses the fresh value.
let memo: { at: number; id: string | null } | null = null
const MEMO_MS = 30_000
export function forgetShopLocation() { memo = null }
// Tests only: a test file runs in its own process, so this answers for that process alone and never touches the
// shared settings other test files read at the same time. Nothing in the app sets it.
let override: string | null | undefined
export function setShopLocationForTests(id: string | null | undefined) { override = id; memo = null }
export async function getShopLocationId(client?: any): Promise<string | null> {
  if (override !== undefined) return override
  if (!client && memo && Date.now() - memo.at < MEMO_MS) return memo.id
  const id = await readShopLocationId(client ?? db)
  if (!client) memo = { at: Date.now(), id }
  return id
}
export async function readShopLocationId(client: any): Promise<string | null> {
  // A client without settings (a stand-in in tests) has no shop location.
  if (typeof client?.setting?.findUnique !== 'function' || typeof client?.storeLocation?.findUnique !== 'function') return null
  const row = await client.setting.findUnique({ where: { key: SHOP_LOCATION_KEY } })
  const id = String(row?.value ?? '').trim()
  if (!id) return null
  const location = await client.storeLocation.findUnique({ where: { id }, select: { id: true } })
  return location?.id ?? null
}

// The rows a channel may sell from. With no shop location, every row.
export function rowsForChannel<T extends Located>(rows: T[], channel: StockChannel, shopLocationId: string | null): T[] {
  if (!shopLocationId) return rows
  return channel === 'shop'
    ? rows.filter(r => (r.locationId ?? null) === shopLocationId)
    : rows.filter(r => (r.locationId ?? null) !== shopLocationId)
}

// The rows one product or option sells from on a channel: its own rows if it has any anywhere, else the product's
// shared rows; then narrowed to the channel.
export function sellingRows<T extends Located & { variantId?: string | null }>(rows: T[], variantId: string | null | undefined, channel: StockChannel, shopLocationId: string | null): T[] {
  const own = variantId ? rows.filter(r => r.variantId === variantId) : []
  return rowsForChannel(own.length ? own : rows.filter(r => !r.variantId), channel, shopLocationId)
}

// Free units on a set of rows.
export function freeUnits(rows: Array<{ quantity: number; reserved: number }>) {
  return rows.reduce((sum, r) => sum + Math.max(0, r.quantity - r.reserved), 0)
}

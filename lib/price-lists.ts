import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { itemKey, listPrice, type ListForPricing } from '@/lib/price-lists-shared'

export { listPrice } from '@/lib/price-lists-shared'

// Customer price lists (docs/price-lists-2026-12.md): reads and writes.
// - A customer's list: the one chosen for them by hand (while it is on), else an active list given to one of their tags (several: the
//   first by name, so the answer never changes by chance). An inactive list prices nothing.
// - Lists are the owner's or an admin's to change (priceLists.manage); every change is in the activity log.

type Actor = { id: string }
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const log = (actorId: string, action: string, entityId: string, metadata: unknown) =>
  db.auditLog.create({ data: { actorId, action, entity: 'PriceList', entityId, metadataJson: JSON.stringify(metadata) } })

export async function customerPriceList(userId: string | null | undefined, client: any = db): Promise<ListForPricing | null> {
  if (!userId) return null
  const own = await client.priceListCustomer.findUnique({ where: { userId }, select: { priceList: { select: { id: true, name: true, discountBps: true, active: true } } } })
  let list = own?.priceList?.active ? own.priceList : null
  if (!list) {
    const tags = await client.customerTagMember.findMany({ where: { customerId: userId }, select: { tagId: true } })
    if (tags.length) list = await client.priceList.findFirst({ where: { active: true, customerTagId: { in: tags.map((t: { tagId: string }) => t.tagId) } }, orderBy: { name: 'asc' }, select: { id: true, name: true, discountBps: true, active: true } })
  }
  if (!list) return null
  const items = await client.priceListItem.findMany({ where: { priceListId: list.id }, select: { productId: true, variantKey: true, price: true } })
  return { id: list.id, name: list.name, discountBps: list.discountBps, items: new Map(items.map((i: { productId: string; variantKey: string; price: number }) => [itemKey(i.productId, i.variantKey), i.price])) }
}

// Products for a customer with the price they pay: the invoice and quote screens (search by name or SKU).
export async function productsForCustomer(userId: string | null, q: string, take = 12) {
  const term = text(q, 60)
  if (term.length < 2) return { list: null, products: [] }
  const [list, products] = await Promise.all([
    customerPriceList(userId),
    db.product.findMany({
      where: { status: 'ACTIVE', OR: [{ name: { contains: term, mode: 'insensitive' } }, { sku: { contains: term, mode: 'insensitive' } }, { variants: { some: { sku: { contains: term, mode: 'insensitive' } } } }] },
      select: { id: true, name: true, sku: true, basePrice: true, variants: { select: { id: true, name: true, sku: true, price: true } } }, take, orderBy: { name: 'asc' },
    }),
  ])
  const rows = products.flatMap(p => (p.variants.length ? p.variants.map(v => ({ productId: p.id, variantId: v.id as string | null, name: `${p.name} - ${v.name}`, sku: v.sku || p.sku, own: v.price ?? p.basePrice })) : [{ productId: p.id, variantId: null as string | null, name: p.name, sku: p.sku, own: p.basePrice }]))
    .map(r => { const lp = listPrice(list, { productId: r.productId, variantId: r.variantId, ownPrice: r.own }); return { ...r, price: lp.price, fromList: lp.fromList } })
  return { list: list ? { id: list.id, name: list.name } : null, products: rows.slice(0, 30) }
}

export async function loadPriceLists() {
  const [lists, tags] = await Promise.all([
    db.priceList.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { items: true, customers: true } } } }),
    db.customerTag.findMany({ orderBy: { value: 'asc' }, select: { id: true, value: true, _count: { select: { customers: true } } } }),
  ])
  return {
    lists: lists.map(l => ({ id: l.id, name: l.name, discountBps: l.discountBps, customerTagId: l.customerTagId, tag: tags.find(t => t.id === l.customerTagId)?.value ?? null, tagCustomers: tags.find(t => t.id === l.customerTagId)?._count.customers ?? 0, active: l.active, items: l._count.items, customers: l._count.customers, updatedAt: l.updatedAt.toISOString() })),
    tags: tags.map(t => ({ id: t.id, value: t.value, customers: t._count.customers })),
  }
}

export async function loadPriceList(id: string) {
  const list = await db.priceList.findUnique({ where: { id: text(id, 40) }, include: { items: true, customers: { orderBy: { createdAt: 'desc' } } } })
  if (!list) return null
  const productIds = [...new Set(list.items.map(i => i.productId))]
  const [products, users] = await Promise.all([
    productIds.length ? db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, sku: true, basePrice: true, variants: { select: { id: true, name: true, sku: true, price: true } } } }) : [],
    list.customers.length ? db.user.findMany({ where: { id: { in: list.customers.map(c => c.userId) } }, select: { id: true, name: true, email: true, phone: true } }) : [],
  ])
  return {
    id: list.id, name: list.name, discountBps: list.discountBps, customerTagId: list.customerTagId, active: list.active,
    items: list.items.map(i => {
      const p = products.find(x => x.id === i.productId), v = i.variantKey ? p?.variants.find(x => x.id === i.variantKey) : undefined
      return { id: i.id, productId: i.productId, variantKey: i.variantKey, name: p ? (v ? `${p.name} - ${v.name}` : p.name) : 'A product no longer in the shop', sku: v?.sku || p?.sku || '', ownPrice: v?.price ?? p?.basePrice ?? null, price: i.price }
    }).sort((a, b) => a.name.localeCompare(b.name)),
    customers: list.customers.map(c => { const u = users.find(x => x.id === c.userId); return { userId: c.userId, name: u?.name?.trim() || u?.email || 'Unknown', email: u?.email ?? '', phone: u?.phone ?? null } }),
  }
}

function checkedList(input: { name?: unknown; discountPercent?: unknown; customerTagId?: unknown; active?: unknown }) {
  const name = text(input.name, 80)
  if (name.length < 2) throw userError('Give the list a name (at least 2 letters).', 400)
  const raw = input.discountPercent === undefined || input.discountPercent === null || input.discountPercent === '' ? 0 : Number(input.discountPercent)
  if (!Number.isFinite(raw) || raw < 0 || raw > 90 || Math.round(raw * 100) !== Math.round(raw * 1e6) / 1e4) throw userError('The percentage off is 0 to 90, like 10 or 12.5.', 400)
  const customerTagId = text(input.customerTagId, 40) || null
  return { name, discountBps: Math.round(raw * 100), customerTagId, active: input.active !== false }
}

const nameTaken = (e: unknown) => (e as { code?: string })?.code === 'P2002' ? userError('Another price list has that name.', 409) : e

export async function savePriceList(actor: Actor, input: { id?: unknown; name?: unknown; discountPercent?: unknown; customerTagId?: unknown; active?: unknown }) {
  const data = checkedList(input)
  if (data.customerTagId && !(await db.customerTag.findUnique({ where: { id: data.customerTagId } }))) throw userError('That tag no longer exists.', 404)
  const id = text(input.id, 40)
  try {
    if (!id) {
      const list = await db.priceList.create({ data: { ...data, createdById: actor.id } })
      await log(actor.id, 'price_list.created', list.id, data)
      return list
    }
    const before = await db.priceList.findUnique({ where: { id } })
    if (!before) throw userError('Price list not found.', 404)
    const list = await db.priceList.update({ where: { id }, data })
    await log(actor.id, 'price_list.updated', id, { from: { name: before.name, discountBps: before.discountBps, customerTagId: before.customerTagId, active: before.active }, to: data })
    return list
  } catch (e) { throw nameTaken(e) }
}

export async function deletePriceList(actor: Actor, id: unknown) {
  const list = await db.priceList.findUnique({ where: { id: text(id, 40) }, include: { _count: { select: { items: true, customers: true } } } })
  if (!list) throw userError('Price list not found.', 404)
  await db.priceList.delete({ where: { id: list.id } })
  await log(actor.id, 'price_list.deleted', list.id, { name: list.name, items: list._count.items, customers: list._count.customers })
}

// A product's (or one option's) price on the list; price null takes it off the list.
export async function setListPrice(actor: Actor, input: { listId?: unknown; productId?: unknown; variantId?: unknown; price?: unknown }) {
  const listId = text(input.listId, 40), productId = text(input.productId, 40), variantKey = text(input.variantId, 40)
  const list = await db.priceList.findUnique({ where: { id: listId }, select: { id: true } })
  if (!list) throw userError('Price list not found.', 404)
  const product = await db.product.findUnique({ where: { id: productId }, select: { id: true, name: true, variants: { select: { id: true } } } })
  if (!product) throw userError('Product not found.', 404)
  if (variantKey && !product.variants.some(v => v.id === variantKey)) throw userError('That option is not on this product.', 400)
  const where = { priceListId_productId_variantKey: { priceListId: list.id, productId, variantKey } }
  if (input.price === null || input.price === '') {
    await db.priceListItem.deleteMany({ where: { priceListId: list.id, productId, variantKey } })
    await log(actor.id, 'price_list.price_removed', list.id, { productId, variantKey })
    return null
  }
  const price = Number(input.price)
  if (!Number.isInteger(price) || price < 0 || price > 1_000_000_000) throw userError('Enter the price as an amount of 0 or more.', 400)
  const item = await db.priceListItem.upsert({ where, create: { priceListId: list.id, productId, variantKey, price }, update: { price } })
  await log(actor.id, 'price_list.price_set', list.id, { productId, variantKey, product: product.name, price })
  return item
}

// One customer's list chosen by hand; listId null takes them off it (back to a tag's list, if any).
export async function assignCustomer(actor: Actor, input: { userId?: unknown; listId?: unknown }) {
  const userId = text(input.userId, 40), listId = text(input.listId, 40) || null
  const user = await db.user.findFirst({ where: { id: userId, role: 'CUSTOMER' }, select: { id: true, name: true, email: true } })
  if (!user) throw userError('Price lists are for customer accounts.', 404)
  if (!listId) {
    await db.priceListCustomer.deleteMany({ where: { userId } })
    await log(actor.id, 'price_list.customer_removed', userId, { userId })
    return null
  }
  const list = await db.priceList.findUnique({ where: { id: listId }, select: { id: true, name: true } })
  if (!list) throw userError('Price list not found.', 404)
  const row = await db.priceListCustomer.upsert({ where: { userId }, create: { userId, priceListId: list.id, assignedById: actor.id }, update: { priceListId: list.id, assignedById: actor.id } })
  await log(actor.id, 'price_list.customer_assigned', list.id, { userId, customer: user.name || user.email, list: list.name })
  return row
}

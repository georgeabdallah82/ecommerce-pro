import { getShopLocationId } from '@/lib/shop-stock'
import {db} from '@/lib/prisma'
import { storeAlternates } from '@/lib/lang-alternates'
import { searchProductIds, spellingSuggestionFor } from '@/lib/search-index'
import { getSellingConfig } from '@/lib/selling-config'
import {getThemeState} from '@/lib/theme'
import {getProductStats,withProductStats} from '@/lib/product-stats'
import { CARD_STOCK_INCLUDE, withCardStock } from '@/lib/card-stock'
import { brandFacets, matchesListingFilters } from '@/lib/listing-filters'
import {getUnpublishedProductIds} from '@/lib/sales-channels'
import {ProductStatus} from '@prisma/client'
import {Footer} from '@/components/footer'
import AliExpressShop from '@/components/aliexpress-shop'
import { getSiteSeo, metaText, shareMeta } from '@/lib/seo'
import type { Metadata } from 'next'
import { themeTemplates } from '@/lib/theme-templates'
import {storefrontCached} from '@/lib/storefront-cache'
import { recordSearch } from '@/lib/search-analytics'

export const dynamic='force-dynamic'
export const revalidate=0

// Search and filter results are useful to shoppers but thin for Google: keep them out of the index.
export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }): Promise<Metadata> {
  const params = await searchParams
  const filtered = Object.values(params).some(Boolean)
  const seo = await getSiteSeo().catch(() => null)
  const title = params.q ? `Search: ${params.q}` : 'Shop all products'
  const description = `Browse every product at ${seo?.brand || 'our store'}. ${seo?.description || ''}`.trim()
  return { title, description: metaText(description), alternates: await storeAlternates('/shop'), robots: filtered ? { index: false, follow: true } : undefined, ...shareMeta({ title, description: metaText(description), url: '/shop', image: seo?.image }) }
}

// A product's real "starting price" is the cheapest of its variants' own price
// overrides (ProductVariant.price), not basePrice -- once a product has variants,
// basePrice is never actually charged (see components/storefront-sections.tsx /
// checkout), so filtering or sorting by basePrice alone could hide a product from
// a price range it's genuinely sellable in, or order results by a number nobody pays.
function effectivePriceCents(p:{basePrice:number;variants:{price:number|null}[]}){
  return p.variants.length?Math.min(...p.variants.map(v=>v.price??p.basePrice)):p.basePrice
}

// theme.editorTemplates.Collection is shared between /shop and
// /collections/[slug] (components/aliexpress-collection-detail.tsx), matching
// how their "Collection & shop pages" settings are already unified under one
// Theme tab category. main_collection_banner/main_collection_grid are
// structural placeholders for the untouched core rendered above, not real
// content here.
const COLLECTION_ZONE_EXCLUDE=new Set(['header','announcement','footer','main_collection_banner','main_collection_grid'])

// Products per page. The catalog is filtered and sorted in full (cheaply, on ids/prices/dates),
// then only the visible page is loaded with images and collections.
const PAGE_SIZE=48

// What every candidate needs for sorting and the filters (lib/listing-filters.ts): prices, "was" prices,
// brand and stock rows (sold out is worked out by the same rule as the cards, lib/card-stock.ts).
const CANDIDATE_SELECT={id:true,basePrice:true,compareAtPrice:true,brand:true,createdAt:true,trackInventory:true,continueSellingWhenOutOfStock:true,variants:{select:{id:true,price:true,compareAtPrice:true}},inventory:{select:{variantId:true,quantity:true,reserved:true}}} as const

export default async function Shop({searchParams}:{searchParams:Promise<{q?:string;collection?:string;min?:string;max?:string;sort?:string;page?:string;sale?:string;brand?:string;stock?:string;deal?:string}>}){
  const sp=await searchParams
  const q=sp.q?.trim();const min=Number(sp.min);const max=Number(sp.max);const sort=sp.sort||'newest'
  // Search forgives typos, Arabic spellings and the store's word list (lib/smart-search.ts); the
  // results keep their best-match order unless the shopper picks another sort.
  const searchIds=q?await searchProductIds(q):[]
  // What shoppers search for (Admin > Analytics > Searches); later pages of the same search are not counted again.
  if(q&&(!sp.page||sp.page==='1'))recordSearch(q,searchIds.length)
  // No match at all: the closest spelling the catalogue knows ("Did you mean").
  const suggestion=q&&!searchIds.length?await spellingSuggestionFor(q).catch(()=>null):null
  // ?sale=flash: the products in a running flash sale (Admin > Discounts > Flash sale).
  const flashSales=sp.sale==='flash'?(await getSellingConfig().catch(()=>null))?.flashSales||[]:[]
  const flashFilter=sp.sale==='flash'&&!flashSales.some(s=>s.all)?{id:{in:[...new Set(flashSales.flatMap(s=>s.productIds))]}}:{}
  const searchFilter=q?{id:{in:searchIds}}:{}
  // All independent, so fetched together; unpublished products are filtered out below.
  const where={status:ProductStatus.ACTIVE,...searchFilter,...(q?{}:flashFilter),...(sp.collection?{collections:{some:{collection:{slug:sp.collection}}}}:{})}
  const [unpublishedIds,{theme},candidates,collections]=await Promise.all([
    getUnpublishedProductIds(),
    getThemeState(),
    q||sp.sale==='flash'?db.product.findMany({where,select:CANDIDATE_SELECT})
      :storefrontCached(`shop-candidates:${sp.collection||''}`,()=>db.product.findMany({where,select:CANDIDATE_SELECT})),
    storefrontCached('shop-collections:v2',()=>db.collection.findMany({where:{isActive:true},orderBy:{sortOrder:'asc'},include:{_count:{select:{products:{where:{product:{status:ProductStatus.ACTIVE}}}}}}}).then(rows=>rows.map(({_count,...c})=>({...c,count:_count.products}))))
  ])
  const hasMin=Number.isFinite(min)&&min>0;const hasMax=Number.isFinite(max)&&max>0
  const minCents=hasMin?Math.trunc(min*100):null;const maxCents=hasMax?Math.trunc(max*100):null
  const hidden=new Set(unpublishedIds)
  const shown=candidates.filter(p=>!hidden.has(p.id))
  const soldOut=withCardStock(shown, await getShopLocationId()).map(p=>p.soldOut)
  const visible=shown.map((p,i)=>({...p,soldOut:soldOut[i]}))
  // Brands offered in the filter: those of everything this listing could show, before any filter narrows it.
  const brands=brandFacets(visible)
  let scoped=visible.filter(p=>matchesListingFilters(p,sp)).map(p=>({id:p.id,createdAt:p.createdAt,effectivePrice:effectivePriceCents(p)}))
  if(hasMin)scoped=scoped.filter(p=>p.effectivePrice>=minCents!)
  if(hasMax)scoped=scoped.filter(p=>p.effectivePrice<=maxCents!)
  // Best selling / top rated used to be sorted in the browser over everything loaded; with
  // pages they have to be ranked here, over the whole filtered catalog.
  const stats=sort==='bestselling'||sort==='rating'?await getProductStats(scoped.map(p=>p.id)):{}
  scoped=sort==='price_asc'?scoped.sort((a,b)=>a.effectivePrice-b.effectivePrice)
    :sort==='price_desc'?scoped.sort((a,b)=>b.effectivePrice-a.effectivePrice)
    :sort==='bestselling'?scoped.sort((a,b)=>(stats[b.id]?.soldCount||0)-(stats[a.id]?.soldCount||0))
    :sort==='rating'?scoped.sort((a,b)=>(stats[b.id]?.rating||0)-(stats[a.id]?.rating||0))
    :q&&!sp.sort?scoped.sort((a,b)=>searchIds.indexOf(a.id)-searchIds.indexOf(b.id))
    :scoped.sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime())
  const total=scoped.length
  const pages=Math.max(1,Math.ceil(total/PAGE_SIZE))
  const page=Math.min(pages,Math.max(1,Math.floor(Number(sp.page))||1))
  const pageIds=scoped.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE).map(p=>p.id)
  const pageRows=pageIds.length?await storefrontCached(`shop-rows:${pageIds.join(',')}`,()=>db.product.findMany({where:{id:{in:pageIds}},include:{images:{orderBy:{sortOrder:'asc'}},collections:{include:{collection:true}},...CARD_STOCK_INCLUDE}})):[]
  const rowById=new Map(pageRows.map(p=>[p.id,p]))
  const ordered=pageIds.map(id=>rowById.get(id)).filter((p):p is NonNullable<typeof p>=>Boolean(p)).map(p=>({...p,effectivePrice:effectivePriceCents(p)}))
  const products=await withProductStats(withCardStock(ordered, await getShopLocationId()))
  const sections=(themeTemplates(theme).Collection||[]).filter((s:any)=>s&&!COLLECTION_ZONE_EXCLUDE.has(s.type))
  return <><AliExpressShop theme={theme} products={products} collections={collections} query={sp} sections={sections} pagination={{page,pages,total}} suggestion={suggestion} brands={brands}/><Footer theme={theme}/></>
}

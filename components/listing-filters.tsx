'use client'

// One row of filter chips above shop and collection results: price ranges, In stock, On sale, and Brand
// when the products have more than one. On /shop each chip is a link (the server filters); on a
// collection page each is a button (filtered in the browser). Pressed chips are red, like everything tappable.

import Link from 'next/link'
import { useI18n } from '@/components/lang-provider'
import { money } from '@/lib/config'
import { PRICE_RANGES, brandKey, type ListingFilterValue } from '@/lib/listing-filters'

type Props = {
  value: ListingFilterValue
  brands: Array<{ name: string; count: number }>
  currency?: string
  // Where a chip leads (shop) or what it does (collection page).
  hrefFor?: (next: ListingFilterValue) => string
  onChange?: (next: ListingFilterValue) => void
}

export default function ListingFilters({ value, brands, currency = 'USD', hrefFor, onChange }: Props) {
  const { t } = useI18n()
  const price = (major: number) => money(major * 100, currency).replace(/\.00$/, '')
  const rangeLabel = (r: { min: number; max: number }) =>
    !r.min ? t('Under {price}', { price: price(r.max) })
      : !r.max ? t('{price} and up', { price: price(r.min) })
        : `${price(r.min)} – ${price(r.max)}`

  const chip = (key: string, label: string, pressed: boolean, next: ListingFilterValue) => {
    const cls = `listingChip${pressed ? ' isOn' : ''}`
    return hrefFor
      ? <Link key={key} href={hrefFor(next)} className={cls} aria-current={pressed ? 'true' : undefined} scroll={false}>{label}</Link>
      : <button key={key} type="button" className={cls} aria-pressed={pressed} onClick={() => onChange?.(next)}>{label}</button>
  }

  const sameRange = (r: { min: number; max: number }) => Number(value.min || 0) === r.min && Number(value.max || 0) === r.max
  const activeBrand = brands.find(b => brandKey(b.name) === brandKey(value.brand))

  return (
    <div className="listingFilters" role="group" aria-label={t('Filter products')}>
      {PRICE_RANGES.map(r => {
        const on = sameRange(r)
        return chip(`p${r.min}-${r.max}`, rangeLabel(r), on, { ...value, min: on || !r.min ? undefined : String(r.min), max: on || !r.max ? undefined : String(r.max) })
      })}
      {chip('stock', t('In stock'), value.stock === 'in', { ...value, stock: value.stock === 'in' ? undefined : 'in' })}
      {chip('deal', t('On sale'), value.deal === '1', { ...value, deal: value.deal === '1' ? undefined : '1' })}
      {brands.length > 1 && (
        <label className={`listingBrand${activeBrand ? ' isOn' : ''}`}>
          <span className="srOnly">{t('Brand')}</span>
          <select
            value={activeBrand?.name || ''}
            onChange={e => {
              const next = { ...value, brand: e.target.value || undefined }
              if (onChange) onChange(next)
              else if (hrefFor) window.location.assign(hrefFor(next))
            }}
          >
            <option value="">{t('All brands')}</option>
            {brands.map(b => <option key={b.name} value={b.name}>{`${b.name} (${b.count})`}</option>)}
          </select>
        </label>
      )}
    </div>
  )
}

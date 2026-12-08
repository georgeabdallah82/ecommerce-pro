'use client'

// What the search box shows before anything is typed: the shopper's recent searches and the store's categories
// (only those with products), instead of a line of instructions. Used by the header search on computers and the
// search sheet on phones (components/store-nav-fixed.tsx).
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { useI18n } from '@/components/lang-provider'
import { useMenuCollections } from '@/components/market-chrome'
import { clearRecentSearches, readRecentSearches } from '@/lib/recent-searches'

export default function SearchSuggestions({ onPick }: { onPick?: () => void }) {
  const { t } = useI18n()
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => { setRecent(readRecentSearches()) }, [])
  const collections = (useMenuCollections(true) || []).filter(c => c.count > 0).slice(0, 8)
  if (!recent.length && !collections.length) return null
  return (
    <div className="searchSuggest">
      {recent.length > 0 && (
        <div className="searchSuggestGroup">
          <div className="searchSuggestHead">
            <span>{t('Recent searches')}</span>
            <button type="button" className="searchSuggestClear" onClick={() => { clearRecentSearches(); setRecent([]) }}>{t('Clear')}</button>
          </div>
          <ul className="searchSuggestRecent">
            {recent.map(q => (
              <li key={q}>
                <Link href={`/shop?q=${encodeURIComponent(q)}`} onClick={onPick}><Clock size={15} aria-hidden="true" /> <span>{q}</span></Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {collections.length > 0 && (
        <div className="searchSuggestGroup">
          <div className="searchSuggestHead"><span>{t('Shop by category')}</span></div>
          <div className="searchSuggestChips">
            {collections.map(c => <Link key={c.id} href={`/collections/${c.slug}`} className="searchSuggestChip" onClick={onPick}>{c.name}</Link>)}
          </div>
        </div>
      )}
    </div>
  )
}


'use client'

import { useEffect, useRef } from 'react'
import { trackSearch } from '@/lib/tracking-events'
import { saveRecentSearch } from '@/lib/recent-searches'

// Ads: reports a store search to the pixels when the shop shows search results, and keeps it as a recent search.
export function SearchTracker({ query }: { query: string }) {
  const tracked = useRef<string | null>(null)
  useEffect(() => {
    if (tracked.current === query) return
    tracked.current = query
    trackSearch(query)
    // Also shown under "Recent searches" the next time the search box opens (this browser only).
    saveRecentSearch(query)
  }, [query])
  return null
}

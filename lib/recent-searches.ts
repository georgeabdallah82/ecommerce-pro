// The shopper's last searches, kept in this browser only (never sent anywhere), shown when the search box opens
// empty (components/search-suggestions.tsx). Saved when the shop shows results for a search (components/search-tracker.tsx).

export const RECENT_SEARCHES_KEY = 'search.recent'
const MAX = 6

export function readRecentSearches(): string[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_KEY) || '[]')
    return Array.isArray(list) ? list.filter(x => typeof x === 'string' && x.trim()).slice(0, MAX) : []
  } catch { return [] }
}

// Newest first; the same words in another case count once.
export function nextRecentSearches(list: string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, ' ').slice(0, 80)
  if (!q) return list.slice(0, MAX)
  return [q, ...list.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX)
}

export function saveRecentSearch(query: string) {
  try { window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(nextRecentSearches(readRecentSearches(), query))) } catch { /* private mode */ }
}

export function clearRecentSearches() {
  try { window.localStorage.removeItem(RECENT_SEARCHES_KEY) } catch { /* private mode */ }
}

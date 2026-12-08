import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { shouldOfferPush, type PushOfferInput } from '@/lib/push-opt-in'
import { nextRecentSearches } from '@/lib/recent-searches'

// Search bar and push prompt (docs/search-and-push-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')
const base: PushOfferInput = { enabled: true, hasKey: true, supported: true, permission: 'default', subscribed: false, pathname: '/', dismissedAt: null, now: Date.UTC(2026, 11, 8) }

test('the push prompt waits for the cookie choice and for the visitor to show interest', () => {
  assert.equal(shouldOfferPush({ ...base, consentDecided: false, engaged: true }), false)
  assert.equal(shouldOfferPush({ ...base, consentDecided: true, engaged: false }), false)
  assert.equal(shouldOfferPush({ ...base, consentDecided: true, engaged: true }), true)
  const popup = read('components/push-opt-in.tsx')
  assert.match(popup, /window\.addEventListener\(COOKIE_CHANGED_EVENT, update\)/)
  assert.match(popup, /const engaged = views >= PUSH_PROMPT_MIN_VIEWS \|\| cartCount > 0/)
  assert.match(popup, /consentDecided,\n\s+engaged,\n\s+\}\)/)
})

test('recent searches: newest first, no repeats in another case, at most six', () => {
  assert.deepEqual(nextRecentSearches(['tissue', 'persil'], 'Persil '), ['Persil', 'tissue'])
  assert.deepEqual(nextRecentSearches([], '  dinner   set '), ['dinner set'])
  assert.deepEqual(nextRecentSearches(['a', 'b'], ''), ['a', 'b'])
  assert.equal(nextRecentSearches(['1', '2', '3', '4', '5', '6'], 'new').length, 6)
  assert.match(read('components/search-tracker.tsx'), /saveRecentSearch\(query\)/)
})

test('the search box: suggestions instead of instructions, a real form on phones, one focus ring', () => {
  const nav = read('components/store-nav-fixed.tsx')
  assert.doesNotMatch(nav, /Type a product name or keyword above/)
  assert.doesNotMatch(nav, /'Starter Kit'/)
  assert.match(nav, /\{!searchQuery\.trim\(\) && <SearchSuggestions onPick=\{\(\) => setDesktopSearchOpen\(false\)\}\/>\}/)
  assert.match(nav, /<form className="focalSearchHeader" action="\/shop" method="GET" role="search"/)
  assert.match(nav, /name="q"\n\s+type="search"\n\s+enterKeyHint="search"/)
  const suggest = read('components/search-suggestions.tsx')
  assert.match(suggest, /useMenuCollections\(true\) \|\| \[\]\)\.filter\(c => c\.count > 0\)/)
  const css = read('app/storefront-brand.css')
  assert.match(css, /\.aliNavSearchBar input:is\(:focus, :focus-visible\) \{ outline: none !important;/)
  assert.match(css, /\.mkHeaderLight \.aliNavSearchBar:focus-within \{ box-shadow: inset 0 0 0 2px var\(--br-red, #d7261e\), 0 0 0 4px/)
  assert.match(nav, /e\.preventDefault\(\)\n\s+const q = searchQuery\.trim\(\)\n\s+router\.push\(q \? `\/shop\?q=\$\{encodeURIComponent\(q\)\}` : '\/shop'\)\n\s+setSearch\(false\)/)
  assert.match(css, /html body\.mk \.aliNavSearchDropdown:empty \{ display: none; \}/)
})

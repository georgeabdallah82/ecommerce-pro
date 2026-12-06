import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addDeliveryDays, arrivalWindow, formatArrival, parseEta } from '@/lib/delivery-dates'

// Brand round 3 (docs/brand-round3-2026-12.md): dated delivery promise and "Order again" on the homepage.
const read = (path: string) => readFileSync(path, 'utf8')

test('delivery times the store writes as days are read as a range', () => {
  assert.deepEqual(parseEta('2–3 days'), { min: 2, max: 3 })
  assert.deepEqual(parseEta('3-5 days'), { min: 3, max: 5 })
  assert.deepEqual(parseEta('2 to 3 business days'), { min: 2, max: 3 })
  assert.deepEqual(parseEta('3 days'), { min: 3, max: 3 })
  assert.deepEqual(parseEta('Tomorrow'), { min: 1, max: 1 })
  assert.deepEqual(parseEta('٢–٣ أيام'), { min: 2, max: 3 })
  assert.deepEqual(parseEta('Within 24–48 hours'), { min: 1, max: 2 })
  assert.deepEqual(parseEta('Within 48 hours'), { min: 2, max: 2 })
  assert.deepEqual(parseEta('within 2 days'), { min: 2, max: 2 })
  assert.equal(parseEta('Next week'), null)
  assert.equal(parseEta(''), null)
  assert.equal(parseEta('5-2 days'), null)
})

test('delivery days skip Sundays', () => {
  const saturday = new Date(2026, 11, 5)
  assert.equal(addDeliveryDays(saturday, 1).getDate(), 7) // Sunday 6 skipped: Monday 7
  assert.equal(addDeliveryDays(saturday, 0).getDate(), 5)
  const w = arrivalWindow('2–3 days', saturday)!
  assert.deepEqual([w.first.getDate(), w.last.getDate()], [8, 9])
  assert.match(formatArrival(w, 'en'), /Tue 8.*Wed 9 Dec/)
  assert.equal(formatArrival(arrivalWindow('Tomorrow', saturday)!, 'en'), 'Mon 7 Dec')
})

test('the dates show on the product page and at checkout, worked out in the browser', () => {
  assert.match(read('components/delivery-promise.tsx'), /arrival \? t\('Arrives \{dates\}', \{ dates: arrival \}\) : eta/)
  const checkout = read('app/checkout/page.tsx')
  assert.match(checkout, /const areaArrival = useArrival\(areaEta\)/)
  assert.match(checkout, /const when = \(areaArrival && t\('Arrives \{dates\}'/)
  assert.match(read('components/use-arrival.ts'), /useEffect\(\(\) => \{\s*const w = arrivalWindow\(eta, new Date\(\)\)/)
  // The worker bundle must stay Latin-1: Arabic in the regex is written as \u escapes.
  const lines = read('lib/delivery-dates.ts').split('\n').filter(l => /\.match\(|\.replace\(/.test(l))
  for (const line of lines) assert.doesNotMatch(line, /[^\x00-\x7f]/)
})

test('"Order again" on the homepage: signed-in shoppers only, from their own orders', () => {
  const api = read('app/api/account/buy-again/route.ts')
  assert.match(api, /const user = await requireUser\(\)/)
  assert.match(api, /buyAgainItems\(user\.id, 8\)/)
  assert.match(api, /'Cache-Control': 'private, no-store'/)
  const strip = read('components/home-order-again.tsx')
  assert.match(strip, /if \(!shopper \|\| !items\.length\) return null/)
  assert.match(read('app/page.tsx'), /<HomeOrderAgain currency=/)
})

test('best sellers heading in sentence case', () => {
  assert.match(read('components/storefront-sections.tsx'), /<h2>\{s\.heading\|\|t\('Best sellers'\)\}<\/h2>/)
})

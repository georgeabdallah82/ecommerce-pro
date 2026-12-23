// A safety net for the real-database tests (tests/db/*.dbtest.ts).
//
// Prisma reads a filter value of `undefined` as "no filter". A cleanup like
//   db.user.deleteMany({ where: { id: cashier?.id } })
// run after a setup that failed before `cashier` was made deletes EVERY user, not none. That happened once (December
// 2026) on a local test database. guardWrites(db) returns the same client, except that deleteMany and updateMany
// refuse a filter that is missing, empty, or holds `undefined` anywhere, so such a mistake fails the test loudly
// instead of wiping a table. Only the test's own handle is wrapped: the code under test uses its own client as usual.

const GUARDED = new Set(['deleteMany', 'updateMany'])

// The path to the first `undefined` in a filter, or null when there is none.
export function undefinedIn(value: unknown, path = 'where'): string | null {
  if (value === undefined) return path
  if (value === null || typeof value !== 'object' || value instanceof Date) return null
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) { const hit = undefinedIn(value[i], `${path}[${i}]`); if (hit) return hit }
    return null
  }
  for (const [key, v] of Object.entries(value)) { const hit = undefinedIn(v, `${path}.${key}`); if (hit) return hit }
  return null
}

export function unsafeFilter(args: any): string | null {
  const where = args?.where
  if (where === undefined || where === null) return 'no filter (it would change every row)'
  if (typeof where === 'object' && !Array.isArray(where) && Object.keys(where).length === 0) return 'an empty filter (it would change every row)'
  const hole = undefinedIn(where)
  return hole ? `${hole} is undefined (Prisma would ignore it and change every row)` : null
}

export function guardWrites<T extends object>(db: T): T {
  const models = new Map<PropertyKey, any>()
  return new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof prop !== 'string' || prop.startsWith('$') || !value || typeof value !== 'object' || typeof (value as any).deleteMany !== 'function') {
        return typeof value === 'function' ? value.bind(target) : value
      }
      if (!models.has(prop)) {
        models.set(prop, new Proxy(value, {
          get(model, method, r) {
            const fn = Reflect.get(model, method, r)
            if (typeof fn !== 'function') return fn
            if (typeof method !== 'string' || !GUARDED.has(method)) return fn.bind(model)
            return (args: any) => {
              const problem = unsafeFilter(args)
              if (problem) throw new Error(`Refused ${prop}.${method}: ${problem}. Name what the test made.`)
              return fn.call(model, args)
            }
          },
        }))
      }
      return models.get(prop)
    },
  })
}

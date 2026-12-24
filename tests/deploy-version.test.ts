import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { GET } from '@/app/api/health/version/route'
import { isBlockedDuringMaintenance } from '@/lib/maintenance-paths'

// A deploy only counts once the live store says it runs the new commit (docs/deploy-check-2026-12.md).
const ci = readFileSync('.github/workflows/ci.yml', 'utf8')

describe('the live store reports the commit it runs', () => {
  it('answers with the uploaded commit, never cached', async () => {
    const before = process.env.BUILD_COMMIT
    try {
      process.env.BUILD_COMMIT = '9777dd56829c0312607d5f708310502985fb8b3d'
      const res = GET()
      assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0')
      assert.deepEqual(await res.json(), { commit: '9777dd56829c0312607d5f708310502985fb8b3d' })
    } finally {
      if (before === undefined) delete process.env.BUILD_COMMIT; else process.env.BUILD_COMMIT = before
    }
  })

  it('says null when no commit, or something that is not one, was uploaded', async () => {
    const before = process.env.BUILD_COMMIT
    try {
      delete process.env.BUILD_COMMIT
      assert.deepEqual(await GET().json(), { commit: null })
      process.env.BUILD_COMMIT = '<script>'
      assert.deepEqual(await GET().json(), { commit: null })
    } finally {
      if (before === undefined) delete process.env.BUILD_COMMIT; else process.env.BUILD_COMMIT = before
    }
  })

  it('still answers while the store is in maintenance mode', () => {
    assert.equal(isBlockedDuringMaintenance('/api/health/version', 'GET'), false)
  })
})

describe('the deploy waits for the live store to run its commit', () => {
  it('uploads the commit with the version', () => {
    assert.match(ci, /BUILD_COMMIT: process\.env\.GITHUB_SHA/)
  })

  it('checks the live store after deploying, and fails when it never matches', () => {
    const deploy = ci.indexOf('npx opennextjs-cloudflare deploy')
    const check = ci.indexOf('- name: Check the live store runs this commit')
    assert.ok(deploy > 0 && check > deploy, 'the check runs after the deploy')
    const step = ci.slice(check, check + 1200)
    assert.match(step, /\/api\/health\/version/)
    assert.match(step, /\[ "\$live" = "\$GITHUB_SHA" \]/)
    assert.match(step, /exit 1/)
  })
})

// Unit tests never touch a real database (scripts/unit-tests.mjs): a database address in the environment is dropped,
// so a run matches CI and can never write test orders into the database it points at.
describe('unit tests run on the in-memory store', () => {
  it('npm test drops the database addresses before running', () => {
    assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).scripts.test, 'node scripts/unit-tests.mjs')
    const runner = readFileSync('scripts/unit-tests.mjs', 'utf8')
    for (const key of ['DATABASE_URL', 'NEON_DATABASE_URL']) assert.match(runner, new RegExp(`'${key}'`))
    assert.match(runner, /delete env\[key\]/)
  })
})

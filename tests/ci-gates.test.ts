import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// What must pass before code reaches production (docs/production-hardening-2026-12.md).
const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
const staging = readFileSync('.github/workflows/postgres-staging.yml', 'utf8')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

describe('deploy gates', () => {
  it('lint is a real linter, not the type checker again', () => {
    assert.equal(pkg.scripts.lint, 'oxlint')
    assert.notEqual(pkg.scripts.lint, pkg.scripts.typecheck)
    assert.match(ci, /- name: Lint\n\s+run: npm run lint/)
  })
  it('the quality job lints, type-checks, tests, audits and builds the Cloudflare Worker', () => {
    for (const step of ['npm run lint', 'npm run typecheck', 'npm test', 'npm run backend:audit', 'npm audit --omit=dev', 'npm run build:cloudflare']) assert.ok(ci.includes(step), step)
  })
  it('deploy waits for the quality job and for the real-database journeys', () => {
    assert.match(ci, /deploy:[\s\S]*?needs: \[quality, staging\]/)
    assert.match(ci, /staging:[\s\S]*?uses: \.\/\.github\/workflows\/postgres-staging\.yml/)
    assert.match(staging, /\n  workflow_call:\n/)
  })
  it('the staging check runs the real-database concurrency tests', () => {
    assert.equal(pkg.scripts['test:db'], 'tsx --test "tests/db/*.dbtest.ts"')
    assert.match(staging, /- name: Real-database tests[\s\S]*?run: npm run test:db/)
  })
})

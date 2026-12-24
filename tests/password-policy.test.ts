import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { passwordProblem } from '@/lib/password-policy'

// The one rule for new passwords (lib/password-policy.ts, docs/security-hardening-2026-12.md).
describe('new passwords', () => {
  it('customers need 8, staff 12, nobody more than 128', () => {
    assert.match(passwordProblem('Short7!')!, /at least 8/)
    assert.equal(passwordProblem('Cedar-tree-81'), null)
    assert.match(passwordProblem('Cedar-tree8', { staff: true })!, /at least 12.*staff/)
    assert.equal(passwordProblem('Cedar-tree-81x', { staff: true }), null)
    assert.match(passwordProblem('x'.repeat(60) + 'Y'.repeat(69))!, /at most 128/)
  })
  it('refuses the most common passwords, with capitals or trailing digits, and the store\'s name', () => {
    for (const p of ['password', 'Password1', 'PASSWORD123!', 'qwertyuiop', 'Yallahaul2026', 'letmein!!', '12345678', '1234567890']) assert.ok(passwordProblem(p), p)
  })
  it('refuses one character repeated, keyboard runs and the email\'s own name', () => {
    assert.ok(passwordProblem('aaaaaaaaaa'))
    assert.ok(passwordProblem('abcdefghij'))
    assert.match(passwordProblem('georgia-2026-x', { email: 'georgia@example.com' })!, /email/)
    assert.equal(passwordProblem('blue-olive-tree', { email: 'sam@example.com' }), null, 'short email names are not checked')
  })
  it('every place that sets a password uses it', () => {
    for (const f of ['app/api/admin/users/route.ts', 'app/api/admin/customers/route.ts', 'app/api/auth/reset-password/route.ts', 'app/api/account/password/route.ts', 'app/account/register/server.ts']) {
      assert.match(readFileSync(f, 'utf8'), /passwordProblem\(/, f)
    }
  })
})

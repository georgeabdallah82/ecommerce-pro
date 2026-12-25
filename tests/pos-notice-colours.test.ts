import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The POS brand colour can be red, so only errors may be red: information is neutral and good news is green
// (docs/pos-retail-2026-12.md).
const css = readFileSync('components/pos-till.module.css', 'utf8')
const rule = (sel: string) => css.match(new RegExp(`\\n\\${sel} \\{([^}]*)\\}`))?.[1] ?? ''

test('POS info notices and account boxes are neutral, not the brand colour', () => {
  for (const sel of ['.noticeInfo', '.credit']) {
    assert.ok(rule(sel), `${sel} exists`)
    assert.doesNotMatch(rule(sel), /accent/, `${sel} does not use the brand colour`)
    assert.match(rule(sel), /background: var\(--soft\)/)
  }
})

test('POS good news is green, and errors stay red', () => {
  for (const sel of ['.couponOn', '.doneIcon']) assert.match(rule(sel), /background: var\(--success-soft\); color: var\(--success-on-soft\)/, sel)
  assert.match(rule('.noticeError'), /background: var\(--danger-soft\); color: var\(--danger\)/)
})

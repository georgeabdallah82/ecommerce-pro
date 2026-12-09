import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The admin order page wears the admin's soft glass look (components/order-detail-admin.module.css).
const css = readFileSync('components/order-detail-admin.module.css', 'utf8')
const tsx = readFileSync('components/order-detail-admin.tsx', 'utf8')

test('no hard black frames, square corners or spaced capitals', () => {
  assert.ok(!/border(-\w+)?:\s*2px solid var\(--admin-ink\)/.test(css))
  assert.ok(!css.includes('text-transform: uppercase'))
  assert.ok(css.includes('.menu, .panel, .action, .tracking, .stages, .closed, .risk {'))
  assert.ok(css.includes('background: var(--glass-panel, var(--admin-surface));'))
})

test('status pills are soft and rounded; the next step has a soft header', () => {
  assert.ok(css.includes('border: 0; border-radius: 999px;'))
  assert.ok(css.includes('.actionHead { display: grid; gap: 2px; padding: 16px 18px 14px; background: var(--admin-accent-soft); color: var(--admin-ink); }'))
})

test('progress: circles and a line; phones name only the current step', () => {
  assert.ok(tsx.includes('<span className={s.stageLabel}>{statusInfo(st).label}</span>'))
  assert.ok(css.includes('.stage:not(:last-child)::after'))
  assert.ok(css.includes('.stage:not(.stageNow) .stageLabel { position: absolute; width: 1px; height: 1px; overflow: hidden;'))
})

test('the main button no longer repeats the step number', () => {
  assert.ok(tsx.includes("{moving ? 'Saving…' : step.label}"))
  assert.ok(!tsx.includes('`3. ${step.label}`'))
})

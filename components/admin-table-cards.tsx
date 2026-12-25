'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

// Phone-friendly tables (docs/admin-phone-tables-2026-12.md). On a narrow screen, any admin table that is wider than
// the space it has turns into a stack of cards: each row a card, each cell labelled with its column's heading. Tables
// that already have their own phone layout (`cardTable`, `stack`), documents meant to print as they are
// (`data-keep-table`), and tables that fit are left alone. Labels come from the table's own headings, so screen
// readers still read a real table.

const PHONE = '(max-width: 760px)'
const SKIP = '[data-keep-table], [class*="cardTable"], [class*="stack"]'

function headings(table: HTMLTableElement): string[] {
  const row = table.tHead?.rows[table.tHead.rows.length - 1]
  if (!row) return []
  const out: string[] = []
  for (const cell of Array.from(row.cells)) {
    const text = (cell.textContent || '').replace(/\s+/g, ' ').trim()
    for (let i = 0; i < Math.max(1, cell.colSpan); i++) out.push(text)
  }
  return out
}

function label(table: HTMLTableElement) {
  const names = headings(table)
  if (!names.length) return false
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let col = 0
      for (const cell of Array.from(row.cells)) {
        const name = cell.colSpan > 1 && cell.colSpan >= names.length - 1 ? '' : names[col] || ''
        if (name) cell.setAttribute('data-col', name); else cell.removeAttribute('data-col')
        col += Math.max(1, cell.colSpan)
      }
    }
  }
  return true
}

function fits(table: HTMLTableElement) {
  const box = table.parentElement
  return !box || table.scrollWidth <= box.clientWidth + 2
}

export default function AdminTableCards() {
  const pathname = usePathname()
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.adminMain')
    if (!main) return
    const phone = window.matchMedia(PHONE)
    let frame = 0
    const run = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        for (const table of Array.from(main.querySelectorAll<HTMLTableElement>('table'))) {
          if (table.matches(SKIP) || table.closest('[data-keep-table]')) continue
          if (!phone.matches) { table.removeAttribute('data-auto-cards'); continue }
          if (table.hasAttribute('data-auto-cards')) { label(table); continue }
          // Measured as a table: only one too wide for its space becomes cards.
          if (!fits(table) && label(table)) table.setAttribute('data-auto-cards', '')
        }
      })
    }
    run()
    const observer = new MutationObserver(run)
    observer.observe(main, { childList: true, subtree: true })
    phone.addEventListener('change', run)
    window.addEventListener('resize', run)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); phone.removeEventListener('change', run); window.removeEventListener('resize', run) }
  }, [pathname])
  return null
}

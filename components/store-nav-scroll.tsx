'use client'

import { useEffect } from 'react'

// The store header sticks to the top of the screen (app/storefront-uplift.css). Once the page has
// scrolled it gets a shadow ("focalNavScrolled"). On phones it slims to its first row (menu, logo, search
// button, account, cart) while the shopper scrolls down, and the search box comes back as soon as they
// scroll up ("focalNavTucked"): the same rhythm as the WhatsApp button (components/market-chrome.tsx).
// CSS decides where tucking applies. The header keeps its height in the page and the search row is
// clipped away, so nothing below it jumps; --mk-tuck-cut is how much of its bottom that is.
export default function StoreNavScroll() {
  useEffect(() => {
    let last = window.scrollY
    let frame = 0
    const update = () => {
      frame = 0
      const nav = document.querySelector<HTMLElement>('.focalNav')
      if (!nav) return
      const y = window.scrollY
      nav.classList.toggle('focalNavScrolled', y > 8)
      if (y > last + 4 && y > nav.offsetHeight + 120) {
        // Measured while the search row still shows (the tucked header clips it, it does not remove it).
        const row = nav.classList.contains('focalNavTucked') ? null : nav.querySelector<HTMLElement>('.aliNavSearchWrap')
        if (row) nav.style.setProperty('--mk-tuck-cut', `${Math.max(0, Math.round(nav.getBoundingClientRect().bottom - row.getBoundingClientRect().top))}px`)
        nav.classList.add('focalNavTucked')
      }
      else if (y < last - 4 || y <= nav.offsetHeight) nav.classList.remove('focalNavTucked')
      last = y
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  return null
}

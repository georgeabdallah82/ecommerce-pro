'use client'
import { useEffect, type RefObject } from 'react'

// Keyboard behaviour for a pop-up panel (a drawer, a sheet, a menu) while `open` is true:
// - focus moves into it, to the first control (or the panel itself);
// - Tab and Shift+Tab go round its controls instead of wandering into the page behind;
// - when it closes, focus goes back to the button that opened it, so a keyboard or screen-reader user is not left
//   at the top of the page.
// Escape stays with each pop-up (they already close on it). Nothing here changes how a pop-up looks.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary'

export function focusableIn(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => !el.closest('[inert], [hidden]') && el.getClientRects().length > 0)
}

export function useDialogFocus(open: boolean, panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) (focusableIn(panel)[0] || panel).focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !panelRef.current) return
      const items = focusableIn(panelRef.current)
      if (!items.length) { e.preventDefault(); return }
      const first = items[0], last = items[items.length - 1]
      const active = document.activeElement
      if (!panelRef.current.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      // Back to the opener, unless the user already moved somewhere else on purpose (a link inside that navigated).
      if (opener && opener.isConnected && (!document.activeElement || document.activeElement === document.body || panel?.contains(document.activeElement))) opener.focus({ preventScroll: true })
    }
  }, [open, panelRef])
}

// Search actions (docs/admin-redesign-2026-12.md): "New bill", "Record payment" and the like open their page with
// ?open=<what>, and the page starts with that dialog open. Read once, as the dialog's first state (these pages load
// their data in the browser, so nothing differs between the server's page and the browser's).
export function openedFromSearch(what: string): boolean {
  if (typeof window === 'undefined') return false
  try { return new URLSearchParams(window.location.search).get('open') === what } catch { return false }
}

// Takes ?open=... off the address once used, so a reload or Back doesn't open the dialog again.
export function clearOpenParam() {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('open')) return
    url.searchParams.delete('open')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  } catch { /* history unavailable */ }
}

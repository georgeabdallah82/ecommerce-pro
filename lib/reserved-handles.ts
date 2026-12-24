// Top-level app/ route segments. A custom Page or Blog handle matching one of
// these would be permanently unreachable (Next.js always resolves a static
// route over a dynamic [handle] segment at the same level) -- reject it at
// creation time with a clear error instead of letting a merchant publish a
// page they can never actually visit.
export const RESERVED_HANDLES = new Set([
  'account', 'admin', 'admin-login', 'api', 'app', 'bill', 'blog', 'cart', 'checkout',
  'collections', 'driver', 'feeds', 'invoice', 'maintenance', 'order', 'orders', 'pay-invoice', 'pos', 'privacy-policy',
  'product', 'quote', 'receipt', 'refill', 'refund-policy', 'review', 'shop', 'stores', 'terms-of-service', 'theme-editor-preview', 'track', 'unsubscribe', 'wishlist', 'wholesale',
])

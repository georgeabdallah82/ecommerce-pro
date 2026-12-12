// The till receipt's settings keys and shapes (lib/pos-receipt.ts), with no server code: the admin's receipt form and
// the till's receipt panel use them in the browser.

export const RECEIPT_PAPERS = ['80', '58', 'A4'] as const
export type ReceiptPaper = typeof RECEIPT_PAPERS[number]
export const RECEIPT_KEYS = {
  name: 'pos.receipt.name', address: 'pos.receipt.address', phone: 'pos.receipt.phone', taxId: 'pos.receipt.taxId',
  header: 'pos.receipt.header', footer: 'pos.receipt.footer', policy: 'pos.receipt.policy', paper: 'pos.receipt.paper',
  showSku: 'pos.receipt.showSku', showLbpTotal: 'pos.receipt.showLbpTotal',
} as const
export const RECEIPT_DEFAULT_FOOTER = 'Thank you for shopping with us!'

export type ReceiptSettings = { name: string; logoUrl: string; address: string; phone: string; taxId: string; header: string; footer: string; policy: string; paper: ReceiptPaper; showSku: boolean; showLbpTotal: boolean }

export type ReceiptData = {
  orderId: string; number: string; createdAt: string; timezone: string; cashier: string; register: string | null
  store: Omit<ReceiptSettings, 'paper'>; paper: ReceiptPaper
  items: { name: string; sku: string; quantity: number; unitPrice: number; total: number }[]
  subtotal: number; discount: number; total: number; currency: string
  payments: { label: string; amount: number; lbp: number | null }[]
  received: { usd: number; lbp: number }; change: { currency: 'USD' | 'LBP'; cents: number; lbp: number }
  rate: number | null; lbpTotal: number | null
  customer: { name: string; phone: string } | null
  refunded: boolean; link: string
  returns: { at: string; amount: number; items: { name: string; quantity: number }[]; parts: { label: string; amount: number; lbp: number | null }[]; exchangeNumber: string | null }[]
  exchangeFrom: string | null
  // Gift cards sold on this sale: the customer's code and its value (docs/pos-retail-2026-12.md).
  giftCards: { code: string; amount: number }[]
}

'use client'

// The customer's receipt page (app/receipt/[id]): the browser's print, which also saves the receipt as a PDF.
export default function ReceiptPrintButton() {
  return <button type="button" onClick={() => window.print()} style={{ minHeight: 48, padding: '0 22px', borderRadius: 12, border: 0, background: '#0f5f4a', color: '#fff', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}>Print or save as PDF</button>
}

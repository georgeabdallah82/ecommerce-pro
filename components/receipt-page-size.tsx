'use client'

import { useEffect } from 'react'

// The printed page for a till receipt (components/pos-receipt.tsx). Thermal paper is a roll: the page is as wide as the
// paper and exactly as long as the receipt, measured just before printing (a fixed CSS size cannot say "as long as
// it needs"; "80mm auto" is not valid CSS and browsers print Letter instead). A4 is a normal page.
export default function ReceiptPageSize({ paper }: { paper: '80' | '58' | 'A4' }) {
  useEffect(() => {
    const STYLE_ID = 'receipt-page-size'
    const apply = () => {
      let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
      if (!style) { style = document.createElement('style'); style.id = STYLE_ID; document.head.appendChild(style) }
      if (paper === 'A4') { style.textContent = '@page { size: A4; margin: 14mm; }'; return }
      const receipt = document.querySelector('[data-receipt-printable]') as HTMLElement | null
      const mm = receipt ? Math.ceil(receipt.getBoundingClientRect().height / (96 / 25.4)) + 6 : 200
      style.textContent = `@page { size: ${paper}mm ${mm}mm; margin: 2mm 0; }`
    }
    apply()
    window.addEventListener('beforeprint', apply)
    return () => { window.removeEventListener('beforeprint', apply); document.getElementById(STYLE_ID)?.remove() }
  }, [paper])
  return null
}

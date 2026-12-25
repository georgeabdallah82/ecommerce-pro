// Invoices in Lebanese pounds (docs/lbp-invoices-2026-12.md), the arithmetic. No database here.
//
// An invoice "in pounds" is kept in the store's currency like any other (balances, the books, card payments) and
// shows every amount in pounds at the rate fixed on the day it was issued. Pounds received against it are turned
// back at that same rate, so paying exactly the pounds shown pays it off: rounding to the pound loses less than half a
// pound each way, far below one cent at any real rate.

export const lbpOf = (cents: number, rate: number) => Math.round(cents * rate / 100)
export const centsOfLbp = (lbp: number, rate: number) => Math.round(lbp * 100 / rate)
export const lbpText = (lbp: number) => `LBP ${lbp.toLocaleString('en-US')}`

// The invoice's amounts in pounds. The total is the sum of the parts as shown, so subtotal + VAT = total on paper.
export function lbpAmounts(p: { rate: number; subtotal: number; vatAmount: number; credited: number; paid: number; due: number }) {
  const subtotal = lbpOf(p.subtotal, p.rate), vat = lbpOf(p.vatAmount, p.rate)
  const total = subtotal + vat
  // Nothing paid or credited yet: what is due is exactly the total shown, to the pound.
  return { subtotal, vat, total, credited: lbpOf(p.credited, p.rate), paid: lbpOf(p.paid, p.rate), due: p.due === p.subtotal + p.vatAmount ? total : lbpOf(p.due, p.rate) }
}

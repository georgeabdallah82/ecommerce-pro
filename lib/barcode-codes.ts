// Barcodes on products and options (docs/pos-barcodes-2026-12.md), with no database: the admin's screens use them too.
// A retail barcode (EAN-8, UPC-A, EAN-13, GTIN-14) ends with a check digit worked out from the others, so a code
// typed with one digit wrong is caught. The shop's own codes are EAN-13 numbers starting with 20 to 29, the range
// kept for use inside one shop: they never clash with a maker's barcode on a box.

const isDigits = (code: string) => /^\d+$/.test(code)

// Looks like a retail barcode: only digits, 8, 12, 13 or 14 of them.
export function looksLikeGtin(code: string): boolean {
  return isDigits(code) && [8, 12, 13, 14].includes(code.length)
}

// The check digit for the digits before it (GS1: weights 3 and 1 from the right).
export function gtinCheckDigit(body: string): number {
  let sum = 0
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10
}

export function isValidGtin(code: string): boolean {
  return looksLikeGtin(code) && gtinCheckDigit(code.slice(0, -1)) === Number(code.slice(-1))
}

// A retail-looking code whose last digit is wrong: almost always a typing mistake.
export function gtinTypo(code: string | null | undefined): boolean {
  const c = String(code ?? '').trim()
  return looksLikeGtin(c) && !isValidGtin(c)
}

// The shop's own code number n: "200" + 9 digits + the check digit, e.g. 2000000000015 (n = 1).
export const IN_STORE_PREFIX = '200'
export const IN_STORE_MAX = 999_999_999
export function inStoreCode(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > IN_STORE_MAX) throw new Error('In-store barcode number out of range')
  const body = IN_STORE_PREFIX + String(n).padStart(9, '0')
  return body + gtinCheckDigit(body)
}
export function isInStoreCode(code: string | null | undefined): boolean {
  const c = String(code ?? '')
  return c.length === 13 && c.startsWith(IN_STORE_PREFIX) && isValidGtin(c)
}
export function inStoreNumber(code: string): number {
  return Number(code.slice(3, 12))
}

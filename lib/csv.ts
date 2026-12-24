// One way to write a spreadsheet cell, for every export (docs/security-hardening-2026-12.md). A cell that starts with
// = + - @, a tab or a carriage return is run as a formula by Excel, Sheets and LibreOffice ("CSV injection"): such
// text gets a leading quote. A plain number (-25.00) is not a formula and stays a number, so a spreadsheet can add up
// refunds and payments. Commas, quotes and line breaks are quoted the CSV way.
export function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value)
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-\d+(\.\d+)?$/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',')

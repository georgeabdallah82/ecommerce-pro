# Phone-friendly tables (December 2026)

On a phone (760px wide or less), an admin table that is wider than the space it has turns into cards: one card
per row, the row's first cell as the card's title, and every other value under its column's heading. Tables that
already fit are left as tables.

- It works on every admin page, including ones added later, without changing each page: `components/admin-table-cards.tsx`
  (mounted once in the admin layout) measures the tables on the page and labels each cell from the table's own
  headings; the look is in `app/admin/admin-overhaul.css` (`table[data-auto-cards]`).
- Tables that already have their own phone layout (the `cardTable` and `stack` styles) are not touched.
- Documents meant to print exactly as they are keep their tables: invoices, packing slips, receipts, payslips,
  charts' data tables and the spreadsheet import grid carry `data-keep-table`.
- The table stays a real table underneath, so screen readers read rows and headings as before.
- Rows of selection boxes and action buttons stay usable: a cell with buttons or links takes the card's full width,
  and inputs and selects fill their cell.

Tests: `tests/admin-home-timeline-tables.test.ts`.

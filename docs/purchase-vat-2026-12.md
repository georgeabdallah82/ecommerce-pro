# VAT on purchase order receipts (December 2026)

A supplier that charges VAT now has it on the bills that purchase order receipts make, so it reaches
VAT paid (account 1150) and the VAT summary for filing without retyping each bill.

## How it works

- **Set the rate on the order.** New purchase order: "Supplier's VAT %" next to the currency (like 11).
  An open order's details panel has the same field; "Save VAT" keeps a change. The rate is also sent
  with "Save received quantities" and "Mark fully received" if it was changed and not yet saved.
- **Each delivery's bill adds it.** When goods arrive, the bill (Payables) has the lines at the order's
  unit costs, as before, plus VAT = the rate on those lines, rounded to the cent. Bill total = lines + VAT.
- **Books.** Stock is valued at the order's unit costs, without the VAT. The VAT goes to VAT paid to
  reclaim, and the supplier is owed the full total (`billPosting`, lib/accounting.ts). Average cost
  (lib/stock-cost.ts) is unchanged: it uses the unit costs.
- **A changed rate applies from then on.** Bills already made keep their VAT. To correct one, void the
  bill and record it again by hand (Payables > New bill, with its VAT amount).
- No rate (empty or 0) bills without VAT, exactly as before. Existing orders start at 0.

## Rules

- 0 to 50%, up to two decimals (`vatFor`, lib/receivables.ts). The database refuses anything else
  (`PurchaseOrder_vat_range`).
- Setting the rate needs `purchaseOrders.manage`, like receiving. A change is in the audit log with the
  old and new rate (`purchase_order.updated`), and each bill's log entry has its VAT.

## Code

- `prisma/models/shopify-parity.prisma` PurchaseOrder.vatBps; migration `20261225160000_purchase_order_vat`.
- `lib/payables.ts` `receiptVat`; `lib/payables-server.ts` `billForReceipt`.
- `app/api/admin/purchase-orders/route.ts` (create) and `[id]/route.ts` (receive / set the rate).
- `components/purchase-order-form.tsx`, `components/purchase-order-detail.tsx`.
- Tests: `tests/payables.test.ts`, `tests/accounting.test.ts`, `tests/db/payables.dbtest.ts`.

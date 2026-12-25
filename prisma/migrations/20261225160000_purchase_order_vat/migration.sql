-- VAT on purchase order receipts (docs/purchase-vat-2026-12.md). Additive only: one column with a default and its range.
-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "vatBps" INTEGER NOT NULL DEFAULT 0;


ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_vat_range" CHECK ("vatBps" BETWEEN 0 AND 5000);

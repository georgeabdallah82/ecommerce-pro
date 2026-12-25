-- Invoices in Lebanese pounds (docs/lbp-invoices-2026-12.md). Additive: two columns with defaults and a range.
-- AlterTable
ALTER TABLE "CustomerInvoice" ADD COLUMN     "lbpRate" INTEGER;

-- AlterTable
ALTER TABLE "RepeatInvoice" ADD COLUMN     "inLbp" BOOLEAN NOT NULL DEFAULT false;


ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_lbp_rate" CHECK ("lbpRate" IS NULL OR "lbpRate" BETWEEN 1000 AND 10000000);

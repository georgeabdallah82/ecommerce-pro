-- VAT on supplier bills and customer invoices, and the VAT summary (docs/vat-summary-2026-12.md). Additive only:
-- new columns default 0, one new account, rules.
-- AlterTable
ALTER TABLE "CustomerInvoice" ADD COLUMN     "vatAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "vatBps" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "CustomerQuote" ADD COLUMN     "vatAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "vatBps" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "RepeatInvoice" ADD COLUMN     "vatAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "vatBps" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SupplierBill" ADD COLUMN     "vatAmount" INTEGER NOT NULL DEFAULT 0;


-- VAT paid to suppliers, reclaimed in the VAT return.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_vatinput',    '1150', 'VAT to reclaim',                'ASSET',   'vat_input')
ON CONFLICT DO NOTHING;

-- VAT is part of the total, never more; a rate from 0 to 50%.
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_vat_range" CHECK ("vatAmount" >= 0 AND "vatAmount" < "total");
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_vat_range" CHECK ("vatAmount" >= 0 AND "vatAmount" < "total" AND "vatBps" BETWEEN 0 AND 5000);
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_vat_range" CHECK ("vatAmount" >= 0 AND "vatAmount" < "total" AND "vatBps" BETWEEN 0 AND 5000);
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_vat_range" CHECK ("vatAmount" >= 0 AND "vatAmount" < "total" AND "vatBps" BETWEEN 0 AND 5000);

-- The VAT never changes once saved, like the total (the history rules of erp_payables, invoice_online_payment,
-- customer_quotes and repeat_invoices, with the VAT added).
CREATE OR REPLACE FUNCTION "payables_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier bills and payments are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBillLine' THEN
    RAISE EXCEPTION 'A supplier bill line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBill' THEN
    IF (NEW."number", NEW."supplierKey", NEW."currency", NEW."total", NEW."issuedOn", NEW."source", NEW."purchaseOrderId", NEW."vatAmount")
       IS DISTINCT FROM (OLD."number", OLD."supplierKey", OLD."currency", OLD."total", OLD."issuedOn", OLD."source", OLD."purchaseOrderId", OLD."vatAmount") THEN
      RAISE EXCEPTION 'A supplier bill''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF (NEW."number", NEW."supplierKey", NEW."currency", NEW."amount", NEW."paidOn", NEW."billId", NEW."method")
       IS DISTINCT FROM (OLD."number", OLD."supplierKey", OLD."currency", OLD."amount", OLD."paidOn", OLD."billId", OLD."method") THEN
      RAISE EXCEPTION 'A supplier payment''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "receivables_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Customer invoices are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerInvoiceLine' THEN
    RAISE EXCEPTION 'A customer invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL AND (NEW."reference", NEW."notes", NEW."voidedAt", NEW."voidedById", NEW."voidReason", NEW."createdById", NEW."clientRef")
     IS DISTINCT FROM (OLD."reference", OLD."notes", OLD."voidedAt", OLD."voidedById", OLD."voidReason", OLD."createdById", OLD."clientRef") THEN
    RAISE EXCEPTION 'This invoice was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."dueOn", NEW."vatBps", NEW."vatAmount")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."dueOn", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A customer invoice''s amount, customer and dates cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "quotes_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotes are never deleted; cancel them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerQuoteLine' THEN
    RAISE EXCEPTION 'A quote line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."validUntil", NEW."vatBps", NEW."vatAmount")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."validUntil", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A quote''s amount, customer and dates cannot change; cancel it and make a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' AND (NEW."status", NEW."invoiceId", NEW."respondedAt", NEW."declineReason")
     IS DISTINCT FROM (OLD."status", OLD."invoiceId", OLD."respondedAt", OLD."declineReason") THEN
    RAISE EXCEPTION 'This quote was already answered' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "repeat_invoices_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Repeat invoices are never deleted; end them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'RepeatInvoiceLine' THEN
    RAISE EXCEPTION 'A repeat invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."userId", NEW."currency", NEW."total", NEW."everyMonths", NEW."dayOfMonth", NEW."vatBps", NEW."vatAmount") IS DISTINCT FROM (OLD."userId", OLD."currency", OLD."total", OLD."everyMonths", OLD."dayOfMonth", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A repeat invoice''s customer, amount and schedule cannot change; end it and set up a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'ended' AND NEW."status" <> 'ended' THEN
    RAISE EXCEPTION 'An ended repeat invoice stays ended' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

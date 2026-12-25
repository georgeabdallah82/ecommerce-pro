-- Returns to suppliers (docs/supplier-returns-2026-12.md). Additive: two new tables and their rules, one more table in the
-- books' closed-month rule, and the supplier payment approval skipping a return's credit (no money leaves).
-- CreateTable
CREATE TABLE "SupplierReturn" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "vatAmount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "issuedOn" TIMESTAMP(3) NOT NULL,
    "locationId" TEXT,
    "refundMethod" TEXT,
    "refundAmount" INTEGER NOT NULL DEFAULT 0,
    "paymentId" TEXT,
    "createdById" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierReturnLine" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "billLineId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "SupplierReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierReturn_number_key" ON "SupplierReturn"("number");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierReturn_paymentId_key" ON "SupplierReturn"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierReturn_clientRef_key" ON "SupplierReturn"("clientRef");

-- CreateIndex
CREATE INDEX "SupplierReturn_billId_idx" ON "SupplierReturn"("billId");

-- CreateIndex
CREATE INDEX "SupplierReturn_supplierKey_issuedOn_idx" ON "SupplierReturn"("supplierKey", "issuedOn");

-- CreateIndex
CREATE INDEX "SupplierReturnLine_returnId_idx" ON "SupplierReturnLine"("returnId");

-- CreateIndex
CREATE INDEX "SupplierReturnLine_billLineId_idx" ON "SupplierReturnLine"("billLineId");

-- AddForeignKey
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SupplierPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SupplierReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_amounts" CHECK ("total" > 0 AND "vatAmount" >= 0 AND "vatAmount" < "total" AND "refundAmount" >= 0 AND "refundAmount" <= "total");
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_refund_method" CHECK (("refundAmount" = 0 AND "refundMethod" IS NULL) OR ("refundAmount" > 0 AND "refundMethod" IN ('CASH', 'BANK_TRANSFER', 'CARD')));
-- The credit row exists exactly when not everything was paid back in money.
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_credit_row" CHECK (("paymentId" IS NULL) = ("refundAmount" = "total"));
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_has_reason" CHECK (length(btrim("reason")) >= 3);
ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_amounts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND "total" = "quantity" * "unitCost");

-- Never changed or deleted: a return made by mistake is answered by a new bill.
CREATE FUNCTION "supplier_returns_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Supplier returns are never changed or deleted' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "SupplierReturn_keep_history" BEFORE UPDATE OR DELETE ON "SupplierReturn" FOR EACH ROW EXECUTE FUNCTION "supplier_returns_keep_history"();
CREATE TRIGGER "SupplierReturnLine_keep_history" BEFORE UPDATE OR DELETE ON "SupplierReturnLine" FOR EACH ROW EXECUTE FUNCTION "supplier_returns_keep_history"();

-- A bill line is never returned more times than it was billed, and only from its own bill.
CREATE FUNCTION "supplier_return_line_fits"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE billed int; done int; ok boolean;
BEGIN
  SELECT l."quantity", l."billId" = r."billId" INTO billed, ok FROM "SupplierBillLine" l, "SupplierReturn" r WHERE l."id" = NEW."billLineId" AND r."id" = NEW."returnId";
  IF billed IS NULL OR NOT ok THEN RAISE EXCEPTION 'A returned line must come from the return''s own bill' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM "SupplierBillLine" WHERE "id" = NEW."billLineId" FOR UPDATE;
  SELECT COALESCE(SUM("quantity"), 0) INTO done FROM "SupplierReturnLine" WHERE "billLineId" = NEW."billLineId";
  IF done + NEW."quantity" > billed THEN RAISE EXCEPTION 'More than was billed cannot be returned' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SupplierReturnLine_fits" BEFORE INSERT ON "SupplierReturnLine" FOR EACH ROW EXECUTE FUNCTION "supplier_return_line_fits"();

-- A return's credit is not money leaving: no payment approval, and it is never voided (it goes with the return).
CREATE OR REPLACE FUNCTION "gate_supplier_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  IF NEW."method" = 'RETURN' THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'supplier_payment';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('supplier_payment', NEW."supplierKey", NEW."amount", 'a supplier payment this large');
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION "supplier_return_credit_final"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A return''s credit is never voided' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "SupplierPayment_return_final" BEFORE UPDATE ON "SupplierPayment" FOR EACH ROW WHEN (OLD."method" = 'RETURN') EXECUTE FUNCTION "supplier_return_credit_final"();
-- A bill with goods returned from it is not voided: the return is history that points at it.
CREATE FUNCTION "supplier_bill_has_returns"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."voidedAt" IS NOT NULL AND OLD."voidedAt" IS NULL AND EXISTS (SELECT 1 FROM "SupplierReturn" WHERE "billId" = NEW."id") THEN
    RAISE EXCEPTION 'Goods were returned from this bill, so it cannot be voided' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SupplierBill_returns_block_void" BEFORE UPDATE OF "voidedAt" ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION "supplier_bill_has_returns"();

-- No return dated in a month whose books are closed: one more table for the books' own rule.
CREATE OR REPLACE FUNCTION "refuse_closed_month"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
  ELSIF TG_TABLE_NAME = 'SupplierBill' OR TG_TABLE_NAME = 'CustomerInvoice' OR TG_TABLE_NAME = 'CreditNote' OR TG_TABLE_NAME = 'SupplierReturn' THEN
    d := NEW."issuedOn"::date;
  ELSE
    d := NEW."paidOn"::date;
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(d, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(d, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SupplierReturn_open_month" BEFORE INSERT ON "SupplierReturn" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();

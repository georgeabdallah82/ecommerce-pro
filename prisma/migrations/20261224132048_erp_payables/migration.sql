-- Supplier bills and payables (docs/erp-payables-2026-12.md). Additive only: three new tables and one enum, no change
-- to any existing table or row.
-- CreateEnum
CREATE TYPE "SupplierBillSource" AS ENUM ('PURCHASE_ORDER', 'MANUAL');

-- CreateTable
CREATE TABLE "SupplierBill" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "source" "SupplierBillSource" NOT NULL DEFAULT 'MANUAL',
    "purchaseOrderId" TEXT,
    "reference" TEXT,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "issuedOn" TIMESTAMP(3) NOT NULL,
    "dueOn" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierBillLine" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "SupplierBillLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierPayment" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "billId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "paidOn" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_number_key" ON "SupplierBill"("number");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_clientRef_key" ON "SupplierBill"("clientRef");

-- CreateIndex
CREATE INDEX "SupplierBill_supplierKey_issuedOn_idx" ON "SupplierBill"("supplierKey", "issuedOn");

-- CreateIndex
CREATE INDEX "SupplierBill_purchaseOrderId_idx" ON "SupplierBill"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "SupplierBill_dueOn_idx" ON "SupplierBill"("dueOn");

-- CreateIndex
CREATE INDEX "SupplierBillLine_billId_idx" ON "SupplierBillLine"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierPayment_number_key" ON "SupplierPayment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierPayment_clientRef_key" ON "SupplierPayment"("clientRef");

-- CreateIndex
CREATE INDEX "SupplierPayment_supplierKey_paidOn_idx" ON "SupplierPayment"("supplierKey", "paidOn");

-- CreateIndex
CREATE INDEX "SupplierPayment_billId_idx" ON "SupplierPayment"("billId");

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money rules the database keeps by itself, whatever the code does.
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_total_positive" CHECK ("total" > 0);
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_due_after_issue" CHECK ("dueOn" >= "issuedOn");
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_void_has_reason" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_amounts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND "total" = "quantity" * "unitCost");
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_void_has_reason" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));

-- Bills, their lines and payments are never deleted, and once saved only voiding (once) may change them: a wrong one
-- is voided with a reason and stays on the supplier's statement.
CREATE FUNCTION "payables_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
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
    IF (NEW."number", NEW."supplierKey", NEW."currency", NEW."total", NEW."issuedOn", NEW."source", NEW."purchaseOrderId")
       IS DISTINCT FROM (OLD."number", OLD."supplierKey", OLD."currency", OLD."total", OLD."issuedOn", OLD."source", OLD."purchaseOrderId") THEN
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

CREATE TRIGGER "SupplierBill_keep_history" BEFORE UPDATE OR DELETE ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION "payables_keep_history"();
CREATE TRIGGER "SupplierBillLine_keep_history" BEFORE UPDATE OR DELETE ON "SupplierBillLine" FOR EACH ROW EXECUTE FUNCTION "payables_keep_history"();
CREATE TRIGGER "SupplierPayment_keep_history" BEFORE UPDATE OR DELETE ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION "payables_keep_history"();

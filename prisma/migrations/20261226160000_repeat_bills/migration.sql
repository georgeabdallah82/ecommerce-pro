-- Repeat supplier bills (docs/repeat-bills-2026-12.md): rent and other regular bills, made as ordinary supplier bills
-- by the morning job. A new table; nothing existing changes.

-- CreateTable
CREATE TABLE "RepeatBill" (
    "id" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "vatAmount" INTEGER NOT NULL DEFAULT 0,
    "everyMonths" INTEGER NOT NULL,
    "dayOfMonth" INTEGER NOT NULL,
    "nextOn" TIMESTAMP(3) NOT NULL,
    "endOn" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "reference" TEXT,
    "notes" TEXT,
    "issuedCount" INTEGER NOT NULL DEFAULT 0,
    "lastBillId" TEXT,
    "lastError" TEXT,
    "createdById" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepeatBill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RepeatBill_clientRef_key" ON "RepeatBill"("clientRef");

-- CreateIndex
CREATE INDEX "RepeatBill_status_nextOn_idx" ON "RepeatBill"("status", "nextOn");

-- CreateIndex
CREATE INDEX "RepeatBill_supplierKey_idx" ON "RepeatBill"("supplierKey");


-- The rules the database keeps by itself.
ALTER TABLE "RepeatBill" ADD CONSTRAINT "RepeatBill_total_positive" CHECK ("total" > 0);
ALTER TABLE "RepeatBill" ADD CONSTRAINT "RepeatBill_vat_within_total" CHECK ("vatAmount" >= 0 AND "vatAmount" < "total");
ALTER TABLE "RepeatBill" ADD CONSTRAINT "RepeatBill_every_known" CHECK ("everyMonths" IN (1, 3, 6, 12));
ALTER TABLE "RepeatBill" ADD CONSTRAINT "RepeatBill_day_in_every_month" CHECK ("dayOfMonth" BETWEEN 1 AND 28);
ALTER TABLE "RepeatBill" ADD CONSTRAINT "RepeatBill_status_known" CHECK ("status" IN ('active', 'paused', 'ended'));

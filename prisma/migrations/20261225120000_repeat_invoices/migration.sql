-- Repeat invoices (docs/repeat-invoices-2026-12.md). Additive only: two new tables and their rules.
-- CreateTable
CREATE TABLE "RepeatInvoice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "everyMonths" INTEGER NOT NULL,
    "dayOfMonth" INTEGER NOT NULL,
    "nextOn" TIMESTAMP(3) NOT NULL,
    "endOn" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "sendEmail" BOOLEAN NOT NULL DEFAULT true,
    "reference" TEXT,
    "notes" TEXT,
    "issuedCount" INTEGER NOT NULL DEFAULT 0,
    "lastInvoiceId" TEXT,
    "lastError" TEXT,
    "createdById" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepeatInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepeatInvoiceLine" (
    "id" TEXT NOT NULL,
    "repeatId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "productId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "RepeatInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RepeatInvoice_clientRef_key" ON "RepeatInvoice"("clientRef");

-- CreateIndex
CREATE INDEX "RepeatInvoice_status_nextOn_idx" ON "RepeatInvoice"("status", "nextOn");

-- CreateIndex
CREATE INDEX "RepeatInvoice_userId_idx" ON "RepeatInvoice"("userId");

-- CreateIndex
CREATE INDEX "RepeatInvoiceLine_repeatId_idx" ON "RepeatInvoiceLine"("repeatId");

-- AddForeignKey
ALTER TABLE "RepeatInvoiceLine" ADD CONSTRAINT "RepeatInvoiceLine_repeatId_fkey" FOREIGN KEY ("repeatId") REFERENCES "RepeatInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_total_positive" CHECK ("total" > 0);
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_every" CHECK ("everyMonths" IN (1, 3, 6, 12));
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_day" CHECK ("dayOfMonth" BETWEEN 1 AND 28);
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_status_known" CHECK ("status" IN ('active', 'paused', 'ended'));
ALTER TABLE "RepeatInvoiceLine" ADD CONSTRAINT "RepeatInvoiceLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" = "quantity" * "unitPrice");
-- The lines and amount are fixed once saved (a new amount is a new repeat); nothing is deleted.
CREATE FUNCTION "repeat_invoices_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Repeat invoices are never deleted; end them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'RepeatInvoiceLine' THEN
    RAISE EXCEPTION 'A repeat invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."userId", NEW."currency", NEW."total", NEW."everyMonths", NEW."dayOfMonth") IS DISTINCT FROM (OLD."userId", OLD."currency", OLD."total", OLD."everyMonths", OLD."dayOfMonth") THEN
    RAISE EXCEPTION 'A repeat invoice''s customer, amount and schedule cannot change; end it and set up a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'ended' AND NEW."status" <> 'ended' THEN
    RAISE EXCEPTION 'An ended repeat invoice stays ended' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RepeatInvoice_keep_history" BEFORE UPDATE OR DELETE ON "RepeatInvoice" FOR EACH ROW EXECUTE FUNCTION "repeat_invoices_keep_history"();
CREATE TRIGGER "RepeatInvoiceLine_keep_history" BEFORE UPDATE OR DELETE ON "RepeatInvoiceLine" FOR EACH ROW EXECUTE FUNCTION "repeat_invoices_keep_history"();

-- Credit notes (docs/credit-notes-2026-12.md). Additive only: two new tables and their rules.
-- CreateTable
CREATE TABLE "CreditNote" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "vatBps" INTEGER NOT NULL DEFAULT 0,
    "vatAmount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "issuedOn" TIMESTAMP(3) NOT NULL,
    "payoutMethod" TEXT,
    "payoutAmount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditNoteLine" (
    "id" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "CreditNoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_number_key" ON "CreditNote"("number");

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_clientRef_key" ON "CreditNote"("clientRef");

-- CreateIndex
CREATE INDEX "CreditNote_invoiceId_idx" ON "CreditNote"("invoiceId");

-- CreateIndex
CREATE INDEX "CreditNote_userId_issuedOn_idx" ON "CreditNote"("userId", "issuedOn");

-- CreateIndex
CREATE INDEX "CreditNoteLine_creditNoteId_idx" ON "CreditNoteLine"("creditNoteId");

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNoteLine" ADD CONSTRAINT "CreditNoteLine_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "CreditNote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_amounts" CHECK ("total" > 0 AND "vatAmount" >= 0 AND "vatAmount" < "total" AND "vatBps" BETWEEN 0 AND 5000 AND "payoutAmount" >= 0 AND "payoutAmount" <= "total");
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_payout_method" CHECK (("payoutAmount" = 0 AND "payoutMethod" IS NULL) OR ("payoutAmount" > 0 AND "payoutMethod" IN ('CASH', 'BANK_TRANSFER', 'CARD')));
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_has_reason" CHECK (length(btrim("reason")) >= 3);
ALTER TABLE "CreditNoteLine" ADD CONSTRAINT "CreditNoteLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" = "quantity" * "unitPrice");
-- Never changed or deleted: a wrong credit note is answered by an invoice for the difference.
CREATE FUNCTION "credit_notes_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Credit notes are never changed or deleted' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "CreditNote_keep_history" BEFORE UPDATE OR DELETE ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION "credit_notes_keep_history"();
CREATE TRIGGER "CreditNoteLine_keep_history" BEFORE UPDATE OR DELETE ON "CreditNoteLine" FOR EACH ROW EXECUTE FUNCTION "credit_notes_keep_history"();
-- No credit note dated in a month whose books are closed: one more table for the books' own rule.
CREATE OR REPLACE FUNCTION "refuse_closed_month"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
  ELSIF TG_TABLE_NAME = 'SupplierBill' OR TG_TABLE_NAME = 'CustomerInvoice' OR TG_TABLE_NAME = 'CreditNote' THEN
    d := NEW."issuedOn"::date;
  ELSE
    d := NEW."paidOn"::date;
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(d, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(d, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CreditNote_open_month" BEFORE INSERT ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();

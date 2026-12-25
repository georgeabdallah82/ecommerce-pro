-- Transfer receipts sent from an invoice's link (docs/invoice-transfer-proof-2026-12.md). Additive only: one new table.
-- CreateTable
CREATE TABLE "InvoicePaymentProof" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "statedAmount" INTEGER,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "amount" INTEGER,
    "entryId" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoicePaymentProof_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePaymentProof_key_key" ON "InvoicePaymentProof"("key");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePaymentProof_entryId_key" ON "InvoicePaymentProof"("entryId");

-- CreateIndex
CREATE INDEX "InvoicePaymentProof_invoiceId_createdAt_idx" ON "InvoicePaymentProof"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "InvoicePaymentProof_status_createdAt_idx" ON "InvoicePaymentProof"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "InvoicePaymentProof" ADD CONSTRAINT "InvoicePaymentProof_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself: a known status; approved means an amount and its account entry.
ALTER TABLE "InvoicePaymentProof" ADD CONSTRAINT "InvoicePaymentProof_status_known" CHECK ("status" IN ('waiting', 'approved', 'rejected'));
ALTER TABLE "InvoicePaymentProof" ADD CONSTRAINT "InvoicePaymentProof_approved_has_entry" CHECK (("status" = 'approved') = ("entryId" IS NOT NULL AND "amount" IS NOT NULL AND "amount" > 0));
ALTER TABLE "InvoicePaymentProof" ADD CONSTRAINT "InvoicePaymentProof_stated_positive" CHECK ("statedAmount" IS NULL OR "statedAmount" > 0);
-- Once checked, a receipt stays as it was decided.
CREATE FUNCTION "invoice_proof_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."status" <> 'waiting' THEN
    RAISE EXCEPTION 'A checked transfer receipt is never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" <> 'waiting' AND (NEW."status", NEW."amount", NEW."entryId") IS DISTINCT FROM (OLD."status", OLD."amount", OLD."entryId") THEN
    RAISE EXCEPTION 'This transfer receipt was already checked' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "InvoicePaymentProof_keep_history" BEFORE UPDATE OR DELETE ON "InvoicePaymentProof" FOR EACH ROW EXECUTE FUNCTION "invoice_proof_keep_history"();

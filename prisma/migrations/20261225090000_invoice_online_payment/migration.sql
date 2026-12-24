-- Customers pay an invoice by card from its private link, and staff control that link
-- (docs/invoice-online-payment-2026-12.md). Additive only: three new columns with defaults, one new table, rules.
-- AlterTable
ALTER TABLE "CustomerInvoice" ADD COLUMN     "linkExpiresOn" TIMESTAMP(3),
ADD COLUMN     "linkOffAt" TIMESTAMP(3),
ADD COLUMN     "linkVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "InvoicePayment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "gatewayRef" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sessionId" TEXT,
    "successIndicator" TEXT,
    "entryId" TEXT,
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "InvoicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePayment_gatewayRef_key" ON "InvoicePayment"("gatewayRef");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePayment_entryId_key" ON "InvoicePayment"("entryId");

-- CreateIndex
CREATE INDEX "InvoicePayment_invoiceId_createdAt_idx" ON "InvoicePayment"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "InvoicePayment_status_createdAt_idx" ON "InvoicePayment"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_status_known" CHECK ("status" IN ('pending', 'paid', 'failed', 'review'));
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_paid_has_entry" CHECK (("status" = 'paid') = ("entryId" IS NOT NULL));
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_link_version" CHECK ("linkVersion" >= 0);
-- A paid attempt stays paid, with its amount and entry; nothing is deleted.
CREATE FUNCTION "invoice_payment_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoice payments are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."invoiceId", NEW."userId", NEW."gatewayRef", NEW."amount", NEW."currency") IS DISTINCT FROM (OLD."invoiceId", OLD."userId", OLD."gatewayRef", OLD."amount", OLD."currency") THEN
    RAISE EXCEPTION 'An invoice payment''s invoice and amount cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'paid' AND (NEW."status", NEW."entryId") IS DISTINCT FROM (OLD."status", OLD."entryId") THEN
    RAISE EXCEPTION 'A paid invoice payment stays paid' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InvoicePayment_keep_history" BEFORE UPDATE OR DELETE ON "InvoicePayment" FOR EACH ROW EXECUTE FUNCTION "invoice_payment_keep_history"();

-- An invoice's link can still be turned off, given an end date or renewed after the invoice is voided; nothing else
-- about a voided invoice changes (erp_receivables).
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
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."dueOn")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."dueOn") THEN
    RAISE EXCEPTION 'A customer invoice''s amount, customer and dates cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

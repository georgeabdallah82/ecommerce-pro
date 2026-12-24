-- Quotes that become invoices (docs/customer-quotes-2026-12.md). Additive only: two new tables and their rules.
-- CreateTable
CREATE TABLE "CustomerQuote" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "issuedOn" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT,
    "respondedAt" TIMESTAMP(3),
    "respondedById" TEXT,
    "declineReason" TEXT,
    "invoiceId" TEXT,
    "linkVersion" INTEGER NOT NULL DEFAULT 0,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerQuoteLine" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "productId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "CustomerQuoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerQuote_number_key" ON "CustomerQuote"("number");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerQuote_invoiceId_key" ON "CustomerQuote"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerQuote_clientRef_key" ON "CustomerQuote"("clientRef");

-- CreateIndex
CREATE INDEX "CustomerQuote_userId_issuedOn_idx" ON "CustomerQuote"("userId", "issuedOn");

-- CreateIndex
CREATE INDEX "CustomerQuote_status_validUntil_idx" ON "CustomerQuote"("status", "validUntil");

-- CreateIndex
CREATE INDEX "CustomerQuoteLine_quoteId_idx" ON "CustomerQuoteLine"("quoteId");

-- AddForeignKey
ALTER TABLE "CustomerQuoteLine" ADD CONSTRAINT "CustomerQuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "CustomerQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_total_positive" CHECK ("total" > 0);
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_valid_after_issue" CHECK ("validUntil" >= "issuedOn");
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_status_known" CHECK ("status" IN ('OPEN', 'ACCEPTED', 'DECLINED', 'CANCELLED'));
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_accepted_has_invoice" CHECK (("status" = 'ACCEPTED') = ("invoiceId" IS NOT NULL));
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_link_version" CHECK ("linkVersion" >= 0);
ALTER TABLE "CustomerQuoteLine" ADD CONSTRAINT "CustomerQuoteLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" = "quantity" * "unitPrice");

-- Quotes and their lines are never deleted; the amounts never change; once answered (accepted, declined, cancelled)
-- only the link can still change.
CREATE FUNCTION "quotes_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotes are never deleted; cancel them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerQuoteLine' THEN
    RAISE EXCEPTION 'A quote line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."validUntil")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."validUntil") THEN
    RAISE EXCEPTION 'A quote''s amount, customer and dates cannot change; cancel it and make a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' AND (NEW."status", NEW."invoiceId", NEW."respondedAt", NEW."declineReason")
     IS DISTINCT FROM (OLD."status", OLD."invoiceId", OLD."respondedAt", OLD."declineReason") THEN
    RAISE EXCEPTION 'This quote was already answered' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerQuote_keep_history" BEFORE UPDATE OR DELETE ON "CustomerQuote" FOR EACH ROW EXECUTE FUNCTION "quotes_keep_history"();
CREATE TRIGGER "CustomerQuoteLine_keep_history" BEFORE UPDATE OR DELETE ON "CustomerQuoteLine" FOR EACH ROW EXECUTE FUNCTION "quotes_keep_history"();

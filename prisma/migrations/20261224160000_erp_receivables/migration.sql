-- Customer invoices and receivables (docs/erp-receivables-2026-12.md). Additive only: two new tables, two new columns
-- with defaults (payment terms, an entry's invoice), one new account (Bad debts), and rules the database keeps.
-- AlterTable
ALTER TABLE "CustomerAccount" ADD COLUMN     "termsDays" INTEGER NOT NULL DEFAULT 30;

-- AlterTable
ALTER TABLE "CustomerAccountEntry" ADD COLUMN     "invoiceId" TEXT;

-- CreateTable
CREATE TABLE "CustomerInvoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "issuedOn" TIMESTAMP(3) NOT NULL,
    "dueOn" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "productId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "CustomerInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerInvoice_number_key" ON "CustomerInvoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerInvoice_clientRef_key" ON "CustomerInvoice"("clientRef");

-- CreateIndex
CREATE INDEX "CustomerInvoice_userId_issuedOn_idx" ON "CustomerInvoice"("userId", "issuedOn");

-- CreateIndex
CREATE INDEX "CustomerInvoice_dueOn_idx" ON "CustomerInvoice"("dueOn");

-- CreateIndex
CREATE INDEX "CustomerInvoiceLine_invoiceId_idx" ON "CustomerInvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX "CustomerAccountEntry_invoiceId_idx" ON "CustomerAccountEntry"("invoiceId");

-- AddForeignKey
ALTER TABLE "CustomerInvoiceLine" ADD CONSTRAINT "CustomerInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Money rules the database keeps by itself, whatever the code does.
ALTER TABLE "CustomerAccount" ADD CONSTRAINT "CustomerAccount_terms_range" CHECK ("termsDays" >= 0 AND "termsDays" <= 365);
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_total_positive" CHECK ("total" > 0);
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_due_after_issue" CHECK ("dueOn" >= "issuedOn");
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_void_has_reason" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));
ALTER TABLE "CustomerInvoiceLine" ADD CONSTRAINT "CustomerInvoiceLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" = "quantity" * "unitPrice");
-- A write-off only ever takes money off what the customer owes.
ALTER TABLE "CustomerAccountEntry" ADD CONSTRAINT "CustomerAccountEntry_writeoff_negative" CHECK ("type" <> 'WRITE_OFF' OR "amount" < 0) NOT VALID;

-- Invoices and their lines are never deleted, and once saved only voiding (once) may change them.
CREATE FUNCTION "receivables_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Customer invoices are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerInvoiceLine' THEN
    RAISE EXCEPTION 'A customer invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This invoice was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."dueOn")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."dueOn") THEN
    RAISE EXCEPTION 'A customer invoice''s amount, customer and dates cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerInvoice_keep_history" BEFORE UPDATE OR DELETE ON "CustomerInvoice" FOR EACH ROW EXECUTE FUNCTION "receivables_keep_history"();
CREATE TRIGGER "CustomerInvoiceLine_keep_history" BEFORE UPDATE OR DELETE ON "CustomerInvoiceLine" FOR EACH ROW EXECUTE FUNCTION "receivables_keep_history"();

-- An account entry's money never changes once written (a correction is a new entry). The code never updates one.
CREATE FUNCTION "account_entry_keep_money"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."userId", NEW."type", NEW."amount", NEW."currency", NEW."invoiceId", NEW."createdAt")
     IS DISTINCT FROM (OLD."userId", OLD."type", OLD."amount", OLD."currency", OLD."invoiceId", OLD."createdAt") THEN
    RAISE EXCEPTION 'An account entry''s amount cannot change; add a correction instead' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerAccountEntry_keep_money" BEFORE UPDATE ON "CustomerAccountEntry" FOR EACH ROW EXECUTE FUNCTION "account_entry_keep_money"();

-- No invoice dated in a month whose books are closed: one more branch on the books' own rule (erp_accounting).
CREATE OR REPLACE FUNCTION "refuse_closed_month"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
  ELSIF TG_TABLE_NAME = 'SupplierBill' OR TG_TABLE_NAME = 'CustomerInvoice' THEN
    d := NEW."issuedOn"::date;
  ELSE
    d := NEW."paidOn"::date;
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(d, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(d, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerInvoice_open_month" BEFORE INSERT ON "CustomerInvoice" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();

-- Owed money the shop gives up on.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_baddebts', '6500', 'Bad debts', 'EXPENSE', 'bad_debts')
ON CONFLICT DO NOTHING;

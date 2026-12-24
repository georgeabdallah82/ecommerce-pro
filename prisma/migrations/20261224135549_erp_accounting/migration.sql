-- The books (docs/erp-accounting-2026-12.md). Additive: new tables, the chart of accounts, and rules the database keeps.
-- Two rules reach existing tables, for new rows only: supplier bills and payments cannot be dated in a closed month.
-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateTable
CREATE TABLE "LedgerAccount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LedgerAccountType" NOT NULL,
    "systemKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "memo" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "documentKey" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "debit" INTEGER NOT NULL DEFAULT 0,
    "credit" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountingPeriodClose" (
    "month" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,

    CONSTRAINT "AccountingPeriodClose_pkey" PRIMARY KEY ("month")
);

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_code_key" ON "LedgerAccount"("code");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_systemKey_key" ON "LedgerAccount"("systemKey");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_number_key" ON "JournalEntry"("number");

-- CreateIndex
CREATE INDEX "JournalEntry_documentKey_idx" ON "JournalEntry"("documentKey");

-- CreateIndex
CREATE INDEX "JournalEntry_date_idx" ON "JournalEntry"("date");

-- CreateIndex
CREATE INDEX "JournalEntry_source_date_idx" ON "JournalEntry"("source", "date");

-- CreateIndex
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each line is a debit or a credit, never both, never zero or negative.
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_one_side" CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));
ALTER TABLE "AccountingPeriodClose" ADD CONSTRAINT "AccountingPeriodClose_month" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- An entry's debits equal its credits, checked when its transaction commits (the lines are written after the entry).
CREATE FUNCTION "journal_entry_balanced"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint; n integer;
BEGIN
  SELECT coalesce(sum("debit"), 0), coalesce(sum("credit"), 0), count(*) INTO d, c, n FROM "JournalLine" WHERE "entryId" = NEW."entryId";
  IF n < 2 OR d <> c THEN
    RAISE EXCEPTION 'A journal entry must balance: debits % and credits % over % lines', d, c, n USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "JournalLine_balanced" AFTER INSERT ON "JournalLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "journal_entry_balanced"();

-- Posted entries and lines are never changed or deleted: a correction is a new entry.
CREATE FUNCTION "journal_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal entries are never changed or deleted; post a correcting entry' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "JournalEntry_keep_history" BEFORE UPDATE OR DELETE ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION "journal_keep_history"();
CREATE TRIGGER "JournalLine_keep_history" BEFORE UPDATE OR DELETE ON "JournalLine" FOR EACH ROW EXECUTE FUNCTION "journal_keep_history"();

-- Nothing is dated in a closed month: journal entries, and new supplier bills and payments.
CREATE FUNCTION "refuse_closed_month"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
  ELSIF TG_TABLE_NAME = 'SupplierBill' THEN
    d := NEW."issuedOn"::date;
  ELSE
    d := NEW."paidOn"::date;
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(d, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(d, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "JournalEntry_open_month" BEFORE INSERT ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();
CREATE TRIGGER "SupplierBill_open_month" BEFORE INSERT ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();
CREATE TRIGGER "SupplierPayment_open_month" BEFORE INSERT ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();

-- The chart of accounts the postings use. Names can be changed later; codes and system keys stay.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_cash',        '1000', 'Cash',                          'ASSET',     'cash'),
  ('acct_bank',        '1010', 'Bank',                          'ASSET',     'bank'),
  ('acct_card',        '1020', 'Card payments to receive',      'ASSET',     'card'),
  ('acct_receivable',  '1100', 'Customers who owe',             'ASSET',     'receivable'),
  ('acct_stock',       '1200', 'Stock',                         'ASSET',     'stock'),
  ('acct_payable',     '2000', 'Suppliers to pay',              'LIABILITY', 'payable'),
  ('acct_prepaid',     '2100', 'Customer prepayments',          'LIABILITY', 'prepaid'),
  ('acct_credit',      '2200', 'Gift cards and store credit',   'LIABILITY', 'credit'),
  ('acct_tax',         '2300', 'Tax collected',                 'LIABILITY', 'tax'),
  ('acct_equity',      '3000', 'Owner''s equity',               'EQUITY',    'equity'),
  ('acct_drawings',    '3100', 'Owner drawings',                'EQUITY',    'drawings'),
  ('acct_sales',       '4000', 'Sales',                         'INCOME',    'sales'),
  ('acct_delivery',    '4010', 'Delivery charged',              'INCOME',    'delivery'),
  ('acct_discounts',   '4100', 'Discounts given',               'INCOME',    'discounts'),
  ('acct_refunds',     '4200', 'Refunds',                       'INCOME',    'refunds'),
  ('acct_cogs',        '5000', 'Cost of goods sold',            'EXPENSE',   'cogs'),
  ('acct_stockadj',    '5100', 'Stock adjustments',             'EXPENSE',   'stock_adjustments'),
  ('acct_running',     '6000', 'Running costs',                 'EXPENSE',   'running_costs'),
  ('acct_purchases',   '6100', 'Other supplier costs',          'EXPENSE',   'supplier_costs'),
  ('acct_petty',       '6200', 'Petty cash spending',           'EXPENSE',   'petty_cash'),
  ('acct_overshort',   '6300', 'Cash over and short',           'EXPENSE',   'over_short'),
  ('acct_loyalty',     '6400', 'Loyalty coins used',            'EXPENSE',   'loyalty'),
  ('acct_rounding',    '6900', 'Rounding and differences',      'EXPENSE',   'rounding');

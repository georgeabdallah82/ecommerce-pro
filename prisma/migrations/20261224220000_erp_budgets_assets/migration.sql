-- Budgets and fixed assets (docs/erp-budgets-assets-2026-12.md). Additive only: two new tables, four new accounts, and
-- rules the database keeps.
-- CreateTable
CREATE TABLE "BudgetLine" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "purchasedOn" DATE NOT NULL,
    "cost" INTEGER NOT NULL,
    "salvageValue" INTEGER NOT NULL DEFAULT 0,
    "usefulLifeMonths" INTEGER NOT NULL,
    "paidFrom" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disposedOn" DATE,
    "disposalProceeds" INTEGER,
    "disposalTo" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BudgetLine_year_idx" ON "BudgetLine"("year");

-- CreateIndex
CREATE UNIQUE INDEX "BudgetLine_year_accountId_month_key" ON "BudgetLine"("year", "accountId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_number_key" ON "FixedAsset"("number");


-- Rules the database keeps by itself, whatever the code does.
ALTER TABLE "BudgetLine" ADD CONSTRAINT "BudgetLine_values" CHECK ("year" BETWEEN 2000 AND 2100 AND "month" BETWEEN 1 AND 12 AND "amount" >= 0 AND "amount" <= 1000000000);
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_money" CHECK ("cost" > 0 AND "cost" <= 1000000000 AND "salvageValue" >= 0 AND "salvageValue" < "cost" AND "usefulLifeMonths" BETWEEN 1 AND 600);
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_paid_from" CHECK ("paidFrom" IN ('bank', 'cash', 'payable', 'equity', 'supplier_costs'));
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_disposal" CHECK ((("disposedOn" IS NULL) = ("disposalProceeds" IS NULL)) AND (("disposedOn" IS NULL) = ("disposalTo" IS NULL)) AND ("disposalProceeds" IS NULL OR "disposalProceeds" >= 0) AND ("disposalTo" IS NULL OR "disposalTo" IN ('bank', 'cash')) AND ("disposedOn" IS NULL OR "disposedOn" >= "purchasedOn"));
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_void_has_reason" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));

-- An asset is never deleted (void it). A voided asset never changes; a sold one only gets its notes changed.
CREATE FUNCTION "fixed_asset_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fixed assets are never deleted; void one entered by mistake' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This asset was voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'An asset''s number cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."disposedOn" IS NOT NULL AND NEW."voidedAt" IS NULL AND (NEW."cost", NEW."salvageValue", NEW."usefulLifeMonths", NEW."purchasedOn", NEW."paidFrom", NEW."disposedOn", NEW."disposalProceeds", NEW."disposalTo")
     IS DISTINCT FROM (OLD."cost", OLD."salvageValue", OLD."usefulLifeMonths", OLD."purchasedOn", OLD."paidFrom", OLD."disposedOn", OLD."disposalProceeds", OLD."disposalTo") THEN
    RAISE EXCEPTION 'A sold or scrapped asset''s money cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FixedAsset_rules" BEFORE UPDATE OR DELETE ON "FixedAsset" FOR EACH ROW EXECUTE FUNCTION "fixed_asset_rules"();

-- The accounts fixed assets post to.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_fixedassets', '1500', 'Equipment and fixtures',        'ASSET',   'fixed_assets'),
  ('acct_accumdep',    '1510', 'Accumulated depreciation',      'ASSET',   'accumulated_depreciation'),
  ('acct_assetsales',  '4900', 'Gain or loss on assets sold',   'INCOME',  'asset_disposal'),
  ('acct_depreciation','6800', 'Depreciation',                  'EXPENSE', 'depreciation')
ON CONFLICT DO NOTHING;

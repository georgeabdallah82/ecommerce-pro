-- Stock value and true cost (docs/erp-stock-value-2026-12.md). Additive: one new table, triggers, and a rule on
-- Product."costPrice" that checks new writes only (NOT VALID: existing rows are not scanned or changed).
-- CreateTable
CREATE TABLE "ProductCostChange" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "oldCost" INTEGER,
    "newCost" INTEGER,
    "source" TEXT NOT NULL,
    "reference" TEXT,
    "quantityOnHand" INTEGER,
    "quantityReceived" INTEGER,
    "receivedUnitCost" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCostChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductCostChange_productId_createdAt_idx" ON "ProductCostChange"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "ProductCostChange_createdAt_idx" ON "ProductCostChange"("createdAt");

-- A cost is never below zero. NOT VALID: checked on every insert and update from now on, existing rows left alone.
ALTER TABLE "Product" ADD CONSTRAINT "Product_costPrice_not_negative" CHECK ("costPrice" IS NULL OR "costPrice" >= 0) NOT VALID;

-- Every change of a product's cost is recorded by the database, whichever screen, import, API or script made it.
-- A purchase order delivery sets app.cost_* for its own transaction (lib/stock-cost.ts) so the row says why.
CREATE FUNCTION "product_cost_history"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_cost integer := CASE WHEN TG_OP = 'UPDATE' THEN OLD."costPrice" ELSE NULL END;
BEGIN
  INSERT INTO "ProductCostChange" ("id", "productId", "oldCost", "newCost", "source", "reference", "quantityOnHand", "quantityReceived", "receivedUnitCost")
  VALUES (
    gen_random_uuid()::text, NEW."id", old_cost, NEW."costPrice",
    COALESCE(NULLIF(current_setting('app.cost_source', true), ''), 'edit'),
    NULLIF(current_setting('app.cost_reference', true), ''),
    NULLIF(current_setting('app.cost_on_hand', true), '')::integer,
    NULLIF(current_setting('app.cost_received', true), '')::integer,
    NULLIF(current_setting('app.cost_unit', true), '')::integer
  );
  RETURN NEW;
END $$;

CREATE TRIGGER "Product_cost_history_update" AFTER UPDATE OF "costPrice" ON "Product" FOR EACH ROW
  WHEN (OLD."costPrice" IS DISTINCT FROM NEW."costPrice") EXECUTE FUNCTION "product_cost_history"();
CREATE TRIGGER "Product_cost_history_insert" AFTER INSERT ON "Product" FOR EACH ROW
  WHEN (NEW."costPrice" IS NOT NULL) EXECUTE FUNCTION "product_cost_history"();

-- The history itself is never changed or deleted.
CREATE FUNCTION "cost_history_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Cost history is never changed or deleted' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "ProductCostChange_keep_history" BEFORE UPDATE OR DELETE ON "ProductCostChange" FOR EACH ROW EXECUTE FUNCTION "cost_history_keep"();

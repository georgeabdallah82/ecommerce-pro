-- Stock takes, batches and expiry (docs/erp-stock-control-2026-12.md). Additive only: three new tables and one new
-- nullable column (an adjustment's unit cost, for the books), and rules the database keeps.
-- AlterTable
ALTER TABLE "InventoryMovement" ADD COLUMN     "unitCost" INTEGER;

-- CreateTable
CREATE TABLE "StockTake" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "locationId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "postedAt" TIMESTAMP(3),
    "postedById" TEXT,
    "valueGain" INTEGER,
    "valueLoss" INTEGER,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "StockTake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockTakeLine" (
    "id" TEXT NOT NULL,
    "takeId" TEXT NOT NULL,
    "inventoryId" TEXT NOT NULL,
    "expected" INTEGER NOT NULL,
    "counted" INTEGER NOT NULL,
    "unitCost" INTEGER,
    "countedById" TEXT,
    "countedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockTakeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockBatch" (
    "id" TEXT NOT NULL,
    "inventoryId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "locationId" TEXT,
    "lot" TEXT NOT NULL,
    "expiresOn" DATE,
    "receivedQty" INTEGER NOT NULL,
    "receivedOn" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "writtenOff" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StockBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockTake_number_key" ON "StockTake"("number");

-- CreateIndex
CREATE INDEX "StockTake_status_idx" ON "StockTake"("status");

-- CreateIndex
CREATE UNIQUE INDEX "StockTakeLine_takeId_inventoryId_key" ON "StockTakeLine"("takeId", "inventoryId");

-- CreateIndex
CREATE INDEX "StockBatch_inventoryId_idx" ON "StockBatch"("inventoryId");

-- CreateIndex
CREATE INDEX "StockBatch_expiresOn_idx" ON "StockBatch"("expiresOn");

-- AddForeignKey
ALTER TABLE "StockTakeLine" ADD CONSTRAINT "StockTakeLine_takeId_fkey" FOREIGN KEY ("takeId") REFERENCES "StockTake"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database keeps by itself, whatever the code does.
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_unitCost_nonnegative" CHECK ("unitCost" IS NULL OR "unitCost" >= 0);
ALTER TABLE "StockTake" ADD CONSTRAINT "StockTake_status" CHECK ("status" IN ('OPEN', 'POSTED', 'CANCELLED'));
ALTER TABLE "StockTakeLine" ADD CONSTRAINT "StockTakeLine_counts" CHECK ("counted" >= 0 AND "counted" <= 10000000);
ALTER TABLE "StockBatch" ADD CONSTRAINT "StockBatch_quantities" CHECK ("receivedQty" > 0 AND "writtenOff" >= 0 AND "writtenOff" <= "receivedQty");
ALTER TABLE "StockBatch" ADD CONSTRAINT "StockBatch_closed_has_reason" CHECK (("closedAt" IS NULL) = ("closedReason" IS NULL));

-- A stock take is never deleted; it is posted or cancelled once, and then nothing about it or its lines changes.
CREATE FUNCTION "stock_take_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock takes are never deleted; cancel one instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'This stock take is % and cannot change', lower(OLD."status") USING ERRCODE = 'P0001';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."locationId" IS DISTINCT FROM OLD."locationId" THEN
    RAISE EXCEPTION 'A stock take''s number and location cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StockTake_rules" BEFORE UPDATE OR DELETE ON "StockTake" FOR EACH ROW EXECUTE FUNCTION "stock_take_rules"();

CREATE FUNCTION "stock_take_line_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT "status" INTO st FROM "StockTake" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."takeId" ELSE NEW."takeId" END;
  IF st IS DISTINCT FROM 'OPEN' THEN
    RAISE EXCEPTION 'This stock take is % and cannot change', lower(coalesce(st, 'missing')) USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StockTakeLine_rules" BEFORE INSERT OR UPDATE OR DELETE ON "StockTakeLine" FOR EACH ROW EXECUTE FUNCTION "stock_take_line_rules"();

-- A batch's product, location and received quantity never change; a closed batch never changes and is never deleted.
CREATE FUNCTION "stock_batch_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."closedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This batch is closed and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF (NEW."inventoryId", NEW."productId", NEW."variantId", NEW."locationId", NEW."receivedQty", NEW."receivedOn")
     IS DISTINCT FROM (OLD."inventoryId", OLD."productId", OLD."variantId", OLD."locationId", OLD."receivedQty", OLD."receivedOn") THEN
    RAISE EXCEPTION 'A batch''s product and quantity cannot change; delete it and record it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StockBatch_rules" BEFORE UPDATE OR DELETE ON "StockBatch" FOR EACH ROW EXECUTE FUNCTION "stock_batch_rules"();

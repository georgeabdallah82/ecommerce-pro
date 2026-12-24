-- Approvals and staff time (docs/erp-approvals-staff-time-2026-12.md). Additive: three new tables, the four rules
-- (all off), and triggers. The triggers on existing tables (PaymentTransaction, SupplierPayment, PurchaseOrder, Product)
-- do nothing while their rule is off.
-- CreateTable
CREATE TABLE "ApprovalRule" (
    "kind" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalRule_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clockIn" TIMESTAMP(3) NOT NULL,
    "clockOut" TIMESTAMP(3),
    "note" TEXT,
    "editedById" TEXT,
    "editedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalRequest_status_createdAt_idx" ON "ApprovalRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_kind_entityId_status_idx" ON "ApprovalRequest"("kind", "entityId", "status");

-- CreateIndex
CREATE INDEX "TimeEntry_userId_clockIn_idx" ON "TimeEntry"("userId", "clockIn");

ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_kind" CHECK ("kind" IN ('refund', 'supplier_payment', 'purchase_order', 'price_cut'));
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_threshold" CHECK ("threshold" >= 0);
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'USED'));
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_not_own" CHECK ("decidedById" IS NULL OR "decidedById" <> "requestedById");
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_amount" CHECK ("amount" >= 0);
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_order" CHECK ("clockOut" IS NULL OR "clockOut" > "clockIn");
-- One open clock-in per person.
CREATE UNIQUE INDEX "TimeEntry_one_open" ON "TimeEntry"("userId") WHERE "clockOut" IS NULL;

INSERT INTO "ApprovalRule" ("kind", "threshold", "enabled", "updatedAt") VALUES
  ('refund', 0, false, now()), ('supplier_payment', 0, false, now()), ('purchase_order', 0, false, now()), ('price_cut', 0, false, now());

-- A request only moves forward (PENDING -> APPROVED/REJECTED/CANCELLED, APPROVED -> USED/CANCELLED), its what and how
-- much never change, and it is never deleted.
CREATE FUNCTION "approval_request_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Approval requests are never deleted' USING ERRCODE = 'P0001'; END IF;
  IF (NEW."kind", NEW."entityId", NEW."amount", NEW."requestedById", NEW."createdAt") IS DISTINCT FROM (OLD."kind", OLD."entityId", OLD."amount", OLD."requestedById", OLD."createdAt") THEN
    RAISE EXCEPTION 'An approval request cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED')) OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('USED', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'An approval request cannot go from % to %', OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ApprovalRequest_history" BEFORE UPDATE OR DELETE ON "ApprovalRequest" FOR EACH ROW EXECUTE FUNCTION "approval_request_history"();

-- The check every gated write makes. Above the rule's threshold it needs the approved request named in
-- app.approval_id (for this kind and record, approved for at least this amount, decided in the last 7 days, unused);
-- it is then used up. For a price cut the amount is the new price and must match exactly.
CREATE FUNCTION "require_approval"(k text, entity text, amt integer, what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE req_id text := NULLIF(current_setting('app.approval_id', true), '');
DECLARE found_id text;
BEGIN
  SELECT r."id" INTO found_id FROM "ApprovalRequest" r
   WHERE r."id" = req_id AND r."kind" = k AND r."entityId" = entity AND r."status" = 'APPROVED'
     AND r."decidedAt" > now() - interval '7 days'
     AND (CASE WHEN k = 'price_cut' THEN r."amount" = amt ELSE r."amount" >= amt END)
   FOR UPDATE;
  IF found_id IS NULL THEN
    RAISE EXCEPTION 'Needs approval: %', what USING ERRCODE = 'P0001';
  END IF;
  UPDATE "ApprovalRequest" SET "status" = 'USED', "usedAt" = now() WHERE "id" = found_id;
  PERFORM set_config('app.approval_id', '', true);
END $$;

CREATE FUNCTION "gate_refund"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  IF NEW."status" NOT IN ('refunded', 'refund_pending') OR NEW."provider" IN ('pos', 'pos_account', 'pos_exchange') THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'refund';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('refund', NEW."orderId", NEW."amount", 'a refund this large');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PaymentTransaction_refund_approval" BEFORE INSERT ON "PaymentTransaction" FOR EACH ROW EXECUTE FUNCTION "gate_refund"();

CREATE FUNCTION "gate_supplier_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'supplier_payment';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('supplier_payment', NEW."supplierKey", NEW."amount", 'a supplier payment this large');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SupplierPayment_approval" BEFORE INSERT ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION "gate_supplier_payment"();

-- A purchase order above the threshold is confirmed (leaves DRAFT) only once approved; it cannot be made already confirmed.
CREATE FUNCTION "gate_purchase_order"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  IF NEW."status" IN ('DRAFT', 'CANCELLED') OR (TG_OP = 'UPDATE' AND OLD."status" <> 'DRAFT') THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'purchase_order';
  IF rule."enabled" AND NEW."totalCost" >= rule."threshold" THEN
    IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'Needs approval: save it as a draft, then confirm it once approved' USING ERRCODE = 'P0001'; END IF;
    PERFORM "require_approval"('purchase_order', NEW."id", NEW."totalCost", 'a purchase order this large');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseOrder_approval" BEFORE INSERT OR UPDATE OF "status" ON "PurchaseOrder" FOR EACH ROW EXECUTE FUNCTION "gate_purchase_order"();

-- A price cut of at least the threshold percent (of the old price) needs approval for that exact new price.
CREATE FUNCTION "gate_price_cut"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  IF NEW."basePrice" >= OLD."basePrice" OR OLD."basePrice" <= 0 THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'price_cut';
  IF rule."enabled" AND (OLD."basePrice" - NEW."basePrice")::bigint * 100 >= rule."threshold"::bigint * OLD."basePrice" THEN
    PERFORM "require_approval"('price_cut', NEW."id", NEW."basePrice", 'a price cut this large');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_price_cut_approval" BEFORE UPDATE OF "basePrice" ON "Product" FOR EACH ROW EXECUTE FUNCTION "gate_price_cut"();

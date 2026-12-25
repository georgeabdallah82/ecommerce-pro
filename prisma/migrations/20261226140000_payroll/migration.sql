-- Payroll from staff time (docs/payroll-2026-12.md). Additive: four new tables, their rules, two accounts for the books.
-- CreateTable
CREATE TABLE "StaffPay" (
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "includeCommission" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffPay_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "StaffAdvance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "paidOn" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "total" INTEGER NOT NULL DEFAULT 0,
    "method" TEXT,
    "paidOn" TIMESTAMP(3),
    "paidById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLine" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "base" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "rate" INTEGER NOT NULL DEFAULT 0,
    "commission" INTEGER NOT NULL DEFAULT 0,
    "bonus" INTEGER NOT NULL DEFAULT 0,
    "deductions" INTEGER NOT NULL DEFAULT 0,
    "advance" INTEGER NOT NULL DEFAULT 0,
    "net" INTEGER NOT NULL,
    "note" TEXT,

    CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StaffAdvance_clientRef_key" ON "StaffAdvance"("clientRef");

-- CreateIndex
CREATE INDEX "StaffAdvance_userId_paidOn_idx" ON "StaffAdvance"("userId", "paidOn");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_month_key" ON "PayrollRun"("month");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollLine_runId_userId_key" ON "PayrollLine"("runId", "userId");

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules the database keeps by itself.
ALTER TABLE "StaffPay" ADD CONSTRAINT "StaffPay_values" CHECK ("kind" IN ('MONTHLY', 'HOURLY') AND "amount" > 0 AND "amount" <= 100000000);
ALTER TABLE "StaffAdvance" ADD CONSTRAINT "StaffAdvance_values" CHECK ("amount" > 0 AND "amount" <= 100000000 AND "method" IN ('CASH', 'BANK_TRANSFER'));
ALTER TABLE "StaffAdvance" ADD CONSTRAINT "StaffAdvance_void_has_reason" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_values" CHECK ("month" ~ '^\d{4}-(0[1-9]|1[0-2])$' AND "status" IN ('DRAFT', 'PAID') AND (("status" = 'PAID') = ("paidOn" IS NOT NULL AND "method" IN ('CASH', 'BANK_TRANSFER'))));
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_values" CHECK ("base" >= 0 AND "commission" >= 0 AND "bonus" >= 0 AND "deductions" >= 0 AND "advance" >= 0 AND "net" >= 0 AND "net" = "base" + "commission" + "bonus" - "deductions" - "advance");

-- A paid payroll and its lines never change; an advance only gets voided (once, with a reason).
CREATE FUNCTION "payroll_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE status text;
BEGIN
  IF TG_TABLE_NAME = 'PayrollRun' THEN
    IF OLD."status" = 'PAID' THEN RAISE EXCEPTION 'A paid payroll is never changed or deleted' USING ERRCODE = 'P0001'; END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  SELECT r."status" INTO status FROM "PayrollRun" r WHERE r."id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."runId" ELSE OLD."runId" END;
  IF status = 'PAID' THEN RAISE EXCEPTION 'A paid payroll is never changed or deleted' USING ERRCODE = 'P0001'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "PayrollRun_keep_history" BEFORE UPDATE OR DELETE ON "PayrollRun" FOR EACH ROW EXECUTE FUNCTION "payroll_keep_history"();
CREATE TRIGGER "PayrollLine_keep_history" BEFORE INSERT OR UPDATE OR DELETE ON "PayrollLine" FOR EACH ROW EXECUTE FUNCTION "payroll_keep_history"();
CREATE FUNCTION "staff_advance_keep_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Staff advances are never deleted; void one instead' USING ERRCODE = 'P0001'; END IF;
  IF OLD."voidedAt" IS NOT NULL THEN RAISE EXCEPTION 'This advance was already voided' USING ERRCODE = 'P0001'; END IF;
  IF NEW."amount" <> OLD."amount" OR NEW."userId" <> OLD."userId" OR NEW."paidOn" <> OLD."paidOn" OR NEW."method" <> OLD."method" THEN
    RAISE EXCEPTION 'A staff advance cannot change; void it and record it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StaffAdvance_keep_history" BEFORE UPDATE OR DELETE ON "StaffAdvance" FOR EACH ROW EXECUTE FUNCTION "staff_advance_keep_history"();

-- The books: wages paid, and advances to staff until they are taken back.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_wages',    '6050', 'Wages and salaries', 'EXPENSE', 'wages'),
  ('acct_advances', '1160', 'Advances to staff',  'ASSET',   'staff_advances')
ON CONFLICT DO NOTHING;

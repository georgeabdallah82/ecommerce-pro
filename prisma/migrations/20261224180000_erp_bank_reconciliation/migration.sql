-- Bank reconciliation (docs/erp-bank-reconciliation-2026-12.md). Additive only: four new tables, one new account (Bank
-- charges), and rules the database keeps.
-- CreateTable
CREATE TABLE "BankStatementImport" (
    "id" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "rows" INTEGER NOT NULL,
    "added" INTEGER NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatementImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "importId" TEXT,
    "fingerprint" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankMatch" (
    "id" TEXT NOT NULL,
    "statementLineId" TEXT NOT NULL,
    "journalLineId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "explained" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankReconciliation" (
    "id" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL,
    "throughDate" DATE NOT NULL,
    "statementBalance" INTEGER NOT NULL,
    "bookBalance" INTEGER NOT NULL,
    "outstanding" INTEGER NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankStatementLine_fingerprint_key" ON "BankStatementLine"("fingerprint");

-- CreateIndex
CREATE INDEX "BankStatementLine_accountKey_date_idx" ON "BankStatementLine"("accountKey", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BankMatch_journalLineId_key" ON "BankMatch"("journalLineId");

-- CreateIndex
CREATE INDEX "BankMatch_statementLineId_idx" ON "BankMatch"("statementLineId");

-- CreateIndex
CREATE UNIQUE INDEX "BankReconciliation_accountKey_throughDate_key" ON "BankReconciliation"("accountKey", "throughDate");

-- AddForeignKey
ALTER TABLE "BankMatch" ADD CONSTRAINT "BankMatch_statementLineId_fkey" FOREIGN KEY ("statementLineId") REFERENCES "BankStatementLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A match names a real book line (journal lines are never deleted, so this never blocks anything).
ALTER TABLE "BankMatch" ADD CONSTRAINT "BankMatch_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "JournalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money rules the database keeps by itself, whatever the code does.
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_account" CHECK ("accountKey" IN ('bank'));
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_amount_nonzero" CHECK ("amount" <> 0);
ALTER TABLE "BankMatch" ADD CONSTRAINT "BankMatch_amount_nonzero" CHECK ("amount" <> 0);
ALTER TABLE "BankReconciliation" ADD CONSTRAINT "BankReconciliation_account" CHECK ("accountKey" IN ('bank'));

-- The day the account is reconciled up to (none: no day).
CREATE FUNCTION "bank_reconciled_through"(acct text) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT max("throughDate") FROM "BankReconciliation" WHERE "accountKey" = acct
$$;

-- A statement line's date, amount and account never change. One is deleted only when nothing is matched to it and it
-- is after the last reconciliation (a line imported by mistake).
CREATE FUNCTION "bank_line_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "BankMatch" WHERE "statementLineId" = OLD."id") THEN
      RAISE EXCEPTION 'A statement line with matches cannot be deleted; unmatch it first' USING ERRCODE = 'P0001';
    END IF;
    IF OLD."date" <= "bank_reconciled_through"(OLD."accountKey") THEN
      RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(OLD."accountKey") USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW."accountKey", NEW."date", NEW."amount", NEW."currency", NEW."fingerprint") IS DISTINCT FROM (OLD."accountKey", OLD."date", OLD."amount", OLD."currency", OLD."fingerprint") THEN
    RAISE EXCEPTION 'A statement line''s date and amount cannot change; delete it and add it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "BankStatementLine_rules" BEFORE UPDATE OR DELETE ON "BankStatementLine" FOR EACH ROW EXECUTE FUNCTION "bank_line_rules"();

-- No statement line added on or before the day the account is reconciled up to.
CREATE FUNCTION "bank_line_open_period"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."date" <= "bank_reconciled_through"(NEW."accountKey") THEN
    RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(NEW."accountKey") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "BankStatementLine_open_period" BEFORE INSERT ON "BankStatementLine" FOR EACH ROW EXECUTE FUNCTION "bank_line_open_period"();

-- A match: the book line is on the statement line's account and moved it by the amount given, the matches never add up
-- to more than the statement line (nor the other way), and nothing changes up to the reconciled day. Never rewritten.
CREATE FUNCTION "bank_match_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l "BankStatementLine"%ROWTYPE; moved int; total int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bank match cannot change; unmatch and match again' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT * INTO l FROM "BankStatementLine" WHERE "id" = OLD."statementLineId";
    IF l."date" <= "bank_reconciled_through"(l."accountKey") THEN
      RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(l."accountKey") USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO l FROM "BankStatementLine" WHERE "id" = NEW."statementLineId";
  IF l."date" <= "bank_reconciled_through"(l."accountKey") THEN
    RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(l."accountKey") USING ERRCODE = 'P0001';
  END IF;
  SELECT jl."debit" - jl."credit" INTO moved FROM "JournalLine" jl JOIN "LedgerAccount" a ON a."id" = jl."accountId"
    WHERE jl."id" = NEW."journalLineId" AND a."systemKey" = l."accountKey";
  IF moved IS NULL OR moved <> NEW."amount" THEN
    RAISE EXCEPTION 'That book line is not on this account, or not for that amount' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(sum("amount"), 0) + NEW."amount" INTO total FROM "BankMatch" WHERE "statementLineId" = NEW."statementLineId";
  IF sign(total) <> sign(l."amount") OR abs(total) > abs(l."amount") THEN
    RAISE EXCEPTION 'The matched book lines would add up to more than the statement line' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "BankMatch_rules" BEFORE INSERT OR UPDATE OR DELETE ON "BankMatch" FOR EACH ROW EXECUTE FUNCTION "bank_match_rules"();

-- A reconciliation only moves forward, is never rewritten, and only the latest can be taken back.
CREATE FUNCTION "bank_reconciliation_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bank reconciliation cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."throughDate" < "bank_reconciled_through"(OLD."accountKey") THEN
      RAISE EXCEPTION 'Only the latest bank reconciliation can be taken back' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."throughDate" <= "bank_reconciled_through"(NEW."accountKey") THEN
    RAISE EXCEPTION 'The bank is already reconciled up to %', "bank_reconciled_through"(NEW."accountKey") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "BankReconciliation_rules" BEFORE INSERT OR UPDATE OR DELETE ON "BankReconciliation" FOR EACH ROW EXECUTE FUNCTION "bank_reconciliation_rules"();

-- What the bank charges (fees, transfer costs): explained from the statement.
INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey") VALUES
  ('acct_bankfees', '6600', 'Bank charges', 'EXPENSE', 'bank_charges')
ON CONFLICT DO NOTHING;

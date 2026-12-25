-- Monthly statements by email (docs/monthly-statements-2026-12.md). Additive: one column with a default.
-- AlterTable
ALTER TABLE "CustomerAccount" ADD COLUMN     "statementsOff" BOOLEAN NOT NULL DEFAULT false;


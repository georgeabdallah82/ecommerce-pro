-- Automatic overdue reminders (docs/receivables-reminders-2026-12.md): one per-customer switch. Additive only.
-- AlterTable
ALTER TABLE "CustomerAccount" ADD COLUMN     "remindersOff" BOOLEAN NOT NULL DEFAULT false;


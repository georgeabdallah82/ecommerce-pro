-- Till reports (docs/pos-reports-2026-12.md): the unit cost at the time of a till sale. Additive only.
-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "unitCost" INTEGER;


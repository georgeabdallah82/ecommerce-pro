-- Returns at the shop's till (docs/pos-returns-2026-12.md). Additive only: optional columns on ReturnRequest.
-- AlterTable
ALTER TABLE "ReturnRequest" ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "cashierId" TEXT,
ADD COLUMN     "clientRef" TEXT,
ADD COLUMN     "exchangeOrderId" TEXT,
ADD COLUMN     "posShiftId" TEXT,
ADD COLUMN     "refundJson" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ReturnRequest_clientRef_key" ON "ReturnRequest"("clientRef");

-- CreateIndex
CREATE INDEX "ReturnRequest_posShiftId_idx" ON "ReturnRequest"("posShiftId");


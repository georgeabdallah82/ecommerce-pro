-- Void history (docs/pos-staff-voids-2026-12.md): items taken out of a POS sale before payment.
-- Additive only: one new table, no change to any existing table or row.
-- CreateTable
CREATE TABLE "PosVoid" (
    "id" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "shiftId" TEXT,
    "terminalId" TEXT,
    "kind" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosVoid_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosVoid_clientRef_key" ON "PosVoid"("clientRef");

-- CreateIndex
CREATE INDEX "PosVoid_createdAt_idx" ON "PosVoid"("createdAt");

-- CreateIndex
CREATE INDEX "PosVoid_cashierId_createdAt_idx" ON "PosVoid"("cashierId", "createdAt");

-- CreateIndex
CREATE INDEX "PosVoid_shiftId_idx" ON "PosVoid"("shiftId");

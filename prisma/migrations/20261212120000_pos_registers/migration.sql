-- The shop's till: registers, shifts, cash movements, exchange rates, manager PINs (docs/pos-registers-2026-12.md). Additive only.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "lbpRate" INTEGER,
ADD COLUMN     "posShiftId" TEXT;

-- CreateTable
CREATE TABLE "PosRegister" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosRegister_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosShift" (
    "id" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "registerOpenKey" TEXT,
    "cashierOpenKey" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "openingUsd" INTEGER NOT NULL,
    "openingLbp" INTEGER NOT NULL,
    "openRate" INTEGER,
    "expectedUsd" INTEGER,
    "expectedLbp" INTEGER,
    "countedUsd" INTEGER,
    "countedLbp" INTEGER,
    "closeRate" INTEGER,
    "closeNote" TEXT,
    "closedById" TEXT,
    "closeApprovedById" TEXT,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosCashMovement" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosExchangeRate" (
    "id" TEXT NOT NULL,
    "lbpPerUsd" INTEGER NOT NULL,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "setById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosManagerPin" (
    "userId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosManagerPin_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosRegister_name_key" ON "PosRegister"("name");

-- CreateIndex
CREATE UNIQUE INDEX "PosShift_registerOpenKey_key" ON "PosShift"("registerOpenKey");

-- CreateIndex
CREATE UNIQUE INDEX "PosShift_cashierOpenKey_key" ON "PosShift"("cashierOpenKey");

-- CreateIndex
CREATE INDEX "PosShift_registerId_openedAt_idx" ON "PosShift"("registerId", "openedAt");

-- CreateIndex
CREATE INDEX "PosShift_cashierId_openedAt_idx" ON "PosShift"("cashierId", "openedAt");

-- CreateIndex
CREATE INDEX "PosShift_openedAt_idx" ON "PosShift"("openedAt");

-- CreateIndex
CREATE INDEX "PosCashMovement_shiftId_idx" ON "PosCashMovement"("shiftId");

-- CreateIndex
CREATE INDEX "PosExchangeRate_effectiveAt_idx" ON "PosExchangeRate"("effectiveAt");

-- CreateIndex
CREATE INDEX "Order_posShiftId_idx" ON "Order"("posShiftId");

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "PosRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


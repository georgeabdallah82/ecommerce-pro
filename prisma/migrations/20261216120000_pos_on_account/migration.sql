-- On-account sales (docs/pos-on-account-2026-12.md): customer accounts with a credit limit, and their entries.
-- Additive only: two new tables, no change to any existing table or row.
-- CreateTable
CREATE TABLE "CustomerAccount" (
    "userId" TEXT NOT NULL,
    "creditLimit" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "CustomerAccountEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "orderId" TEXT,
    "returnId" TEXT,
    "method" TEXT,
    "lbp" INTEGER,
    "rate" INTEGER,
    "shiftId" TEXT,
    "actorId" TEXT,
    "approvedById" TEXT,
    "note" TEXT,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerAccountEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccountEntry_clientRef_key" ON "CustomerAccountEntry"("clientRef");

-- CreateIndex
CREATE INDEX "CustomerAccountEntry_userId_createdAt_idx" ON "CustomerAccountEntry"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "CustomerAccountEntry_shiftId_idx" ON "CustomerAccountEntry"("shiftId");

-- CreateIndex
CREATE INDEX "CustomerAccountEntry_createdAt_idx" ON "CustomerAccountEntry"("createdAt");


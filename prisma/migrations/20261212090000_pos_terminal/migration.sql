-- The till a sale was rung up on (lib/pos.ts). Additive only.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "terminalId" TEXT;

-- The shop's till (lib/pos.ts). Additive only: a new payment method and four optional order fields.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CASH';

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "channel" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "cashierId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "tendersJson" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "clientRef" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Order_clientRef_key" ON "Order"("clientRef");
CREATE INDEX IF NOT EXISTS "Order_channel_createdAt_idx" ON "Order"("channel", "createdAt");

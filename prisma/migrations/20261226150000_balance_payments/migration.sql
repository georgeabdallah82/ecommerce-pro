-- Customers pay their whole balance from their account page (docs/balance-payment-2026-12.md): a card attempt or a
-- transfer receipt with no invoice is for the whole balance. Nothing existing changes; rows keep their invoice.

-- AlterTable
ALTER TABLE "InvoicePayment" ALTER COLUMN "invoiceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "InvoicePaymentProof" ALTER COLUMN "invoiceId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "InvoicePayment_userId_createdAt_idx" ON "InvoicePayment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "InvoicePaymentProof_userId_createdAt_idx" ON "InvoicePaymentProof"("userId", "createdAt");

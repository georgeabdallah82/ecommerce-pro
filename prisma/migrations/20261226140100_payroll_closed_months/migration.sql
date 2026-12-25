-- Payroll and staff advances follow the books' closed months (docs/payroll-2026-12.md): no advance dated in a closed
-- month, and no payroll marked paid on a day in one. refuse_closed_month reads NEW."paidOn" for both.
CREATE TRIGGER "StaffAdvance_open_month" BEFORE INSERT ON "StaffAdvance" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"();
CREATE TRIGGER "PayrollRun_open_month" BEFORE UPDATE OF "status" ON "PayrollRun" FOR EACH ROW WHEN (NEW."status" = 'PAID') EXECUTE FUNCTION "refuse_closed_month"();

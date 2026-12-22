-- A purchase created by a wrong load of accessories without chip stays on
-- record as voided when that load is undone (user, 22/12/2026).
ALTER TYPE "PurchaseStatus" ADD VALUE 'VOIDED';

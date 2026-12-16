-- Stock without a chip (docs/inventario-sin-chip.md). A new column with a
-- default: no existing row changes.
ALTER TABLE "bundles" ADD COLUMN "chipless" BOOLEAN NOT NULL DEFAULT false;

-- Internal code of a bundle without chip: SC-000001 (never a reader's EPC).
CREATE SEQUENCE IF NOT EXISTS chipless_code_seq;

-- A bundle without chip has its internal code and is always opened (its
-- profiles are prepared by quantity); no chip bundle uses that code.
ALTER TABLE "bundles"
  ADD CONSTRAINT "bundles_chipless_consistent"
  CHECK (
    ("chipless" = (epc LIKE 'SC-%'))
    AND (NOT "chipless" OR ("openedAt" IS NOT NULL AND basket = false))
  );

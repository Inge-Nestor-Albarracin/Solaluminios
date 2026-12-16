-- Container purchase from its cost Excel (docs/compra-contenedor.md).
-- New columns only (nullable or with a default): no existing row changes.

-- A lot per container, reference and finish: the bundles of its packing list.
ALTER TYPE "LotKind" ADD VALUE 'CONTAINER';

ALTER TABLE "stock_lots" ADD COLUMN "packingListId" TEXT;

ALTER TABLE "stock_lots"
  ADD CONSTRAINT "stock_lots_packingListId_fkey"
  FOREIGN KEY ("packingListId") REFERENCES "packing_lists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "stock_lots_packingListId_referenceId_finishId_key"
  ON "stock_lots"("packingListId", "referenceId", "finishId");

-- A container lot has its packing list (and only it), is Chinese and has its
-- supplier. The new enum value is compared as text: it cannot be used as a
-- value in the transaction that adds it.
ALTER TABLE "stock_lots"
  ADD CONSTRAINT "stock_lots_container_consistent"
  CHECK (
    ("packingListId" IS NOT NULL) = (kind::text = 'CONTAINER')
    AND (kind::text <> 'CONTAINER' OR (origin = 'CHINA' AND "supplierId" IS NOT NULL))
  );

-- The purchase of a container: one per packing list, with the chip
-- fortnights (0MMHYY) of its bundles.
ALTER TABLE "purchases" ADD COLUMN "packingListId" TEXT;
ALTER TABLE "purchases" ADD COLUMN "containerFortnights" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE UNIQUE INDEX "purchases_packingListId_key" ON "purchases"("packingListId");

ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_packingListId_fkey"
  FOREIGN KEY ("packingListId") REFERENCES "packing_lists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_container_fortnights"
  CHECK (
    ("packingListId" IS NULL AND coalesce(cardinality("containerFortnights"), 0) = 0)
    OR (
      "packingListId" IS NOT NULL
      AND array_to_string("containerFortnights", ',') ~ '^0(0[1-9]|1[0-2])[12][0-9]{2}(,0(0[1-9]|1[0-2])[12][0-9]{2})*$'
    )
  );

-- Public sale price of a container line: WITH sales VAT, whole pesos.
ALTER TABLE "purchase_lines" ADD COLUMN "publicPrice" DECIMAL(18,2);

ALTER TABLE "purchase_lines"
  ADD CONSTRAINT "purchase_lines_public_price"
  CHECK ("publicPrice" IS NULL OR ("publicPrice" > 0 AND "publicPrice" = trunc("publicPrice")));

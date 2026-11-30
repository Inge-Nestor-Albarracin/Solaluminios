-- «Venta sin inventario»: profiles not counted in the inventory (only the
-- pilot references are) are sold at an administrator's list price, never
-- reserved nor dispatched by RFID; a warehouse user marks them delivered.
-- Additive: new columns, a price-list table, a task kind and checks.

-- AlterEnum
ALTER TYPE "PricingMethod" ADD VALUE 'PRICE_LIST';

-- AlterEnum
ALTER TYPE "TaskKind" ADD VALUE 'UNTRACKED_DELIVERY';

-- AlterTable
ALTER TABLE "quote_lines" ADD COLUMN     "listPriceId" TEXT;

-- AlterTable
ALTER TABLE "references" ADD COLUMN     "stockTracked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sales_order_lines" ADD COLUMN     "deliveredAt" TIMESTAMPTZ(3),
ADD COLUMN     "deliveredById" TEXT,
ADD COLUMN     "listPriceId" TEXT,
ADD COLUMN     "stockTracked" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "list_prices" (
    "id" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "finishId" TEXT NOT NULL,
    "origin" "MaterialOrigin" NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "list_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "list_prices_referenceId_finishId_origin_key" ON "list_prices"("referenceId", "finishId", "origin");

-- AddForeignKey
ALTER TABLE "list_prices" ADD CONSTRAINT "list_prices_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_prices" ADD CONSTRAINT "list_prices_finishId_fkey" FOREIGN KEY ("finishId") REFERENCES "finishes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_prices" ADD CONSTRAINT "list_prices_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_prices" ADD CONSTRAINT "list_prices_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_listPriceId_fkey" FOREIGN KEY ("listPriceId") REFERENCES "list_prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_listPriceId_fkey" FOREIGN KEY ("listPriceId") REFERENCES "list_prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_deliveredById_fkey" FOREIGN KEY ("deliveredById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- References that already have packages keep being counted (they are sold
-- as today); every other reference is sold without inventory until an
-- administrator marks it.
UPDATE "references" AS r SET "stockTracked" = true
WHERE EXISTS (SELECT 1 FROM "bundles" b WHERE b."referenceId" = r."id");

ALTER TABLE "list_prices" ADD CONSTRAINT "list_prices_values" CHECK ("unitPrice" > 0);

-- A list-price line carries the list price it used and no cost basis; the
-- list price only on those lines. (New enum value compared as text: it is
-- added in this same migration.)
ALTER TABLE "quote_lines" DROP CONSTRAINT "quote_lines_values";
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_values"
CHECK (
  quantity > 0 AND "unitPrice" >= 0
  AND "discountPercent" >= 0 AND "discountPercent" <= 100
  AND "taxRatePercent" >= 0 AND "taxRatePercent" <= 100
  AND CASE "pricingMethod"::text
    WHEN 'MARKUP_ON_COST' THEN "pricingPercent" IS NOT NULL AND "pricingPercent" >= 0 AND "costBasis" > 0
    WHEN 'GROSS_MARGIN' THEN "pricingPercent" IS NOT NULL AND "pricingPercent" >= 0 AND "pricingPercent" < 100 AND "costBasis" > 0
    WHEN 'PRICE_LIST' THEN "listPriceId" IS NOT NULL AND "pricingPercent" IS NULL AND "costBasis" IS NULL AND "unitPrice" > 0
    ELSE length(btrim(coalesce("priceReason", ''))) > 0
  END
  AND ("listPriceId" IS NULL OR "pricingMethod"::text = 'PRICE_LIST')
);

-- Delivery of a line sold without inventory: who and when together, never
-- on a line sold with inventory (that one is dispatched by RFID).
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_untracked_delivery"
CHECK (
  ("deliveredAt" IS NULL) = ("deliveredById" IS NULL)
  AND ("deliveredAt" IS NULL OR NOT "stockTracked")
);

-- The order of a task: billing and the delivery of lines sold without
-- inventory.
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_sales_order_link";
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_sales_order_link" CHECK (
  (kind::text IN ('BILLING', 'UNTRACKED_DELIVERY')) = ("salesOrderId" IS NOT NULL)
);

-- A line sold without inventory is never reserved nor put in a dispatch.
CREATE FUNCTION order_line_is_tracked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."salesOrderLineId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "sales_order_lines" l WHERE l."id" = NEW."salesOrderLineId" AND NOT l."stockTracked"
  ) THEN
    RAISE EXCEPTION 'El renglón se vendió sin inventario: no se reserva ni se despacha con chip'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER stock_reservations_tracked_line
  BEFORE INSERT OR UPDATE OF "salesOrderLineId" ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION order_line_is_tracked();

CREATE TRIGGER dispatch_lines_tracked_line
  BEFORE INSERT OR UPDATE OF "salesOrderLineId" ON "dispatch_lines"
  FOR EACH ROW EXECUTE FUNCTION order_line_is_tracked();

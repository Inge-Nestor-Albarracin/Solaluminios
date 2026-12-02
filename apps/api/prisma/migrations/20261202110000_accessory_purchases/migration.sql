-- Accessory purchases (docs/accesorios-venta.md): Accesorios registers the
-- supplier invoice with its values; its units enter the baskets (an entry
-- voucher linked to the purchase, one ENTRY per purchase line) and the owner
-- receives a SALE_PRICE_PENDING task to set the sale prices. Accessories are
-- always sold with inventory. Additive.

-- AlterEnum
ALTER TYPE "TaskKind" ADD VALUE 'SALE_PRICE_PENDING';

-- AlterTable
ALTER TABLE "accessory_vouchers" ADD COLUMN     "purchaseId" TEXT;

-- AlterTable
ALTER TABLE "inventory_movements" ADD COLUMN     "purchaseLineId" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "purchaseId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "accessory_vouchers_purchaseId_key" ON "accessory_vouchers"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_movements_purchaseLineId_key" ON "inventory_movements"("purchaseLineId");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_purchaseId_key" ON "tasks"("purchaseId");

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_purchaseLineId_fkey" FOREIGN KEY ("purchaseLineId") REFERENCES "purchase_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accessory_vouchers" ADD CONSTRAINT "accessory_vouchers_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only an entry voucher documents a purchase.
ALTER TABLE "accessory_vouchers" ADD CONSTRAINT "accessory_vouchers_purchase_entry"
  CHECK ("purchaseId" IS NULL OR kind = 'ENTRY');

-- Only the ENTRY lines of an accessory voucher point to a purchase line.
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_purchase_line_entry"
  CHECK ("purchaseLineId" IS NULL OR ("accessoryVoucherId" IS NOT NULL AND type = 'ENTRY'));

-- The purchase-pending task links its purchase, and only it does. The new
-- enum value is compared as text (it cannot be used as a literal in the same
-- transaction that adds it).
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_purchase_link"
  CHECK ((kind::text = 'SALE_PRICE_PENDING') = ("purchaseId" IS NOT NULL));

-- The entry of a purchase line goes into a basket of the same accessory,
-- colour and origin, with the units of the line.
CREATE FUNCTION inventory_movement_purchase_line_matches() RETURNS trigger AS $$
DECLARE
  line RECORD;
  basket RECORD;
BEGIN
  IF NEW."purchaseLineId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "referenceId", "finishId", origin, profiles INTO line FROM "purchase_lines" WHERE id = NEW."purchaseLineId";
  SELECT b.basket, b."referenceId", b."finishId", l.origin INTO basket
    FROM "bundles" b LEFT JOIN "stock_lots" l ON l.id = b."lotId"
    WHERE b.id = NEW."bundleId";
  IF NOT basket.basket
    OR basket."referenceId" <> line."referenceId"
    OR basket."finishId" <> line."finishId"
    OR basket.origin IS DISTINCT FROM line.origin
    OR NEW.quantity <> line.profiles THEN
    RAISE EXCEPTION 'La línea de compra no corresponde a la canasta (accesorio, color, origen o unidades)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inventory_movement_purchase_line_matches
  BEFORE INSERT OR UPDATE OF "purchaseLineId", "bundleId", quantity ON "inventory_movements"
  FOR EACH ROW EXECUTE FUNCTION inventory_movement_purchase_line_matches();

-- Accessories are always sold with inventory (their baskets), never from the
-- list price of the pilot without inventory.
UPDATE "references" SET "stockTracked" = true
  WHERE NOT "stockTracked"
    AND "familyId" IN (SELECT id FROM "product_families" WHERE kind = 'ACCESSORY');

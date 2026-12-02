-- Accessory sales (docs/accesorios-venta.md): counter sales by Accesorios
-- with the generic customer «Mostrador», and sales orders whose accessory
-- lines are reserved and dispatched from the accessories warehouse while the
-- profiles keep their own location. Additive.

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "counter" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "accessoryLocationId" TEXT;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_accessoryLocationId_fkey" FOREIGN KEY ("accessoryLocationId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A single generic counter customer.
CREATE UNIQUE INDEX "customers_one_counter" ON "customers" ("counter") WHERE "counter";

CREATE INDEX "sales_orders_accessoryLocationId_idx" ON "sales_orders" ("accessoryLocationId");

-- «Ventas y accesorios» (docs/accesorios-venta.md): a SALES user who also
-- operates the accessories warehouse (baskets, entries, accessory dispatches).
-- Additive: nobody gains or loses access.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "accessoryAccess" BOOLEAN NOT NULL DEFAULT false;

-- Only sellers can have it.
ALTER TABLE "users" ADD CONSTRAINT "users_accessory_access_sales_only"
  CHECK (NOT "accessoryAccess" OR role = 'SALES');

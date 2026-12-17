-- Prices of the stock without chip (docs/precios-sin-chip.md): a purchase
-- loaded from the container cost Excel without a packing list. Confirming it
-- gives its cost to the China lots without chip of its references and
-- colours and creates its sale prices (the most expensive stays enabled).
ALTER TABLE "purchases" ADD COLUMN "chiplessPricing" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_chipless_pricing_no_packing_list"
  CHECK (NOT "chiplessPricing" OR "packingListId" IS NULL);

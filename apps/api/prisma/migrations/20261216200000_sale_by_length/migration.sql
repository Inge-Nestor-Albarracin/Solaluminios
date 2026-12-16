-- Sales by length (docs/ventas-por-medida.md): every profile is 6 m long. A
-- quote or order line may sell pieces shorter than that, charged in
-- proportion; null = the whole profile. Some references are sold whole only.
ALTER TABLE "quote_lines" ADD COLUMN "lengthMeters" DECIMAL(4,2);
ALTER TABLE "sales_order_lines" ADD COLUMN "lengthMeters" DECIMAL(4,2);
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_length_meters_range" CHECK ("lengthMeters" IS NULL OR ("lengthMeters" > 0 AND "lengthMeters" < 6));
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_length_meters_range" CHECK ("lengthMeters" IS NULL OR ("lengthMeters" > 0 AND "lengthMeters" < 6));

ALTER TABLE "references" ADD COLUMN "soldByLength" BOOLEAN NOT NULL DEFAULT true;
-- Zócalos S369 (9 cms) and S351 (10 cms): whole profiles only (user, 16/12/2026).
UPDATE "references" SET "soldByLength" = false WHERE code IN ('S369', 'S351');

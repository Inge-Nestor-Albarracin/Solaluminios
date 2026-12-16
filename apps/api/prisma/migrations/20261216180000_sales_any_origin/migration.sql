-- Sales choose only reference and colour (user, 16/12/2026): a quote or
-- order line without origin takes stock of any origin and the most expensive
-- enabled price. Lines saved before keep their origin.
ALTER TABLE "quote_lines" ALTER COLUMN "origin" DROP NOT NULL;
ALTER TABLE "sales_order_lines" ALTER COLUMN "origin" DROP NOT NULL;

-- Loose profiles without inventory (user, 17/12/2026): loose profiles of the
-- store from before the system was in use were never counted. Before taking
-- stock, the warehouse says how many of them it took for a dispatch line;
-- they are delivered to the customer but NEVER add to or subtract from the
-- inventory. NULL = not answered (or not asked). A new nullable column: no
-- existing row changes.
ALTER TABLE "dispatch_lines" ADD COLUMN "untrackedLoose" INTEGER;
ALTER TABLE "dispatch_lines"
  ADD CONSTRAINT "dispatch_lines_untracked_loose_range"
  CHECK ("untrackedLoose" IS NULL OR ("untrackedLoose" >= 0 AND "untrackedLoose" + COALESCE("offcutPieces", 0) <= "quantity"));

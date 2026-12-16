-- No backfill: a historical delivery has no recorded split.
ALTER TABLE "dispatch_lines"
  ADD COLUMN "offcutPieces" INTEGER,
  ADD CONSTRAINT "dispatch_lines_offcut_range"
    CHECK ("offcutPieces" IS NULL OR "offcutPieces" BETWEEN 0 AND "quantity");

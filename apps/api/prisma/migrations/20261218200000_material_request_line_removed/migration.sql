-- A line of a material request that the warehouse takes out because it has
-- no closed bundles (user, 18/12/2026, docs/solicitudes-a-bodega.md). Additive:
-- three nullable columns; existing lines are not removed.

-- AlterTable
ALTER TABLE "material_request_lines" ADD COLUMN     "removedAt" TIMESTAMPTZ(3),
ADD COLUMN     "removedById" TEXT,
ADD COLUMN     "removedNote" TEXT;

-- AddForeignKey
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Who and when go together.
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_removed_check" CHECK (("removedAt" IS NULL) = ("removedById" IS NULL));

-- Packing lists can be closed (docs/packing-list.md): closing keeps the
-- bundles registered so far as that packing list's own, so another container
-- of the same arrival fortnight can be compared with only the rest.
-- Additive: the unique arrival becomes «one OPEN packing list per arrival».

-- DropIndex
DROP INDEX "packing_lists_arrivalYear_arrivalMonth_arrivalHalf_key";

-- AlterTable
ALTER TABLE "packing_lists" ADD COLUMN     "closedAt" TIMESTAMPTZ(3),
ADD COLUMN     "closedById" TEXT;

-- CreateTable
CREATE TABLE "packing_list_bundles" (
    "bundleId" TEXT NOT NULL,
    "packingListId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packing_list_bundles_pkey" PRIMARY KEY ("bundleId")
);

-- CreateIndex
CREATE INDEX "packing_list_bundles_packingListId_idx" ON "packing_list_bundles"("packingListId");

-- CreateIndex
CREATE INDEX "packing_lists_arrivalYear_arrivalMonth_arrivalHalf_idx" ON "packing_lists"("arrivalYear", "arrivalMonth", "arrivalHalf");

-- CreateIndex
CREATE INDEX "packing_lists_closedById_idx" ON "packing_lists"("closedById");

-- AddForeignKey
ALTER TABLE "packing_lists" ADD CONSTRAINT "packing_lists_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_list_bundles" ADD CONSTRAINT "packing_list_bundles_packingListId_fkey" FOREIGN KEY ("packingListId") REFERENCES "packing_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_list_bundles" ADD CONSTRAINT "packing_list_bundles_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "bundles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one open packing list per arrival fortnight.
CREATE UNIQUE INDEX "packing_lists_one_open_per_arrival" ON "packing_lists" ("arrivalYear", "arrivalMonth", "arrivalHalf") WHERE "closedAt" IS NULL;
ALTER TABLE "packing_lists" ADD CONSTRAINT "packing_lists_closed_check" CHECK (("closedAt" IS NULL) = ("closedById" IS NULL));

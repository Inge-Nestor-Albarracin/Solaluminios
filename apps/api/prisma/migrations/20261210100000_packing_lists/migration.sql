-- Packing list of a container uploaded from its Excel (docs/packing-list.md):
-- what should arrive, compared with the registered serialized chips of the
-- same arrival fortnight. It never adds stock. Additive: two new tables.

-- CreateTable
CREATE TABLE "packing_lists" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fileName" TEXT,
    "arrivalYear" INTEGER NOT NULL,
    "arrivalMonth" INTEGER NOT NULL,
    "arrivalHalf" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "packing_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "packing_list_lines" (
    "id" TEXT NOT NULL,
    "packingListId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "referenceText" TEXT NOT NULL,
    "colorText" TEXT NOT NULL,
    "totalPieces" INTEGER,
    "packs" JSONB NOT NULL,

    CONSTRAINT "packing_list_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "packing_lists_uploadedById_idx" ON "packing_lists"("uploadedById");

-- CreateIndex
CREATE UNIQUE INDEX "packing_lists_arrivalYear_arrivalMonth_arrivalHalf_key" ON "packing_lists"("arrivalYear", "arrivalMonth", "arrivalHalf");

-- CreateIndex
CREATE INDEX "packing_list_lines_packingListId_idx" ON "packing_list_lines"("packingListId");

-- AddForeignKey
ALTER TABLE "packing_lists" ADD CONSTRAINT "packing_lists_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_list_lines" ADD CONSTRAINT "packing_list_lines_packingListId_fkey" FOREIGN KEY ("packingListId") REFERENCES "packing_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "packing_lists" ADD CONSTRAINT "packing_lists_arrival_check"
  CHECK ("arrivalMonth" BETWEEN 1 AND 12 AND "arrivalHalf" IN (1, 2) AND "arrivalYear" BETWEEN 2000 AND 2099);
ALTER TABLE "packing_list_lines" ADD CONSTRAINT "packing_list_lines_packs_array"
  CHECK (jsonb_typeof("packs") = 'array');

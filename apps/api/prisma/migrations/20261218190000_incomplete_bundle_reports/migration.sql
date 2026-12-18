-- Bundles of a material request found incomplete by the warehouse (user,
-- 18/12/2026, docs/solicitudes-a-bodega.md): a history of reports and a task
-- kind for the reviewer. Additive: a new enum value and a new table; no
-- existing row changes.

-- AlterEnum
ALTER TYPE "TaskKind" ADD VALUE 'INCOMPLETE_BUNDLE';

-- CreateTable
CREATE TABLE "incomplete_bundle_reports" (
    "id" TEXT NOT NULL,
    "materialRequestId" TEXT NOT NULL,
    "materialRequestLineId" TEXT NOT NULL,
    "bundleId" TEXT NOT NULL,
    "systemQuantity" INTEGER NOT NULL,
    "countedQuantity" INTEGER NOT NULL,
    "note" TEXT,
    "reportedById" TEXT NOT NULL,
    "taskId" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incomplete_bundle_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "incomplete_bundle_reports_taskId_key" ON "incomplete_bundle_reports"("taskId");

-- CreateIndex
CREATE INDEX "incomplete_bundle_reports_bundleId_reviewedAt_idx" ON "incomplete_bundle_reports"("bundleId", "reviewedAt");

-- CreateIndex
CREATE INDEX "incomplete_bundle_reports_materialRequestId_idx" ON "incomplete_bundle_reports"("materialRequestId");

-- CreateIndex
CREATE INDEX "incomplete_bundle_reports_materialRequestLineId_idx" ON "incomplete_bundle_reports"("materialRequestLineId");

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_materialRequestId_fkey" FOREIGN KEY ("materialRequestId") REFERENCES "material_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_materialRequestLineId_fkey" FOREIGN KEY ("materialRequestLineId") REFERENCES "material_request_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "bundles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The worker counted fewer profiles than the system has (never negative).
ALTER TABLE "incomplete_bundle_reports" ADD CONSTRAINT "incomplete_bundle_reports_counted_check" CHECK ("countedQuantity" >= 0 AND "countedQuantity" < "systemQuantity");

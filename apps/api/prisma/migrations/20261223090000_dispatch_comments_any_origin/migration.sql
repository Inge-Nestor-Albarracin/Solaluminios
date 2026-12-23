-- Comments of a dispatch (user, 23/12/2026): seller, warehouse and
-- administrator; never edited nor deleted.
CREATE TABLE "dispatch_comments" (
    "id" TEXT NOT NULL,
    "dispatchId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "operationKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "dispatch_comments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "dispatch_comments_text" CHECK (btrim("text") <> '')
);
CREATE UNIQUE INDEX "dispatch_comments_operationKey_key" ON "dispatch_comments"("operationKey");
CREATE INDEX "dispatch_comments_dispatchId_createdAt_idx" ON "dispatch_comments"("dispatchId", "createdAt");
ALTER TABLE "dispatch_comments" ADD CONSTRAINT "dispatch_comments_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "dispatches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "dispatch_comments" ADD CONSTRAINT "dispatch_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A material request takes any origin; only the administrator requires one.
ALTER TABLE "material_request_lines" ALTER COLUMN "origin" DROP NOT NULL;

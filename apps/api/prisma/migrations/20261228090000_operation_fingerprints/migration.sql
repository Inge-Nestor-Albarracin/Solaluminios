-- What each saved operation was sent with: repeating its key with other data
-- is refused instead of answering «saved» and dropping the change. Operations
-- saved before this table have no row and keep answering as before.
CREATE TABLE "operation_fingerprints" (
  "scope" TEXT NOT NULL,
  "operationKey" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "operation_fingerprints_pkey" PRIMARY KEY ("scope", "operationKey")
);

-- Opened bundles whose loose profiles the warehouse did not find while
-- preparing the dispatch: it uses other material and does not ask for them.
ALTER TABLE "dispatches" ADD COLUMN "missingBundleIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- One bundle may cover several equal lines of the same dispatch (a bundle of
-- 10 for two lines of 4): one pick per bundle AND line. The old index allowed
-- a single line per bundle and left the other line impossible to complete.
-- Only the index changes: no row is touched. The previous version of the API
-- also works with the new index, so going back needs no database change.
CREATE UNIQUE INDEX "dispatch_picks_dispatchId_bundleId_dispatchLineId_key" ON "dispatch_picks"("dispatchId", "bundleId", "dispatchLineId");
DROP INDEX "dispatch_picks_dispatchId_bundleId_key";

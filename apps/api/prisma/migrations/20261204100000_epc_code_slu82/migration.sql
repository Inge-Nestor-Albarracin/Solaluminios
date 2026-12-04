-- Chip code of SLU82 (user, 04/12/2026; docs/chips-serializados.md). The
-- remarking prints it as 000082, but the catalog keeps the code SLU82 (the
-- other SLU references are 1101, 1102… in the catalog and need no code), so
-- the reader looked for a reference «82» that does not exist. Data only, safe
-- on any database: the code is set only when SLU82 exists, has no code yet and
-- no other reference uses 000082. Nothing is overwritten.

UPDATE "references" AS r
SET "epcCode" = '000082', "updatedAt" = now()
WHERE r.code = 'SLU82'
  AND r."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "references" o WHERE o."epcCode" = '000082');

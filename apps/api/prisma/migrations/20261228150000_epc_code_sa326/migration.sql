-- Chip code of SA326 (user, 28/12/2026): 0EA326, the S written as E like the
-- other S references. Data only, safe on any database: the code is set only
-- when SA326 exists, has no code yet and no other reference uses 0EA326.
-- Nothing is overwritten.

UPDATE "references" AS r
SET "epcCode" = '0EA326', "updatedAt" = now()
WHERE r.code = 'SA326'
  AND r."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "references" o WHERE o."epcCode" = '0EA326');

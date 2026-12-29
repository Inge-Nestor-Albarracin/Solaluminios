-- Chip code of the colour Brillo (user, 28/12/2026): C6. Data only, safe on
-- any database: the code is set only when BR exists, has no code yet and no
-- other colour uses C6. Nothing is overwritten.

UPDATE "finishes" AS f
SET "epcCode" = 'C6', "updatedAt" = now()
WHERE f.code = 'BR'
  AND f."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "finishes" o WHERE o."epcCode" = 'C6');

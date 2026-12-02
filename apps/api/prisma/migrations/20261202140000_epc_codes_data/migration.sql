-- Chip codes of the serialized EPCs (docs/chips-serializados.md), confirmed
-- with the packing list and the user on 01/12/2026. Data only, safe on any
-- database: a code is set only when that colour or reference exists, has no
-- code yet and no other row already uses that code. Nothing is overwritten.

-- Colours: C1 P.Black, C2 Silver, C3 P.White, C4 Crudo, C5 Champagne.
UPDATE "finishes" AS f
SET "epcCode" = v.epc, "updatedAt" = now()
FROM (VALUES ('NP', 'C1'), ('BM', 'C2'), ('BP', 'C3'), ('CR', 'C4'), ('CH', 'C5')) AS v(code, epc)
WHERE f.code = v.code
  AND f."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "finishes" o WHERE o."epcCode" = v.epc);

-- References whose chip code is not their catalog code without leading zeros
-- (the S becomes E; 3771 is printed as F03771).
UPDATE "references" AS r
SET "epcCode" = v.epc, "updatedAt" = now()
FROM (VALUES ('S351', '00E351'), ('S369', '00E369'), ('S391', '00E391'), ('S463', '00E463'), ('3771', 'F03771')) AS v(code, epc)
WHERE r.code = v.code
  AND r."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "references" o WHERE o."epcCode" = v.epc);

-- Origin B1 = China (already loaded by 20261201120000_epc_serial_codes).
INSERT INTO "epc_origin_codes" ("code", "origin", "updatedAt")
VALUES ('B1', 'CHINA', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

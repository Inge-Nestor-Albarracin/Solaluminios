-- Chip codes of the T and U references (user, 02/12/2026; docs/chips-serializados.md).
-- Hexadecimal stops at F, so the remarking writes T as D and U as C, padded
-- with zeros to six characters: T094 → 00D094, T82 → 000D82, U068 → 00C068.
-- The chip reader also applies that rule to references created later; this
-- loads the code of the existing ones, visible in Administración → Códigos
-- de chip. Data only, safe on any database: a code is set only when the
-- reference has none and no other reference uses it. Nothing is overwritten.

UPDATE "references" AS r
SET "epcCode" = v.epc, "updatedAt" = now()
FROM (
  SELECT id, lpad(CASE left(code, 1) WHEN 'T' THEN 'D' ELSE 'C' END || substr(code, 2), 6, '0') AS epc
  FROM "references"
  WHERE code ~ '^[TU][0-9]{1,5}$'
) AS v
WHERE r.id = v.id
  AND r."epcCode" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "references" o WHERE o."epcCode" = v.epc);

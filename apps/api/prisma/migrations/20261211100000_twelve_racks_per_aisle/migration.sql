-- Racks (burros) 1 to 12 in every aisle (user, 11/12/2026; docs/pasillos-sin-burros.md).
-- The mass registration of serialized chips chooses the rack again. Data only,
-- safe on any database: only the missing racks are added (active); existing
-- racks, their bundles and movements do not change. Rack 1 stays the hidden
-- rack of the screens that choose only the aisle.
INSERT INTO "racks" (id, number, active, "aisleId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, n, true, a.id, now(), now()
FROM "aisles" a
CROSS JOIN generate_series(1, 12) AS n
ON CONFLICT ("aisleId", number) DO NOTHING;

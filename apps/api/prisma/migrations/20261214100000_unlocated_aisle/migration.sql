-- «Por ubicar»: aisle 0 with its rack 0 in every warehouse (bodega) (user,
-- 14/12/2026; docs/pasillo-por-ubicar.md). Bundles whose place is not known
-- yet (e.g. the 3rd floor, too high to read the chips) are registered there
-- and later transferred to their real aisle and rack. Number 0 is reserved:
-- the API creates aisles and racks from 1. Data only, safe on any database:
-- only what is missing is added; nothing existing changes.
INSERT INTO "aisles" (id, number, "floorNumber", active, "warehouseId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 0, NULL, true, w.id, now(), now()
FROM "warehouses" w
WHERE w.type = 'WAREHOUSE'
ON CONFLICT ("warehouseId", number) DO NOTHING;

INSERT INTO "racks" (id, number, active, "aisleId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 0, true, a.id, now(), now()
FROM "aisles" a
WHERE a.number = 0
ON CONFLICT ("aisleId", number) DO NOTHING;

-- Branches and aisles requested by the user (02/12/2026, docs/pasillos-sin-burros.md).
-- Data only, written to be safe on any database: nothing is duplicated and
-- nothing existing is deleted.
--
-- 1. The main branch «Solualuminios» is the site of the accessories warehouse
--    (the «Sede 139»; it may also have been created with code 116). It is
--    renamed and gets a warehouse (bodega) and a retail store (almacén).
-- 2. Aisles 1 to 12 in that warehouse. Racks are no longer chosen nor shown:
--    each aisle gets its hidden rack 1, where the bundles of the aisle go.
-- 3. The branch «Siberia» with its warehouse.

DO $$
DECLARE
  principal TEXT;
  bodega TEXT;
  siberia TEXT;
  accessory_sites INT;
BEGIN
  -- Main branch: by code, else the only branch with an accessories warehouse,
  -- else a new one.
  SELECT id INTO principal FROM "branches" WHERE code = 'SOLUALUMINIOS';
  IF principal IS NULL THEN
    SELECT id INTO principal FROM "branches" WHERE code = '139';
  END IF;
  IF principal IS NULL THEN
    SELECT id INTO principal FROM "branches" WHERE code = '116';
  END IF;
  IF principal IS NULL THEN
    SELECT count(DISTINCT "branchId") INTO accessory_sites FROM "warehouses" WHERE type = 'ACCESSORY_WAREHOUSE';
    IF accessory_sites = 1 THEN
      SELECT "branchId" INTO principal FROM "warehouses" WHERE type = 'ACCESSORY_WAREHOUSE' LIMIT 1;
    END IF;
  END IF;
  IF principal IS NULL THEN
    INSERT INTO "branches" (id, code, name, active, "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, 'SOLUALUMINIOS', 'Solualuminios', true, now(), now())
    RETURNING id INTO principal;
  END IF;
  UPDATE "branches" SET name = 'Solualuminios', active = true, "updatedAt" = now() WHERE id = principal;

  -- Its warehouse and its retail store.
  INSERT INTO "warehouses" (id, code, name, type, active, "branchId", "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, 'BODEGA-SOLU', 'Bodega Solualuminios', 'WAREHOUSE', true, principal, now(), now())
  ON CONFLICT ("branchId", code) DO NOTHING;
  INSERT INTO "warehouses" (id, code, name, type, active, "branchId", "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, 'ALMACEN-SOLU', 'Almacén Solualuminios', 'RETAIL_STORE', true, principal, now(), now())
  ON CONFLICT ("branchId", code) DO NOTHING;
  SELECT id INTO bodega FROM "warehouses" WHERE "branchId" = principal AND code = 'BODEGA-SOLU';

  -- Aisles 1 to 12, each with its hidden rack 1.
  INSERT INTO "aisles" (id, number, active, "warehouseId", "createdAt", "updatedAt")
  SELECT gen_random_uuid()::text, n, true, bodega, now(), now() FROM generate_series(1, 12) AS n
  ON CONFLICT ("warehouseId", number) DO NOTHING;
  INSERT INTO "racks" (id, number, active, "aisleId", "createdAt", "updatedAt")
  SELECT gen_random_uuid()::text, 1, true, a.id, now(), now()
  FROM "aisles" a
  WHERE a."warehouseId" = bodega
    AND NOT EXISTS (SELECT 1 FROM "racks" r WHERE r."aisleId" = a.id);

  -- Siberia and its warehouse.
  INSERT INTO "branches" (id, code, name, active, "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, 'SIBERIA', 'Siberia', true, now(), now())
  ON CONFLICT (code) DO NOTHING;
  SELECT id INTO siberia FROM "branches" WHERE code = 'SIBERIA';
  INSERT INTO "warehouses" (id, code, name, type, active, "branchId", "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, 'BODEGA-SIBERIA', 'Bodega Siberia', 'WAREHOUSE', true, siberia, now(), now())
  ON CONFLICT ("branchId", code) DO NOTHING;
END $$;

-- The accessories warehouse belongs to the main branch «Solualuminios»
-- (user, 02/12/2026; docs/pasillos-sin-burros.md). Data only, safe on any
-- database:
-- - if the main branch already has an accessories warehouse, nothing changes;
-- - if the database has exactly one accessories warehouse elsewhere, it moves
--   to the main branch (its baskets, vouchers and sales keep pointing to it);
-- - otherwise a «Bodega de accesorios» is created in the main branch.

DO $$
DECLARE
  principal TEXT;
  elsewhere INT;
  moving TEXT;
  moving_code TEXT;
BEGIN
  SELECT id INTO principal FROM "branches" WHERE code = 'SOLUALUMINIOS';
  IF principal IS NULL THEN
    SELECT id INTO principal FROM "branches" WHERE code IN ('139', '116') ORDER BY code LIMIT 1;
  END IF;
  IF principal IS NULL THEN
    SELECT id INTO principal FROM "branches" WHERE name = 'Solualuminios' ORDER BY "createdAt", id LIMIT 1;
  END IF;
  IF principal IS NULL THEN
    RAISE NOTICE 'No hay sucursal principal Solualuminios: no se cambia la bodega de accesorios';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM "warehouses" WHERE "branchId" = principal AND type = 'ACCESSORY_WAREHOUSE') THEN
    RETURN;
  END IF;

  SELECT count(*) INTO elsewhere FROM "warehouses" WHERE type = 'ACCESSORY_WAREHOUSE';
  IF elsewhere = 1 THEN
    SELECT id, code INTO moving, moving_code FROM "warehouses" WHERE type = 'ACCESSORY_WAREHOUSE';
    -- Location codes are unique per branch.
    IF EXISTS (SELECT 1 FROM "warehouses" WHERE "branchId" = principal AND code = moving_code) THEN
      moving_code := moving_code || '-ACC';
    END IF;
    UPDATE "warehouses"
    SET "branchId" = principal, code = moving_code, active = true, "updatedAt" = now()
    WHERE id = moving;
  ELSE
    INSERT INTO "warehouses" (id, code, name, type, active, "branchId", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, 'BODEGA-ACCESORIOS', 'Bodega de accesorios', 'ACCESSORY_WAREHOUSE', true, principal, now(), now())
    ON CONFLICT ("branchId", code) DO NOTHING;
  END IF;
END $$;

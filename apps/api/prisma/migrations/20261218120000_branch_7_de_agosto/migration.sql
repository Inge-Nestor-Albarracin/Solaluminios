-- Branch «7 de agosto» with its retail store «Almacén 7 de agosto»
-- (requested by the user on 18/12/2026). Material requests list every active
-- RETAIL_STORE as a destination, and production had no location for this
-- branch. Data only, safe on any database: nothing is duplicated, moved or
-- deleted. Databases that already have it (development) do not change.

DO $$
DECLARE
  agosto TEXT;
BEGIN
  -- The branch: by code, else by name (it may have been created by hand),
  -- else a new one.
  SELECT id INTO agosto FROM "branches" WHERE code = '7-AGOSTO';
  IF agosto IS NULL THEN
    SELECT id INTO agosto FROM "branches" WHERE lower(trim(name)) = '7 de agosto' ORDER BY "createdAt" LIMIT 1;
  END IF;
  IF agosto IS NULL THEN
    INSERT INTO "branches" (id, code, name, active, "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, '7-AGOSTO', '7 de agosto', true, now(), now())
    RETURNING id INTO agosto;
  END IF;

  -- Its retail store (no aisles: stores do not use them).
  INSERT INTO "warehouses" (id, code, name, type, active, "branchId", "createdAt", "updatedAt")
  VALUES (gen_random_uuid()::text, 'ALM-7-AGOSTO', 'Almacén 7 de agosto', 'RETAIL_STORE', true, agosto, now(), now())
  ON CONFLICT ("branchId", code) DO NOTHING;
END $$;

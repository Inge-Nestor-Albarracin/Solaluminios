-- Bundles in a retail store stay CLOSED (user, 17/12/2026: for lack of space
-- the store keeps whole bundles). Until now a bundle registered, received or
-- transferred into a store was opened automatically. The bundles opened ONLY
-- that way and that never lost a profile (no exit, adjustment or return:
-- their movements are only the entry, transfers and that one opening) are
-- closed again. Bundles with any sale or change keep their opening.
--
-- Only "openedAt"/"openedById" change; the visible history keeps the old
-- OPENING movement and each closing is recorded in audit_events
-- (Bundle / STORE_OPENING_REVERTED), as the user decided.

-- Prisma runs each statement on its own: everything goes in ONE DO block, so
-- the records, the closing and the trigger switch are all or nothing (the
-- trigger can never stay disabled). A bundle is opened once
-- (bundles_opened_is_final): this closing is the one exception.
DO $$
BEGIN
  INSERT INTO public.audit_events (id, entity, "entityId", action, data, reason, "userId", at)
  SELECT 'store-close-' || b.id, 'Bundle', b.id, 'STORE_OPENING_REVERTED',
         jsonb_build_object('epc', b.epc, 'quantity', b.quantity, 'openedAt', b."openedAt", 'openedById', b."openedById"),
         'Se abrió solo por llegar a un almacén y no se vendió: vuelve a ser paquete cerrado', NULL, now()
  FROM public.bundles b
  WHERE b."openedAt" IS NOT NULL AND NOT b.chipless AND NOT b.basket AND b.quantity > 0
    AND EXISTS (
      SELECT 1 FROM public.inventory_movements m
      WHERE m."bundleId" = b.id AND m.type::text = 'OPENING'
        AND m.reason ~ '^Abierto (al registrarse|al recibirse|al llegar por traslado): .* es un almacén y allí los perfiles quedan sueltos$')
    AND (SELECT count(*) FROM public.inventory_movements m WHERE m."bundleId" = b.id AND m.type::text = 'OPENING') = 1
    AND NOT EXISTS (
      SELECT 1 FROM public.inventory_movements m
      WHERE m."bundleId" = b.id AND m.type::text NOT IN ('INITIAL_STOCK', 'ENTRY', 'TRANSFER', 'OPENING'));

  ALTER TABLE public.bundles DISABLE TRIGGER bundles_opened_is_final;
  UPDATE public.bundles b SET "openedAt" = NULL, "openedById" = NULL, "updatedAt" = now()
  WHERE b."openedAt" IS NOT NULL
    AND b.id IN (SELECT a."entityId" FROM public.audit_events a WHERE a.action = 'STORE_OPENING_REVERTED' AND a.id = 'store-close-' || a."entityId");
  ALTER TABLE public.bundles ENABLE TRIGGER bundles_opened_is_final;
END
$$;

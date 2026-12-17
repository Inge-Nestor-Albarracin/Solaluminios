# Almacén con paquetes cerrados y chip abierto solo de consulta

Estado al **17/12/2026**: hecho en desarrollo. **Con migración nueva**
`20261217160000_store_bundles_stay_closed`.

## Decisiones del usuario (17/12/2026)

- **Paquetes completos en el almacén:** por falta de espacio, el almacén guarda
  paquetes completos.
  - Registrar, recibir o trasladar un paquete a un almacén **ya no lo abre**:
    llega cerrado y se abre solo cuando se vende una parte.
  - Funciona igual que en bodega: el despacho lee el chip y, si sale solo una
    parte, el paquete se abre al confirmar.
- **Cierre retroactivo:** al desplegar, la migración vuelve a cerrar los
  paquetes que se abrieron solos por llegar a un almacén y que nunca perdieron
  perfiles.
  - Se cierran estén donde estén hoy, en el almacén o ya devueltos a la bodega.
  - Los que tuvieron cualquier venta o cambio siguen abiertos.
  - Se aplica **automáticamente** con `prisma migrate deploy`.
  - **El historial visible no cambia:** la «Apertura» antigua se sigue viendo.
    Cada cierre queda solo en auditoría (`audit_events`, `Bundle /
    STORE_OPENING_REVERTED`, id `store-close-<paquete>`).
- **Chip abierto = solo consulta en la lectura masiva:** el chip de un paquete
  abierto (ya se vendió una parte) aparece como **«Abierto · solo consulta»**.
  - No muestra la ubicación, porque el chip ya no indica dónde están los
    perfiles sueltos.
  - No entra en «Trasladar los paquetes leídos».
  - Desde el detalle del paquete (Operaciones → Traslado) sí se puede
    trasladar.

## Qué paquetes cierra la migración

Paquetes que cumplen todo esto:
- están abiertos, no son inventario sin chip ni canasta, y tienen perfiles;
- su única apertura tiene uno de estos motivos automáticos del almacén:
  - «Abierto al registrarse: … es un almacén y allí los perfiles quedan
    sueltos»;
  - «Abierto al recibirse: …»;
  - «Abierto al llegar por traslado: …»;
- solo tienen movimientos de entrada, traslado y esa apertura: ninguna salida,
  ajuste ni devolución.

En la base de desarrollo cerró 3 paquetes: `000177C1B10300121260002{5,6,7}`,
de 30 perfiles cada uno, en el Almacén Solualuminios.

**Para ver antes qué cerraría en producción** (solo lectura, con `psql` en el
servidor):

```sql
SELECT b.epc, b.quantity, l.name
FROM bundles b JOIN warehouses l ON l.id = b."inventoryLocationId"
WHERE b."openedAt" IS NOT NULL AND NOT b.chipless AND NOT b.basket AND b.quantity > 0
  AND EXISTS (SELECT 1 FROM inventory_movements m WHERE m."bundleId" = b.id AND m.type = 'OPENING'
    AND m.reason ~ '^Abierto (al registrarse|al recibirse|al llegar por traslado): .* es un almacén y allí los perfiles quedan sueltos$')
  AND (SELECT count(*) FROM inventory_movements m WHERE m."bundleId" = b.id AND m.type = 'OPENING') = 1
  AND NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m."bundleId" = b.id
    AND m.type::text NOT IN ('INITIAL_STOCK', 'ENTRY', 'TRANSFER', 'OPENING'))
ORDER BY b.epc;
```

**La regla «un paquete se abre una vez» se mantiene.** La migración apaga ese
trigger solo mientras cierra, dentro de un único bloque `DO`: o se hace todo o
no se hace nada, y el trigger nunca queda apagado. Un paquete cerrado así se
puede volver a abrir cuando se venda una parte.

## Cambios

API:
- **`inventory/inventory.shared.ts`:**
  - `Place.loose` pasa a ser `Place.store`;
  - `moveBundle` ya no abre el paquete;
  - se quitó `storeOpeningReason`.
- **Registro, recepción de China, traslados y despacho de solicitudes de
  material:** ya no crean la apertura al llegar a un almacén
  (`inventory.service.ts`, `supply/inbound.service.ts`,
  `inventory-operations.service.ts`, `material-requests.service.ts`).
- **`POST /inventory/bundles/transfer`:** acepta `fromReading: true`. Con esa
  marca rechaza los paquetes abiertos con «Está abierto (ya se vendió una
  parte): en la lectura es solo consulta…». La respuesta ya no trae `opened`.

Web:
- `BulkReadView.tsx` y `BulkTransferPanel.tsx` (prop `fromReading`);
- se actualizaron los textos que decían que el almacén abre los paquetes:
  - `LocationSelectors.tsx`;
  - `RegisterBundleView.tsx`;
  - `MaterialRequestView.tsx`;
  - `OperationsPanel.tsx`.

Pruebas:
- **`test/retail-store-loose.e2e-spec.ts`:** reescrita a la regla nueva, más:
  - el rechazo de un paquete abierto desde la lectura;
  - la migración corrida sobre paquetes con el estado anterior: cierra el que
    no se vendió, deja abierto el vendido, deja la auditoría y vuelve a
    encender el trigger.
- **`material-requests` y `sales-by-branch`:** se ajustaron a la regla nueva.
  `sales-by-branch` abre a mano el paquete del almacén para seguir probando
  los perfiles sueltos.

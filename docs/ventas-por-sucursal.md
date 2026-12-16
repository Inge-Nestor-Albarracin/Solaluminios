# Ventas por sucursal y sin origen: plan por partes y estado

Documento vivo. Se actualiza al terminar cada paso. Última actualización:
16/12/2026 (las tres partes hechas y subidas a main).

## Lo que pidió el usuario

> En el área de ventas nadie va a tener que escoger bodega o almacén, solo
> sucursal, y de ahí el sistema dirá de dónde sacarlo. Los de ventas no
> escogerán nacional o China (eso queda para compras y el EPC); solo escogen
> la referencia y se vende al precio más caro. A los bodegueros no les
> importa sacar nacional o chino.

Decisiones tomadas con el usuario:

| Tema | Decisión |
| --- | --- |
| Origen en ventas | No se escoge. Se vende al precio habilitado **más caro** entre China y Nacional. |
| Origen en bodega | El bodeguero puede sacar paquetes nacionales o chinos. |
| Origen en compras, lotes y EPC | Se conserva igual que antes. |
| Proveedor exigido | Se mantiene opcional (la API lo acepta; hoy la pantalla no lo ofrece). |
| Paquetes sin origen (sin lote) | Solo existen en localhost: siguen sin venderse. |
| Cuándo se escoge la sucursal | Al confirmar la orden (por defecto, la del vendedor). |
| Varias bodegas en la sucursal | Un solo despacho; la guía dice en qué bodega o almacén está cada paquete (en la principal, bodega y almacén están juntos y tienen los mismos responsables, salvo accesorios). |
| Accesorios | Siguen aparte, con su bodega de accesorios. |

## Plan por partes

### Parte 1 — Ventas sin origen, al precio más caro · HECHA (en main)

- Migración `20261216180000_sales_any_origin`: `quote_lines.origin` y
  `sales_order_lines.origin` admiten null (null = cualquier origen). No cambia
  datos.
- Precio: el habilitado más caro de la referencia y el color; con proveedor
  exigido, el más caro de los orígenes de ese proveedor.
- Reserva y despacho: un renglón sin origen usa paquetes de cualquier origen;
  los renglones que exigen origen o proveedor se atienden primero.
- Pantalla de cotización sin «Origen requerido»; las cotizaciones anteriores
  que exigen un origen lo muestran, con el botón «Vender de cualquier origen».
- Pruebas: `test/sales-any-origin.e2e-spec.ts` y suite e2e completa 334/334.
  Revisado en el navegador.
- Detalle en `docs/development-status.md` («Ventas sin origen…»).

### Parte 2 — Solo sucursal al confirmar · HECHA (en main)

- Al confirmar la orden se escoge la **sucursal** (viene puesta la del
  vendedor). No hay migración: la orden y el despacho guardan, como antes,
  una ubicación «principal» de la sucursal (la primera bodega activa por
  código; si no hay, el primer almacén).
- **Reserva**: en todas las bodegas y almacenes activos de la sucursal; nunca
  en la bodega de accesorios ni en otra sucursal. Se sigue usando primero lo
  suelto, luego lo cerrado y al final lo sin chip.
- **Un solo despacho** para toda la sucursal. Responsables posibles: los
  bodegueros de cualquier bodega o almacén de la sucursal; ellos lo ven y lo
  pueden preparar y confirmar aunque no sean el responsable asignado.
- **Guía de despacho**: cada tarea dice el lugar completo («Almacén»,
  «Bodega · Pasillo 5 · Burro 1»). Un paquete de otra sucursal abre
  incidencia: «este despacho sale de la sucursal …».
- **Cotización**: la disponibilidad se muestra por sucursal («en Principal
  (tu sucursal)», «En otras sucursales: …»).
- **Lectores fijos**: sirven los lectores de cualquier bodega o almacén de la
  sucursal del despacho.
- **Devoluciones**: se reciben en la ubicación principal de la orden; los
  perfiles vuelven al paquete del que salieron, esté en la bodega o en el
  almacén de la sucursal. Los bodegueros de la sucursal ven y reciben las
  devoluciones.
- **API**: `POST /sales-orders/:id/confirm` acepta `branchId` (y sigue
  aceptando `inventoryLocationId`, que vale por su sucursal);
  `POST /sales-orders/:id/dispatches` acepta `branchId` para una entrega
  parcial; `GET /dispatches/eligible-assignees?branchId=…`.
- Código nuevo: `apps/api/src/modules/locations/branch-scope.ts`
  (alcance de la sucursal), `apps/web/src/lib/myBranch.ts`.
- Pruebas: `test/sales-by-branch.e2e-spec.ts`; dos pruebas que suponían dos
  bodegas de la misma sucursal con equipos distintos ahora usan dos
  sucursales (`sales-dispatch`, `sales-returns-hardening`). Suite e2e
  completa 335/335. Revisado en el navegador (escritorio y celular).

### Parte 3 — Revisión del lado del bodeguero · HECHA (en main)

- Prueba e2e (`test/sales-by-branch.e2e-spec.ts`, segundo caso): sucursal
  con Bodega (10 nacionales), Bodega 2 (10 chinos) y Almacén (5 chinos
  sueltos). Orden de 15 sin origen: se reservan los 5 sueltos y el paquete
  nacional (el más antiguo). El bodeguero lee **otro** paquete, el chino de
  Bodega 2: se acepta, la reserva pasa a ese paquete y el nacional queda libre
  para otras órdenes. El bodeguero del almacén retira los 5 sueltos y
  confirma la salida aunque no sea el responsable asignado. Las salidas salen
  de la ubicación de cada paquete.
- Textos para el bodeguero: ya no dicen «sueltos del almacén» (ahora
  «Almacén» es un lugar concreto). Leer un paquete abierto: «sus perfiles son
  sueltos; si la guía los pide, retíralos y pulsa «Ya los retiré»». Leer un
  paquete cerrado cuando faltan sueltos: «se completa con N perfiles sueltos
  ya separados (la guía dice dónde están)».
- Revisado en el navegador como bodeguero, en celular: lista de despachos
  («sucursal …»), guía con «Bodega · Pasillo…» y «Almacén», lectura del
  paquete chino de Bodega 2 por teclado, «Ya los retiré», «✓ TODO
  PREPARADO» y confirmación de la salida. En la base: el paquete nacional
  quedó con sus 10 perfiles y sin reservas.
- Regla que se mantiene: **primero los sueltos**, estén en la bodega o en el
  almacén de la sucursal; luego los paquetes cerrados (el más antiguo); al
  final lo sin chip.

## Estado general del proyecto (16/12/2026)

En `main` (subido):

- `ffe88451` Compra de contenedor desde su Excel de costos.
- `1a8de6da` Inventario sin chip; se retira la venta sin inventario.
- `20d2738d` Carga de clientes del software contable al servidor.

Subido a main el 16/12/2026 (después de `20d2738d`): guía de despacho («FALTAN N», tareas por renglón) y las partes 1, 2 y 3 de este documento.

Pendiente en el servidor de producción:

- Desplegar y ejecutar `pnpm exec prisma migrate deploy` (migraciones de
  contenedor, inventario sin chip y ventas sin origen).
- Cargar los clientes: `node scripts/import-customers.mjs --file
  /tmp/clientes.xlsx --by <usuario de la app> --apply` y después borrar el
  archivo (`sudo rm /tmp/clientes.xlsx`).

Pendiente de documentación:

- `docs/manual/manual-ventas.html` todavía explica escoger el origen y la
  bodega; se actualiza al terminar las tres partes.

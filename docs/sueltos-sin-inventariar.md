# Sueltos sin inventariar en el despacho

Estado al **17/12/2026**: hecho en desarrollo. **Con migración nueva**
`20261217180000_dispatch_untracked_loose`.

## Para qué

Los perfiles sueltos que había en el almacén antes de usar el sistema nunca
se inventariaron. No se pueden auditar ni descontar, pero sí se venden.

Por eso, en el despacho el bodeguero revisa primero esos sueltos y escribe
cuántos tomó. El sistema resta y solo pide del inventario lo que falta.

**Regla del usuario:** estos sueltos **nunca suman ni descuentan
inventario**, ni al salir ni al volver.

## Decisiones del usuario (17/12/2026)

- **Se pregunta en todos los despachos de perfiles** de una sucursal que
  tenga un almacén activo. Los despachos de accesorios no preguntan.
- **La respuesta es obligatoria**, aunque sea 0. Sin ella no se confirma la
  salida.
- **Responde** el responsable del despacho o un bodeguero de la sucursal, como
  el retal. También el administrador.
- **Hay un interruptor** en Administración → «Sueltos sin inventariar», para
  dejar de preguntar cuando esos sueltos ya estén contados y cargados (por
  ejemplo, como inventario sin chip). Por defecto está encendido.

## Cómo funciona

1. **La guía pregunta primero:** «🔎 Revisa primero el almacén» y el resumen
   dice «REVISA PRIMERO EL ALMACÉN».
   - El bodeguero escribe la cantidad o pulsa «No hay sueltos (0)».
   - Hasta que responda, la guía no muestra paquetes ni sueltos para retirar.
2. **El sistema resta y libera reservas.** Ejemplo: orden de 9 con 4 sueltos
   sin inventariar.
   - Del inventario se piden 5.
   - Las 4 reservas que sobran se liberan y quedan disponibles para otras
     órdenes.
   - La cantidad se puede cambiar mientras el despacho esté abierto. Si ya hay
     preparados de más, primero hay que quitarlos.
3. **Al confirmar la salida:**
   - solo los 5 generan salida del inventario;
   - el cliente recibe los 9 (`dispatchedQuantity = 9`);
   - el renglón guarda `untrackedLoose = 4`.
4. **Si se cancela el despacho,** la cantidad se borra y la orden vuelve a
   reservar la cantidad completa, igual que con el retal.
5. **Devoluciones:** lo que el cliente devuelve en buen estado se cuenta
   **primero** como suelto sin inventariar.
   - Se recibe y se acredita, pero no entra al inventario.
   - Solo lo que exceda esa cantidad vuelve a los paquetes de donde salió.
   - Ejemplo: de los 9 (4 sin inventariar), devuelve 6. Entonces 4 no mueven
     nada y 2 vuelven al paquete.
   - Los paquetes cerrados leídos por chip y los defectuosos siguen las reglas
     de siempre.
6. **Reporte:** Administración → «Sueltos sin inventariar» lista lo que salió
   así en despachos confirmados:
   - fecha, despacho, orden, material, cantidad autorizada, cantidad sin
     inventariar, bodeguero y sucursal;
   - se filtra por fechas.

## Pruebas adversarias y correcciones (17/12/2026)

Un auditor de seguridad y un probador que intentó romper la app:
- ninguno logró que los sueltos sumaran o descontaran inventario;
- ninguno pudo saltarse los permisos.

Se corrigieron sus 6 hallazgos:
- **Retal + sueltos:** el retal ahora descuenta los sueltos ya respondidos.
  - Antes daba error 500 o dejaba «preparados 2 de 1».
  - Ahora responde 400 con «el retal puede ser hasta N».
- **Interruptor apagado con respuestas dadas:** la respuesta sigue a la vista
  en la guía y se puede corregir, porque sigue contando al confirmar.
- **El interruptor rechaza `null`:** antes lo apagaba para todos.
- **Cada cambio del interruptor queda en auditoría:**
  `Setting / TURNED_ON | TURNED_OFF`, con quién lo hizo.
- **El reporte rechaza fechas inexistentes** (400): `2026-13-01`,
  `2026-02-31`.
- **El reporte suma el total de todo el periodo** aunque liste solo los
  1.000 renglones más recientes, y avisa cuando se corta
  (`lines`, `truncated`).

Controles sugeridos por el auditor, **no implementados**:
- tope por un conteo real de sueltos;
- aprobación del supervisor por encima de un umbral;
- aviso al administrador;
- mostrar en el reporte quién respondió.

## Límites

- **Al confirmar la orden se sigue exigiendo inventario registrado.** El
  sistema no sabe cuántos sueltos sin inventariar hay. Si no hay nada
  registrado, la orden queda «Pendiente de abastecimiento».
- **El sistema no verifica la cantidad.** Si el bodeguero escribe de más, el
  inventario registrado queda inflado. Para eso está el reporte.
- **No tienen costo:** esa parte de la venta no tiene lote ni costo.
- **No crea inventario:** solo registra lo que se usó. Nunca se sabe cuántos
  sueltos quedan en el almacén.
- **Es temporal:** lo correcto es contarlos una vez, cargarlos como
  inventario sin chip y apagar la pregunta.

## Cambios

- **Migración:** `dispatch_lines."untrackedLoose"` (nulo = sin responder) y un
  CHECK que exige que sea ≥ 0 y que sumado al retal no pase la cantidad.
- **API:**
  - `dispatch.service.ts`:
    - la cantidad a sacar del inventario resta el retal y los sueltos;
    - nuevo `setUntrackedLoose`;
    - el renglón muestra si se pregunta y qué se respondió (`untracked`);
    - la confirmación exige la respuesta;
    - la cancelación la borra;
    - nuevo `untrackedLooseReport`.
  - **Rutas:**
    - `POST /dispatches/:id/lines/:lineId/untracked` (ADMIN, WAREHOUSE);
    - `GET /dispatches/untracked-loose?from&to` (ADMIN).
  - `supply/settings.service.ts`: clave `dispatch.askUntrackedLoose` (si no
    existe, se pregunta) y `askUntrackedLoose` en `PATCH /supply/settings`.
  - `returns.service.ts`: `untrackedLeft`, para que lo devuelto se cuente
    primero como sin inventariar.
- **Web:**
  - `DispatchLineGuide.tsx`, `DispatchView.tsx` y `lib/dispatchGuide.ts`;
  - `components/admin/UntrackedLooseAdmin.tsx` y la sección nueva en
    `AdminView.tsx`.
- **Pruebas:**
  - `test/untracked-loose.e2e-spec.ts` (4):
    - preguntar, restar, salida y entrega;
    - reporte;
    - devolución sin sumar inventario;
    - sucursal sin almacén y cancelación.
  - `sales-by-branch` responde 0 antes de confirmar.

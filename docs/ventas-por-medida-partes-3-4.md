# Ventas por medida — partes 3 y 4: guía detallada para otra sesión

**Actualización 16/12/2026.** Base comprobada: d2b19d81 (incluye 42364eea).
Partes 3 y 4 terminadas en la rama local ventas-por-medida. Las secciones
1 a 3 se conservan como plan histórico, no como tareas pendientes.
Las cuatro decisiones del §2.2 quedaron aprobadas según la recomendación;
también se muestra el reparto confirmado en la orden.

**Diferencias de implementación frente al diseño:**

- Migración real: `20261216220000_dispatch_offcut_pieces`. Se conservan
  los totales autorizados; se calcula aparte lo que sí sale del inventario.
- Solo ADMIN y WAREHOUSE con acceso al despacho pueden guardar la decisión.
  No se incluye ACCESSORIES: los accesorios no se cortan. Se conserva el
  control de alcance y el bloqueo del despacho. Auditoría OFFCUT_PIECES.
- La guía oculta tareas de retiro de ese renglón hasta decidir. La API
  mantiene las lecturas previas compatibles y exige decidir para confirmar.
  Si se **aumenta** el retal por encima de lo compatible con los preparados,
  hay que corregir los preparados primero (409). Al reducir el retal se
  necesita disponibilidad. Al cancelar, si la orden conserva reservas, se
  reconstruyen antes de devolverlas a la orden o se revierte todo.
- Pruebas integradas en sales-by-length.e2e-spec.ts para reutilizar los datos
  aislados y su limpieza. Resultados en docs/development-status.md.
- Parte 4: devolución económica sin reingreso para cualquier pieza con
  medida. Se mantiene el tratamiento habitual de perfiles completos.
  PDF, Facturación y Excel verificados; manuales de Ventas y Bodega
  regenerados. Véanse pruebas y decisiones en docs/development-status.md
  y próximos pasos en docs/next-task.md.

Lee antes, en este orden:

1. `AGENTS.md` y `CLAUDE.md`: reglas de trabajo (siempre en español, no
   mostrar secretos, no tocar producción, commit solo si el usuario lo pide).
2. `docs/estado-proyecto.md`: estado del proyecto, forma de trabajar con el
   usuario, detalles técnicos que muerden y línea gráfica.
3. `docs/ventas-por-medida.md`: reglas del negocio, decisiones y lo hecho en
   las partes 1 y 2.
4. Este documento.

---

## 1. Contexto en dos minutos

- Todos los perfiles miden **6 m**. Si el cliente lleva menos, el vendedor
  escribe la **medida por pieza** y se cobra proporcional (precio × medida ÷
  6). Mínimo 3 m en Detal y 1 m en Ventanería. **S369** y **S351** solo se
  venden completas (marca `Reference.soldByLength = false`).
- Una pieza vendida en **Detal o Ventanería** reserva un **perfil entero**
  al confirmar la orden; al salir, se descuenta el perfil completo y el
  sobrante no se rastrea («se pierde la trazabilidad»).
- **Retal** (`SaleType.OFFCUT`) es una modalidad aparte: pedazos encontrados
  sueltos, sin reserva ni salida; bodega marca la entrega. Ya está hecha.
- **Pedido original** (pedido textual del usuario): «en el despacho, si la orden
  tiene un perfil que no vendieron completo, es decir menos de 6 m, el
  bodeguero tenga que decir si lo sacó de tira (paquete o suelto) o de
  retal». Y «el retal no descuenta inventario, ni cuando el bodeguero lo
  marca como que lo sacó de retal, pues de esto no tenemos trazabilidad».

### Dónde está lo ya hecho (para orientarte)

| Tema | Archivo |
| --- | --- |
| Precio por pieza, mínimos, nombres de modalidad | `apps/api/src/modules/sales/pricing.ts` (`piecePrice`, `MIN_PIECE_LENGTH_M`, `SALE_TYPE_NAME`) |
| Validación de la medida | `apps/api/src/modules/sales/sales.service.ts` (`pieceLength`, `writeQuoteLines`) |
| Columna de medida | `QuoteLine.lengthMeters`, `SalesOrderLine.lengthMeters` (`Decimal(4,2)`, null = 6 m) en `apps/api/prisma/schema.prisma` |
| Retal: entrega sin inventario | `apps/api/src/modules/sales/untracked-delivery.service.ts` (renglones `stockTracked: false`, tarea `UNTRACKED_DELIVERY`) |
| Despacho | `apps/api/src/modules/dispatch/dispatch.service.ts` (`create`, `get`, `scanLocked`, `rebalance`, `prepareLoose`, `confirm`) |
| Validación de paquetes leídos | `apps/api/src/modules/dispatch/validation.ts` (`matchBundle`) |
| Guía del bodeguero | `apps/web/src/components/DispatchLineGuide.tsx`, `apps/web/src/lib/dispatchGuide.ts`, `apps/web/src/views/DispatchView.tsx` |
| Devoluciones | `apps/api/src/modules/returns/returns.service.ts` (`lineState`, `sources`, `receive`) y `returns.ts` |
| Pruebas de medidas | `apps/api/test/sales-by-length.e2e-spec.ts` |
| Pruebas de despacho por sucursal | `apps/api/test/sales-by-branch.e2e-spec.ts` |

---

## 2. Parte 3 — Despacho: «de tira» o «de retal»

### 2.1 Lo que debe pasar (comportamiento)

Para cada **renglón del despacho cuyo renglón de orden tiene
`lengthMeters` no nulo** (piezas de menos de 6 m, en Detal o Ventanería):

1. La guía del bodeguero muestra: «Este renglón son **N piezas de X m**.
   ¿De dónde las sacas?» con dos opciones por cantidad:
   - **De tira** (paquete o suelto): se prepara como hoy, **1 perfil entero
     por pieza** (leer paquete, abrir paquete o «Ya los retiré» para
     sueltos). Al confirmar la salida se descuenta el perfil completo.
   - **De retal**: no se prepara nada ni se descuenta inventario; la
     reserva de esos perfiles se **libera** para otras órdenes.
2. El bodeguero puede repartir: por ejemplo 3 piezas = 2 de tira + 1 de
   retal.
3. **No se puede confirmar la salida** de un despacho con renglones de
   piezas sin decidir.
4. Al confirmar: el renglón queda entregado completo (las piezas de retal
   cuentan como entregadas), y la orden se completa si todo lo demás también.
5. Los renglones de perfiles completos (sin medida) no cambian nada.

### 2.2 Preguntas para el usuario ANTES de implementar

Hazlas con opciones cerradas (el usuario prefiere elegir):

1. **¿Se puede corregir la decisión** antes de confirmar la salida?
   Recomendado: sí (como «Corregir cantidades»), mientras el despacho esté
   abierto; si ya hay perfiles preparados de tira para esas piezas y se
   pasan a retal, se quitan esos preparados primero.
2. **¿Decisión por defecto?** Recomendado: ninguna; el bodeguero debe
   elegir explícitamente (evita descontar o no descontar por descuido).
3. **¿Quién puede marcar «de retal»?** Recomendado: cualquier ejecutor del
   despacho (bodegueros de la sucursal y administrador), queda en auditoría.
4. **¿Se avisa al vendedor o administrador** cuando algo sale de retal?
   Recomendado: no; queda en la auditoría y en el detalle del despacho.

### 2.3 Modelo de datos (migración nueva)

```prisma
model DispatchLine {
  // ...
  // Pieces shorter than 6 m (docs/ventas-por-medida.md, part 3): how many
  // the warehouse took from an offcut («de retal»): not prepared, not taken
  // from the stock; their reservation is released. null = not decided yet
  // (only lines whose order line has lengthMeters need a decision).
  offcutPieces Int?
}
```

- Migración sugerida: `20261217xxxxxx_dispatch_offcut_pieces` con
  `ALTER TABLE "dispatch_lines" ADD COLUMN "offcutPieces" INTEGER;` y un
  CHECK `"offcutPieces" IS NULL OR ("offcutPieces" >= 0 AND "offcutPieces" <= quantity)`.
- **No** ejecutes `prisma format` (reformatea todo el schema). Edita a mano
  y corre `pnpm exec prisma generate`.
- Aplica la migración en la base local (`pnpm exec prisma migrate deploy` en
  `apps/api`) y en la de pruebas (arrancar `api-test` lo hace, o el helper
  que uses con `TEST_DATABASE_URL`).

### 2.4 API (`apps/api/src/modules/dispatch/dispatch.service.ts`)

Regla central: **lo que hay que preparar de un renglón = `quantity −
(offcutPieces ?? 0)`**. Reemplaza `line.quantity` por ese valor donde hoy se
usa como «lo que falta preparar»:

| Lugar | Hoy | Cambio |
| --- | --- | --- |
| `rebalance` (`let remainder = line.quantity - …picks`) | reserva `quantity` perfiles | reservar `quantity − offcut` |
| `requirements` (`pending: line.quantity - picks`) | pendiente de leer | `quantity − offcut − picks` |
| `get` (detalle: `pending`, `loose.missing`, `progress`) | sobre `quantity` | sobre lo que hay que preparar; exponer `pieces: { lengthMeters, total, offcut, decided }` por renglón |
| `confirm` (`if (prepared !== line.quantity)`) | exige todo preparado | exigir **decisión tomada** en renglones de piezas y `prepared === quantity − offcut` |
| `confirm` (`dispatchedQuantity: line.quantity`) | entregado completo | sin cambio: las piezas de retal también se entregan |

Nuevo endpoint (ejecutores, despacho abierto, mismo patrón que
`prepareLoose` con `inLockedOpenDispatch`):

```
POST /dispatches/:id/lines/:dispatchLineId/pieces
body: { offcut: number }   // 0..quantity; quantity − offcut salen de tira
```

- Rechaza (400) renglones sin `lengthMeters` («Este renglón es de perfiles
  completos: se prepara normal»).
- Rechaza (409) si los preparados de tira ya superan `quantity − offcut`
  («Quita primero N perfiles preparados»), o haz que se quiten solos si el
  usuario lo eligió así en la pregunta 1.
- Después de guardar, llama a `rebalance` para liberar o tomar reservas en la
  misma transacción (bloqueos en orden de id, como hoy).
- Audita: `audit(tx, { entity: 'Dispatch', action: 'OFFCUT_PIECES', data: { lineNo, offcut, fromStock } })`.
- Agrega la ruta en `dispatch.controller.ts` con
  `@Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')` y un DTO en
  `dto/dispatch.dto.ts` (`@IsInt() @Min(0) offcut`).

Cuidado:

- La orden ya reservó `quantity` perfiles al confirmarse
  (`sales.service.ts → confirmOrder`); el despacho toma esas reservas con
  `assignOrderReservations`. Al marcar retal, `rebalance` debe dejar
  **libres** (`status: 'RELEASED'`) las sobrantes, no borrarlas.
- **Entrega parcial** (`partial: true`): el despacho reserva solo lo
  autorizado; la misma regla aplica sobre `DispatchLine.quantity`.
- **Cancelar el despacho** (`dispatch-cancel.ts`): las reservas vuelven a la
  orden como hoy; `offcutPieces` se pierde con el despacho cancelado (está
  bien).
- **Lectores fijos** (`readers/readers.ts`) usan `scanLocked`: con
  `requirements` corregido, siguen funcionando.
- Una pieza «de tira» **sí** descuenta 1 perfil (EXIT normal). No agregues
  movimientos para las de retal.
- `completeOrderIfDelivered` (`sales/order-completion.ts`) no cambia: usa
  `dispatchedQuantity`.

### 2.5 Web

- `apps/web/src/lib/commerce.ts`: tipo `DispatchLine.pieces?: { lengthMeters: string; total: number; offcut: number | null }`.
- `apps/web/src/components/DispatchLineGuide.tsx`: en un renglón con
  `pieces`, **antes** de las tareas, una tarjeta clara (estilo de la guía:
  `.guide-tasks > li`, borde ámbar) que diga «Son 3 piezas de 3,50 m. ¿De
  dónde las sacas?» con:
  - un número «De retal» (0..total) y el texto «De tira: N» calculado;
  - botón «Guardar» (POST del endpoint) y, si ya se decidió, el resumen
    «2 de tira · 1 de retal» con «Cambiar».
  - Mientras no se decida, las tareas de leer/retirar pueden mostrarse pero
    el renglón dice «FALTA DECIDIR» y no cuenta como listo.
- `apps/web/src/lib/dispatchGuide.ts`: `pendingWork` debe sumar las
  decisiones pendientes («Decidir de dónde salen N piezas») para el resumen
  de arriba («FALTAN …»).
- `apps/web/src/views/DispatchView.tsx`: el botón «Revisar y confirmar
  salida» sigue deshabilitado hasta que todo esté decidido y preparado (el
  API también lo exige).
- Celular primero (375 px): sin desbordamiento horizontal; textos cortos y
  directos («Retira…», «Lee…»). **No uses** los emojis 📦 ni ✂️ (el usuario
  los quitó); se permiten ✓, ⛔, ⚠️, 🖐 y 🏷.
- La orden (`OrderView.tsx`) puede mostrar en el renglón «2 de tira · 1 de
  retal» cuando el despacho se confirmó (opcional; pregúntalo).

### 2.6 Pruebas de la parte 3

Nueva e2e (por ejemplo `apps/api/test/dispatch-offcut-pieces.e2e-spec.ts`),
con datos propios por sufijo y limpieza por ID (copia el arranque y la
limpieza de `sales-by-length.e2e-spec.ts`):

1. Orden Detal de 3 piezas de 3,5 m → confirma por sucursal → 3 perfiles
   reservados.
2. Despacho: el detalle trae `pieces` sin decidir; confirmar la salida → 409.
3. Marcar 1 de retal → reservas activas 2; el perfil liberado queda libre
   para otra orden.
4. Preparar 2 (leer paquete o sueltos) → confirmar → 2 perfiles salen
   (EXIT), `dispatchedQuantity` 3, orden COMPLETED, libro mayor sin
   problemas (`ledgerProblems`).
5. Validaciones: offcut > total → 400; renglón sin medida → 400; bajar
   offcut cuando ya hay preparados de más → 409 (o según la respuesta del
   usuario).
6. Todo retal (offcut = total): nada que preparar; confirmar sin leer nada;
   inventario intacto.
7. Un renglón de perfiles completos en el mismo despacho se comporta igual
   que hoy.

Corre también la suite completa:
`pnpm exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=4`
(sin `--maxWorkers=4` se agotan las conexiones). Última vez: 342/342.

### 2.7 Revisión en el navegador (parte 3)

- `.claude/launch.json`: `api-test` (3101, base de pruebas; tarda ~20 s en
  compilar) y `web-alt` (5174).
- Crea datos con un script propio (sucursal, bodega con pasillo/burro,
  usuarios vendedor y bodeguero con contraseña aleatoria guardada en un
  archivo temporal que borras al final, referencia con precio habilitado,
  un paquete de 10, una orden de 3 piezas de 3,5 m confirmada y su despacho).
  Nunca escribas contraseñas en el chat.
- Como bodeguero, en vista de celular: decidir «1 de retal», leer el paquete
  por teclado, ver «✓ TODO PREPARADO» y confirmar. Revisa en la base que
  salieron 2 perfiles.
- Borra los datos por ID y apaga los servidores.

---

## 3. Parte 4 — Revisión completa

### 3.1 Devoluciones de piezas y de retal (`returns.service.ts`)

Regla: **una pieza cortada no vuelve al inventario** (no tiene
trazabilidad); se devuelve solo el dinero. El Retal tampoco (ya funciona
porque sus renglones son `stockTracked: false`).

- En la recepción (`receive`, cerca de
  `if (loose === 0 || !line.salesOrderLine.stockTracked) continue;`),
  trata igual los renglones con `salesOrderLine.lengthMeters` (no asignar
  paquetes, no crear movimientos `RETURN`).
- En la lectura de paquetes cerrados devueltos (`sealedEpcs`), rechaza
  renglones de piezas («Las piezas cortadas no vuelven al inventario»).
- `lineState`: «entregado» de un renglón de piezas = `dispatchedQuantity`
  (incluye las de retal), como hoy.
- El valor devuelto (`returns.ts`, `lineShare`) ya es proporcional al total
  del renglón, que es proporcional a la medida: revisa con una prueba.
- Web (`ReturnFormView.tsx`): en renglones de piezas, aviso «Se devuelve el
  dinero; la pieza no vuelve al inventario» y ocultar «paquete cerrado».
- Pregunta al usuario si quiere permitir devolver piezas o bloquearlo.

### 3.2 PDF, Excel y facturación

- **PDF** (`sales-pdf.ts`): ya muestra el precio de la pieza y «Piezas de N
  m». Falta **abrir un PDF real** de cotización y de orden con piezas y con
  Retal y revisarlo a ojo (columnas, totales que cuadran: cantidad × precio
  de la pieza = subtotal).
- **Excel** (`sales-export.ts`): columnas «Cantidad (piezas)», «Medida (m)»
  y «Precio del perfil de 6 m» ya existen; revisa con un archivo real y que
  «Modalidad» diga «Retal».
- **Facturación** (`views/BillingView.tsx` y lo que ve el rol Facturación):
  confirma que muestre la medida donde lista renglones.

### 3.3 Manual de ventas

- `docs/manual/manual-ventas.html` (y su PDF `Manual-Ventas.pdf`) todavía
  explica escoger **origen** y **bodega**. Actualízalo con:
  - solo referencia y color (se vende al precio más caro);
  - confirmar escogiendo **sucursal**;
  - **medida por pieza** (6 m por defecto; mínimos 3 m / 1 m; S369 y S351
    solo completas);
  - modalidad **Retal**.
- Herramientas y pasos para capturas: `docs/manual/herramientas/README.md`
  (base de demostración, API contra esa base y capturas con Edge sin
  ventana). Usa personas ficticias `*@demo.local`; borra la base de
  demostración al terminar si ya no se necesita.
- Manual de bodega (`manual-bodega.html`): agrega la decisión «de tira / de
  retal» y la entrega del Retal desde Tareas.

### 3.4 Documentos del proyecto

- `docs/ventas-por-medida.md`: marca partes 3 y 4 como hechas con lo que se
  hizo y lo que falta.
- `docs/development-status.md`: una entrada por parte (formato: pedido,
  decisiones, migración, API, web, pruebas, navegador, «Con/Sin migración.
  Commit: …»).
- `docs/next-task.md` y `docs/estado-proyecto.md`: actualizar estado y
  pendientes (migraciones nuevas para el servidor).
- `docs/project-context.md` está desactualizado (20/11/2026): puedes
  actualizarlo con `estado-proyecto.md` si el usuario lo pide.

### 3.5 Pruebas de la parte 4

- e2e: devolución de una orden con piezas (dinero sí, stock no); devolución
  de Retal; montos proporcionales.
- Unitarias si cambias `returns.ts`.
- Suite completa con `--maxWorkers=4`; web `pnpm build`, `pnpm lint`,
  `pnpm test`.
- Navegador: vendedor (PDF, orden), bodeguero (devolución), administrador
  (Excel).

---

## 4. Servidor (producción)

Nunca lo toques tú; dale al usuario los pasos. Al desplegar el commit que
incluya estas partes, en `/srv/solaluminios/apps/api` (usuario `deploy`):

```
pnpm exec prisma migrate deploy
pnpm exec prisma migrate status
```

Migraciones pendientes conocidas al 16/12/2026 (según lo que tenga el
servidor): `20261216180000_sales_any_origin`, `20261216200000_sale_by_length`,
`20261216210000_sale_type_offcut` y la nueva de la parte 3.

---

## 5. Detalles técnicos que muerden

- **Fin de línea**: el repositorio guarda los archivos con LF, **salvo**
  `apps/web/src/views/OrderView.tsx`, que está con CRLF. Para no reescribirlo
  entero en un commit: déjalo con CRLF en el disco y agrégalo con
  `git -c core.autocrlf=false add apps/web/src/views/OrderView.tsx`; los
  demás con `git add` normal. Revisa `git diff --cached --stat` antes de
  hacer commit (si un archivo aparece con cientos de líneas cambiadas, es el
  fin de línea).
- Al traer migraciones, aplícalas también a la **base local** o el API local
  responde «Internal server error».
- `api-test` compila antes de arrancar (~20 s); espera a que el puerto 3101
  responda 401 antes de crear datos.
- La base de pruebas tiene una columna de más, `packing_lists.extraChipDates`
  (diferencia conocida; no tocar).
- Ubicación «principal» de una orden o despacho = primera bodega activa de
  la sucursal; el alcance real es toda la sucursal
  (`apps/api/src/modules/locations/branch-scope.ts`).
- Precios: sin origen se usa el habilitado **más caro**
  (`enabledPrice` en `sales.service.ts`).
- Commit: mensaje en español y al final
  `Co-Authored-By: <el modelo que uses> <noreply@anthropic.com>`. Push solo
  si el usuario lo pide.

## 6. Forma de trabajar con este usuario

- Español claro, sin jerga; el usuario no es programador.
- Plan corto por partes y preguntas cerradas con opciones (recomendada
  primero).
- Mantén vivo un MD del cambio (como `docs/ventas-por-medida.md`): pedido,
  decisiones, qué se hizo y qué falta en cada parte. El usuario lo pide
  siempre.
- Verifica con pruebas y en el navegador antes de decir que algo funciona;
  limpia los datos de prueba por ID y apaga los servidores.
- No hagas commit ni push sin que lo pida.

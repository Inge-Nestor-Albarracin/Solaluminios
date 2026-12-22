# Bitácora de desarrollo (desde el 17/12/2026)

Qué se hizo y cómo se probó. **No es la fuente de las reglas:** esas están en
`docs/reglas-vigentes.md`. Lo anterior está en
`docs/archivo/bitacora-hasta-2026-12-16.md`.

Una entrada nueva lleva: pedido, cambio, pruebas y pendiente, en unas 15
líneas. El detalle técnico va en el mensaje del commit.

## Integración de partes 3 y 4, IVA fijo, Ventas primero y reglas del Excel (17/12/2026)

Pedido del usuario: IVA de venta del 19 % fijo y no editable; Ventas como
primer icono del inicio para «Ventas» y «Ventas y accesorios» (y
Accesorios); integrar las partes 3 y 4 y corregir lo visto; en el Excel de
inventario, solo referencias que ya existen, TECHO = burro 10 y las medidas
especiales no importan aún.

- **Integración**: el trabajo de Codex quedó en main como tres commits
  (`b6532539` partes 3 y 4, `8b045082` Excel operativo, `95122019` pagos
  mixtos), por avance rápido desde la rama `pruebas/solaluminios-local`.
- **IVA fijo**: `SALE_VAT_PERCENT` (19) en `pricing.ts`; el API usa siempre
  19 % y rechaza otro valor («el IVA de venta es fijo, 19 %»);
  `taxRatePercent` es opcional en el DTO. En la cotización el campo «IVA de
  venta (%)» es de solo lectura («Fijo: 19 %») y una cotización guardada con
  otro IVA se vuelve a guardar al 19 %.
- **Inicio**: `HomeView.tsx` pone «Ventas» primero para vendedores (con o sin
  accesorios) y para el rol Accesorios; el administrador conserva su orden.
- **Excel operativo** (`chipless.ts`, `chipless.service.ts`): TECHO = burro
  10; medidas especiales y CURVO se omiten y se cuentan; filas de
  referencias o colores que no existen se omiten y se listan en un aviso.
  Con el libro real y el catálogo local: bodega 470 de 471 listas (26.508
  perfiles; solo «T237BP» pide ubicación), almacén 199 de 199 (3.967).
- **Cancelación tras retal** (`dispatch.service.ts → cancel`): si otra orden
  tomó el material liberado, el despacho se cancela igual y la orden vuelve
  a PENDING_SUPPLY sin reservas fuera de otros despachos abiertos (antes:
  409 y no se podía cancelar). Auditoría `BACK_TO_PENDING_SUPPLY`.
- **Pruebas**:
  - `chipless-workbook.e2e-spec.ts` (4/4) actualizada: TECHO → burro 10,
    especiales y referencias desconocidas omitidas;
  - `chipless.spec.ts` unitaria actualizada;
  - `sales-by-length.e2e-spec.ts`: la cancelación ahora responde 200 y deja
    la orden pendiente sin reservas (10/10);
  - pruebas que cotizaban con IVA 0 pasaron a 19 %: `order-payments` usa un
    precio de 8.403,36 (costo 8.000 + 5,042 %) para que 1, 2 y 3 unidades
    sigan dando 10.000, 20.000 y 30.000 con IVA (11/11);
    `quote-discounts` y `sales-dispatch-concurrency` con IVA 19;
  - advertencia de lint de Codex en `order-payments.e2e-spec.ts` corregida;
  - e2e completo **354/354** (51 archivos); API unitarias 125/125; `tsc`
    solo con el error previo de `load-spec`; lint solo las 2 advertencias
    previas; web `oxlint`, build y pruebas correctos.
- **Navegador** (base de pruebas, sufijo `371cd428`): vendedor y «Ventas y
  accesorios» ven «Ventas» como primer icono; en la cotización «IVA de venta
  (%)» muestra 19, de solo lectura. Datos borrados por ID.

**Sin migración nueva. Commit: hecho el 17/12/2026 (sin push).**

## Pendiente

1. ~~Familias~~ (hecho). Negocio: cargar familias reales; roles que crean
   referencias desde bodega.
2. ~~Registro de paquetes con movimiento inicial~~ (hecho).
3. ~~EPC: consulta exacta, duplicados, idempotencia de operaciones~~ (hecho).
4. ~~Resúmenes por referencia/acabado/ubicación e historial~~ (hecho).
5. ~~Frontend funcional de inventario~~ (hecho, primera versión). Pendiente:
   persistencia de sesión/refresh token, gestión de catálogos y ubicaciones
   desde la UI, administración de usuarios en la UI.
6. ~~Salidas, traslados y ajustes con concurrencia~~ (hecho). Pendiente de
   definir: división de paquetes, traslado parcial, reservas, excedentes a
   almacén, motivo obligatorio en salidas.
7. ~~Clientes, cotizador, orden y relación con despacho~~ (hecho 26/10/2026,
   ver «Origen, compras, ventas y despachos»). Pendiente: migración en
   desarrollo/VPS, datos reales y pruebas físicas.
8. ~~Tareas: propias, asignación por ADMIN, completar, vencimiento →
   incompletas~~ (hecho 16/10/2026). Pendiente de negocio: recurrencia,
   editar/cancelar tareas, reabrir o prorrogar una incompleta, notificaciones.
9. Importación conciliada, pruebas con el lector UHF real, despliegue y
   capacitación.

Se estimó aproximadamente 20–30% del backend de fase 1, como apreciación de
alcance, no medición objetiva ni dato para certificar entregables.

## Verificación al recibir el proyecto

Revisar git status, package.json/lockfile, app.module.ts, guards, catálogos,
schema.prisma y directorios de migraciones. Ejecutar validación/build apropiados.
No inferir la versión actual de pnpm ni cantidad final de migraciones: leerlas.
Si PostgreSQL está disponible, migrate status es lectura. No resetear ante drift.
Si se requiere sesión para HTTP, pedir al desarrollador autenticarse mediante
el mecanismo existente sin enviar credenciales al chat. Reutilizar esa sesión
de manera local y no imprimir el token.

## Registro de trabajo futuro

Actualizar por cada tarea terminada:
- Fecha y objetivo.
- Archivos/endpoints cambiados.
- Comandos ejecutados y resultados concretos.
- Migraciones nuevas/aplicadas, si corresponde.
- Datos de prueba creados y limpieza realizada.
- Pendientes y siguiente tarea.

No marcar una función completada porque exista su tabla. No marcar pruebas
como ejecutadas si solo fueron preparadas para ejecución por el usuario.

## Pruebas adversarias y correcciones de ventas e inventario sin chip (17/12/2026)

Tres subagentes probaron el sistema: uno intentó romper ventas y despacho
(39 pruebas de sondeo contra la base de pruebas), otro auditó la subida del
inventario sin chip con el Excel real y otro corrió y auditó todas las
pruebas (354/354 e2e, 125/125 unitarias antes de las correcciones).

Correcciones de ventas (`sales.service.ts`, `pricing.ts`, `order-payments.ts`):
- **Cancelar con material entregado:** una orden ya no se cancela mientras el
  cliente tenga material de despachos confirmados (antes solo se revisaban
  los renglones sin inventario). Primero se recibe la devolución. Antes:
  despachar una parte y cancelar dejaba el material fuera sin devolución
  posible.
- `lengthMeters: null` daba 500: ahora es perfil entero (Retal pide medida).
- Montos absurdos (p. ej. 1.000.000 × 999.999.999.999) daban 500 por
  desbordamiento: tope de 1 billón por renglón y por cotización antes de
  IVA (`MAX_QUOTE_AMOUNT`), 400 con mensaje.
- Confirmar con `branchId` de una sucursal e `inventoryLocationId` de otra:
  ahora 400.
- El saldo a favor usado en una orden que se cancela vuelve al cliente
  (`customerCredit` excluye las órdenes canceladas).

Correcciones del inventario sin chip (`chipless.ts`, `chipless.service.ts`):
- TECHO = burro 10 solo en los pasillos 9 a 12 (usuario); en otro pasillo
  queda bloqueado para escoger la ubicación.
- CURVO antes del color (704CURVONP) se omite como curva; antes se omitía
  por casualidad como «no está en el catálogo».
- Códigos del catálogo con espacios se reconocen sin espacio.
- Referencias y colores inactivos: omitidos en el Excel operativo,
  bloqueantes en la plantilla y rechazados al guardar.
- El límite de 500 filas se cuenta después de omitir lo que no se carga.
- Aviso si la bodega ya tiene inventario sin chip (subir dos veces suma;
  usuario: solo avisar).

Pruebas nuevas: `test/sales-hardening.e2e-spec.ts` (6: IVA fijo rechazado y
aplicado sin el campo, medida null, monto absurdo, sucursal contradictoria,
cancelación con material entregado y luego devuelto, saldo a favor tras
cancelar) y `chipless-workbook.e2e-spec.ts` ampliado (TECHO en pasillo 11 y
bloqueado en el 3, CURVO antes del color, referencia inactiva omitida y
rechazada al guardar, aviso de inventario ya cargado).
`sales-orders-concurrency.e2e-spec.ts`: la carrera «confirmar despacho
parcial contra cancelar la orden» ahora espera que, si la salida gana, la
cancelación dé 409 y la orden siga confirmada con la otra mitad reservada.

Resultados: e2e 360/360 (52 archivos); unitarias API 125/125; tsc solo el
error previo de `load-spec`; lint solo los 2 avisos previos de
order-payments. En una primera corrida `material-requests` dio un 503
intermitente bajo carga; pasó solo y en la corrida completa siguiente.

Excel real (07/08/2026, solo formato) contra el catálogo de desarrollo, solo
lectura: Bodega 470 de 471 filas (26.508 perfiles; T237BP sin ubicación),
7 especiales o curvas omitidas; Almacén 199 de 199 (3.967 perfiles).

Pendientes conocidos: el efectivo de una orden cancelada sigue en la orden;
el API acepta origen Nacional si se le envía; faltan pruebas de componentes
web (inicio con Ventas primero, IVA de solo lectura) y de concurrencia al
confirmar por sucursal. Las pruebas de sondeo quedaron fuera del repositorio
y sus datos (códigos PB1- a PB4-) en la base de pruebas.

**Sin migración nueva.**

## Precios y costo del inventario sin chip, módulo temporal (17/12/2026)

Pedido: dar lista de precios al inventario sin chip con el mismo formato del
Excel de costos del contenedor, en un módulo temporal, con la regla del más
caro. Decisiones del usuario: precio y costo; todos los renglones del Excel;
módulo ocultable. Detalle en `docs/precios-sin-chip.md`.

- **Migración `20261217120000_chipless_pricing`**: `purchases."chiplessPricing"`
  y CHECK que impide packing list en esas compras. Aplicada a la base de
  desarrollo y a la de pruebas.
- **API:**
  - `supply/chipless-pricing.ts` (nuevo);
  - `purchases.service.ts`: validación compartida con el contenedor,
    resumen `chipless` y confirmación (precio con
    `createContainerSalePrice` y costo a los lotes sin chip sin costo);
  - `chipless.service.ts`: el inventario sin chip cargado después toma el
    costo de la última línea confirmada.
- **Web:**
  - `PurchaseImport.tsx`: selector «¿Para qué es este Excel de costos?»;
  - `PurchasesAdmin.tsx`: aviso, columna «Inventario sin chip» y edición del
    borrador.
- **Pruebas:**
  - `test/chipless-pricing.e2e-spec.ts` (4) pasa;
  - suite completa 364/364 (53 archivos);
  - unitarias API 125/125;
  - lint del API solo con los 2 avisos previos;
  - web lint y build correctos.
- **Navegador** (base de pruebas, administrador temporal borrado después):
  - con «Costo contenedor #9.xlsx», el selector aparece y, al elegir
    «Precios y costo del inventario sin chip», cambian el título y el aviso
    y desaparecen el packing list y las quincenas;
  - no se guardó desde la pantalla, porque la base de pruebas no tiene el
    catálogo real; el guardado y la confirmación los cubre la prueba e2e.

**Con migración `20261217120000_chipless_pricing`.**


## Accesorios sin chip: costo, precio y existencias desde Excel (17/12/2026)

Pedido: subir accesorios sin chip y sus costos para empezar a venderlos,
porque las canastas todavía no están. Se hace con una subida masiva por Excel
con REFERENCIA, PROVEEDOR, VALOR BRUTO y VALOR NETO (precio al público con
IVA). Detalle en `docs/accesorios-sin-chip.md`.

Decisiones del usuario:
- se agrega CANTIDAD (existencias sin chip);
- el mismo precio va en todos los colores, con COLOR opcional para las
  unidades;
- la referencia es la descripción;
- bruto = costo por unidad sin IVA y neto = precio con IVA;
- un proveedor que no existe se crea como nacional.

- **API** (módulo `accessories`):
  - `chipless-accessories.ts`, `chipless-accessories.service.ts`,
    `chipless-accessories.controller.ts` y su DTO;
  - rutas `/accessories/chipless` (plantilla, vista previa y guardado),
    solo para el ADMIN con acceso a costos;
  - el guardado crea en una transacción:
    - los proveedores nuevos;
    - una compra confirmada por proveedor (línea por accesorio y color);
    - los precios, con la regla del más caro;
    - el inventario sin chip en la bodega de accesorios, con su costo.
  - `createContainerSalePrice` ahora acepta el origen y la fuente; el
    contenedor no cambia.
- **Web:** Administración → «Accesorios sin chip» (sección de costos):
  `ChiplessAccessoriesAdmin.tsx`.
- **Pruebas:**
  - `test/chipless-accessories.e2e-spec.ts` (3): permisos, vista previa,
    guardado, reintento, más caro, venta, reserva y despacho por cantidad;
  - suite completa 367/367 (54 archivos);
  - unitarias API 125/125;
  - lint del API con los 2 avisos previos;
  - web lint y build correctos.
- **Vista previa contra el catálogo real de desarrollo** (solo lectura):
  - reconoce las descripciones aunque estén en minúsculas;
  - «FELPA 5» se bloquea y muestra los parecidos;
  - avisa los proveedores que se crearán.
- **Navegador** (base de pruebas, administrador temporal borrado):
  - la pestaña, la subida, la vista previa y el precio sin IVA funcionan;
  - la fila desconocida se bloquea;
  - no se guardó desde la pantalla: la base de pruebas tiene más de 2.000
    colores sobrantes. El guardado lo cubre la prueba e2e.
- **Datos de prueba:** quedan en la base de pruebas con sufijo, como en
  `accessories-sales`.

**Sin migración nueva.**


## Despachos: un solo paquete o un solo lugar cuando alcanza (17/12/2026)

Reporte de Gabi, con video, sobre la orden OV-000007: una orden de 6 perfiles
de 1101 NP pidió 3 sueltos de la bodega (paquete …00047) y 3 del almacén
(paquete …00004), aunque el paquete del almacén tenía los 6.

**Causa, comprobada en producción:** la reserva tomaba los sueltos por fecha
de apertura. El paquete …00047 se abrió el 14/12 y el …00004 el 16/12, así
que se usaba primero el de 3, sin mirar si otro alcanzaba solo ni dónde
estaba.

**Regla nueva:** `chooseBundles` en `sales/reservations.service.ts`, que usa
`plan()` (confirmar la orden y crear el despacho).
- **Se mantiene** el orden sueltos → cerrados → sin chip.
- **Dentro de cada grupo:**
  - si un solo paquete cubre lo que falta, se usa ese: el más antiguo que
    alcance, prefiriendo un lugar ya usado;
  - si ninguno alcanza, se completa lugar por lugar: primero los lugares ya
    usados, luego el que tiene más libre, empezando por los paquetes más
    grandes.
- **No cambia** el reacomodo durante el despacho (`rebalance`), que conserva
  las reservas que ya tiene el renglón.

**Pruebas:**
- `sales/reservations.spec.ts` (4) y `test/reservation-choice.e2e-spec.ts`
  (4: caso del video, 9 = 6 + 3, el más antiguo que alcanza y el faltante);
- suite e2e completa 367/367 antes de la prueba nueva;
- unitarias y lint al día.

**Sin migración nueva.**


## Almacén con paquetes cerrados y chip abierto solo de consulta (17/12/2026)

Pedido: el almacén guarda paquetes completos por falta de espacio. Lo que se
registra o traslada allí y no se vendió no debe quedar abierto, también con
efecto hacia atrás. En la lectura masiva, un chip ya vendido (paquete abierto)
es solo de consulta: no se traslada, se marca abierto y no muestra ubicación.
Detalle en `docs/almacen-paquetes-cerrados.md`.

Decisiones del usuario:
- se cierran todos los paquetes abiertos solo por el almacén y sin ventas;
- el cierre se aplica automáticamente al desplegar;
- un paquete abierto se traslada solo desde su detalle;
- el cierre queda solo en auditoría.

- **Migración `20261217160000_store_bundles_stay_closed`:**
  - un bloque `DO` atómico: auditoría `STORE_OPENING_REVERTED` + cierre +
    trigger `bundles_opened_is_final` apagado y vuelto a encender;
  - aplicada en la base de desarrollo: cerró 3 paquetes de 30 en el Almacén
    Solualuminios;
  - el primer intento con tabla temporal falló en la base de pruebas sin
    cambiar datos, porque Prisma ejecuta cada sentencia por separado; se marcó
    como revertido solo allí y se reescribió con `DO`.
- **API:**
  - registro, recepción, traslados y despacho de solicitudes ya no abren al
    llegar a un almacén;
  - `fromReading` en el traslado múltiple rechaza los paquetes abiertos.
- **Web:** lectura masiva con «Abierto · solo consulta», sin ubicación y fuera
  del traslado; se corrigieron los textos de almacén.
- **Pruebas:**
  - suite e2e 373/373 (55 archivos), con `retail-store-loose` reescrita y la
    migración probada sobre datos con el estado anterior;
  - unitarias 129/129;
  - lint del API con los 2 avisos previos;
  - web lint y build correctos.
  - `material-requests` dio un 503 intermitente ya conocido bajo carga;
    sola pasa 7/7.
- **Navegador** (base de pruebas, administrador temporal borrado):
  - en la lectura masiva, el chip abierto muestra «Abierto · solo consulta» sin
    ubicación;
  - el traslado ofrece solo el cerrado, con su aviso.

**Con migración `20261217160000_store_bundles_stay_closed`.**


## Sueltos sin inventariar en el despacho (17/12/2026)

Pedido: los perfiles sueltos del almacén de antes del sistema no se pueden
auditar. Al despachar, el bodeguero revisa primero esos sueltos y escribe
cuántos tomó; el sistema resta y solo pide del inventario lo que falta.
Regla del usuario: esos sueltos nunca suman ni descuentan inventario.
Decisiones (todas las recomendadas):
- se pregunta en las sucursales con almacén;
- la respuesta es obligatoria;
- hay interruptor en Administración;
- hay reporte de auditoría.

Detalle en `docs/sueltos-sin-inventariar.md`.

- **Migración `20261217180000_dispatch_untracked_loose`:**
  `dispatch_lines."untrackedLoose"` con su CHECK. Aplicada en la base de
  desarrollo y en la de pruebas.
- **API:**
  - pregunta por renglón, resta y libera reservas;
  - la confirmación exige la respuesta y la cancelación la borra;
  - reporte `GET /dispatches/untracked-loose`;
  - interruptor `dispatch.askUntrackedLoose`;
  - en las devoluciones, lo devuelto se cuenta primero como sin inventariar
    y no entra al inventario.
- **Web:**
  - la guía del despacho pregunta antes de pedir paquetes;
  - nueva sección Administración → «Sueltos sin inventariar», con el
    interruptor y el reporte.
- **Pruebas:**
  - `test/untracked-loose.e2e-spec.ts` (4);
  - `sales-by-branch` ajustada para responder 0;
  - suite e2e completa: 377 pruebas; fallaron solo las 2 de
    `sales-by-branch` antes de ajustarla, y después pasa 2/2;
  - unitarias 129/129;
  - lint del API con los 2 avisos previos;
  - web lint y build correctos.
- **Navegador** (base de pruebas):
  - el despacho DES-012631 muestra «REVISA PRIMERO EL ALMACÉN»;
  - con 2 sueltos pide 1 del inventario;
  - el reporte lista lo entregado y el interruptor cambia en ambos sentidos
    (quedó encendido).
  - El administrador temporal no se pudo borrar porque creó órdenes de
    prueba: quedó desactivado, con una contraseña aleatoria, y se borró su
    archivo de credenciales.

**Con migración `20261217180000_dispatch_untracked_loose`.**


## Pruebas adversarias de los sueltos sin inventariar y correcciones (17/12/2026)

Dos subagentes probaron la función con pruebas fuera del repositorio, que
quedaron en la carpeta temporal `scratchpad/probes`:
- **auditor de seguridad:** 4 sondeos;
- **probador que intentó romper la app:** 25 sondeos, 4 fallaron.

Ninguno logró que los sueltos sumaran o descontaran inventario ni saltarse
los permisos.

Corregidos los 6 hallazgos:
- retal + sueltos: error 500 o renglón inconsistente;
- respuesta oculta y no corregible con el interruptor apagado;
- `null` apagaba el interruptor;
- el interruptor no dejaba auditoría;
- fechas inexistentes en el reporte;
- total del reporte cortado en 1.000.

Detalle en `docs/sueltos-sin-inventariar.md`.

- **Pruebas:**
  - `untracked-loose.e2e-spec.ts` pasa de 4 a 6 casos;
  - un sondeo temporal del interruptor, corrido solo y luego retirado del
    repositorio, comprobó que la respuesta sigue visible y corregible y que
    el cambio queda en auditoría; el interruptor quedó encendido;
  - suite e2e completa 379/379 (56 archivos);
  - unitarias 129/129;
  - lint del API con los 2 avisos previos;
  - web build correcto.
- **Datos de los sondeos** en la base de pruebas, con prefijos `ZS-`,
  `ZB-` y `ZBM-`.

**Sin migración nueva** (sigue la `20261217180000_dispatch_untracked_loose`,
aún sin desplegar).

## Almacén 7 de agosto en producción (18/12/2026)

**Pedido:** en «Solicitudes a bodega → Nueva», el destino «Almacén 7 de
agosto» no aparecía.

**Causa.** La lista de destinos muestra todo `RETAIL_STORE` activo de una
sucursal activa. Una consulta en producción (hecha por el usuario, solo
lectura) mostró que allí no existe ninguna ubicación del 7 de agosto: solo
Siberia, Solualuminios y la sucursal de prueba. En desarrollo sí existía
porque se creó a mano para QA (`sdui/create-7agosto.mjs`). No hay pantalla
para crear ubicaciones.

**Cambio.**
- Migración `20261218120000_branch_7_de_agosto`, de solo datos, en un bloque
  `DO`:
  - busca la sucursal por código `7-AGOSTO`, si no por nombre «7 de agosto»,
    y si no la crea;
  - le agrega el almacén `ALM-7-AGOSTO` («Almacén 7 de agosto»,
    `RETAIL_STORE`, sin pasillos) con `ON CONFLICT DO NOTHING`.
  No mueve ni borra nada.
- `MaterialRequestView`: el mensaje de salida ya no dice «Allá quedaron como
  perfiles sueltos». Ahora dice que llegan como estaban, con los cerrados
  todavía cerrados (regla de `docs/almacen-paquetes-cerrados.md`).

**Pruebas.**
- **Desarrollo:** aplicada; no cambió nada porque ya existía con los mismos
  códigos.
- **Base de pruebas:** aplicada por la suite e2e. En una transacción revertida
  se probaron tres casos:
  - creación desde cero;
  - segunda ejecución sin duplicar;
  - sucursal creada a mano con otro código, que se reutiliza por nombre.
- Suite e2e 379/379 (56 archivos); lint y build web correctos.

**Pendiente en producción.**
- Desplegar. También se despliega la migración
  `20261217180000_dispatch_untracked_loose`, si aún no se había desplegado.
- Asignar «Almacén 7 de agosto» como ubicación predeterminada a quien reciba
  allá, para que le lleguen las tareas de recepción.

## Pasillo «Por ubicar» renombrado a «Almacén» (18/12/2026)

**Pedido:** renombrar el pasillo «Por ubicar» a «Almacén». El usuario eligió
«Solo cambiar el nombre»: en todas las bodegas, con el mismo uso. Se le
advirtió que puede confundirse con la ubicación «Almacén Solualuminios»
(`RETAIL_STORE`).

**Cambio.** Es solo de texto: el pasillo 0 y el burro 0 siguen igual en la
base. Sin migración.
- `aisleLabel` del API (`locations/aisle-rack.ts`): aparece así en mensajes y
  en el resumen.
- `aisleLabel` y `rackLabel` de la web (`lib/format.ts`).
- El burro 0 en `LocationSelectors` y `ChiplessAdmin`.
- El ejemplo de la plantilla de inventario sin chip.
- Nota en `docs/pasillo-por-ubicar.md`.

**Pruebas.**
- e2e 379/379 (56 archivos).
- Unitarias 129/129.
- Lint del API con los 2 avisos previos; lint y build web correctos.
- `nest build` correcto.

## Distancia de lectura de la pistola en el despacho (18/12/2026)

**Pedido.** En el despacho, la pistola lee con potencia alta. El usuario
pidió el mismo control de distancia que ya tienen la lectura masiva y
«Buscar chip».

**Por qué importa.** Con potencia alta se leen paquetes vecinos:
- un vecino de la misma referencia y color, en el alcance del despacho,
  queda preparado automáticamente;
- un vecino de otra referencia genera incidencias y notificaciones.

**Cambio (solo web).**
- `DispatchView` muestra `ReadRange`: Corta, Media, Larga y ajuste fino en dBm.
  - Usa el mismo `useChafonReader`, que ya leía la potencia al conectar y
    la escribe en la pistola.
  - Se bloquea mientras la pistola lee o tiene el gatillo presionado.
  - Sin pistola conectada se ve un aviso.
- CSS `.dispatch-reader .read-range` y `.dispatch-range-tip`: separación con
  el campo «Chip».
- Sin cambios en el API ni en las reglas de preparar, reservar o confirmar.
  Sin migración.
- En modo teclado la app no puede cambiar la potencia; eso no cambió.

**Pruebas.**
- **Revisión visual en la base de pruebas** (API en :3101, web en :5174),
  despacho DES-001049, con un administrador QA temporal:
  - una pistola H103 simulada solo en local, con un cambio temporal que se
    retiró antes del commit;
  - en computador y en celular de 375 px se vieron Corta, Media y Larga, el
    ajuste fino y el aviso sin conexión.
- **Limpieza:** se eliminó el administrador QA (`qascp-admin-732f19`), que no
  había creado nada, y se borró su archivo de credenciales.
- Lint y build web correctos.
- **Pendiente:** probar con la pistola real por Bluetooth, en producción
  (HTTPS).

## Solicitudes a bodega: referencia, color y burro en «Paquetes disponibles» (18/12/2026)

**Pedido.** Al preparar una solicitud, cada paquete de «Paquetes disponibles
en …» mostraba la ubicación pero no el perfil. El usuario pidió:
- referencia y color después del pasillo;
- el burro después de la referencia;
- cuántas tiras se pidieron.

**Cambio (solo `MaterialRequestView`).**
- Cada paquete: `6 perf. · Pasillo 3 · 177 · Negro pintura · Burro 7 · cerrado`.
  - Referencia y color salen del renglón: el API ya sugiere solo paquetes
    de esa referencia, color, origen y proveedor.
  - En el pasillo 0 («Almacén») no se muestra burro.
- Encabezado de cada renglón: `Renglón 1 · 177 Negro pintura · pedidas 20
  tiras · faltan 12`.
- «Paquetes preparados» no cambia; así lo decidió el usuario por ahora.
- Sin cambios en el API ni migración.

**Pruebas.**
- Lint y revisión de tipos web correctos.
- El usuario lo validó en su local (`localhost:5173`).

## Solicitudes a bodega como el despacho y sobrante al almacén (18/12/2026)

**Pedido.**
- «Preparar» de las solicitudes debe ser igual al despacho:
  - una tarjeta por renglón;
  - paquetes completos;
  - lectura de chip por tarjeta;
  - alerta si no coincide;
  - sin «Tomar sueltos» y sin la pregunta de sueltos sin inventariar.
- Orden: Referencia, Color, Pasillo, Burro.
- OV-000017: los 49 sueltos del chip …0025 no aparecían en el almacén.

**Decisiones del usuario.**
- Sobrante de un paquete abierto en un despacho: «Pasar solos al Almacén».
- Asignación: «Al crear, y reservarlos».
- Paquete que no aparece: «Solo la alerta».
- Sin paquetes cerrados suficientes: «Avisar y no crearla».

**Diagnóstico de la OV-000017.** Al confirmar el despacho, el resto del
paquete abierto quedó en la bodega, con su pasillo y burro. Así estaba
programado, por eso no salía al filtrar «Almacén Solualuminios». La regla
nueva no es retroactiva: esos 49 se trasladan a mano.

**Cambio.** Ver `docs/solicitudes-a-bodega.md`.
- **Al crear la solicitud** se reservan paquetes cerrados completos:
  - el más pequeño que alcance;
  - si no alcanza uno, los más grandes primero, burro por burro;
  - si no alcanzan, la solicitud se rechaza con el máximo posible.
- **Al preparar:**
  - lectura estricta por tarjeta (`lineId`);
  - quitar una lectura no libera la reserva;
  - la salida exige leer todos los paquetes asignados.
- **Solicitudes viejas:** `POST :id/assign` al abrirlas.
- **Formulario:** muestra los perfiles en paquetes cerrados
  (`GET closed-stock`).
- **Despacho:** el resto de un paquete que se abre en una bodega pasa con
  `TRANSFER` al único almacén activo de la sucursal, en la misma confirmación.
- El aviso de recepción decía «ya sueltos en el almacén»; ahora dice
  «completos como estaban».
- Sin migración.

**Pruebas.**
- `material-requests` 8/8, reescrita.
- `dispatch-remainder-store` 2/2, nueva.
- **Suite e2e completa:** 371 bien. Hubo 2 respuestas 503 por carga, en
  `sales-by-length` y `tasks`, mientras corría la revisión manual en la misma
  base; esos dos archivos, corridos solos, dieron 19/19.
- Unitarias 129/129.
- Lint del API con los 2 avisos previos; lint, tipos y build web correctos.
- **Revisión manual en la base de pruebas** (`:3101` y `:5174`, solicitud
  SM-000268 con datos `ZMR-`):
  - tarjetas con Referencia · Color · Pasillo · Burro;
  - un chip de otro renglón da la alerta «es del renglón 2»;
  - lecturas correctas con Enter;
  - la salida trasladó 3 paquetes.
- **Ajustes después de la revisión:**
  - el campo de chip se vacía también tras una alerta, para que la pistola no
    pegue el siguiente chip;
  - el campo ya no se deshabilita mientras lee, para que no pierda el foco.
- **Limpieza:** se borraron los datos `ZMR-` y el administrador QA
  `qascp-admin-4743c5`, con su archivo de credenciales.

**Pendiente.**
- Validación del usuario en su local.
- No se ha hecho push.

## Solicitudes a bodega: paquete incompleto con aviso al revisor (18/12/2026)

**Pedido.** Un paquete asignado puede estar incompleto, porque se vendió una
parte antes del sistema. Quien prepara debe poder quitarlo de la solicitud, y
se debe generar una alerta a Gabriela Osorio para que lo valide y lo agregue
a mano. Ese ajuste es solo informativo: la solicitud no lo hace.

**Decisiones del usuario.**
- Destinatario: «Ajuste en Administración».
- Datos: «Cuántos tiene + nota».
- Renglón: «Dejar el renglón corto».
- Bloqueo: «No, hasta que lo valide».

**Cambio.** Ver «Paquete incompleto» en `docs/solicitudes-a-bodega.md`.
- **Migración `20261218190000_incomplete_bundle_reports`** (aplicada en
  desarrollo y en la base de pruebas):
  - valor `INCOMPLETE_BUNDLE` en `TaskKind`;
  - tabla `incomplete_bundle_reports`, con CHECK 0 ≤ contados < sistema.
- **`POST /material-requests/:id/bundles/:bundleId/incomplete`** (ADMIN o
  WAREHOUSE, solo quien prepara):
  - quita la lectura y libera la reserva;
  - el renglón queda corto y la asignación ya no lo rellena;
  - crea el reporte, la tarea, el aviso `material-request-incomplete` y la
    auditoría `BUNDLE_INCOMPLETE`;
  - no cambia cantidades.
- **Ajuste `materialRequest.incompleteReviewerId`** en Administración →
  Proveedores, campo «Revisa paquetes incompletos»:
  - acepta administración, bodega o ventas;
  - sin configurar, el aviso va a quien creó la solicitud.
- **Bloqueo:** un paquete con un reporte sin revisar no se asigna a
  solicitudes. «Marcar como revisado» en Tareas cierra la tarea y marca el
  reporte como revisado.
- **Web:**
  - `RequestLineCard`: «Paquete incompleto», formulario de cantidad y nota,
    lista «Quitado por incompleto»;
  - `TaskCard`: «Marcar como revisado»;
  - `SuppliersAdmin`, `sw.ts` y `App.css`.

**Pruebas.**
- `material-requests` 9/9, con un caso nuevo para el paquete incompleto.
- Suite e2e completa 383/383 (57 archivos), antes del ajuste del título de la
  tarea; después, `material-requests` y `tasks` dieron 18/18.
- Unitarias 129/129.
- Lint del API con los 2 avisos previos; lint, tipos y build web correctos.
- **Revisión visual en la base de pruebas** (solicitud SM-000297, datos
  `ZMR-`):
  - formulario y lista en la tarjeta;
  - la tarea en Tareas, y «Marcar como revisado» dejó el reporte revisado.
- **Ajuste después de la revisión:** el título de la tarea era muy largo con
  el chip. Ahora es «Paquete incompleto en SM-…» y el chip va en el detalle.
- **Limpieza:** se borraron los datos `ZMR-` y el administrador QA
  `qascp-admin-37fb0d`, con su archivo de credenciales.

**Pendiente.**
- Validación del usuario en su local.
- Commit y push.
- **En producción, después de desplegar:**
  - correr `prisma migrate deploy`;
  - elegir a Gabriela Osorio en «Revisa paquetes incompletos».

## Solicitudes a bodega: quitar un renglón sin paquetes (18/12/2026)

**Pedido.** En el local, la SM-000003 (364 · Blanco pintura, 1 tira) mostraba
«No hay paquetes cerrados en la bodega para 1 tira», y no se podía quitar
porque «Paquete incompleto» solo aparece sobre un paquete.

**Diagnóstico** (consulta de solo lectura en la base de desarrollo):
- la SM-000003 no tiene ninguna reserva;
- no existe ningún paquete de la referencia 364;
- se creó sin paquetes, algo que la regla nueva no permite. Seguramente se
  creó con un API que tenía el código anterior. En producción pasará lo mismo
  con las solicitudes viejas que estén abiertas.

**Decisiones del usuario.** «Quitar el renglón y avisar» y «Se cancela sola».

**Cambio.** Ver «Quitar un renglón sin paquetes» en
`docs/solicitudes-a-bodega.md`.
- **Migración `20261218200000_material_request_line_removed`** (aplicada en
  desarrollo y en la base de pruebas):
  - columnas `removedAt`, `removedById` y `removedNote` en las líneas;
  - CHECK de que quién y cuándo van juntos.
- **`POST /material-requests/:id/lines/:lineId/remove`:**
  - solo para quien prepara, y solo en renglones sin paquetes asignados ni
    leídos;
  - crea una tarea `INCOMPLETE_BUNDLE` «Renglón quitado en SM-…» para quien
    revisa, el aviso `material-request-line-removed` y la auditoría
    `LINE_REMOVED`;
  - con todos los renglones quitados, la solicitud se cancela con «Sin
    paquetes cerrados para ningún renglón» y se avisa a quien la creó.
- **Ajustes:**
  - `assign` ya no rellena un renglón quitado;
  - la tarjeta muestra «QUITADO» y el botón «Quitar renglón» con su nota;
  - se quitó «Avisa a quien creó la solicitud» del aviso de renglón sin
    paquetes.
- Se refactorizó `reviewerOf`, que ahora comparten el paquete incompleto y el
  renglón quitado.

**Pruebas.**
- `material-requests` 10/10, con un caso nuevo.
- **Suite e2e completa:** 380 bien. `epc-serial` falló al arrancar por un
  choque de datos en paralelo; corrida sola dio 4/4.
- Lint del API con los 2 avisos previos; tipos, lint y build web correctos.
- Build del API correcto.

**Pendiente.**
- Validación del usuario en su local (SM-000003).
- Commit y push.
- Al desplegar se aplican las dos migraciones nuevas.

## Solicitudes a bodega: sin «Paquete incompleto»; quitar renglón solo sin paquetes cerrados (18/12/2026)

**Pedido.** Quitar un renglón debe ser posible solo cuando la tarjeta dice que
no hay paquetes cerrados. El usuario no quiere «Paquete incompleto» sobre los
paquetes sugeridos. El aviso a Gabriela Osorio debe decir que el material está
en paquetes sin chip.

**Cambio.**
- **Web (`RequestLineCard`):**
  - se quitó «Paquete incompleto» con su formulario; cada paquete solo
    ofrece «Quitar lectura»;
  - «Quitar renglón» aparece solo si el renglón no tiene paquetes y la tarjeta
    muestra «No hay paquetes cerrados…»;
  - los textos dicen «paquetes sin chip»;
  - se quitó el CSS que quedó sin uso.
- **API (`removeLine`):**
  - también rechaza el quitado si hay paquetes cerrados disponibles de ese
    material, con 409 «vuelve a abrir la solicitud para que se asignen»;
  - la tarea dice «Renglón quitado en SM-…: paquetes sin chip» y el detalle
    «En <bodega> no hay paquetes cerrados con chip de ese material: está en
    paquetes sin chip»;
  - el aviso `material-request-line-removed` dice lo mismo.
- **Se conservan** el endpoint de paquete incompleto, su tabla y el bloqueo,
  aunque la aplicación ya no los usa (documentado en
  `docs/solicitudes-a-bodega.md`).

**Pruebas.**
- `material-requests` 10/10. El caso de quitar renglón se reescribió con dos
  colores propios y comprueba el rechazo cuando hay un paquete cerrado.
- Lint del API con los avisos previos; lint y build web correctos.
- Build del API correcto.

**Pendiente.**
- Validación del usuario en su local.
- Commit y push.

## Accesorios sin chip: error 500 al guardar con un costo muy bajo (19/12/2026)

**Reporte.** En producción, «Guardar 178 accesorios y 13.132 unidades»
devolvía «Internal server error».

**Diagnóstico** (sin acceso a los logs de producción; reproducido en la base
de pruebas con datos `ZAC-`):
- **El tamaño no es la causa:** 178 accesorios, 10 colores y 13.136 unidades
  dieron 201 en 9,1 s.
- **Un costo de 5 con precio de 20.000** da 500, con P2020 «desbordamiento de
  campo numeric» en `salePrice.create`, porque `markupPercent` es
  `DECIMAL(9,4)`.
- **Un costo que se redondea a 0** también falla: dividiría por cero.

Ver `docs/accesorios-sin-chip.md`.

**Corrección.**
- `priceProblem` cubre costo 0, precio que no supera el costo y ganancia
  mayor que 99.999 %:
  - la vista previa lo marca como error bloqueante;
  - el guardado responde 400.
- Aviso no bloqueante cuando la ganancia pasa de 1.000 %.
- `money()` invalida los valores que se redondean a 0.
- Un P2020 en el guardado responde 400 con mensaje.

**Pruebas.**
- Unitaria `container-purchase.spec` 4/4.
- e2e `chipless-accessories` 3/3, con los casos de costo 5 y costo 0.
- Repetición del caso contra el API de pruebas: ahora 400 con «Renglón 1
  (ZAC-001): El costo (5) es muy bajo…».
- Lint del API con los avisos previos; builds del API y la web correctos.
- **Limpieza:** se borraron los datos `ZAC-` y el administrador QA
  `qascp-admin-9ec946`.

**Pendiente.**
- Confirmar en el log de producción que la causa fue esa.
- Commit, push y despliegue (sin migración).

## Solicitudes a bodega: pistola Bluetooth y distancia de lectura en Preparar (19/12/2026)

**Pedido.** En Solicitudes a bodega la pistola no leía, y se pidió el control
de distancia (potencia).

**Causa.** Preparar solo tenía el campo «Leer chip» de cada tarjeta, que
sirve para el modo teclado. No había conexión Bluetooth, a diferencia del
despacho y la lectura masiva.

**Cambio (solo web).**
- **`components/RequestReaderPanel.tsx`**, nuevo, en Preparar:
  - Conectar, Reconectar o Elegir otro lector, Iniciar o Detener lectura;
  - `ReadRange` (Corta, Media, Larga, ajuste fino), bloqueado mientras lee;
  - lista de lecturas y sonido o vibración si el chip no coincide;
  - usa `useChafonReader`, como el despacho.
- **Cada chip** va a `POST /material-requests/:id/picks` sin `lineId`, en una
  cola en orden:
  - si es un paquete asignado, se marca leído en su tarjeta;
  - si no, solo sale la alerta.
- **Repeticiones:** un chip ya leído no se reenvía. Uno que no coincidió no se
  reenvía en 15 s, para que los vecinos no llenen la lista.
- **`useUnsavedWork`** avisa si se sale con la pistola conectada o leyendo.
- **Sin cambios en el API.**

**Pruebas.**
- Tipos, lint y build web correctos; build del API correcto.
- **Revisión visual en la base de pruebas** (SM-000351, datos `ZMR-`): el
  panel aparece en Preparar con «Conectar pistola Bluetooth».
- **No probado:** la lectura con la pistola real, porque aquí no hay
  Bluetooth. La debe probar el usuario en un Chrome con Bluetooth: en el
  computador por `localhost`, o en producción por HTTPS.
- **Limpieza:** se borraron los datos `ZMR-` y el administrador QA
  `qascp-admin-0beca0`.
- **Incidente local:** iniciar a la vez el API de desarrollo (`nest start`) y
  el de pruebas recompiló `dist` en paralelo y tumbó el de desarrollo. Se
  reinició primero uno y después el otro.

**Pendiente.**
- Prueba del usuario con la pistola.
- Commit y push, junto con la corrección de accesorios sin chip, que también
  está sin commit.

## Botón «Atrás» en todas las páginas (22/12/2026)

**Pedido.** Un botón de atrás en todas las páginas.

**Cambio (solo web).**
- `lib/viewHistory.ts` guarda cada página visitada en el historial del
  navegador. `App.tsx` muestra «← Atrás» encima de todas las pantallas,
  menos en Inicio.
- El botón del navegador y el gesto de atrás del celular hacen lo mismo;
  antes salían de la aplicación.
- Sin página anterior (por ejemplo, abierta desde un acceso directo), va a
  Inicio.
- Después de guardar un formulario nuevo (cotización, solicitud, canasta,
  comprobante, devolución), atrás vuelve a la página previa, no al
  formulario vacío.
- Otro usuario en la misma pestaña no hereda las páginas del anterior.

**Límites.**
- Al volver a una lista, sus filtros y su página se reinician, como ya
  pasaba.
- Las secciones internas de Administración y las pestañas de Ventas no
  cuentan como páginas.
- Salir de un formulario sin guardar no pide confirmación, igual que con el
  menú.
- Los botones «Volver a …» que ya existían siguen igual.

**Pruebas.** Tipos, lint y build web correctos. En el navegador, con la base
de pruebas: varias páginas y un detalle, atrás y adelante del navegador,
doble clic, recarga, guardar una solicitud nueva y vista de celular (375 px).
Sin probar en un celular real. Datos `ZMR-` y usuario QA borrados.

**Pendiente.** Validación del usuario, commit y push.

## Estabilización, primera parte (22/12/2026)

**Pedido.** Estabilizar antes de agregar funciones.

**Cambio.**
- **Compras:** un costo muy bajo para su precio daba 500 al confirmar una
  compra de contenedor o de precios sin chip. Ahora 400 con el renglón, al
  guardar y al confirmar borradores anteriores.
- **Librerías:** `overrides` en `pnpm-workspace.yaml`, misma versión mayor.
  `pnpm audit --prod`: de 28 a 4 (2 altas). Quedan `deepmerge-ts` y
  `@hono/node-server` (herramientas de Prisma), y `unzipper` y `uuid` de
  exceljs (la app no usa el lector que carga `unzipper`).
- **GitHub Actions:** `.github/workflows/ci.yml`, lint, build y pruebas en
  cada push. No despliega ni usa secretos.
- **Respaldo:** `docs/deploy/respaldo-diario.sh` y su guía.
- **Documentos:** `docs/reglas-vigentes.md` manda sobre los demás; bitácora
  anterior al 17/12 en `docs/archivo/`; corregidas tres frases que
  contradecían las reglas actuales.

**Pruebas.** e2e 385/385 en dos bases vacías; unitarias 130/130; lint, pruebas
y build web correctos. Respaldo probado en local: copia, rotación y falla.

**Pendiente.** Primera corrida en GitHub; instalar el respaldo en el servidor.
Nota: `pnpm install` puede decir «Already up to date» sin aplicar `overrides`;
usar `--config.optimistic-repeat-install=false`.

## Pruebas de pantalla: cotización, despacho y solicitudes (22/12/2026)

Pedido del usuario: seguir con las pruebas de la estabilización.

- **Cambio**: `apps/web/test/` prueba las pantallas reales en un navegador
  simulado (vitest, jsdom y testing-library) con un API falso; una ruta sin
  declarar hace fallar la prueba. Entran en `pnpm test` de la web y, con
  eso, en GitHub.
- **Texto corregido**: «Nueva solicitud» decía que enviarla no reserva
  inventario; desde el 18/12 sí reserva paquetes cerrados.
- **Pruebas**: 38/38 pantallas (17 cotización, 12 despacho, 9 solicitudes),
  lint y build de la web, 130/130 unitarias del API. Con 14 reglas dañadas a
  propósito, las pruebas fallan en las 14.
- **Límites**: no usan el API real ni la pistola; no revisan el aspecto. Sin
  cubrir: responder autorizaciones, abonos y saldo a favor al convertir,
  recepción y reasignación de solicitudes.

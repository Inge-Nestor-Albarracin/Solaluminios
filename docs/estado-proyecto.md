# Estado del proyecto y traspaso a otra sesión

> **22/12/2026:** las reglas vigentes están en `docs/reglas-vigentes.md` y
> mandan sobre este documento, que describe el proyecto al 16/12/2026.

**Al 16/12/2026.** Documento para que otra sesión de Claude (u otra persona)
retome el trabajo sin el historial de la conversación. Complementa, y en lo
que choquen reemplaza, a `docs/project-context.md` (escrito el 20/11/2026).
Ante cualquier diferencia mandan el código y los resultados ejecutados.

Orden de lectura recomendado:

1. `AGENTS.md` y `CLAUDE.md` (reglas de trabajo).
2. Este documento.
3. `docs/next-task.md` (la tarea siguiente, con detalle).
4. `docs/ventas-por-medida.md` (el plan en curso) y
   `docs/ventas-por-medida-partes-3-4.md` (diseño original y resultado).
5. El final de `docs/development-status.md` (bitácora detallada, una
   sección por tarea con archivos, pruebas y limpieza).

---

## 1. Qué es

**Solaluminios** distribuye perfiles de aluminio (nacionales e importados de
China) y accesorios. El sistema lleva el inventario **por paquete con chip
RFID** (EPC de fábrica leído con pistola UHF Bluetooth o por teclado), y
encima: compras y costos, precios de venta, cotizaciones, órdenes, despachos
con lectura de chips, devoluciones, facturación, tareas y avisos.

- Nombre en pantalla: «Solualuminios · Inventario». Marca del software:
  **WeTracking · Soluciones Integrales**.
- Repositorio: `github.com/Inge-Nestor-Albarracin/Solaluminios`, rama
  `main`. Carpeta local: `C:\dev\Aduvidrios`.
- Producción: `https://solualuminios.wetracking.co`.

## 2. Arquitectura

- Monorepo **pnpm**: `apps/api` (NestJS, TypeScript ESM) y `apps/web`
  (React 19 + Vite, PWA).
- **PostgreSQL** + **Prisma 7.8** (cliente generado en
  `apps/api/src/generated/prisma`; adapter-pg). 51 migraciones en esta rama; la última es
  `20261217120000_chipless_pricing` (precios del inventario sin chip,
  docs/precios-sin-chip.md).
- Módulos del API (`apps/api/src/modules`): accessories, auth, catalog,
  dispatch, inventory, locations, material-requests, notifications,
  packing-lists, push, readers, returns, sales, supply, tasks, users.
- Vistas web (`apps/web/src/views`): inicio, registrar, consultar chip,
  lectura masiva, buscar chip, packing list, paquetes, resumen, tareas,
  despachos, solicitudes a bodega, ventas (cotización, orden, devoluciones),
  facturación, accesorios, administración (`components/admin/*`: usuarios,
  proveedores, familias, referencias, compras, importar compra, lotes,
  precios de venta, inventario sin chip, códigos EPC, lectores).
- Ubicaciones: **Sucursal** → **Bodega / Almacén / Bodega de accesorios**
  (tabla `warehouses`, modelo `InventoryLocation`) → pasillo → burro.
  Los almacenes no tienen pasillos; los paquetes cerrados llegan cerrados.

## 3. Estado: qué está hecho (resumen por área)

Detalle de cada punto en `docs/development-status.md` (busca el título).

- **Inventario**: registro de paquetes (uno a uno, masivo serializado por
  pasillo y burro), consulta, traslados (con burro, múltiples), apertura de
  paquetes (perfiles sueltos), ajustes, anular registro, pasillo «Por
  ubicar», buscar chip «frío/caliente» con dBm reales, **inventario sin
  chip** (paquetes `SC-000001` abiertos, se venden después de lo que tiene
  chip; `docs/inventario-sin-chip.md`).
- **China / contenedor**: packing list contra chips leídos (quincenas
  mezcladas, cierre), chips serializados (`docs/chips-serializados.md`),
  **compra de contenedor desde su Excel de costos** (costo por packing list;
  `docs/compra-contenedor.md`).
- **Compras y precios**: compras (manual y desde Excel), IVA incluido en
  China, lotes y procedencia, precios de venta habilitados por compra («se
  vende el más caro y nunca baja solo»).
- **Ventas** (`docs/ventas-por-sucursal.md`):
  - el vendedor escoge **solo referencia y color**: se vende al precio
    habilitado **más caro** entre China y Nacional (parte 1);
  - al confirmar la orden escoge **solo la sucursal**: se reserva en todas sus
    bodegas y almacenes (parte 2);
  - descuentos (3 % el vendedor; más con autorización), precio manual con
    autorización, descuento global, modalidad Detal / Ventanería (ensamble e
    instalación), forma de pago, abonos, cartera, facturación electrónica
    (tarea a Facturación), PDF y Excel;
  - pagos mixtos con varias cuentas, efectivo y Redeban en contado, abonos y cartera (ver `docs/pagos-mixtos.md`);
  - la «venta sin inventario» se retiró el 16/12/2026 (órdenes viejas
    conservan cómo se vendieron).
- **Despachos**: un despacho por sucursal; **guía para el bodeguero**
  («FALTAN N», tareas por renglón con lugar «Bodega · Pasillo 5 · Burro 1» o
  «Almacén», «Ya los retiré», «✓ TODO PREPARADO»); lectura por pistola o
  teclado; incidencias; cualquier bodeguero de la sucursal prepara y
  confirma; puede leer otro paquete del sugerido y la reserva se reacomoda;
  primero sueltos, luego cerrados (el más antiguo), al final sin chip.
- **Devoluciones** con saldo a favor, nota crédito y reintegro.
- **Accesorios**: canastas con chip, venta de mostrador, rol «Ventas y
  accesorios», bodega de accesorios aparte.
- **Clientes**: 491 clientes del software contable cargados **en
  producción** (confirmado el 16/12/2026; `docs/carga-clientes.md`).
- **Otros**: tareas y avisos push (PWA), sesión sin cierre por tiempo,
  administrador limitado (sin costos), rol Facturación, exportación a Excel,
  lectores fijos (fase 2, monitoreo), manuales de Ventas, Bodega y Lectura
  masiva en `docs/manual/`.

### Base de trabajo verificada

Todo integrado en `main` (17/12/2026, commit local sin push): partes 1 a 4
de ventas por medida, Excel operativo de inventario sin chip, pagos mixtos,
IVA de venta fijo en 19 % y «Ventas» como primer icono del inicio para
vendedores y Accesorios. Bodega declara piezas de retal por despacho; se libera
la reserva correspondiente y solo se descuentan las tiras necesarias.
La orden resume las entregas confirmadas. Las devoluciones de piezas y
Retal reconocen el valor sin reingreso al inventario.

### Verificación más reciente (17/12/2026)

- API 125/125 unitarias y 354/354 e2e (51 archivos, `--maxWorkers=4`);
  web lint, build y pruebas correctos. Detalle en la bitácora.
- Chromium: despacho mixto a 375 px, recepción de Retal, descarga de
  PDF y Excel. Verificados importes y PDF de orden con Facturación.
  Manuales de Ventas y Bodega actualizados en HTML y PDF.

## 4. Pendiente

### En el servidor (lo hace el usuario; Claude no toca producción)

- Comprobar la revisión instalada y `pnpm exec prisma migrate status`
  en apps/api. No se comprobó producción en esta sesión. Revisar las
  migraciones de sucursal, venta por medida, Retal,
  `20261216220000_dispatch_offcut_pieces`, `20261216230000_mixed_payments`
  y `20261217120000_chipless_pricing`. Respaldar antes
  del despliegue y aplicar las pendientes con `pnpm exec prisma migrate deploy`.
- Borrar `/tmp/clientes.xlsx` del servidor si aún existe
  (`sudo rm /tmp/clientes.xlsx`).

### Desarrollo

1. Validar en campo con Android y lector. Confirmar el mínimo de Retal,
   entrega por sucursal y marca editable de S369/S351 con el cliente.
2. En pausa: investigación del lector Chafon W90H.
3. Abiertos de `docs/project-context.md` §9 (manual de Administración,
   hardware y campo, definiciones de negocio).

## 5. Entornos y comandos

- **Local**: base de desarrollo `apps/api/.env` (`DATABASE_URL`); base de
  pruebas `solaluminios_dev_e2e_test` (`apps/api/.env.test`,
  `TEST_DATABASE_URL`). **Nunca** mostrar ni copiar el contenido de los
  `.env`.
- **Importante**: al traer migraciones nuevas, aplicarlas también a la base
  local de desarrollo (`pnpm exec prisma migrate deploy` en `apps/api`); si
  no, el API local responde «Internal server error» al consultar.
- `.claude/launch.json`: `api` (3000), `web` (5173), `api-test` (3101, compila
  y arranca contra la base de pruebas; tarda ~20 s), `web-alt` (5174, apunta
  al 3101).
- API (`apps/api`): `pnpm build`, `pnpm lint`, `pnpm test`,
  `pnpm exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=4`
  (sin `--maxWorkers=4` la suite completa agota conexiones, P2037),
  `pnpm start:test-db`, `pnpm customers:import`, `pnpm catalog:import`.
- Web (`apps/web`): `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm test`.
- **Producción**: usuario `deploy` (pnpm solo existe en su shell
  interactivo), código en `/srv/solaluminios`, servicio
  `solaluminios-api`, nginx delante. El usuario tiene su script de
  despliegue.

## 6. Forma de trabajar con este usuario

- Responder **siempre en español**, claro y sin jerga; el usuario no es
  programador.
- Cambios grandes: **plan por partes** con preguntas cerradas (opciones),
  y un **MD vivo** por cambio grande con lo pedido, decisiones, plan, estado
  de cada parte (como `docs/ventas-por-sucursal.md` y
  `docs/ventas-por-medida.md`). El usuario lo pidió expresamente.
- Al terminar cada tarea: actualizar `docs/development-status.md` (formato:
  pedido, decisiones, API, web, pruebas, navegador, «Con/Sin migración.
  Commit: …»).
- **Commit y push solo cuando el usuario lo pide** («súbelo»). Mensaje en
  español y al final `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Revisar en el navegador con la **base de pruebas** (`api-test` +
  `web-alt`), con datos creados por un script con sufijo aleatorio y
  borrados por ID al terminar (nunca por prefijos amplios); contraseñas de
  prueba en un archivo del scratchpad que se borra después; nunca en el chat.
- No tocar producción, no resetear bases, no modificar migraciones
  aplicadas, no exponer secretos, no repetir el correo del usuario.
- Datos personales de clientes nunca al repositorio.

## 7. Detalles técnicos que muerden

- **Fin de línea**: `core.autocrlf=true`. El repositorio guarda los archivos
  con LF, **excepto** `apps/web/src/views/OrderView.tsx`, que está guardado
  con CRLF. Para no reescribirlo entero en un commit, dejarlo con CRLF en el
  disco y agregarlo con `git -c core.autocrlf=false add` (los demás con
  `git add` normal). Revisar siempre `git diff --cached --stat` antes de
  hacer commit.
- **No ejecutar `prisma format`**: reformatea todo el schema.
- La base de pruebas tiene una columna de más, `packing_lists.extraChipDates`,
  que ninguna migración crea (diferencia conocida; no tocar).
- Pruebas e2e: IDs y códigos únicos por sufijo; cada archivo limpia lo suyo
  (salvo `sales-returns-hardening`, que nunca limpió).
- Ubicación «principal» de una orden/despacho: la primera bodega activa de
  la sucursal por código (`locations/branch-scope.ts`); el alcance real es
  toda la sucursal (`profileScope`, `sameScopeAs`).
- Precios: `SalePrice` por referencia + color + origen; sin origen se toma
  el más caro (`enabledPrice` en `sales.service.ts`).
- Renglones con `origin` null = cualquier origen; los antiguos conservan el
  suyo y se atienden primero.

## 8. Línea gráfica

Fuente de verdad: `apps/web/src/index.css` (tokens) y `apps/web/src/App.css`
(componentes). Marca WeTracking (Manual de marca dic. 2020 + Diseño App
v.03).

- **Colores de marca**: aqua `#00FFD7`, azul `#1184E6`, cian `#00A5D7`,
  azul marino `#0B194F`.
- **Fondos**: degradado azul de la app (`#1650C5` → `#0B3A96` → `#012468`),
  pantallas `#F4F6FA`, tarjetas blancas, campos `#F7F8FA`, líneas `#E7E9EC`.
- **Texto**: marino `#0B194F` para títulos, `#283253` cuerpo, `#5D6785`
  secundario; enlaces y texto pequeño azul `#0D6FC4` (contraste AA).
- **Botones**: primarios marino (`--primary`), secundarios con borde; foco
  azul de marca.
- **Estados**: éxito verde agua (`#E8FBF7` / `#00B8A0`), aviso ámbar
  (`#FFF8E5` / `#E0A526`), error rojo (`#FFF1F1` / `#E5484D`), información
  azul (`#EDF5FD` / `#1184E6`).
- **Tipografía**: títulos **Uni Neue** (licenciada; si no está instalada cae
  a Nunito Sans), texto **Nunito Sans** 15 px / 1,5; códigos de chip en
  monoespaciada (Consolas) para distinguir 0/O y 1/l.
- **Forma**: radio 10 px (8 px pequeño, píldoras 999 px), sombras suaves
  azuladas.
- **Logo**: componente `BrandLogo` (variantes y tono negativo sobre fondo
  oscuro); iconos de la PWA en `apps/web/public/icons`.
- **Componentes y patrones**: `components/ui.tsx` (`Field`, `PageHeader`,
  `Section`, `Kpi`, `FilterPanel`, `Notice`, `Loading`, `Empty`,
  `Pagination`); tarjetas `.card`; insignias `.badge`; guía de despacho
  `.guide-*` / `.task-*` (tarjeta de resumen marino con «FALTAN N» en ámbar y
  «✓ TODO PREPARADO» en verde, tareas con borde de color: azul leer, ámbar
  abrir o sueltos, rojo faltante, verde preparado).
- **Pantallas de bodega**: pensadas primero para **celular (375 px)**:
  textos grandes, una acción clara por tarea, sin desbordamiento horizontal.
- **Iconos/emojis**: en la guía se usan ✓, ⛔, ⚠️, 🖐 (sueltos) y 🏷 (sin
  chip); el usuario pidió **no** usar 📦 ni ✂️. No agregar emojis nuevos sin
  preguntar.
- **Tono de los textos**: español de Colombia, instrucciones directas al
  trabajador («Lee con la pistola…», «Retira 5 perfiles SUELTOS», «Ya los
  retiré»), cantidades en perfiles enteros.

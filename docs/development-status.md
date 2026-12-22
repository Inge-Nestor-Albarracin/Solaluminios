# Estado de desarrollo

## Auditoría de roles, permisos e IDOR (16/10/2026)

- Informe: [roles-permissions-idor-audit.md](roles-permissions-idor-audit.md),
  con matriz de permisos, evidencia HTTP, diferencias documentales y límites.
- Roles: ADMIN, WAREHOUSE, SALES, READ_ONLY. BD local antes/después: 1 ADMIN
  activo y 1 READ_ONLY inactivo; sin cuentas WAREHOUSE/SALES persistentes.
- No se reprodujo IDOR de tareas ni elusión de permisos en los escenarios
  probados. Tres pares de usuarios del mismo rol no pueden leer/completar
  tareas ajenas (404), filtrar por otro asignado ni asignarle tareas (403).
  ADMIN puede consultar tareas del equipo, pero solo completa las propias.
- Hallazgo de alcance: inventario global, sin permisos por sucursal/bodega.
  `defaultInventoryLocationId` no restringe acceso. Demostrado: WAREHOUSE con
  predeterminada A registra, descuenta y traslada un paquete de B; todos los
  roles leen B. Sería una brecha si el negocio exige aislamiento; esa regla
  debe definirse antes de cambiar el contrato actual.
- READ_ONLY sí crea/completa tareas propias; SALES tiene actualmente los
  mismos permisos efectivos. Cotizador sin implementar. Administración de
  usuarios/catálogos/ubicaciones disponible en API, sin UI de gestión completa.
- Nuevo archivo: `apps/api/test/authorization-idor.e2e-spec.ts` (20 pruebas).
  Sin cambios de código funcional, roles, endpoints, esquema o migraciones.
- Ejecución: `pnpm.cmd --dir apps/api exec vitest run --config
  ./vitest.config.e2e.ts test/authorization-idor.e2e-spec.ts
  test/tasks.e2e-spec.ts test/security.e2e-spec.ts
  test/inventory-batch.e2e-spec.ts test/inventory-operations.e2e-spec.ts
  --no-file-parallelism` → 53/53. Unitarias API 8/8; build API/web OK;
  lint API salida 0 con aviso previo `require-array-sort-compare` en
  `test/tasks.e2e-spec.ts:120`; lint web OK. No se repitieron todos los e2e
  ni la suite aislada. Comandos completos en el informe.
- Pruebas con usuarios/objetos temporales, JWT del helper existente y guards
  reales; sin alterar login ni cuentas reales. Limpieza por IDs; conteos
  inicial/final iguales: 2 usuarios, 0 tareas, 10 paquetes, 11 movimientos,
  1 sucursal, 1 ubicación, 1 pasillo, 1 burro, 2 referencias, 7 acabados y
  1 familia. Los conteos antiguos en este documento son históricos.
- Se conservaron los cambios previos del usuario. Sin commit, push o
  despliegue realizados por esta auditoría. Pendiente: definir si se necesita
  aislamiento por sede; no se verificó navegador ni servidor ya iniciado.

## Adaptación del login (14/10/2026)

- Petición actual: adaptar `Login page diseño sobrio.zip` al acceso existente;
  sin recuperación de contraseña, con otra tipografía y un botón propio.
  El bloque de cotizador descrito en `next-task.md` no forma parte de esta tarea.
- Inspección: Git está disponible. Se preservaron los cambios previos de
  `apps/api/tsconfig.build.tsbuildinfo` y su ruta enlazada en node_modules.
  El ZIP es una maqueta con envío simulado y recordar sesión sin implementar;
  la aplicación usa `SessionProvider.login` y sesión en memoria. Se adaptó
  únicamente la presentación, conservando la autenticación real y sus avisos.
- Archivos: `apps/web/src/views/LoginView.tsx`, nuevo
  `apps/web/src/views/LoginView.css`, `apps/web/src/App.css` (retira estilos
  anteriores del login) y este documento.
- Diseño de dos paneles, marca Solaluminios y WeTracking de la referencia;
  títulos Georgia y texto Trebuchet MS con alternativas locales, sin descargas
  de fuentes ni dependencias nuevas. Botón sólido con flecha separada,
  mostrar/ocultar contraseña, etiquetas accesibles y estados de envío.
  Estilos limitados al login, con paleta clara explícita y movimiento reducido.
- Sin opción de contraseña olvidada ni recordar sesión. Se conserva el aviso
  de reingreso al recargar; la ayuda remite al administrador, sin enlaces vacíos
  de soporte, privacidad o términos de la maqueta.
- Validación: `pnpm.cmd --version` → 11.4.0;
  `pnpm.cmd --dir apps/web build` → OK;
  `pnpm.cmd --dir apps/web lint` → OK.
  Se usó `.cmd` porque PowerShell bloquea el wrapper `pnpm.ps1`.
- Navegador: el integrado falló al conectar (`missing field sandboxPolicy`).
  Revisión realizada con Chrome headless y perfil temporal: escritorio
  1440×1000, móvil 390×844, móvil pequeño 320×740 y tablet 768×1024.
  Sin desbordamiento horizontal en los tres tamaños adaptativos; capturas
  de escritorio, móvil y tablet inspeccionadas. Comprobados campos obligatorios,
  mostrar/ocultar contraseña, `aria-pressed` y ausencia de recuperación/recordar.
  Evidencias y script provisional en `apps/web/login-review.local/` (ignorado).
- No se ejecutó login exitoso contra el API: no había servidor en el puerto
  3000 ni sesión disponible. Pendiente: ingresar con un usuario existente y
  comprobar llegada al inventario y errores de credenciales/servidor.
  No hubo cambios de API, BD, migraciones, credenciales o datos de prueba.

Fecha de traspaso: 13 de octubre de 2026.
Fuente: conversación con el desarrollador y resultados que él ejecutó en su
equipo. El proyecto local completo no fue inspeccionado desde ChatGPT.

## Evidencia confirmada

- PostgreSQL local conectado; GET /health/database devolvió status ok y
  database connected antes de autenticación; luego fue probado con token.
- Esquema inicial válido; dos migraciones iniciales sincronizadas. Después se
  generó y aplicó inventory_phase1; las tablas de inventario ya existen.
- Se verificaron cinco CHECK en pgAdmin:
  - bundles_arrival_date_consistent
  - bundles_epc_normalized
  - bundles_quantity_nonnegative
  - inventory_movements_balance_consistent
  - inventory_movements_quantities_valid
- products tenía 0 filas. Se dieron instrucciones para retirarlo mediante
  remove_unused_products; la eliminación final debe verificarse en local.
- Módulo locations agregado: creación y listas jerárquicas. Script ejecutado
  dos veces produjo dos árboles de prueba; el usuario confirmó limpieza de la
  prueba anterior desde pgAdmin, preservando la reciente.
- Usuarios y AuthModule incorporados al proyecto. Admin local creado.
- Test-Auth.ps1 ejecutado correctamente el 13/10/2026:
  `OK: login, protected endpoints, roles, safe responses, duplicate email, password validation and inactive user.`
- Segunda ejecución con contraseña deliberadamente incorrecta produjo 401
  Correo o contraseña incorrectos y se detuvo en el login. No fue una segunda
  ejecución completa de todas las pruebas.
- Existe al menos un usuario READ_ONLY de prueba inactivo. No borrar usuarios
  o volver a generar admin/secreto para iniciar la tarea del catálogo.

## API existente que debe preservarse

| Método | Ruta | Función |
| --- | --- | --- |
| POST | /auth/login | Login público con límite de frecuencia |
| GET | /auth/me | Usuario de sesión |
| GET/POST | /users | Administración de usuarios (ADMIN) |
| PATCH | /users/:id/active | Activar/desactivar por ADMIN |
| PATCH | /users/:id/role | Cambiar rol por ADMIN (20/10/2026) |
| GET | /health/database | Conexión BD, actualmente protegida |
| GET/POST | /catalog/references | Referencias |
| GET/PATCH | /catalog/references/:id | Consulta/actualización |
| GET/POST | /catalog/finishes | Acabados |
| PATCH | /catalog/finishes/:id | Actualización |
| GET/POST | /catalog/families | Familias (13/10/2026) |
| PATCH | /catalog/families/:id | Nombre/estado de familia (13/10/2026) |
| POST | /inventory/bundles | Registrar paquete + movimiento inicial (ADMIN, WAREHOUSE) |
| GET | /inventory/bundles/epc/:epc | Consulta exacta por EPC |
| GET | /inventory/bundles/:id | Detalle de paquete |
| GET | /inventory/bundles | Listado paginado con filtros |
| GET | /inventory/summary | Resumen por referencia/acabado con ubicaciones |
| GET | /inventory/bundles/:id/movements | Historial paginado |
| POST | /inventory/bundles/:id/exit | Salida (ADMIN, WAREHOUSE) |
| POST | /inventory/bundles/:id/transfer | Traslado del paquete completo (ADMIN, WAREHOUSE) |
| POST | /inventory/bundles/:id/adjustments | Ajuste con motivo (ADMIN) |
| POST | /inventory/bundles/batch | Guardado definitivo de la lista (ADMIN, WAREHOUSE) |
| GET/POST | /tasks | Tareas: listar por estado / crear o asignar |
| GET | /tasks/summary | Conteos de tareas |
| GET | /tasks/:id | Detalle de tarea |
| PATCH | /tasks/:id/complete | Completar (solo la persona asignada) |
| GET/POST | /locations/branches | Sucursales |
| GET | /locations/branches/:branchId/inventory-locations | Bodegas/almacenes |
| POST | /locations/inventory-locations | Crear bodega/almacén |
| GET | /locations/inventory-locations/:inventoryLocationId/aisles | Pasillos |
| POST | /locations/aisles | Crear pasillo |
| GET | /locations/aisles/:aisleId/racks | Burros |
| POST | /locations/racks | Crear burro |

Revisar controladores reales para confirmar nombres/contratos. Esta lista no
autoriza recrear archivos existentes ni sobrescribir cambios locales.

## Archivos/patrones esperados

- src/infrastructure/database/database.module.ts y prisma.service.ts.
- src/modules/catalog (DTO, controller, service, module).
- src/modules/locations (DTO, controller, service, module).
- src/modules/auth y src/modules/users.
- src/infrastructure/security/password.ts.
- src/scripts/create-admin.ts.
- scripts/Configure-Jwt.mjs, Create-Admin.ps1, Test-Auth.ps1 (en apps/api).
- Test-Locations.ps1 se entregó en la raíz; no manda token, por lo que ahora
  falla con 401 salvo que se adapte. Ese resultado no indica una regresión.

## Verificación local por Claude Code (13/10/2026)

- La carpeta no es un repositorio Git: no hay `git status` ni historial.
- pnpm 11.4.0 está declarado en `devEngines` de la raíz (no hay campo
  `packageManager`). Node v24.11.0. Prisma/client/adapter-pg 7.8.0.
- 4 migraciones: init_references, setup_catalog_and_locations,
  inventory_phase1, remove_unused_products. `prisma migrate status`:
  "Database schema is up to date" → la tabla products ya fue retirada.
- `test/app.e2e-spec.ts` (plantilla Nest) fallaba durante la tarea de familias:
  no cargaba `.env` (JWT_SECRET) y `GET /` ya requiere sesión. Corregido en la
  tarea de paquetes (ver abajo) sin hacer pública ninguna ruta.

## Tarea completada: familias y asociación de referencias (13/10/2026)

Sin migraciones ni cambios en schema.prisma; usa ProductFamily y
Reference.familyId existentes. Permisos: guards globales sin cambios
(GET autenticado; POST/PATCH solo ADMIN).

Endpoints:
- `GET /catalog/families[?active=true|false]`: sin `active` devuelve todas
  (igual que referencias/acabados); orden por code. Otro valor → 400.
- `POST /catalog/families` `{ code, name }`: code trim + mayúsculas, máx. 50,
  mismo patrón que referencias (`A-Z0-9 . _ / -`); name trim, no vacío, máx. 100.
  Duplicado → 409.
- `PATCH /catalog/families/:id` `{ name?, active? }`: code no editable; vacío → 400;
  inexistente → 404. Desactivar no toca referencias, paquetes ni historial.
- `POST /catalog/references` acepta `familyId` opcional (null/omitido = sin familia).
- `PATCH /catalog/references/:id` acepta `familyId`: omitido conserva, null
  desasocia, ID asocia/cambia. Ahora basta con enviar solo familyId.
- Asociación nueva a familia inexistente → 404; inactiva → 400. Reenviar la
  familia actual (aunque esté inactiva) no se considera asociación nueva.
- `GET /catalog/references?familyId=<id>`: filtra; familia inexistente → 404;
  valor vacío → 400. Sin filtro: misma respuesta que antes (array plano).
  Nota: al validar la query, parámetros desconocidos en GET /catalog/references
  ahora reciben 400 (forbidNonWhitelisted).

Archivos: `src/modules/catalog/catalog.controller.ts`, `catalog.service.ts`,
`dto/create-reference.dto.ts`, `dto/update-reference.dto.ts`,
`dto/family.dto.ts` (nuevo), `test/catalog-families.e2e-spec.ts` (nuevo).

Comandos y resultados (apps/api):
- `pnpm build` → OK. `pnpm lint` → OK (exit 0, sin avisos).
- `pnpm test` → 1/1 OK (spec existente).
- `pnpm exec vitest run --config ./vitest.config.e2e.ts test/catalog-families.e2e-spec.ts`
  → 7/7 OK contra la BD local: creación/consulta, 409, 400 (vacío, longitud,
  PATCH vacío, code en PATCH, query inválida), 404, familia inactiva 400,
  filtro incluye/excluye, PATCH omitido/null/ID, READ_ONLY lee y recibe 403,
  sin token 401, regresión de referencias sin filtro y acabados.

Datos de prueba: el e2e crea 2 usuarios temporales (ADMIN y READ_ONLY,
correo `e2e-*-<sufijo>@test.local`, contraseña aleatoria descartada), firma
sus tokens en proceso con el JwtService de la app (no se imprimen) y crea
familias/referencias `E2E-*-<sufijo>`. En afterAll los borra por ID exacto.
Comprobado tras la ejecución: 0 usuarios @test.local, 0 familias y 0
referencias con código `E2E-`. No se tocó el admin real ni JWT_SECRET.
La tabla product_families no tiene registros reales todavía (count = 0).

## Tarea completada: registro de paquetes y movimiento inicial (13/10/2026)

Sin migraciones ni cambios en schema.prisma; usa Bundle e InventoryMovement
de inventory_phase1 y sus CHECK SQL. Sin longitud, SKU, Product ni tablas RFID.

### Paso previo: e2e antiguo y configuración de pruebas
- `src/app.setup.ts` (nuevo): `configureApp()` aplica el ValidationPipe global;
  lo usan `main.ts` y las pruebas, así validan igual.
- `test/support/e2e.ts` (nuevo): carga `.env` (dotenv), crea la app y usuarios
  temporales `e2e-<rol>-<sufijo>@test.local` con contraseña aleatoria
  descartada; sus tokens se firman en proceso con el JwtService de la app y
  nunca se imprimen. No se usa el admin real ni se cambia JWT_SECRET.
- `test/app.e2e-spec.ts`: `GET /` sin sesión → 401; con sesión → 200.
  Ninguna ruta se hizo pública.
- `test/catalog-families.e2e-spec.ts` pasó a usar el helper (misma cobertura).
- Resultado antes de implementar inventario: build OK, lint OK, unit 1/1,
  e2e 9/9 (app 2 + familias 7).

### Endpoints
| Método | Ruta | Permiso |
| --- | --- | --- |
| POST | /inventory/bundles | ADMIN, WAREHOUSE (`@Roles`) |
| GET | /inventory/bundles/epc/:epc | Cualquier usuario autenticado |
| GET | /inventory/bundles/:id | Cualquier usuario autenticado |

Body de POST: `epc, referenceId, finishId, quantity, inventoryLocationId,
rackId, registrationType (INITIAL_STOCK|ENTRY), arrivalDatePrecision
(EXACT|MONTH|UNKNOWN), arrivalDate?, arrivalYear?, arrivalMonth?, notes?`.
Cualquier otro campo (p. ej. performedById, length) → 400.

Ejemplo:
```json
{ "epc": "e2003412ab01", "referenceId": "<id>", "finishId": "<id>",
  "quantity": 10, "inventoryLocationId": "<id>", "rackId": "<id>",
  "registrationType": "INITIAL_STOCK", "arrivalDatePrecision": "MONTH",
  "arrivalYear": 2024, "arrivalMonth": 3 }
```

Respuesta (POST 201 y ambos GET): el paquete con reference (+family),
finish, inventoryLocation (+branch), rack (+aisle) y movements (+performedBy
id/nombre/rol). La familia se obtiene de la referencia; no se guarda en Bundle.

### Reglas implementadas
- EPC: trim + mayúsculas; solo `A-Z0-9`, sin espacios internos ni guiones;
  máx. 128; sin longitud fija; se conservan ceros iniciales. El patrón
  alfanumérico es una decisión provisional: confirmar con el lector real.
- quantity: entero JSON ≥ 1 (máx. 1.000.000 como límite de sanidad); "10"
  como texto, 0, negativos o decimales → 400.
- Referencia/acabado: inexistente 404; inactivo 400.
- Ubicación: inexistente 404; ubicación o sucursal inactiva 400.
- Burro: obligatorio en este endpoint; inexistente 404; inactivo o pasillo
  inactivo 400; burro de otra ubicación 400.
- Llegada: EXACT exige solo `arrivalDate` AAAA-MM-DD válida; MONTH exige solo
  arrivalYear (1900–9999) y arrivalMonth (1–12); UNKNOWN no admite ninguno.
  Fechas/meses futuros → 400, comparando con el día actual en America/Bogota.
  Cualquier precisión vale para ambos tipos de registro (no se inventa día).
- EPC existente → 409 (verificación previa + índice único; en concurrencia la
  segunda transacción recibe P2002 y se traduce a 409).
- Transacción interactiva: validaciones, Bundle e InventoryMovement en la misma
  `$transaction`. Movimiento: tipo = registrationType, quantity = cantidad,
  quantityBefore 0, quantityAfter = cantidad, destino = ubicación y burro,
  origen null, performedById = usuario de la sesión, operationKey
  `bundle-registration:<uuid>` generado en backend.
- Fechas: Bundle guarda la llegada física (exacta/mes/desconocida);
  `movement.occurredAt` y `bundle.createdAt` son el momento del registro
  digital. Nunca se copia la llegada histórica a occurredAt.
- Consultar por EPC (normaliza trim/mayúsculas, coincidencia exacta) o por ID
  no crea ni modifica nada; inexistente → 404.

### Archivos
- Nuevos: `apps/api/src/app.setup.ts`, `src/modules/inventory/inventory.module.ts`,
  `inventory.controller.ts`, `inventory.service.ts`,
  `dto/register-bundle.dto.ts`, `test/support/e2e.ts`,
  `test/inventory-bundles.e2e-spec.ts`.
- Modificados: `src/main.ts` (usa configureApp, mismo comportamiento),
  `src/app.module.ts` (registra InventoryModule), `test/app.e2e-spec.ts`,
  `test/catalog-families.e2e-spec.ts`.

### Comandos y resultados (apps/api)
- `pnpm build` → OK. `pnpm lint` → OK (exit 0, sin avisos).
- `pnpm test` → 1/1 OK.
- `pnpm exec vitest run --config ./vitest.config.e2e.ts` → 3 archivos,
  17/17 OK (app 2, familias 7, paquetes 8) contra la BD local.
- Cobertura de paquetes: INITIAL_STOCK (WAREHOUSE, llegada MONTH, EPC con
  ceros iniciales/minúsculas/espacios) y ENTRY (ADMIN, llegada EXACT) y UNKNOWN;
  exactamente un movimiento con saldos, destino, operationKey y occurredAt de
  registro; responsable = sesión y performedById en body → 400; EPC duplicado
  (también con otra capitalización) → 409 sin segundo paquete/movimiento y sin
  cambiar cantidad; 3 solicitudes simultáneas → [201, 409, 409] y 1 paquete +
  1 movimiento; 26 casos de validación (cantidad, fechas, tipo, burro de otra
  ubicación, inactivos, inexistentes, campo `length`) sin registros; EPC
  vacío/espacios/guion → 400; sin token 401; READ_ONLY y SALES 403 en POST;
  fallo inyectado en la creación del movimiento → 500 y ni paquete ni
  movimiento, luego el mismo EPC se registra bien; consulta por EPC e ID
  (READ_ONLY/SALES), prefijo de EPC → 404, conteos globales sin cambios.
- Aviso observado: `DeprecationWarning: Calling client.query() when the client
  is already executing a query` del paquete `pg`, solo con `$transaction`
  interactivo de @prisma/adapter-pg 7.8.0. No es un fallo; no se actualizaron
  paquetes. Revisar cuando se planifique una actualización de Prisma.

### Datos de prueba y limpieza
Cada ejecución crea, con sufijo aleatorio: 4 usuarios (ADMIN, WAREHOUSE,
SALES, READ_ONLY @test.local), 1 familia, 2 referencias, 2 acabados,
1 sucursal, 2 ubicaciones, 2 pasillos, 3 burros, y paquetes con EPC
`E2E<sufijo>…`/`0000<sufijo>A1` más sus movimientos. afterAll borra
movimientos y paquetes por los EPC exactos usados y el resto por ID exacto.
Comprobado tras la ejecución: 0 registros de prueba restantes; la BD local
tiene 0 paquetes y 0 movimientos reales (no se tocó ningún dato real).

### Pendientes de esta área
- Confirmar con el lector UHF real el formato que entrega (hex, separadores).
- Confirmar si un registro sin burro (p. ej. almacén minorista) debe permitirse;
  hoy rackId es obligatorio en el endpoint aunque la columna admite null.
- Idempotencia por clave del cliente: resuelta en el bloque siguiente para
  salidas, traslados y ajustes.
- Roles autorizados a crear referencias desde bodega: sigue sin confirmar.

## Bloque completado: inventario fase 1 + frontend (13/10/2026)

Sin migraciones nuevas: el contrato de reintentos usa la columna única
`inventory_movements.operationKey` existente y los campos ya guardados en el
movimiento. Sin cambios en schema.prisma ni en migraciones aplicadas.

### Etapa 1 — estado al iniciar
- La carpeta ya es un repositorio Git (rama main, remoto origin en GitHub),
  árbol limpio salvo `tsconfig.build.tsbuildinfo` que cambia en cada build.
- build OK, lint OK, unit 1/1, e2e 17/17, `migrate status` al día. El e2e
  antiguo ya respetaba la autenticación (corregido en la tarea anterior).
- Observación de higiene (no modificada): no hay `.gitignore` en la raíz y
  el repositorio versiona `node_modules/` (~80.000 archivos), incluido
  `node_modules/.pnpm/node_modules/api` y `/web`, que son enlaces a `apps/api`
  y `apps/web` y aparecen duplicados en `git status`. `.env` NO está versionado
  y hoy queda ignorado también en la ruta enlazada. Recomendado: añadir
  `.gitignore` raíz con `node_modules/` y ejecutar
  `git rm -r --cached node_modules apps/api/node_modules apps/web/node_modules`
  en un commit aparte, decidido por el desarrollador.

### Etapa 2–3 — consultas
| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | /inventory/bundles | Autenticado |
| GET | /inventory/summary | Autenticado |
| GET | /inventory/bundles/:id/movements | Autenticado |

- `GET /inventory/bundles`: filtros familyId, referenceId, finishId, branchId,
  inventoryLocationId, aisleId, rackId, `available=true|false`; `page` (≥1) y
  `pageSize` (1–100, por defecto 25). Orden estable createdAt desc, id desc.
  Respuesta `{ items, page, pageSize, total, totalPages }`; los items no
  incluyen movimientos. ID de filtro inexistente → 404; query inválida o
  parámetro desconocido → 400.
- `GET /inventory/summary`: agrupa por referencia + acabado con `groupBy`
  sobre bundles actuales con quantity > 0 (los agotados no suman perfiles ni
  paquetes). Cada grupo: perfiles, paquetes y `locations[]` por
  ubicación/pasillo/burro. Filtros familyId, referenceId, finishId, branchId,
  inventoryLocationId. Orden por código de referencia y de acabado; desglose
  por sucursal, bodega, pasillo y burro. Paginado por grupo; `totals` describe
  todo el resultado filtrado. No existe tabla de stock aparte.
- `GET /inventory/bundles/:id/movements`: historial paginado, más reciente
  primero (occurredAt, createdAt, id desc), con origen/destino legibles.
- Datos de usuario expuestos: solo id, nombre y rol (`performedBy`). Ninguna
  respuesta incluye email, passwordHash ni hashes (probado).

### Etapa 4 — operaciones
| Método | Ruta | Permiso | Body |
| --- | --- | --- | --- |
| POST | /inventory/bundles/:id/exit | ADMIN, WAREHOUSE | operationKey, quantity, reason? |
| POST | /inventory/bundles/:id/transfer | ADMIN, WAREHOUSE | operationKey, inventoryLocationId, rackId, reason? |
| POST | /inventory/bundles/:id/adjustments | ADMIN | operationKey, type (ADJUSTMENT_IN/OUT), quantity, reason |

No hay PATCH genérico de quantity/ubicación. Respuesta:
`{ replayed, movement, bundle }`; 201 si se aplicó, 200 si fue un reintento.

- Salida: entero 1..saldo; saldo insuficiente o agotado → 409. Movimiento EXIT
  con origen = ubicación/burro actual.
- Traslado: paquete completo; cantidad sin cambio (movimiento TRANSFER con
  quantity = before = after); destino activo (ubicación, sucursal, pasillo,
  burro) y burro perteneciente a la ubicación → si no, 400/404; mismo burro de
  la misma ubicación → 400; paquete agotado → 409. Se permite cambiar de burro
  dentro de la misma bodega.
- Ajuste: solo ADMIN; motivo obligatorio (no vacío tras trim); OUT nunca deja
  saldo negativo (409). WAREHOUSE → 403.
- Concurrencia: cada operación es una transacción interactiva que primero
  ejecuta `SELECT id FROM bundles WHERE id = $1 FOR UPDATE`. PostgreSQL
  serializa las operaciones del mismo paquete; el saldo se lee después de
  obtener el bloqueo (READ COMMITTED ve el último valor confirmado). Los CHECK
  de saldos siguen como última defensa. Probado: 8 salidas simultáneas de 3
  sobre 10 perfiles → 3 aplicadas, 5 rechazadas (409), saldo final 1, saldos
  encadenados 10→7→4→1.
- Contrato de reintentos (`operationKey`): UUID generado por el cliente, uno
  por operación intencionada; se normaliza a minúsculas.
  - Misma clave + mismo paquete + mismo usuario + datos equivalentes (tipo,
    cantidad, motivo; en traslado, destino) → 200 `replayed: true` con el
    movimiento original; no cambia el stock.
  - Misma clave con otros datos, otra operación, otro paquete u otro usuario
    → 409 "La clave de operación ya se usó con otros datos".
  - La clave se consulta tras el bloqueo; duplicados simultáneos sobre otro
    paquete los detiene el índice único (P2002) y se resuelven igual.
  - Si la operación falla (4xx/5xx) no se consume la clave: no queda
    movimiento. El frontend conserva la clave ante errores de red/5xx para que
    el reintento sea seguro, y la descarta si cambian los datos.
  - Las claves de registro de paquetes usan el prefijo `bundle-registration:`
    y no pueden colisionar con UUIDs de cliente.

### Etapa 5 — frontend (apps/web)
Sin dependencias nuevas (React 19 + Vite 8 de la plantilla). Navegación por
estado, sin router.
- Login con `/auth/login`; usuario y rol en cabecera; cierre de sesión local.
- Token solo en memoria (contexto React): recargar la página pide login de
  nuevo. Se cierra la sesión al vencer `expires_in` o ante cualquier 401
  (usuario desactivado, token inválido) con aviso en español.
- `VITE_API_URL` (por defecto http://localhost:3000); `apps/web/.env.example`
  sin secretos. Vite fijo en puerto 5173 (`strictPort`).
- CORS en el API (`configureApp`): solo orígenes de `CORS_ORIGIN` (por defecto
  http://localhost:5173), métodos GET/POST/PATCH, cabeceras Authorization y
  Content-Type, sin cookies. Probado: origen permitido recibe la cabecera,
  otro origen no.
- Vistas: Registrar paquete (ADMIN/WAREHOUSE), Consultar EPC, Paquetes
  (filtros + paginación), Resumen (familia, sucursal, bodega + desglose),
  Detalle (datos, historial paginado y operaciones según rol).
- Registro: tipo inventario existente/entrada nueva; familia filtra
  referencias; referencia y acabado por separado; perfiles enteros; llegada
  exacta/mes-año/desconocida (botón "Hoy", sin fecha inventada); selectores
  dependientes sucursal → bodega → pasillo → burro que limpian los niveles
  inferiores; EPC como texto en mayúsculas conservando ceros; tras guardar se
  limpian EPC/cantidad/notas y se conservan producto y ubicación.
- Operaciones con paso de confirmación visible (saldo antes → después,
  destino legible); botones deshabilitados mientras se procesa; acciones
  ocultas si el rol no las permite (el API sigue autorizando).
- Nota: los mensajes de validación por defecto de class-validator (p. ej.
  "must not be greater than") pueden llegar en inglés; el frontend valida
  antes los casos comunes en español.

### Archivos de este bloque
API (`apps/api`):
- Nuevos: `src/modules/inventory/inventory.shared.ts`,
  `inventory-queries.service.ts`, `inventory-operations.service.ts`,
  `dto/inventory-query.dto.ts`, `dto/bundle-operation.dto.ts`,
  `test/inventory-queries.e2e-spec.ts`, `test/inventory-operations.e2e-spec.ts`,
  `test/support/inventory-fixtures.ts`, `.env.example`.
- Modificados: `src/app.setup.ts` (CORS), `inventory.controller.ts`,
  `inventory.module.ts`, `inventory.service.ts` (usa inventory.shared),
  `test/inventory-bundles.e2e-spec.ts` (conteos acotados a su corrida para
  poder ejecutarse en paralelo con otros archivos).
Web (`apps/web`):
- Nuevos: `.env.example`, `src/vite-env.d.ts`, `src/api/{client,types}.ts`,
  `src/session/{session-context.ts,SessionProvider.tsx}`,
  `src/lib/{useLoad,format,forms}.ts`,
  `src/components/{ui,CatalogSelectors,LocationSelectors,ArrivalFields,OperationsPanel}.tsx`,
  `src/views/{navigation.ts,LoginView,RegisterBundleView,LookupView,BundlesView,SummaryView,BundleDetailView}.tsx`.
- Reemplazados: `src/App.tsx`, `src/App.css`, `src/index.css`, `src/main.tsx`,
  `index.html` (lang es, título), `vite.config.ts` (puerto fijo).
Raíz: `.claude/launch.json` (arranque de api y web para el panel de vista previa).

### Comandos y resultados
- apps/api: `pnpm build` OK; `pnpm lint` OK (0 avisos); `pnpm test` 1/1;
  `pnpm exec vitest run --config ./vitest.config.e2e.ts` → 5 archivos, 31/31
  (app 2, familias 7, paquetes 8, consultas 6, operaciones 8). Las pruebas de
  concurrencia y reintentos se repitieron 3 veces más: 3/3 OK.
- apps/web: `pnpm build` OK (tsc + vite); `pnpm lint` OK (0 avisos).
- `prisma migrate status`: "Database schema is up to date".
- Aviso conocido: `DeprecationWarning` de `pg` con `$transaction` interactivo
  (adapter-pg 7.8.0); no es un fallo.

### Verificación real en navegador (panel integrado, API + Vite locales)
Con usuarios y datos temporales `E2E-UI-*` creados por un script provisional:
- WAREHOUSE: login → registro INITIAL_STOCK (mes/año, EPC con ceros iniciales
  escrito en minúsculas → guardado en mayúsculas) → mismo EPC otra vez →
  "Ya existe un paquete con ese EPC" → consulta por EPC → detalle → salida de 4
  con confirmación (10 → 6) → historial actualizado → traslado (mismo burro
  bloqueado con aviso; burro 8 confirmado, total sin cambio) → listado y
  resumen con desglose.
- READ_ONLY: sin pestaña de registro; detalle sin formularios; EPC inexistente
  sin enlace de registro. Al desactivar el usuario en BD, la siguiente
  solicitud devolvió al login con "Tu sesión venció o ya no está habilitada".
- ADMIN: pestaña Ajuste visible; sin motivo el botón queda deshabilitado;
  ajuste +2 confirmado (6 → 8).
- Diseño revisado en 768×1024 (tablet). Consola: solo los 409/404/401
  provocados a propósito.
- No probado en navegador: vencimiento real de una hora del token (cubierto
  por temporizador en código), modo oscuro, lector Bluetooth físico.

### Arranque local
1. PostgreSQL local en marcha y `apps/api/.env` configurado (ver
   `apps/api/.env.example`; no copiar valores reales a documentos).
2. API: `pnpm --dir apps/api start:dev` (puerto 3000).
3. Web: copiar `apps/web/.env.example` a `apps/web/.env.local` si el API no
   está en http://localhost:3000; luego `pnpm --dir apps/web dev`
   (http://localhost:5173). Si se cambia el puerto/origen del frontend,
   ajustar `CORS_ORIGIN` en `apps/api/.env`.
4. Desde la raíz también existen `pnpm dev:api` y `pnpm dev:web`.

### Prueba manual breve
1. Ingresar con un usuario ADMIN o WAREHOUSE existente.
2. Registrar paquete: Inventario existente, referencia, acabado, 10 perfiles,
   llegada "Solo mes y año", sucursal/bodega/pasillo/burro, EPC de prueba.
3. Repetir el mismo EPC → debe mostrar "Ya existe un paquete con ese EPC".
4. Consultar EPC → detalle con 10 perfiles y un movimiento inicial.
5. Salida de 4 → confirmar → saldo 6 y nueva fila "Salida" en el historial.
6. Resumen → la referencia/acabado muestra 6 perfiles y su burro.
7. Con un usuario READ_ONLY: no aparece Registrar ni formularios de operación.
8. Limpiar los registros de prueba creados (paquete y movimientos) por ID.

### Datos de prueba y limpieza
- e2e: cada archivo crea usuarios `@test.local` y catálogo/ubicaciones
  `E2E-*-<sufijo>` y borra por IDs exactos (paquetes por sus referencias de
  prueba).
- Navegador: 3 usuarios `ui-*@test.local`, familia/referencia/acabado/
  sucursal/bodega/pasillo/2 burros `E2E-UI-*-E3C5A8`, 1 paquete y 4
  movimientos; credenciales en un archivo local ignorado por Git. Limpieza por
  IDs exactos: 4 movimientos, 1 paquete, 2 burros, 1 pasillo, 1 bodega,
  1 sucursal, 1 referencia, 1 acabado, 1 familia, 3 usuarios; archivo de
  credenciales y script provisional eliminados.
- Comprobado al final: 0 usuarios @test.local, 0 registros `E2E-*`,
  0 paquetes y 0 movimientos en la BD local.
- Datos previos del desarrollador vistos en la BD local y NO tocados:
  referencia TEST-173 (inactiva), acabado TEST-COLOR (inactivo), sucursal
  "Sucursal de prueba" (TEST-C7923B31). Los IDs de los acabados reales son
  UUID (no CUID), cargados por SQL anteriormente.

## Rediseño responsive del frontend (14/10/2026)

Basado en el login rediseñado por el desarrollador (`views/LoginView.css`):
azul marino en degradado, tinta #17364a, acentos menta, foco #147a80,
títulos serif Georgia, texto Trebuchet, cejas en mayúsculas y numeración
monoespaciada. Solo frontend; sin cambios en el API.

- `index.css`: tokens compartidos con el login (tema claro, como el login).
- `App.css`: reescrito. Navegación: barra lateral azul marino en ≥1024 px,
  cabecera con pestañas en 761–1023 px y barra inferior fija en ≤760 px
  (respeta `safe-area-inset-bottom`). Tablas con `data-label` que se
  convierten en tarjetas en ≤900 px.
- `App.tsx`: nuevo armazón (marca WeTracking + Solaluminios, avatar, rol,
  cierre de sesión).
- Registrar: 5 secciones numeradas y panel lateral fijo "Nuevo paquete" con
  resumen en vivo, barra de progreso y botón de guardar (en móvil, debajo).
  Avisos de éxito/error dentro del panel, junto al botón.
- Consultar EPC: buscador grande con icono, botón con flecha estilo login y
  guía en 3 pasos.
- Paquetes: filtros plegables con contador y "Limpiar filtros" (cerrados por
  defecto en móvil); acepta filtros iniciales desde el resumen.
- Resumen: 3 indicadores (perfiles, paquetes con existencias, combinaciones),
  filtros plegables, desglose por ubicación y enlace "Ver paquetes" que abre
  Paquetes filtrado por referencia + acabado.
- Detalle de paquete: mismo encabezado y historial en tarjetas en móvil.
- Componentes nuevos/ampliados: `components/icons.tsx`, `ui.tsx`
  (PageHeader, Section, Kpi, FilterPanel), `CatalogSelectors` con
  `onDescribe`.

Verificación: `pnpm build` y `pnpm lint` de apps/web OK (0 avisos). En el
navegador, con datos temporales `E2E-UI-*` (luego borrados por ID: 6
movimientos, 5 paquetes, 1 usuario, catálogo y ubicaciones; 0 residuos):
registro, EPC duplicado, resumen (42 perfiles / 4 paquetes, agotado
excluido), desglose y "Ver paquetes" en escritorio; tablet 768×1024; móvil
375×812 y 320×640 sin desbordamiento horizontal en las cuatro vistas. API sin
cambios: no se repitieron sus pruebas.

## Ajustes de interfaz y catálogo de prueba (14/10/2026)

- En la interfaz la palabra "EPC" se reemplazó por "chip" (menú "Consultar
  chip", "Código del chip", columna "Chip", etc.). Solo cambia el texto
  visible: API, campos (`epc`), tipos y rutas siguen usando EPC. Los
  mensajes de error del API se adaptan al mostrarse (`api/client.ts`,
  `userWording`).
- Consultar chip: letra más grande en los tres pasos (17/15 px).
- Catálogo de prueba creado en la BD local (se conserva, no es real):
  - Familia `PRUEBA` — "Familia de prueba", id `cmv8lh2gw0000iwuq6hb9skip`.
  - Referencia `PRUEBA-001` — "Referencia de prueba", asociada a esa
    familia, id `cmv8lh2hd0001iwuq8mb8tmr0`.
  Para retirarlos: desactivarlos con PATCH (ADMIN) o borrarlos por esos IDs
  exactos, siempre que no tengan paquetes asociados.

## Cola de registro + auditoría de seguridad (15/10/2026)

### Cola de registro ("Guardar y continuar" → "Guardar definitivo")
- API: `POST /inventory/bundles/batch` (ADMIN, WAREHOUSE), body
  `{ bundles: RegisterBundleDto[] }`, 1–50 ítems. Todos los paquetes y sus
  movimientos iniciales se crean en UNA transacción: o se guardan todos o
  ninguno. Rechaza EPC repetidos en la lista (400 con `itemIndex`) y EPC ya
  registrados (409 con `epcs`, antes de escribir). Errores por ítem:
  "Paquete N (EPC …): …" + `itemIndex`. `POST /inventory/bundles` se conserva.
- Web: "Guardar y continuar" valida y agrega a la lista (verifica que el chip
  no esté en la lista ni registrado). La lista vive en `sessionStorage` por
  usuario (sobrevive a cambiar de vista, recargar o sesión vencida en la misma
  pestaña). "Guardar definitivo" pide confirmación (paquetes y perfiles) y
  envía el lote; si falla, resalta el ítem y ofrece quitar los ya registrados.
- Archivos: `inventory.service.ts` (createBundle compartido, registerBundles),
  `dto/register-bundle.dto.ts` (RegisterBundleBatchDto, MAX_BATCH_SIZE),
  `inventory.controller.ts`; web `lib/registrationQueue.ts`,
  `components/RegistrationQueuePanel.tsx`, `views/RegisterBundleView.tsx`,
  `api/client.ts` (ApiError.data).

### Auditoría (agente de solo lectura) y correcciones aplicadas
Sin hallazgos críticos. Aplicado:
- A1 `.gitignore` raíz (node_modules, .env*, dist, tsbuildinfo) y `.env*` en
  `apps/web/.gitignore`: un `.env` ya no puede entrar por las rutas enlazadas
  `node_modules/.pnpm/node_modules/{api,web}`. Ruta corregida de Prisma
  generado en `apps/api/.gitignore`. (No se des-versionó nada.)
- A2 Bloqueo por cuenta en login (`auth/login-attempts.ts`): 5 fallos en
  15 min → 429 durante 15 min; cuenta también emails inexistentes (no
  enumera). `TRUST_PROXY` (número de saltos) para la IP real tras proxy.
- M1 Cabeceras: sin `X-Powered-By`; `nosniff`, `X-Frame-Options DENY`,
  `Referrer-Policy no-referrer`, CSP `default-src 'none'`, `Cache-Control:
  no-store` (sin dependencia nueva).
- M2 `SET LOCAL lock_timeout = '5s'` en operaciones → 409 "paquete ocupado"
  en vez de esperar; pool `DATABASE_POOL_MAX` (por defecto 10, antes 5).
- M3 Detalle de paquete: solo los 20 movimientos más recientes (desc).
- M4 Web: UUID con respaldo `crypto.getRandomValues` (tablets por HTTP en LAN).
- B1 No se puede desactivar al último ADMIN activo (bloqueo FOR UPDATE).
- B3 Ajuste IN con tope de 1.000.000 perfiles → 400 (antes 500).
- B11 Doble clic: guardas con `useRef` en operaciones y registro.
Pendiente (no urgente o requiere decisión): ver la revisión del 15/10/2026
más abajo, que corrige la nota sobre tokens y resuelve el des-versionado.

### Pruebas
- API: build y lint OK; `pnpm test` 8/8 (nuevos: login-attempts, users
  último admin); e2e 43/43 en 7 archivos (nuevos: inventory-batch 7,
  security 5).
- Web: build y lint OK. Navegador (API en 3101, web en 5173): 3 chips a la
  lista, chip repetido rechazado, BD sin cambios hasta confirmar, lista
  conservada al cambiar de vista, guardado definitivo → 3 paquetes con 1
  movimiento cada uno; lote con un chip ya registrado → nada guardado, ítem
  resaltado, "Quitar de la lista los ya registrados".
- Datos temporales borrados por ID (3 paquetes, 3 movimientos, usuario,
  acabado, ubicaciones). En la BD hay 6 paquetes reales de prueba del usuario
  "Wetracking" (14/10, chips E2801160…, referencia PRUEBA-001): no se tocaron.

## Revisión focalizada (15/10/2026, tarde)

### Comprobado (con evidencia ejecutada)

1. Sesiones y desactivación — CORRECCIÓN del informe anterior.
   - `JwtAuthGuard` (`jwt-auth.guard.ts:40-47`) consulta `user.active` en
     CADA solicitud. Desactivar una cuenta rechaza de inmediato sus tokens ya
     emitidos (401 "La sesión ya no está habilitada"). `Test-Auth.ps1:81-83`
     ya lo verificaba; ahora también `test/security.e2e-spec.ts`
     ("deactivating an account…"), que usa solo usuarios de prueba.
   - La nota anterior "desactivar no invalida tokens" era incorrecta. No se
     preparó migración.
   - Cerrar sesión ≠ desactivar: cerrar sesión solo borra el token de la
     memoria del navegador; una copia del token seguiría siendo válida hasta
     su vencimiento (máx. 1 h). Desactivar sí corta el acceso al instante.
   - Límite real (comprobado en la misma prueba): reactivar la cuenta dentro
     de esa hora vuelve a validar el token anterior.
2. Guardado por lotes idempotente (sin migración): `POST
   /inventory/bundles/batch` exige `operationKey` (UUID del cliente). Cada
   movimiento inicial usa la columna única existente con la clave
   `bundle-batch:<uuid>:<n>`.
   - Misma clave + lista equivalente (mismos chips, orden, cantidades,
     ubicación, tipo, llegada, notas y usuario) → 200 `replayed: true` con
     los paquetes ya guardados; no crea nada. Funciona aunque después haya
     habido salidas (se compara con el movimiento inicial).
   - Misma clave con otro contenido, otro orden, más/menos paquetes u otro
     usuario → 409 "La clave de guardado ya se usó con otra lista".
   - Reintentos simultáneos con la misma clave → uno 201, el resto 200, sin
     duplicados (repetido 3 veces).
   - Navegador: con `fetch` interceptado, la 1.ª petición llegó al servidor
     (201, 2 paquetes) pero el navegador recibió error de red; la UI mostró la
     lista como NO guardada y "no sabemos si se guardó". El reintento usó la
     misma clave → 200 "La lista ya estaba guardada; el reintento no duplicó
     nada"; la BD quedó con 2 paquetes y 1 movimiento cada uno.
3. Lista pendiente (web):
   - Aislamiento: clave por usuario en sessionStorage; el usuario B no vio la
     lista de A en la misma pestaña (comprobado).
   - Recuperación: tras volver a ingresar y tras recargar la página se
     recuperó la lista con el aviso "Sigue sin guardar" (comprobado).
   - Fallo de sessionStorage (simulado: setItem/removeItem lanzan): aviso
     "Este navegador no permite conservar la lista…", la lista sigue en
     memoria y el diálogo de salida ya no ofrece "conservar" (comprobado).
     Lista ilegible al cargar → aviso y se ignora.
   - Cerrar sesión con pendientes: diálogo con "Volver y guardar", "Salir y
     conservar" (solo si el almacenamiento funciona) y "Descartar N y salir";
     sin pendientes no hay diálogo (comprobado). Cerrar/recargar la pestaña
     con pendientes registra aviso `beforeunload` (no observable desde la
     automatización: la recarga se forzó).
   - Visible que no está guardada: banner fijo "N paquetes sin guardar",
     etiqueta "Sin guardar" en la lista y contador en el menú Registrar.
   - Conflictos: ya no hay borrado masivo; cada chip en conflicto se marca
     con "Ya está registrado en el inventario · Ver el paquete existente"
     (abre el detalle y la lista se conserva) y el usuario decide quitarlo.
     Al agregar un chip ya registrado se rechaza con el mismo enlace.
4. Último administrador con concurrencia: base aislada
   `solaluminios_dev_isolated_test` (mismo servidor PostgreSQL, creada por
   `pnpm test:isolated`, migraciones aplicadas con `prisma migrate deploy`).
   15 rondas de dos ADMIN desactivándose mutuamente a la vez → siempre 1
   éxito, 1 rechazo y 1 ADMIN activo; y 4 ADMIN + actor cruzados → nunca 0.
   La prueba se niega a correr si la BD no termina en `_isolated_test`. No se
   desactivó ningún administrador real (BD de desarrollo: 1 ADMIN activo).
   Mecanismo: `SELECT … FOR UPDATE` sobre ADMIN activos; tras esperar el
   bloqueo, PostgreSQL re-evalúa la condición y excluye al ya desactivado.
5. Git (sin commit ni push):
   - Retirados del índice con `git rm --cached` (archivos locales intactos):
     `node_modules/` (80.417 archivos), `apps/api/src/generated/prisma/`
     (36), `apps/api/tsconfig.build.tsbuildinfo` y
     `Solaluminios-auth-step2.zip` (copia antigua del módulo de auth; se
     revisó y no contiene secretos). Quedan 127 archivos versionados.
   - `.gitignore` raíz cubre esos patrones (+ `*.zip`, `.env*`); verificado
     con `git check-ignore`.
   - Historial: ningún `.env` real se versionó nunca. Búsqueda de URLs con
     contraseña, `JWT_SECRET` con valor y contraseñas literales en todos los
     commits (sin node_modules): solo aparece la línea de ejemplo de
     `apps/api/.env.example`, que es el marcador `USUARIO:CONTRASENA`
     (comprobado por comparación exacta). No se encontraron credenciales.
   - Tras clonar de nuevo el repo hay que ejecutar
     `pnpm --dir apps/api exec prisma generate` (el cliente ya no se versiona).
   - Nota: el API que corría en el puerto 3000 (proceso del desarrollador)
     no tenía el cambio de `operationKey` y respondió 400; las pruebas de
     navegador se hicieron con API en 3101 y web en 5174 (`api-alt`,
     `web-alt`). Reiniciar ese proceso para usar el código actual.

### Pruebas ejecutadas
- API: build y lint OK; `pnpm test` 8/8; e2e 47/47 en 7 archivos
  (inventory-batch 10, security 6); `pnpm test:isolated` 2/2.
- Web: build y lint OK; navegador según los puntos 2 y 3.
- Datos temporales borrados por ID (2 usuarios, 3 paquetes, 3 movimientos,
  acabado y ubicaciones `E2E-UI-*`). En la BD de desarrollo siguen los 6
  paquetes del usuario Wetracking (hoy con 7 movimientos: una salida suya a
  las 11:18), no tocados.

### Recomendaciones (no implementadas)
- HTTPS en producción. Lo probado aquí es HTTP local (localhost), que el
  navegador trata como contexto seguro; no equivale a un despliegue con
  HTTPS. Las tablets en la LAN por `http://IP` no son contexto seguro (por
  eso el respaldo de UUID) y el token viajaría sin cifrar.
- Revocación por token (p. ej. versión de sesión en el JWT) solo si se
  necesita cortar un token concreto sin desactivar la cuenta, o evitar que
  una reactivación revalide tokens previos. Requeriría migración; no se hizo.
- Contador de intentos de login y throttler compartidos si hay varias
  instancias; paginar el resumen en SQL; limitar concurrencia de scrypt;
  health público sin BD; `HOST` configurable; fallar el build web sin
  `VITE_API_URL`.
- Hacer commit del des-versionado en un commit propio y revisar que nadie
  dependa del cliente Prisma versionado.

## Módulo de tareas (16/10/2026)

### Decisiones
- "Jefe" = rol ADMIN (único con autoridad sobre otros usuarios; no se creó
  un rol nuevo). Coincide con project-context: "el usuario programa las
  propias; el administrador asigna".
- Cualquier rol (ADMIN, WAREHOUSE, SALES, READ_ONLY) crea tareas para sí.
  Solo ADMIN asigna a otra persona activa. El creador sale de la sesión.
- Solo la persona asignada marca la tarea como completada (ni siquiera el
  ADMIN que la asignó). Completar dos veces no cambia nada.
- "Si vence sin completarse se elimina pero queda en incompletas": la tarea
  NO se borra; sale de pendientes y aparece en Incompletas. El estado se
  calcula con el reloj del servidor en cada consulta (sin trabajos
  programados): completed si completedAt; incomplete si dueAt ≤ ahora sin
  completar; pending en otro caso. Una tarea vencida ya no se puede
  completar (409) y la BD lo garantiza con CHECK.
- Vencimiento con fecha y hora; el API exige zona horaria explícita y el
  frontend envía hora de Bogotá (-05:00, sin horario de verano). Mínimo 1 min
  en el futuro, máximo 366 días.

### Base de datos — migración nueva `20261016174032_tasks`
- Solo crea la tabla `tasks` (id, title, description, dueAt, assigneeId,
  createdById, completedAt, createdAt, updatedAt), índices y FK a `users`
  (RESTRICT). No modifica tablas ni datos existentes.
- CHECK añadidos a mano: `tasks_title_not_blank`,
  `tasks_due_after_creation`, `tasks_completed_before_due`.
- Generada con `prisma migrate dev --create-only`, SQL revisado, aplicada con
  `prisma migrate deploy` a la BD de desarrollo y a la base aislada.

### API (`src/modules/tasks`)
| Método | Ruta | Permiso / reglas |
| --- | --- | --- |
| POST | /tasks | Todos. `{ title, description?, dueAt, assigneeId? }`; assigneeId de otra persona solo ADMIN (403) |
| GET | /tasks?status=pending\|completed\|incomplete&assigneeId&page&pageSize | Empleado: solo las suyas (assigneeId ajeno → 403). ADMIN: todo el equipo o una persona |
| GET | /tasks/summary?assigneeId | pending, dueSoon (24 h), completed, incomplete |
| GET | /tasks/:id | Asignado, creador o ADMIN; si no, 404 |
| PATCH | /tasks/:id/complete | Solo el asignado; vencida → 409; actualización condicional atómica |

Orden: pendientes por vencimiento ascendente; completadas por fecha de
completado; incompletas por vencimiento descendente. Personas expuestas
solo con id, nombre y rol.

### Web
- Menú "Tareas" para todos los roles, con contador de pendientes (se
  actualiza cada minuto).
- Indicadores: Pendientes, Vencen en 24 h, Completadas, Incompletas.
- Pestañas Pendientes (agrupadas por día: Hoy, Mañana, días de la semana y
  "Más adelante"), Completadas e Incompletas.
- ADMIN: filtro "Persona" y formulario "Crear y asignar" con "Asignar a".
  Empleado: formulario "Programar una tarea" sin asignación.
- Marcar completada con confirmación (solo en tareas propias pendientes). La
  lista se refresca cada minuto; una tarea que vence en pantalla se marca
  "Vencida", pierde el botón y pasa a Incompletas.
- Archivos: `views/TasksView.tsx`, `components/TaskCard.tsx`,
  `components/TaskForm.tsx`, `lib/tasks.ts`, `lib/useNow.ts`, iconos,
  estilos en `App.css`, menú en `App.tsx`. KPIs en 2 columnas hasta 340 px.

### Pruebas
- e2e `test/tasks.e2e-spec.ts` 9/9: creación propia por los 3 roles no
  ADMIN, asignación solo ADMIN (403/400 inactivo/404), validaciones (título,
  pasado, <1 min, sin zona horaria → 400, >366 días, campos extra), visibilidad
  (empleado solo las suyas, 404 ajena, ADMIN todas/filtro), completar solo el
  asignado + idempotente + concurrente, vencida → incompletas y 409, una tarea
  que vence en 1,5 s pasa sola a incompletas, conteos = listas, CHECK de BD,
  401. La prueba detectó y se corrigió: se aceptaba dueAt sin zona horaria.
- Suite completa: unit 8/8, e2e 56/56 (8 archivos), aislada 2/2; web build y
  lint OK.
- Navegador (API 3101, web 5174, usuarios temporales): la jefa asignó una
  tarea (sin botón completar para ella); el empleado la vio, sin selector de
  asignación, creó una propia y completó la asignada con confirmación; la
  tarea vencida aparece en Incompletas; una tarea que vencía a los 20 s salió
  sola de pendientes y quedó en Incompletas sin recargar; móvil 375 px sin
  desbordamiento. Se corrigió el desbordamiento de las pestañas.
- Datos temporales borrados (4 tareas, 2 usuarios). BD: 0 tareas.
- El API del desarrollador en el puerto 3000 debe reiniciarse para cargar el
  módulo de tareas (la migración ya está aplicada).

## Administración: catálogo y usuarios (20/10/2026)

Sin migraciones. Pantalla "Administración" (menú visible solo para ADMIN;
el API exige ADMIN en todos estos endpoints).

- Familias: buscar, crear (código en mayúsculas, no editable), renombrar,
  activar/desactivar con confirmación (desactivar conserva sus referencias).
  Usa `GET/POST /catalog/families` y `PATCH /catalog/families/:id`.
- Referencias: buscar, filtrar por familia ("Sin familia") y estado; crear
  con descripción y familia opcional; editar descripción y familia (quitarla
  o cambiarla); activar/desactivar con confirmación. Lista filtrada en el
  navegador, máximo 100 filas visibles. Usa los endpoints existentes de
  `/catalog/references`. Los acabados no se administran aquí (se ajustaron
  por SQL y no se deben renombrar).
- Usuarios: buscar; crear con nombre, correo, contraseña inicial (mín. 12,
  botón "Generar" con CSPRNG y muestreo por rechazo, se muestra una sola vez
  tras crear) y rol con la descripción de sus permisos; cambiar rol con
  confirmación; activar/desactivar. La fila propia no tiene controles.
- API nuevo: `PATCH /users/:id/role` (ADMIN). Rechaza cambiar el propio rol
  (400) y quitar el rol al último ADMIN activo (400, con el mismo
  `SELECT … FOR UPDATE` que la desactivación). El guard relee el rol en cada
  solicitud: el cambio aplica en la siguiente acción, sin nuevo login.
- Pruebas: unit `users.service.spec.ts` 11/11 en total (3 nuevas de setRole);
  e2e `test/users-admin.e2e-spec.ts` 3/3 (crear con rol y login, 409/400,
  cambio de rol aplicado a la sesión existente, propio rol 400, no ADMIN 403,
  401). Suite completa: e2e 79/79 en 10 archivos, aislada 2/2, web build y
  lint OK. Navegador (API 3101, web 5174, ADMIN temporal): crear, renombrar,
  duplicado 409 y desactivar/activar familia; crear, editar (quitar familia) y
  desactivar referencia; crear usuario Ventas con contraseña generada, cambiar
  a Bodega (verificado en BD: WAREHOUSE, hash scrypt); fila propia sin
  controles; móvil 375 px sin desbordamiento (6 secciones de 61 px).
- Datos temporales borrados por valor exacto (1 familia, 1 referencia, 2
  usuarios). La cuenta inactiva `auth-test-…@example.invalid` es de
  `Test-Auth.ps1` y no se tocó.
- Pendiente: cambio y recuperación de contraseña; editar nombre/correo de
  usuarios; la matriz de `roles-permissions-idor-audit.md` debería añadir
  "cambiar rol (ADMIN)".

## Revisión de concurrencia e idempotencia (20/10/2026)

Informe completo, tabla por escenario y carga:
[concurrency-audit.md](concurrency-audit.md). Sin migraciones nuevas, sin
commit, push ni despliegue.

- **Base de pruebas dedicada**: los e2e ya no usan la base de desarrollo.
  `TEST_DATABASE_URL` (entorno o `apps/api/.env.test`, ignorado por Git;
  `pnpm test:db:setup` la crea como `<dev>_e2e_test`). Guardas: host local
  (o `TEST_DATABASE_ALLOWED_HOSTS`), nombre `*_test` sin "prod", distinta de
  `DATABASE_URL`, `current_database()` comprobado en el *global setup* y en
  cada app; `migrate deploy` una sola vez. La base de desarrollo quedó
  idéntica antes y después.
- **Corregido** (reproducido primero con prueba que fallaba):
  1. Fila bloqueada > 5 s → era 409 (el frontend descartaba la clave y un
     reintento podía duplicar); ahora 503 + `Retry-After` + `retryable`.
  2. Errores transitorios de BD (pool agotado, timeouts, deadlock) → eran
     500; filtro global `RetryableErrorFilter` → 503 reintentable.
  3. Ediciones de catálogo sobrescribían cambios ajenos → `expectedUpdatedAt`
     opcional en `PATCH /catalog/references/:id` y `/catalog/families/:id`,
     actualización condicional → 409 "modificada por otra persona".
  4. Frontend: la `operationKey` se conserva tras resultado incierto aunque
     se edite el formulario; `ExitForm` ya no se re-monta al cambiar el
     saldo; recarga del paquete/historial tras 409 o resultado incierto;
     Administración sale del modo edición y recarga tras un conflicto.
- **Pruebas nuevas**: `concurrency.e2e-spec.ts` (escenarios A–K,
  idempotencia, operación en curso, permisos), `concurrency-repeat` (20
  rondas × 3 casos críticos), `transient-errors`, carga
  `test/load/inventory.load-spec.ts` (`pnpm test:load`, 5/10/25 usuarios).
  `security.e2e-spec.ts` actualizada al contrato 503.
- **Resultados**: unit 11/11; e2e 99/99 en 13 archivos sobre
  `solaluminios_dev_e2e_test`; aislada 2/2; carga sin errores inesperados ni
  saldos negativos/descuadrados (25 usuarios: 2151 solicitudes, p95 47 ms,
  equipo local, no VPS); API lint y build OK; web build y lint OK.
  Navegador (API 3101 con `pnpm start:test-db`, web 5174): saldo
  desactualizado, respuesta perdida, 503 y conflicto de administración.
- **Pantallas**: sin SSE/WebSocket ni sondeo en inventario (carga al abrir,
  filtrar, paginar y tras operar o recibir conflicto); tareas cada 60 s.
- **Pendiente**: clave de reintento en registro individual y creación de
  tareas; limitador en memoria por instancia; `expectedUpdatedAt` opcional;
  sin aislamiento por sucursal.

## Frontend con la marca WeTracking (21/10/2026)

Fuentes: «MANUAL WETracking 11DIC2020» (manual de marca) y «wetracking
diseñoApp v03 4oct2021» (pantallas de la app). Solo `apps/web`; sin cambios
de API, permisos ni flujos.

- Colores exactos del manual como tokens en `src/index.css`: aqua `#00FFD7`,
  azul `#1184E6`, cian `#00A5D7`, azul marino `#0B194F`; degradado azul
  del diseño de la app (`#1650C5 → #012468`). Para texto pequeño y enlaces
  se usa `#0D6FC4` (tono más oscuro del azul de marca, contraste AA); el
  aqua solo va sobre fondos oscuros o como acento decorativo.
- Tipografía: Nunito Sans (complementaria, OFL) servida desde la app con
  `@fontsource-variable/nunito-sans`. Uni Neue (títulos) es una fuente
  comercial de Fontfabric: se usa si está instalada en el equipo
  (`local()`); si la empresa tiene la licencia web, basta añadir los
  `.woff2` en el `@font-face` de `index.css`. Mientras tanto los títulos
  usan Nunito Sans.
- Logo vectorial trazado del manual (p. 6): `components/brand/BrandLogo.tsx`
  con variantes original (con tag-line), mínima y solo isotipo «We», en
  positivo/negativo. Favicon según la «versión favicon» (p. 9).
- Login como el diseño de la app: fondo azul degradado, logo en negativo,
  tarjeta blanca «¡Bienvenido!», campos grises con icono y etiqueta
  flotante, botón píldora azul marino. Sin enlace de recuperar contraseña
  (no existe esa función): se indica consultar al administrador.
- Nueva vista **Inicio** (pantalla de entrada tras el login): «¡Hola!
  nombre», banner de la empresa y tarjetas de acceso con iconos lineales
  aqua → cian que se vuelven azules al pasar/pulsar; respeta los roles
  (Registrar solo operadores, Administración solo ADMIN). El logo de la
  barra lateral/superior lleva a Inicio.
- Resto de pantallas: botones píldora, pasos numerados en píldora azul
  marino, cejas con la píldora diagonal de marca, KPI y paneles en azul,
  cargador «píldora + punto» del diseño, pestañas en píldora. Se eliminaron
  la tipografía serif y el monoespaciado salvo en códigos de chip,
  contraseñas generadas y códigos de catálogo.
- Archivos: `index.html`, `public/favicon.svg`, `src/main.tsx`,
  `src/index.css`, `src/App.css`, `src/App.tsx`, `src/views/LoginView.tsx`,
  `src/views/LoginView.css`, `src/views/HomeView.tsx` (nuevo),
  `src/views/navigation.ts`, `src/components/ui.tsx`,
  `src/components/icons.tsx`, `src/components/brand/` (nuevo),
  `package.json`/`pnpm-lock.yaml` (fuente). `.claude/launch.json`: entrada
  `api-test` (API sobre la base de pruebas, puerto 3101).
- Verificación: `pnpm build` y `pnpm lint` OK. Navegador (web 5174, API de
  pruebas 3101 sobre `solaluminios_dev_e2e_test`): login, Inicio, registro,
  consulta y detalle de chip, paquetes, resumen, tareas y administración en
  375 px, ~730 px, 900 px y escritorio; sin desbordamiento horizontal ni
  errores de consola. Datos temporales (1 usuario ADMIN, 1 sede/bodega/
  pasillo/burro, familia, referencia, acabado, 3 paquetes, 4 movimientos,
  1 tarea) borrados por ID exacto; la base de pruebas quedó vacía.

### Registro en celular: chip y cantidad juntos (22/10/2026)

- «Perfiles en el paquete» pasó de «02 Producto» a la sección 05, ahora
  «Etiqueta RFID y perfiles», justo debajo del código del chip: es lo que
  cambia entre paquetes consecutivos de la misma referencia, acabado y
  llegada. El resumen lateral muestra Chip y Perfiles al final.
- En una columna (≤ 1023 px) «Guardar y continuar» y sus avisos aparecen
  debajo de chip, cantidad y notas; en escritorio siguen en el panel de
  resumen (solo uno visible).
- Corregido: tras agregar a la lista el foco no volvía al chip (el campo
  seguía deshabilitado por la verificación). Ahora vuelve al chip y, en una
  columna, lo centra en pantalla.
- Verificado en navegador (375 px y 1280 px, API de pruebas): 3 paquetes
  seguidos solo cambiando chip y cantidad; referencia/ubicación conservadas;
  chip, cantidad y botón en una sola pantalla del celular. Lista descartada
  y datos temporales borrados por ID; base de pruebas vacía.

## Lectura masiva RFID con la pistola Chafon (22/10/2026)

**Cambio de alcance pedido por el usuario:** AGENTS.md describía la fase 1
sin lectura continua; este módulo la añade solo para **consultar**. No
registra, no descuenta, no escribe/bloquea/mata etiquetas y no crea tablas.

Fuente: SDK del fabricante «H100.102.103+SDK» (manual «UHF Hand Reader User
Manual V1.2», «Bluetooth Development 20250304», app demo CfTech). Leído sin
ejecutar nada del paquete.

- Protocolo (modo **transparente** BLE): servicio `0000ffe0-…`, escritura
  `0000ffe3-…`, notificaciones `0000ffe4-…` (UUIDs confirmados en la app
  demo). Trama `CF ADDR CMD(2) LEN DATA CRC16` (preset 0xFFFF, polinomio
  0x8408, MSB primero). Inicio de inventario continuo
  `cf ff 00 01 05 00 00 00 00 00 f5 b5` (idéntico al ejemplo del
  fabricante), parada `cf ff 00 02 00 …`. Lecturas: `cmd 0x0001`,
  `STATUS 0`, `RSSI(2) ANT CH EPC_LEN EPC`; `0x12` = inventario terminado;
  `0x0089` = gatillo. Los códigos de barras (H103/H104) se ignoran.
- Web: `src/lib/chafon.ts` (tramas, CRC, re-ensamblado de notificaciones
  partidas), `src/lib/useChafonReader.ts` (Web Bluetooth), vista
  `views/BulkReadView.tsx` («Lectura masiva»: tarjeta en Inicio, menú
  lateral/superior y botón «Leer varios chips» en Consultar chip; no está
  en la barra inferior del celular porque ya está llena). Muestra por chip
  el EPC, la referencia (código y descripción), acabado, perfiles,
  ubicación y número de lecturas; resumen por referencia y filtros
  registrados / no registrados; «Registrar» para chips sin paquete
  (solo ADMIN/WAREHOUSE). Modo teclado (HID) y pegado de listas como
  alternativa. La lista se conserva al abrir un paquete y volver; se borra
  al cerrar sesión. Máximo 3000 chips por pantalla.
- API: `POST /inventory/bundles/lookup` `{ epcs: string[] }` (1–200,
  letras/números, normalizados) → `{ bundles, missing }`. Solo lectura, 200,
  todos los roles (con `@Roles` explícito: un POST sin decorador sería
  solo-ADMIN para RolesGuard). Sin migraciones.
- Requisitos: Chrome en Android o computador, con **HTTPS** en producción
  (Web Bluetooth no existe en iPhone/Safari ni en HTTP). La pistola debe
  estar en salida «transparente» (app «UHF Reader» del fabricante); en modo
  HID se usa el campo de modo teclado.
- Pruebas: `pnpm test` en `apps/web` (protocolo 5/5: comando documentado,
  tramas partidas en 7 bytes, ruido, CRC inválido, fin de inventario,
  gatillo, código de barras). API: `test/bulk-reading.e2e-spec.ts` 4/4
  (resultado y orden, solo lectura, roles y 401, validación 0/201/200).
  Suite: unit 11/11, e2e 103/103 en 14 archivos, lint OK; web build/lint OK.
  Navegador (API de pruebas): lector Bluetooth **simulado** con las tramas
  del manual en notificaciones de 20 bytes (conectar, iniciar, 15 lecturas
  de 5 chips → 5 filas con referencia, detener, gatillo, desconexión
  inesperada conservando la lista), modo teclado, pegado de lista y
  regreso desde el detalle. Datos temporales borrados por ID; base de
  pruebas vacía.
- **Pendiente con el equipo real:** probar con la pistola física (UUIDs y
  tramas reales, que el EPC llegue en hex igual al registrado por modo
  teclado, alcance/velocidad), y publicar el frontend con HTTPS.
- 22/10/2026: el usuario confirmó lecturas con la pistola real. El error
  «Cannot POST /inventory/bundles/lookup» era un API iniciado antes del
  cambio con `nest start` sin `--watch`; se resuelve reiniciándolo
  (`pnpm --dir apps/api start:dev`). Sin cambio de código.

### Distancia de lectura (22/10/2026)

Con el lector conectado, «Lectura masiva» muestra **Distancia de lectura**:
Corta / Media / Larga (35 %, 65 % y 100 % de la potencia máxima del modelo)
y un ajuste fino en dBm que solo se envía al pulsar «Aplicar». Se bloquea
mientras se lee («Detén la lectura para cambiar la distancia»).

- Protocolo, tomado de la librería del SDK (`cf-sdk-v1.0.4.aar`:
  `CmdBuilder`/`CmdHandler`) y de la pantalla de ajustes de la app demo:
  la distancia es la potencia RF. Igual que la app del fabricante, se leen
  todos los parámetros (`RFM_GET_ALL_PARAM 0x0072`, 25 bytes tras STATUS),
  se cambia solo `RfidPower` (byte 15) y se escriben de vuelta
  (`RFM_SET_ALL_PARAM 0x0071`); luego se vuelve a leer para mostrar lo
  guardado. El modelo se obtiene con `0x0070` (el manual dice 0x0051, el SDK
  envía 0x0070) para el rango: H100 1–20, H102 1–26, H103 1–33 dBm; modelo
  desconocido 5–30. Se usa mínimo 5 dBm. Si la respuesta no tiene la forma
  esperada (longitud o potencia > 33) no se escribe nada.
- El valor queda en la configuración de la pistola, por lo que también
  afecta el modo teclado (HID) y la app del fabricante.
- Archivos: `src/lib/chafon.ts` (comandos y lectura de parámetros/modelo),
  `src/lib/useChafonReader.ts` (petición-respuesta por comando con tiempo
  límite de 2 s y 3 intentos de lectura; estado `power`, `setPower`,
  `reloadPower`), `views/BulkReadView.tsx` (`ReadRange`), `App.css`.
  Sin cambios en el API ni en la base de datos.
- Pruebas: `pnpm test` en `apps/web` 7/7 (nuevas: lectura de parámetros,
  escritura con solo la potencia cambiada y CRC, límite a 33, respuesta
  corta o potencia inválida rechazada, modelo desde la versión); lint y
  build OK. Navegador (API de pruebas, lector **simulado** con respuestas
  del protocolo en notificaciones de 20 bytes): lee H103 y 26 dBm; «Corta»
  envía `cf ff 00 71 19 … 0c …` con los otros 24 bytes idénticos y muestra
  «guardada: 12 dBm»; ajuste fino a 30 dBm; bloqueo durante la lectura;
  lector sin respuesta → error sin cambiar el valor y «Reintentar» (la
  lectura de chips sigue funcionando); celular 375 px sin desbordes; sin
  errores en consola. Un usuario temporal en la base de pruebas, borrado por
  ID (0 usuarios restantes).
- **Pendiente con la pistola real:** confirmar que responde a 0x0070/0x0072
  como el SDK, que la potencia cambia el alcance y que se conserva al
  apagarla.

## PWA instalable y notificaciones Web Push (26/10/2026)

Rama `feat/pwa-web-push`. Detalle completo, comandos y tabla de escenarios en
`README-PWA.md`.

- Web: `vite-plugin-pwa@2.0.0` (injectManifest) con un único service worker
  propio (`src/sw/sw.ts`): precache solo de archivos estáticos, ninguna ruta
  para el API, actualización solo tras «Actualizar» (comprueba trabajo sin
  guardar en esta y otras ventanas), push y clic con vistas permitidas.
  Manifest «Solaluminios · Inventario», íconos 192/512/maskable desde la marca.
  Aviso «Sin conexión», tiempo de espera de 30 s en `apiRequest` (resultado
  incierto conserva la clave). Panel «Este dispositivo» en Inicio.
- API: módulo `push` (`/push/config`, `/push/subscriptions`, `…/check`,
  `…/remove`, `/push/test`), `web-push@3.6.7`, VAPID por entorno
  (`scripts/Configure-Vapid.mjs`), validación de destinos (sin SSRF),
  reintentos limitados, borrado ante 404/410. Aviso al asignar una tarea
  (ADMIN → otra persona) después de crearla; un fallo no afecta la tarea.
- Migración nueva `20261026150000_push_subscriptions` (solo crea
  `push_subscriptions`). Aplicada en la base de pruebas; **pendiente en
  desarrollo** (`prisma migrate deploy`).
- Correcciones: el detalle del paquete ya no se desmonta si una recarga falla
  (se perdían datos y la clave de una operación incierta); registro del
  service worker cuando la página ya cargó; listeners de la pistola tras
  desconexión y «Reconectar».
- Pruebas: API unit 18/18, e2e 113/113; web build/lint/test OK. Navegador:
  dos builds (actualización sin perder trabajo), servidor caído en una salida
  (aplicada una sola vez), push real FCM con página abierta y cerrada,
  aislamiento entre cuentas. Pistola simulada.
- Pendiente: Android real con HTTPS, pistola física, migración y VAPID en
  desarrollo/producción, publicación (propuesta en `docs/deploy/`).

## Origen, compras, ventas y despachos con RFID (26/10/2026)

Rama `feat/sales-dispatch-origin`, sin commit. El detalle está en
`README-VENTAS-DESPACHOS.md`: guías, matriz de roles, contrato del lector y
tabla de 32 escenarios.

- **Modelo**:
  - `Supplier`, `Setting` (proveedor fijo China, supervisor);
  - `InboundShipment`, `InboundPreRegistration`;
  - `StockLot` como fuente de procedencia y costo (`Bundle.lotId`);
  - `Purchase*`, `Customer`, `Quote*`, `SalesOrder*`, `StockReservation`;
  - `Dispatch*` (líneas, picks, incidencias), `NotificationOutbox`;
  - `Reader*`, `AuditEvent`;
  - `Task.kind/dispatchId/cancelledAt`;
  - rol `CHINA_OPERATOR`.

  Integridad en PostgreSQL:
  - CHECKs e índices únicos parciales;
  - triggers de identidad de lote y de reservas/entregas (diferidos);
  - bloqueo por EPC compartido por prerregistro, recepción y alta manual.
- **Migración nueva** `20261027120000_sales_dispatch_origin`: aplicada solo en
  la base de pruebas. **Pendiente en desarrollo** (`prisma migrate deploy`) y
  en el VPS. No modifica migraciones existentes; los paquetes actuales quedan
  «sin procedencia».
- **API**: módulos `supply`, `sales`, `dispatch`, `notifications`, `readers`
  y `shared/`. Cambios en `inventory`:
  - origen y proveedor en el alta;
  - reservas respetadas en salida, traslado y ajuste;
  - filtro «sin procedencia».

  Otros cambios:
  - `tasks`: tareas DISPATCH que no vencen a incompletas ni se completan por
    la ruta genérica;
  - `users`: `PATCH /users/:id/location`;
  - `RolesGuard`: CHINA_OPERATOR denegado salvo rutas explícitas.
- **Web**:
  - vistas China (inglés), Recepción, Ventas/Cotización/Orden y
    Despachos/Despacho (pistola BLE o teclado, incidencias, confirmación con
    clave idempotente);
  - panel de lector fijo;
  - administración de proveedores, lotes, compras y lectores;
  - bodega por usuario;
  - origen y proveedor en «Registrar paquete».
- **Pruebas**:
  - API: unitarias 26/26, e2e 139/139 (incluye `sales-dispatch` con 23
    escenarios y `sales-dispatch-concurrency` con 3 carreras × 20 rondas);
  - web: build, lint y Chafon 7/7.

  En la base de pruebas, dos suites antiguas de concurrencia cambiaron la
  barrera a `barrierAtTransactionStart`, porque el bloqueo por EPC ahora
  serializa; las aserciones no cambiaron.
- **Navegador** (base de pruebas, API 3101 + `vite preview`). Circuito
  completo:
  1. Proveedores, ajustes y envío China.
  2. Prerregistro China y recepción con diferencia.
  3. Alta nacional.
  4. Compra con descuentos, IVA y flete (cuadrada a mano).
  5. Cotización (recargo y precio manual) → orden → reserva → despacho →
     tarea.
  6. Lectura incorrecta (incidencia), lecturas correctas y repetidas.
  7. Resolución y salida confirmada (paquetes 30→10 y 24→14, orden
     entregada, tarea completada).
  8. Outbox procesada (`SKIPPED` sin dispositivos).
  9. Simulador de portal: 20 detecciones ⇒ 1 incidencia, reenvío = 25
     duplicados, nada preparado.
  10. Cancelación por ventas.
  11. workGuard entre ventanas.

  Correcciones que salieron de esta revisión:
  - costo unitario mostrado con 6 decimales;
  - etiquetas del descuento de renglón;
  - centavos COP con 2 decimales;
  - la cantidad vuelta al valor guardado ya no deja «Aplicar» ni bloquea la
    actualización;
  - el contador de tareas se refresca al confirmar o cancelar;
  - un despacho cancelado cierra sus incidencias abiertas;
  - panel y endpoint `GET /dispatches/:id/readers` para abrir la sesión del
    lector desde la pantalla;
  - `sessionId` opcional en el contrato del lector.
- **Datos de prueba**: los de las suites se limpian por sus relaciones. Los
  de la verificación en navegador (sufijo C4154C: 4 usuarios, 3 proveedores,
  sucursal/bodega/pasillo/burro, 2 referencias, 2 acabados y todo lo creado
  sobre ellos) se borraron por IDs exactos en una transacción; se comprobó
  que no quedan.
- **Discrepancias**:
  - en el catálogo NP es «Negro pintura» y el requerimiento dice «negro
    perla»;
  - el catálogo de desarrollo solo tiene referencias de prueba;
  - desarrollo tiene 18 paquetes sin procedencia;
  - desarrollo aún no tiene la migración.
- **Pendiente**:
  - migración en desarrollo y VPS;
  - proveedores reales, proveedor China, supervisor y bodegas de usuarios;
  - clasificación del stock histórico y compras reales;
  - pistola física en un despacho, Android con HTTPS y portal físico (no
    ejecutados);
  - adaptador del lector real;
  - política contable para descuentos condicionados.

## Registro y precios simplificados (27/10/2026)

Objetivo: registrar paquetes sin pasos extra y que solo ADMIN maneje costos
y ganancias. Sin migración nueva: usa las tablas existentes (`settings`,
`inbound_shipments`, `stock_lots`) y no borra datos.

- **Registro**:
  - «Registrar paquetes» ya abría con China; ahora muestra el proveedor de
    China asignado (`GET /suppliers/china`, solo nombre) o avisa si falta
    configurarlo. Nacional sigue pidiendo el proveedor.
  - Prerregistro China sin envío: `shipmentId` es opcional y el servidor usa
    el envío abierto o abre uno `AUTO-AAAAMMDD[-n]` (candado consultivo por
    proveedor). La pantalla China ya no exige envío.
  - Recepción: la nota de diferencia es opcional; la diferencia se sigue
    guardando y auditando. La pantalla no muestra lotes.
  - Supervisor de despachos marcado como opcional (ya lo era en el backend).
  - Cambiar el proveedor de China cierra el envío abierto del anterior en vez
    de exigir cerrarlo a mano.
  - Los paquetes históricos no se reclasifican.
- **Pruebas del registro** (e2e `sales-dispatch`): envío automático
  compartido por dos prerregistros simultáneos y recepción con diferencia
  sin nota.
- **Precios**: la regla por origen de este bloque se sustituyó el mismo día
  por precios ligados a una línea de compra. Ver la sección siguiente.

## Compras con IVA incluido y precios por línea de compra (27/10/2026)

Detalle completo en `docs/refinamiento-registro-precios.md`.

- Compra: valor bruto con IVA incluido, descuento %, perfiles → costo por
  perfil; sin IVA descontable, moneda ni gastos en compras nuevas.
- `SalePrice` (nuevo) ligado a una línea de compra por clave foránea
  compuesta (línea + referencia + acabado + origen); un solo precio
  habilitado por referencia, acabado y origen (índice único parcial).
- Cotizaciones y órdenes guardan `salePriceId` e importes propios.
- Migración nueva `20261027160000_sale_prices_from_purchases`: aplicada en
  la base de pruebas y en `solaluminios_dev` (27/10/2026, autorizada);
  **pendiente en el VPS**.
- Pruebas: unitarias 30/30, e2e 141/141, builds y lint OK, navegador con el
  ejemplo 1.190.000 / 3 % / 100 / 30 % / IVA 19 %.

## PDF de cotizaciones y órdenes; nombre Solualuminios (27/10/2026)

- **PDF** generado en la API con `pdfkit` 0.18.0 (y `@types/pdfkit` 0.17.6
  como dependencia de desarrollo):
  - `GET /quotes/:id/pdf` y `GET /sales-orders/:id/pdf`, para ADMIN y SALES;
  - mismo control que ver el documento: SALES solo los propios, otro
    vendedor recibe 404 y bodega 403.

  Formato carta, como una factura:
  - logo y NIT 901882638;
  - número, fecha, vigencia, estado y documento relacionado;
  - cliente (NIT, dirección, teléfono, correo) y vendedor;
  - renglones con precio sin IVA, descuento e IVA de venta;
  - totales y notas.

  Nunca imprime costos, ganancias ni el origen del material (China o
  Nacional), que es información interna; lo comprueba
  `sales/sales-pdf.spec.ts` leyendo el texto del PDF. El pie aclara que es
  un documento comercial y no una factura electrónica de venta (DIAN).
- **Logo**: `apps/api/src/modules/sales/assets/solualuminios-logo.png`, que
  `nest-cli.json` copia a `dist`.
- **Web**: botón «Descargar PDF» en la cotización guardada y en la orden.
- **Nombre visible** corregido a «Solualuminios» en:
  - menú, inicio y login;
  - pantalla de China;
  - notificaciones push;
  - título y descripción de la página;
  - manifiesto de la PWA.

  Las claves internas (`solaluminios.*`, caché del service worker, emisor
  del JWT) no cambian, para no cerrar sesiones ni perder colas guardadas.
- **Pruebas**:
  - unitarias 30/30 y e2e 141/141, que comprueban `application/pdf`, el
    nombre del archivo, la cabecera `%PDF-` y los permisos;
  - builds de API y web correctos;
  - PDF de muestra revisado visualmente.

## Marca WeTracking en pantallas nuevas y textos más grandes (27/10/2026)

Aplica el manual de marca y el diseño de la app (sección «Frontend con la
marca WeTracking») a las pantallas creadas después: ventas, cotización,
orden, despachos, compras, precios de venta y proveedores. Solo CSS y
algunas marcas de texto; sin cambios de API ni de flujos.

- Renglones de cotización y compra:
  - el título es la píldora azul marino con texto aqua de los pasos;
  - los datos del renglón (disponible, precio con IVA, subtotal/IVA/total,
    costo por perfil) pasan de 13,5 px a 16,5 px;
  - cada dato va en su propia píldora, con los valores en negrita de 18 px,
    sobre un panel claro con la barra aqua → cian;
  - en pantallas de 640 px o menos son bloques de ancho completo.
- Totales: panel azul marino del diseño, con el total en aqua de 22 px.
- Valores calculados por el sistema (precio de venta, proveedor, costo): en
  campo de solo lectura con fondo azul claro y negrita.
- Listas de documentos: tarjeta con sombra, barra de acento cian o azul,
  título azul marino de 16 px y texto secundario de 14 px.
- Insignia «China» en azul marino y aqua (antes naranja, fuera de la
  paleta).
- Despachos: textos de recogida y lecturas a 15 px.
- Casilla «Habilitar para ventas» con tamaño normal.
- Corregido: la sección de administración se ensanchaba con tablas anchas
  (desbordamiento horizontal); ahora la tabla se desplaza dentro de su
  recuadro.
- Verificación en navegador (base de pruebas):
  - cotización nueva en 1100 px y 390 px, sin desbordamiento;
  - compras, nuevo registro de compra y precios de venta en 1100 px.
- `tsc`, `oxlint` y `pnpm build` correctos.

## Contenido de los lotes y filtro de procedencia en Paquetes (27/10/2026)

- **Lotes con costo pendiente al registrar una compra.** Cada lote muestra su
  código, material, proveedor, paquetes y perfiles. Por ejemplo:
  «LOT-000853 · PRUEBA Champaña · Proveedor… · 10 paquetes · 250 perfiles».
  - Los perfiles son los que ingresaron (movimiento de alta de cada paquete),
    así que una salida posterior no cambia lo que documenta la compra.
  - En China se suma lo prerregistrado aún sin recibir («por recibir…»).
  - Debajo aparece el total seleccionado. Si no coincide con la cantidad de
    perfiles del renglón, se avisa sin bloquear.
  - La lista múltiple pasa a casillas, porque en celular cortaba el texto.
  - «Lotes y procedencia» muestra lo mismo, más los perfiles en existencia.
  - API: `GET /lots` agrega `totals` a cada lote: `bundles`, `profiles`,
    `inStock`, `pendingBundles` y `pendingProfiles`.
- **Paquetes.**
  - Filtros «Procedencia» (China, Nacional, Sin procedencia) y «Proveedor»,
    que incluye proveedores inactivos.
  - Columna nueva «Procedencia».
  - API: `GET /inventory/bundles?origin=CHINA|NATIONAL|UNKNOWN&supplierId=`.
  - Con «Sin procedencia», el proveedor se limpia y se desactiva.
- **PDF de cotización.** El código y el build actual no tienen columna de
  origen; `sales-pdf.spec.ts` lo comprueba. El API de desarrollo en el puerto
  3000 se había iniciado a las 10:38, antes de esa versión, y hay que
  reiniciarlo.
- **Pruebas.**
  - API: unitarias 31/31, e2e 141/141. Se ampliaron #1 (lote China con
    pendientes) y #4 (filtros por procedencia y proveedor, totales del lote).
  - Web: `tsc`, `oxlint` y build correctos.
  - Navegador, contra la base de pruebas con datos temporales (sufijo 661ECD,
    borrados por IDs exactos al terminar): filtros con 12 nacionales, 0 de
    China, 1 sin procedencia y 13 en total; casillas de lotes en 375 px sin
    desbordamiento; aviso de diferencia 240 frente a 250; el borrador guarda
    el lote elegido.

## Concurrencia de cotizaciones, órdenes y reservas (27/10/2026)

**Duración de la reserva.** Al confirmar una orden, la reserva **no vence**.
Dura hasta que ocurre una de estas cosas:
- se confirma la salida del despacho (se consume);
- se cancela la orden (se libera);
- se cancela un despacho parcial (se liberan sus reservas);
- se cambia lo preparado en un despacho (se reasigna).

Tampoco hay vencimiento por la fecha «Válida hasta» de la cotización: no se
comprueba al convertirla. Una orden «Pendiente de abastecimiento» no se
reintenta sola cuando llega material. Las tres son decisiones de negocio
pendientes.

**Suite nueva** `test/sales-orders-concurrency.e2e-spec.ts`: 12 carreras ×
20 rondas en PostgreSQL real. Cuando ambas operaciones abren transacción, la
barrera las suelta juntas.
- Conversión repetida con la misma clave.
- Edición frente a conversión de una cotización.
- Cancelación frente a conversión de una cotización.
- Doble confirmación de la misma orden.
- Confirmar frente a cancelar una orden.
- Confirmar frente a salida manual del mismo paquete.
- Cambio de proveedor exigido frente a confirmar.
- Dos órdenes con los mismos dos materiales en orden inverso.
- Creación de despacho repetida con la misma clave.
- Dos despachos distintos para toda la orden.
- Cancelar la orden frente a confirmar un despacho parcial.
- Cancelar la orden frente a confirmar un despacho total.

**Fallos encontrados por la suite** (fallaban antes de corregir):
1. Cancelar una orden mientras se confirmaba su despacho producía un
   deadlock: la confirmación bloqueaba despacho → orden y la cancelación
   orden → despacho. Respondía 500 y dejaba la orden reservada. Ahora la
   confirmación bloquea primero la orden (`lockOrderOf`), y
   `cancelOpenDispatches` bloquea los despachos y relee su estado; un
   despacho confirmado entretanto se omite, nunca se cancela sobre su salida.
2. Los deadlocks y tiempos de espera de candados respondían 500 en lugar de
   503 reintentable. El adaptador pg deja el código en `cause.originalCode`,
   y PostgreSQL responde en español («se ha detectado un deadlock»). Nuevo
   `sqlState()` en `shared/db.ts`, usado por el filtro global, por
   `isLockTimeout` y por `isCheckViolation`. Prueba unitaria en
   `retryable.spec.ts`.
3. Crear el mismo despacho dos veces a la vez con la misma clave respondía
   201 y 400: la comprobación de repetición estaba antes del bloqueo de la
   orden. Ahora también se repite después del bloqueo.

**Corrección preventiva.** `ReservationsService.plan()` solo usa paquetes
bloqueados. Un paquete que se volvía elegible entre la lista de candidatos y
el plan (ingreso, traslado o clasificación) podía reservarse sin bloqueo.
No se reproduce de forma determinista; queda cubierto por las suites
existentes.

**Pruebas.** API unitarias 34/34, e2e 153/153 (18 archivos), lint correcto.
- Algunas carreras siempre terminaron en el mismo orden: edición frente a
  conversión, confirmar frente a cancelar, y confirmar frente a salida
  manual. El servidor decide quién bloquea primero. Los casos secuenciales
  inversos ya estaban cubiertos por otras pruebas.
- `tsc` sobre `test/` mantiene un error previo en
  `test/load/inventory.load-spec.ts`, ajeno a esta tarea.

## Compras: orden de la factura (sin IVA → descuento → IVA) y filtros (29/10/2026)

- **Regla nueva** (`computeTaxOnNetLine`): por renglón se registra el valor
  bruto sin IVA; el descuento % se aplica sobre él; el IVA de compra % (obligatorio,
  puede ser 0; la pantalla propone 19) va sobre la base ya descontada.
  - Total = base + IVA.
  - Costo por perfil = total ÷ perfiles: el IVA de compra sigue dentro del
    costo, como en la regla anterior.
  - Con 1.000.000 sin IVA, 3 % y 19 % se obtiene 11.543 por perfil: el mismo
    costo que 1.190.000 con IVA y 3 %. Cambia el registro y el desglose, no el
    costo.
- **Migración nueva** `20261029120000_purchase_tax_on_net`: columna
  `purchase_lines.taxOnNet` y CHECK para que un renglón tenga una sola regla.
  - No recalcula nada: los renglones existentes conservan sus importes y la
    pantalla los identifica («(con IVA)», «Incluido en el bruto»).
  - Aplicada en la base de pruebas. **Pendiente en desarrollo**:
    `pnpm --dir apps/api exec prisma migrate deploy`.
- **Precios de venta**: aceptan renglones de la regla nueva y de la de IVA
  incluido.
- **Filtros de «Compras y costos»** (`GET /purchases`): proveedor (incluye
  inactivos), fecha desde, fecha hasta (ambas incluidas), familia y
  referencia.
  - Se combinan libremente o no se usa ninguno.
  - Fechas inexistentes o invertidas → 400.
- **Pantalla**:
  - el renglón pide, en este orden, valor bruto sin IVA, descuento e IVA;
  - la vista previa muestra descuento, base, IVA, total y costo por perfil;
  - la tabla tiene las columnas valor bruto sin IVA, descuento, base después
    del descuento, IVA de compra, total con IVA y costo por perfil;
  - totales del documento: bruto, descuentos, base, IVA y total. Las compras
    de la regla anterior conservan sus rótulos.
- **Pruebas**:
  - API: unitarias 38/38 (4 nuevas de costeo); e2e 154/154. La #7 pasa a la
    regla nueva, con IVA obligatorio y como máximo 100 %; hay una prueba nueva
    de filtros combinados y fechas inválidas.
  - Web: `tsc`, `oxlint` y build correctos.
  - Navegador, base de pruebas con datos temporales (sufijo 592926, borrados
    por IDs al terminar):
    - filtros solos y combinados (proveedor, proveedor + desde, proveedor +
      referencia, solo referencia, rango, sin resultados, limpiar);
    - detalle y edición de una compra de dos renglones (400.000 − 5 % sin IVA
      = 9.500 por perfil; 100.000 − 10 % + 19 % = 10.710);
    - compra antigua con IVA incluido mostrada con sus rótulos;
    - 375 px sin desbordamiento.
- **Cantidad desde los lotes** (mismo día, solo web):
  - Al marcar lotes en un renglón, «Cantidad de perfiles» se llena con la
    suma de sus perfiles: los ingresados más, en China, lo prerregistrado por
    recibir. La selección de lotes va antes de la cantidad.
  - La cantidad se puede corregir a mano y el aviso de diferencia con los
    lotes se mantiene. Al cambiar los lotes se vuelve a tomar la suma.
  - Si se desmarcan todos, o cambian el material o el origen, se vacía solo
    la cantidad que venía de los lotes.
  - Verificado en navegador con lotes temporales de 250 y 33 perfiles
    (sufijo F1FCC8, borrados): 250, luego 283, manual 280 con aviso, vuelta a
    250, vacía al desmarcar y al cambiar de origen.

## Prerregistro China: cantidad reutilizada y EPC junto a la cantidad (29/10/2026)

Solo web (`ChinaView.tsx`, `App.css`).

- **Orden del formulario**: 1. Reference, 2. Finish / Color, 3. EPC,
  4. Quantity, 5. Save. El EPC y la cantidad van juntos al final: lado a lado
  desde 520 px de ancho y uno debajo del otro en celular.
- **Cantidad reutilizada**:
  - Después de guardar se conserva, igual que referencia y acabado; se puede
    cambiar.
  - Al abrir la pantalla toma la cantidad del último paquete del operador,
    así que vale también tras recargar o en otro equipo.
  - Ya no cuenta como trabajo sin guardar, pero un EPC escrito sí.
- **Lector**:
  - El Enter que envía la pistola tras el EPC pasa a la cantidad, con el
    valor seleccionado, en vez de guardar sin mostrarla. El segundo Enter
    guarda; escribir encima la reemplaza.
  - Tras guardar, el foco vuelve al EPC con `setTimeout` en lugar de
    `requestAnimationFrame`, que no corre si la página no se está pintando: el
    siguiente chip podía quedar escrito en la cantidad.
- **Corregido**: faltaba el punto entre el error del servidor y «Nothing was
  saved.».
- **Verificado en navegador** (base de pruebas, datos temporales con sufijo
  902753; el ajuste `china.supplierId` creado para la prueba se eliminó porque
  no existía antes):
  - 375 px y 768 px;
  - 25, 25 reutilizado y luego 30;
  - tras volver a iniciar sesión empieza en 30;
  - un EPC duplicado se rechaza y conserva la cantidad.
- `tsc`, `oxlint` y build correctos.

## Forma de pago en cotizaciones y autor visible solo para ADMIN (29/10/2026)

- **Migración nueva** `20261029160000_quote_payment_method`. Aplicada en la
  base de pruebas; **pendiente en desarrollo**. Contenido:
  - enum `PaymentMethod` con CASH (Contado – efectivo), TRANSFER (Contado –
    transferencia), PARTIAL (Abono) y CREDIT (Cartera, crédito);
  - en `quotes` y `sales_orders`: `paymentMethod` (nulo en documentos
    anteriores) y `paymentTerms` (texto libre ≤ 300, con CHECK);
  - en `sales_orders`: `convertedById`, con FK a users.

  No asume nada sobre los documentos existentes.
- **Reglas**:
  - Guardar una cotización exige forma de pago; las condiciones son
    opcionales («anticipo del 50 %», «30 días»).
  - La orden copia ambas al convertirse.
  - Una cotización anterior sin forma de pago no se puede convertir (409):
    primero se elige y se guarda.
  - El PDF de cotización y de orden muestra «FORMA DE PAGO» bajo el vendedor
    (no aparece en documentos anteriores).
- **Autoría**:
  - `createdBy`, y en órdenes `convertedBy`, solo llegan a ADMIN, en el
    detalle y en los listados (`forViewer` en `sales.service.ts`). Las demás
    respuestas los omiten.
  - El dueño de la orden sigue siendo el vendedor de la cotización (permisos
    sin cambios). Ahora queda registrado quién la convirtió.
  - En pantalla, ADMIN ve «Creada por X · fecha» en cotización y orden, y
    «creada por X» en las listas. En órdenes anteriores aparece «sin
    registro».
  - El PDF conserva el nombre del vendedor: es dato comercial para el
    cliente.
- **Pruebas**:
  - API: unitarias 39/39 (PDF con y sin forma de pago); e2e 155/155.
  - Casos cubiertos: forma de pago obligatoria y válida, condiciones ≤ 300,
    copia a la orden, autor oculto para SALES y visible para ADMIN en detalle
    y listados, ADMIN que convierte la cotización de un vendedor, y bloqueo
    de conversión sin forma de pago.
  - Navegador, base de pruebas con datos temporales (sufijo 883BFD, borrados
    por IDs):
    - el vendedor no puede guardar sin forma de pago; ve la forma de pago y
      no el autor;
    - ADMIN ve «Creada por» en cotización, orden y listas;
    - los PDF reales muestran la forma de pago.

## Estado de pago de órdenes con abono o crédito (29/10/2026)

- **Migración nueva** `20261029200000_order_payment_status`. Aplicada en
  pruebas; **pendiente en desarrollo**. Contenido:
  - enum `PaymentStatus` (PENDING, PAID);
  - en `sales_orders`: `paymentStatus`, `paymentStatusAt` y
    `paymentStatusById` (FK users);
  - las órdenes existentes con abono o crédito quedan PENDING, sin autor ni
    fecha;
  - CHECK: el estado existe solo y siempre en órdenes PARTIAL o CREDIT.
    Contado (efectivo o transferencia) queda en NULL.
- **Reglas**:
  - Al convertir una cotización con abono o crédito, la orden empieza
    «Pago pendiente».
  - `PATCH /sales-orders/:id/payment-status {status}` (ADMIN, SALES). El
    vendedor solo puede cambiar sus órdenes; otro vendedor recibe 404 y
    bodega, 403.
  - El cambio es reversible, idempotente si el estado no cambia, bloquea la
    orden y queda auditado (`PAYMENT_STATUS_CHANGED` con de → a).
  - En contado responde 409.
  - Quién registró el estado (`paymentStatusBy`) llega solo a ADMIN.
- **Pantalla**:
  - La orden muestra la insignia «Pago pendiente» o «Pagada», la fecha y el
    botón «Marcar como pagada» o «Volver a pendiente». ADMIN ve además «por
    X».
  - La lista de órdenes muestra la misma insignia.
  - El PDF no cambia.
- **Pruebas**:
  - API: e2e 155/155. Casos: pendiente inicial, permisos, valor inválido,
    pagada por el dueño, vuelta a pendiente por ADMIN, idempotencia,
    auditoría, contado 409, y el CHECK de la base aun fuera del API.
  - Navegador (sufijo ABEF31, datos borrados): el vendedor marca pagada y no
    ve el autor; contado sin estado; insignias en la lista; ADMIN ve «por
    Sergio…» y vuelve a pendiente.

## Paquetes abiertos y perfiles sueltos (30/10/2026)

**Modelo.** Un paquete abierto sigue siendo la misma fila `bundles`: su
`quantity` pasa a ser perfiles **sueltos** de su ubicación. Así:
- el total no cambia ni se cuenta dos veces;
- se conservan EPC, historial y lote (procedencia);
- no hace falta un chip nuevo;
- sus reservas quedan en la misma fila: pasan a sueltos sin liberarse.

**Migración nueva** `20261030120000_open_bundles_loose_profiles`. Aplicada en
la base de pruebas; **pendiente en desarrollo**. Contenido:
- tipo de movimiento `OPENING` (saldo antes = después = cantidad; no es
  salida);
- columnas `bundles.openedAt` y `openedById` (FK), con CHECK de que van
  juntas;
- trigger `bundle_opened_is_final`: no se puede reabrir ni deshacer;
- CHECK `inventory_movements_balance_consistent` recreado con OPENING. Se
  compara `type::text`, porque el valor nuevo del enum no se puede usar en la
  misma transacción.
- Los paquetes existentes quedan cerrados.

**API.**
- `POST /inventory/bundles/:id/open {operationKey, reason?}`:
  - roles ADMIN y WAREHOUSE, iguales a salida y traslado;
  - idempotente por clave; otra apertura → 409; vacío → 409.
- **Sueltos primero**:
  - `USE_ORDER` (abiertos por fecha de apertura, luego cerrados FIFO) en
    `ReservationsService.plan`, al confirmar órdenes y en despachos
    parciales;
  - `rebalance` del despacho reescrito: primero sueltos propios y libres de
    la ubicación, después cerrados propios y libres;
  - todos los paquetes implicados se bloquean en una sola sentencia,
    ordenados por id, y el cambio ocurre en la misma transacción.
- **Despacho**:
  - la creación aplica «sueltos primero»;
  - `POST /dispatches/:id/loose/refresh` lo reaplica (por ejemplo, tras
    abrir un paquete);
  - `POST /dispatches/:id/loose/prepare {lines:[{dispatchLineId, quantity}]}`
    prepara los sueltos asignados sin leer chips. Recibe la cantidad que
    mostró la pantalla: si cambió, 409 y no prepara nada; repetirlo no cambia
    nada; queda auditado (`LOOSE_PREPARED`);
  - el detalle informa por renglón `loose {assigned, prepared, toTake,
    missing, places}` y los cerrados reservados (`suggested`, con
    `needsOpening`).
- **Lectura**:
  - leer un paquete abierto → `OPENED`; no prepara nada;
  - leer un cerrado cuando los sueltos cubren el renglón → `LOOSE_FIRST`;
  - si los sueltos cubren solo una parte, el cerrado cubre únicamente el
    faltante.
- **Confirmación**:
  - descuenta automáticamente y es idempotente, como antes;
  - un paquete cerrado que sale en parte se abre ahí (OPENING más EXIT) y su
    resto queda suelto.
- **Corregido** (fallo previo que «sueltos primero» hizo visible):
  - `freeFor` no contaba las reservas de órdenes aún sin despacho
    (`NOT { dispatchLineId }` no incluye NULL);
  - podía planear material ya comprometido; el trigger diferido lo frenaba
    con un 500.
- **Resumen**: `bundles` cuenta solo paquetes cerrados; `looseProfiles`
  aparte; `profiles` es el total una sola vez.

**Web.**
- **Despacho**: aviso grande (`LooseProfilesNotice`) bajo el título, antes
  de los KPI, los renglones y la lectura.
  - Caso A: «RETIRAR N PERFILES SUELTOS DEL ALMACÉN / NO ES NECESARIO ABRIR
    OTRO PAQUETE».
  - Caso B: «USAR PRIMERO N… / FALTAN M…», con dos pasos separados y el
    paquete sugerido con «Abrir paquete» (con confirmación).
  - Datos mostrados: referencia, color, origen y «En el almacén: …»
    (pasillo/burro).
  - Botón «Ya retiré los N sueltos».
  - Al abrir el despacho, su ejecutor reaplica «sueltos primero».
  - Las preparaciones de sueltos se muestran como «Sueltos del almacén».
- **Detalle de paquete**: pestaña «Abrir paquete» (solo cerrado con
  perfiles), aviso de paquete abierto e insignia «Abierto · sueltos».
- **Listado**: insignia «Sueltos». **Resumen**: KPI «Perfiles sueltos» y
  «+ N sueltos» por fila.

**Pruebas.**
- API: unitarias 39/39; e2e 163/163, dos corridas completas. La suite nueva
  `loose-profiles.e2e-spec.ts` (8 pruebas) cubre:
  1. abrir 30 da 30 sueltos con el mismo total;
  2. reintento sin duplicar, segunda apertura rechazada (API y trigger) y
     carrera de dos aperturas (20 rondas);
  3. entregar 25 deja 5, y confirmar dos veces no descuenta de nuevo;
  4. la siguiente orden de 5 usa esos 5 y no toca el paquete cerrado;
  5. orden de 25 con 5 sueltos: faltan 20; al abrir el de 30 se entregan 25
     y quedan 10;
  6. otro color, origen desconocido o China y otro proveedor no se ofrecen;
  7. dos despachos creados a la vez no comparten sueltos (20 rondas);
  8. un cerrado que sale en parte se abre al confirmar.
- Ajustes en suites existentes:
  - totales del resumen con `looseProfiles`;
  - el lector fijo responde `LOOSE_FIRST` cuando el renglón ya tiene
    sueltos;
  - la prueba de la outbox procesa lotes hasta atender su fila, porque fallaba
    con suites paralelas que dejan avisos.
- **Navegador** (sufijo 5BD291, datos borrados):
  - caso A en escritorio y caso B en 375 px, sin desbordamiento;
  - abrir desde el despacho, preparar 25 sin leer chips y confirmar: quedan
    10 sueltos (historial ENTRY 30 → OPENING 30 → EXIT 20);
  - resumen, listado y detalle muestran los sueltos;
  - pestaña «Abrir paquete» probada.
- Web: `tsc`, `oxlint`, build y Chafon 7/7.

**Límites y decisiones.**
- La salida manual parcial desde el inventario no abre el paquete (flujo
  existente sin cambios); para usar parte de un paquete, lo correcto es
  «Abrir paquete».
- Los sueltos de varios paquetes abiertos del mismo lugar se consumen en
  orden de apertura; el trabajador no elige lotes.
- El traslado entre bodegas sigue siendo el existente: el aviso indica
  trasladar el paquete al almacén del despacho y abrirlo allí.

## Descuento global de cotizaciones y autorización (30/10/2026)

**Objetivo.** Descuento sobre toda la cotización, conservando el descuento por
renglón. El vendedor aplica solo de 0,1 % a 3 %; para más envía una solicitud
a un administrador que él elige, que la recibe como tarea. Si la aprueba, el
descuento se aplica.

**Cálculo** (`sales/pricing.ts`, pruebas en `pricing.spec.ts`).
- Orden: subtotal → descuento del renglón → descuento global → IVA.
- Global = base (subtotal − descuentos de renglón) × %, redondeado al centavo.
  Se reparte entre renglones en proporción a su base (`allocate`, suma exacta),
  y el IVA de cada renglón se calcula sobre lo que queda (las tasas pueden
  diferir).
- Cada renglón guarda su parte (`globalDiscountAmount`); su `taxAmount` y
  `lineTotal` ya la incluyen. Documento: `discountTotal` = descuentos de
  renglón; `globalDiscountPercent` / `globalDiscountAmount` aparte;
  total = subtotal − descuentos de renglón − global + IVA = Σ totales de
  renglón.
- Aprobar recalcula desde los valores guardados de los renglones, sin volver a
  leer precios. La orden copia los campos de la cotización y sus renglones.

**Reglas.**
- Valores válidos: 0 (sin descuento) o de 0,1 % a 100 %, hasta 2 decimales
  (DTO y CHECK `quotes_global_discount` / `sales_orders_global_discount`).
- SALES: hasta 3 % (`SELLER_GLOBAL_DISCOUNT_LIMIT`), o hasta el mayor
  porcentaje aprobado para esa cotización. Más → 403 con indicación de
  solicitar autorización. ADMIN aplica cualquier valor válido.
- Solicitud (`POST /quotes/:id/discount-requests` {percent, approverId,
  reason?}): solo SALES sobre su cotización vigente; el porcentaje debe superar
  su límite; el aprobador debe ser ADMIN activo.
  - Crea la tarea `DISCOUNT_APPROVAL` del administrador (vence en 24 h; después
    queda pendiente como atrasada, igual que las de despacho) y el aviso push
    `discount-requested` por la outbox.
  - Una sola solicitud pendiente por cotización (índice único parcial). Repetir
    la misma no crea otra; pedir otra distinta → 409 hasta cancelarla.
  - La cotización conserva su descuento actual mientras tanto y **no se
    convierte en orden** con una solicitud pendiente (409).
- Respuesta: solo el administrador elegido aprueba o rechaza
  (`.../:requestId/approve|reject`). Otro administrador → 403.
  - Aprobar aplica el porcentaje y recalcula; rechazar acepta un motivo
    opcional.
  - Ambas completan la tarea y avisan al vendedor (`discount-resolved`).
  - Repetir la misma respuesta no cambia nada; contradecirla → 409.
- Cancelar (`.../:requestId/cancel`): el vendedor dueño o un ADMIN. Cancelar
  la cotización también cancela su solicitud abierta. En ambos casos la tarea
  queda cancelada y sale de pendientes.
- `GET /sales/discount-approvers`: administradores activos (id y nombre).
- Todo bajo bloqueo de la fila de la cotización; auditoría
  `DISCOUNT_REQUESTED/APPROVED/REJECTED/CANCELLED`.

**Migración** `20261030160000_quote_global_discount` (revisada; aplicada solo a
la BD de pruebas):
- columnas con valor 0 en quotes, sales_orders y sus renglones (los documentos
  existentes no cambian);
- tabla `quote_discount_requests` con CHECK de estado y longitudes, y sin
  autoaprobación;
- `TaskKind.DISCOUNT_APPROVAL`, `tasks.discountRequestId`, CHECK
  `tasks_discount_request_link` y `tasks_completed_before_due` recreado
  (comparando `kind::text`) para que estas tareas se respondan después del
  vencimiento.

**Web.**
- Cotización:
  - campo «Descuento global (%)» con el límite del usuario;
  - vista previa de totales con la misma regla de reparto;
  - si supera el límite: selector de administrador, motivo y botón «Guardar y
    solicitar autorización»;
  - bloque de la solicitud: proyección del total si se aprueba, botones
    Aprobar/Rechazar para el elegido, Cancelar para los demás, e historial;
  - convertir deshabilitado con solicitud pendiente.
- Tarea: botón «Revisar y responder» que abre la cotización.
- Orden y PDF: «Descuentos por renglón» y «Descuento global (x %)» aparte, con
  nota de que los totales por renglón ya lo incluyen.
- Service worker: textos de los dos avisos nuevos.

**Pruebas.**
- API unitarias 43/43; e2e 172/172.
- Suite nueva `quote-discounts.e2e-spec.ts` (9 pruebas): límites por rol,
  cálculo y copia a la orden, flujo completo de solicitud/tarea/aprobación,
  rechazo, cancelación, validaciones y cuatro carreras de 10 rondas:
  - aprobar contra cancelar;
  - dos solicitudes a la vez;
  - aprobar contra una edición del vendedor;
  - aprobar contra convertir.
- Navegador (sufijo B51FEF, datos borrados por ID): 2,5 % aplicado con la
  vista previa igual al servidor; solicitud de 6 % a la administradora
  elegida; tarea recibida; aprobación con el total proyectado; rechazo de 8 %
  con motivo; sin desbordamiento a 375 px.
- Web: `tsc`, `oxlint` y build.

**Límites y decisiones.**
- El límite de 3 % aplica al descuento global. El descuento por renglón se
  mantiene como estaba, sin límite por rol. Un vendedor podría dar descuentos
  altos por renglón; si eso no se quiere, hay que extender la regla.
- Una aprobación vale para la cotización aunque después cambien sus
  renglones.
- El vendedor puede bajar el porcentaje aprobado; para pasarlo, pide otra
  autorización.
- La pantalla de la cotización no se refresca sola: el vendedor ve la
  respuesta al volver a abrirla (o por el aviso push).

## Precio manual en cotizaciones con autorización (04/11/2026)

**Objetivo.** Que ventas pueda poner un precio manual en cualquier renglón (haya
o no precio habilitado o inventario), con una justificación, y que un
administrador elegido lo autorice (pudiendo corregirlo) antes de imprimir o
convertir la cotización. Con aviso visible de la solicitud en curso,
advertencia antes de perder su avance y auditoría completa. Ventas solo cotiza
referencias existentes; solo ADMIN crea referencias (ya era así: las
escrituras del catálogo sin `@Roles` son solo ADMIN en `RolesGuard`; ahora lo
cubre una prueba).

**Reglas.**
- **Renglón manual** (`QuoteLineDto`): `manualUnitPrice` (> 0, máximo 2
  decimales), `priceReason` (obligatoria, mínimo 10 caracteres) y
  `estimatedUnitCost` (opcional, > 0). Se guarda con
  `pricingMethod = MANUAL` (ya existía en el esquema y su CHECK exige motivo).
  Sin precio manual, un color sin precio habilitado se rechaza indicando que se
  puede usar precio manual.
- **Autorización por renglón** (`manualApprovedById/At`):
  - ADMIN: queda autorizado al guardar (auditoría `MANUAL_PRICE_APPLIED`).
  - SALES: queda sin autorizar hasta que el administrador elegido lo apruebe.
  - Al editar la cotización se conserva solo en renglones iguales: referencia,
    color, origen, proveedor, cantidad, precio, descuento, justificación y
    costo. Si cambia algo se pierde (auditoría `MANUAL_PRICE_APPROVAL_LOST`
    con antes y después).
- **Sin autorizar**: SALES no descarga el PDF (409) y nadie convierte (409).
  Una solicitud pendiente de cualquier tipo también bloquea la conversión.
- **Solicitud** (`POST /quotes/:id/price-requests` {approverId, reason?,
  replace?}):
  - Cubre todos los renglones manuales sin autorizar. Guarda en `details` una
    instantánea de cada uno: precio propuesto, precio habilitado si existe,
    costo estimado, margen y justificación.
  - Crea una tarea del administrador (mismo tipo `DISCOUNT_APPROVAL`, título
    «Autorizar precio manual») y el aviso push `price-requested`.
  - Una pendiente por cotización y tipo. Repetir la misma no cambia nada; otra
    distinta exige `replace` (si no, 409 «se pierde su avance»). Con `replace`
    la anterior queda CANCELLED con `replacedById` y su tarea cancelada.
  - Editar la cotización de forma que la solicitud quede desactualizada exige
    `replacePendingPriceRequest`. Sin él, 409 y no se guarda nada; con él, la
    solicitud se cancela con nota en la auditoría. Las ediciones que no tocan
    los renglones manuales no la afectan.
- **Respuesta** (`.../:requestId/approve` {lines?: [{lineNo, unitPrice}]} y
  `/reject` {resolution?}):
  - Solo el administrador elegido responde; puede corregir cualquier precio al
    aprobar.
  - Aprobar recalcula renglones y totales (con descuento global si hay), marca
    los renglones como autorizados, guarda el precio aprobado en `details` y
    avisa al vendedor (`price-resolved`).
  - Repetir la misma respuesta no cambia nada; contradecirla da 409.
- **Cancelar**: `.../:requestId/cancel`, por el vendedor dueño o un ADMIN.
  Cancelar la cotización cancela sus solicitudes abiertas de ambos tipos.
- **Orden**: copia `manualPrice`, `priceReason` y `manualApprovedById`
  (CHECK `sales_order_lines_manual_price`).

**Auditoría** (entidad Quote), con usuario de la sesión, fecha y datos:

| Acción | Contenido |
|---|---|
| `MANUAL_PRICE_REQUESTED` | aprobador, solicitud reemplazada y renglones |
| `MANUAL_PRICE_CANCELLED` | motivo: editada, reemplazada, retirada o cotización cancelada |
| `MANUAL_PRICE_APPROVED` | precio propuesto vs. aprobado, si hubo corrección |
| `MANUAL_PRICE_REJECTED` | motivo |
| `MANUAL_PRICE_APPROVAL_LOST` | renglones antes y después |
| `MANUAL_PRICE_APPLIED` | precios puestos por ADMIN |
| `CONVERTED` | orden creada y los precios manuales que lleva |

**Migración** `20261104120000_quote_manual_price` (revisada; aplicada solo a la
BD de pruebas):
- Enum `QuoteRequestKind` (GLOBAL_DISCOUNT, MANUAL_PRICE).
- En `quote_discount_requests`: `kind`, `details`, `replacedById`, y
  `requestedPercent` pasa a ser opcional.
- CHECK `quote_discount_requests_values` recreado por tipo.
- Índice de pendiente única por (cotización, tipo).
- Columnas de autorización y costo estimado en `quote_lines`, con su CHECK.
- Campos de precio manual en `sales_order_lines`, con su CHECK.
- Los renglones MANUAL que ya existieran quedan autorizados por el creador de
  su cotización (eran precios de ADMIN según las reglas anteriores).

**Web (cotización).**
- Casilla «Precio manual» en cada renglón, con:
  - precio (precargado con el habilitado si existe);
  - costo estimado;
  - «¿Por qué el precio es manual?», con ejemplos;
  - margen estimado y estado «✓ Autorizado por X» o «Sin autorizar».
- Selector «Administrador que autoriza», compartido con el descuento global, y
  botón «Guardar y solicitar autorización».
- Aviso «PRECIO MANUAL EN SOLICITUD · pendiente de autorización de X», con la
  tabla propuesto / habilitado / costo / margen / justificación.
- El administrador elegido corrige los precios en la misma tabla y aprueba o
  rechaza; los demás pueden cancelar.
- Antes de perder una solicitud en curso aparece la confirmación «Sí, cancelar
  la solicitud y guardar».
- Historial de solicitudes, incluidas las correcciones («$11.500 → $11.800»).
- Sin PDF ni conversión mientras haya precios sin autorizar.
- Orden: «Precio manual autorizado por X» en el renglón.
- Service worker: textos de los dos avisos nuevos.

**Pruebas.**
- API unitarias 43/43; e2e 184/184.
- Suite nueva `quote-manual-price.e2e-spec.ts` (13 pruebas):
  - catálogo solo ADMIN y referencia inexistente rechazada;
  - validaciones;
  - bloqueo de PDF y conversión;
  - flujo con tarea, aviso, corrección, auditoría y orden;
  - pérdida de autorización al editar;
  - reemplazo con consentimiento;
  - rechazo, retiro y cancelación de la cotización;
  - precios de ADMIN;
  - convivencia con el descuento global;
  - tres carreras de 10 rondas: aprobar contra editar, dos reemplazos a la vez
    y aprobar contra convertir.
- Navegador (sufijo F478DA, datos borrados por ID):
  - solicitud desde la pantalla del vendedor;
  - edición con confirmación de pérdida;
  - tarea de la administradora y aprobación corrigiendo de 11.500 a 11.800;
  - auditoría verificada en la base;
  - sin desbordamiento a 375 px.
- Web: `tsc`, `oxlint` y build.

**Límites y decisiones.**
- Una solicitud cubre todos los precios manuales sin autorizar de la
  cotización; se aprueban juntos (con corrección por renglón).
- ADMIN puede descargar el PDF de una cotización con precios sin autorizar
  (vista previa); SALES no.
- El tipo de tarea sigue llamándose `DISCOUNT_APPROVAL` para ambos tipos de
  solicitud; el título la distingue.

## Ventas por vendedor y estado de pago (04/11/2026)

**Objetivo.** Que el administrador vea quién vendió qué y si está pagado, para
liquidar comisiones. Decisiones del usuario:
- El contado (efectivo o transferencia) queda como estaba, sin estado de pago.
- Se agrega una lista con filtros y totales.

**Vendedor.** Es el dueño de la orden (`createdById`, quien hizo la
cotización), aunque otra persona la haya convertido.
- Antes la lista mostraba «creada por» con quien la convirtió. Ahora muestra
  «vendedor X» y, si es distinto, «convertida por Y»; el detalle igual.
- Solo ADMIN lo ve, como antes.

**API.**
- `GET /sales-orders` acepta `sellerId`, `dateFrom` y `dateTo` (día de
  creación en Bogotá, ambos incluidos), y
  `payment=PAID|PENDING|NONE` (NONE = contado), además de `status`.
- Los filtros se combinan con AND. Para SALES el alcance propio se combina
  también con AND: la prueba nueva encontró que el filtro por vendedor lo
  pisaba y el vendedor recibía sus órdenes aunque pidiera las de otro.
- `GET /sales-orders/summary` (solo ADMIN, mismos filtros): una fila por
  vendedor, con:
  - órdenes, base sin IVA después de descuentos (base de comisión) y total con
    IVA;
  - esos mismos valores separados en pagado, pendiente y contado.

  Sin filtro de estado no cuenta las órdenes canceladas.

**Web.** En «Órdenes de venta» (ADMIN):
- Filtros: vendedor, desde, hasta, pago y estado.
- Tabla «Ventas por vendedor»: vendido, pagado, pago pendiente y contado, cada
  celda con la base sin IVA y el total con IVA. Clic en un vendedor lo filtra.
- Cada orden muestra al vendedor y una insignia «Pagada», «Pago pendiente» o
  «Contado».

**Pruebas.**
- API unitarias 43/43; e2e 188/188.
- Suite nueva `sales-commissions.e2e-spec.ts` (4 pruebas):
  - el vendedor es el dueño aunque convierta ADMIN;
  - filtros combinados y fechas inválidas;
  - resumen con montos exactos y sin canceladas;
  - SALES solo ve lo suyo y no accede al resumen.
- Navegador (sufijo 328EF0, datos borrados por ID): resumen, filtro por
  vendedor y por pago, sin desbordamiento a 375 px.
- Web: `tsc`, `oxlint` y build.

**Límites.**
- La comisión no se calcula: no hay porcentajes definidos. El resumen da la base
  y el total para liquidarla.
- Una orden de contado no indica si realmente se cobró; si hace falta, hay que
  extender el estado de pago al contado.

## Búsqueda de cliente en la cotización (06/11/2026)

**Problema.** «Buscar cliente» solo filtraba en silencio la lista desplegable
de al lado: no se veía ningún resultado ni se seleccionaba nada. Además, el
NIT se comparaba tal cual («900123456» no encontraba «900.123.456-7») y el
nombre distinguía tildes («pena» no encontraba «Peña»).

**Solución.**
- API `GET /customers?search=`, solo clientes activos y hasta 50 resultados:
  - el nombre ignora mayúsculas y tildes;
  - el NIT ignora puntos, guiones y espacios;
  - `%` y `_` del usuario se toman literalmente.
- Web: componente nuevo `CustomerPicker`, un solo campo «Cliente»:
  - al escribir (pausa de 250 ms) muestra los resultados debajo;
  - clic o Enter elige el primero;
  - el elegido se muestra con su NIT y un botón «Cambiar»;
  - avisa cuando no hay coincidencias y sugiere «+ Cliente nuevo»;
  - un cliente recién creado queda elegido.

**Pruebas.**
- Suite nueva `customers-search.e2e-spec.ts` (3 pruebas): tildes y mayúsculas,
  NIT con o sin símbolos, inactivos excluidos y `%`/`_` literales.
- API unitarias 43/43; e2e 191/191.
- Navegador (sufijo 8C5748, datos borrados por ID): «pena ventaneria» encuentra
  «Peña Ventanería»; «900857» encuentra «900.857.111-2»; Enter elige; sin
  resultados; crear cliente; «Cambiar»; sin desbordamiento a 375 px.
- Web: `tsc`, `oxlint` y build.

## Catálogo de referencias y selector para celular (06/11/2026)

**Fuente.** `Catalogo_Solualuminios.xlsx`, hoja «Referencias», primeras 4 columnas
más «Estado de familia» y «Otras familias»: 218 referencias en 23 familias
(máximo 21 por familia). Se convirtió a `apps/api/prisma/data/catalog-references.csv`
(columnas `familyCode, familyName, referenceCode, description, familyHint,
familyToValidate`).
- **Familias sin código (18):** códigos asignados aquí, con el nombre
  exactamente como lo conocen. Por ejemplo, `KALIMA-KIMBAYA` → «KALIMA -
  KIMBAYA», `TAIRONA-ZINU`, `COLOSAL-2.6`, `ASTRAL-1.7`, `SIDERAL-2.4`,
  `DIVISION-BANO`, `VARIOS-VITRAL`, `TUBULARES-ALETA`, `ANGULOS-ANCLAJE`,
  `CIRCULO-1/4`. Las demás llevan su nombre como código.
- **Familias con código en el archivo:** conservan el suyo (`744`, `3831`,
  `5020`, `7038`, `8025`).
- **Decisiones del usuario:**
  - los acabados quedan como estaban (no se importan los del archivo);
  - una referencia tiene una sola familia (la de la columna B). Las 9 que
    también aparecen en otra guardan solo una pista de texto (`familyHint`,
    «También aparece en: …») que se ve en pantalla; no la usa ningún filtro,
    total ni compra;
  - las 9 «familia por validar» se importan con la familia propuesta y el
    reporte las lista para revisarlas.
- **Códigos de referencia:** ahora admiten un espacio entre partes («703 CURVO»,
  «3604 LENNER»; 5 casos en el catálogo). Validación en el DTO y en el
  administrador; se normalizan espacios repetidos.

**Migración** `20261106120000_reference_family_hint` (revisada; aplicada solo a
la BD de pruebas): columna opcional `references.familyHint` con CHECK de 1 a 200
caracteres.

**Importador** (`src/modules/catalog/catalog-import.ts` y
`src/scripts/import-catalog.ts`; desde `apps/api`: `pnpm build`, luego
`pnpm catalog:import`):
- **Por defecto solo simula** y reporta: familias y referencias nuevas, campos
  vacíos que completaría, conflictos, inactivas y «por validar».
- `--apply` aplica en una transacción y deja una auditoría
  `CATALOG_IMPORTED`. Crea y completa campos vacíos, y **nunca borra ni
  desactiva**.
- Una referencia existente con otra familia u otra descripción se reporta como
  conflicto y se conserva. Solo `--overwrite` la reemplaza (también el nombre de
  una familia).
- La pista de familia siempre sigue al catálogo.
- Un archivo con errores (código inválido, referencia repetida, familia con dos
  nombres) no escribe nada.
- Ejecutarlo dos veces da lo mismo: la segunda vez reporta 0 nuevas y 218 sin
  cambios.
- Usa `DATABASE_URL` de `.env` y solo imprime el nombre de la base y el host.
- Si faltan migraciones, lo dice.

**API.**
- `GET /catalog/references?search=` busca por código o descripción, sin
  importar mayúsculas ni tildes, con el código exacto primero. Se combina con
  `familyId` y devuelve hasta 50 resultados.
- Crear y editar referencias acepta `familyHint`. Las escrituras del catálogo
  siguen siendo solo de ADMIN.
- Utilidades compartidas `shared/search.ts` (`escapeLike`, `foldAccents`),
  usadas también por la búsqueda de clientes.

**Web.**
- «Registrar paquete» usa las listas desplegables de siempre (`CatalogSelectors`
  con `requireFamily`):
  - la familia es obligatoria y se muestra con su número de referencias
    («KALIMA - KIMBAYA (14)»), en orden natural;
  - «Referencia» queda bloqueada («Elige primero la familia») hasta elegir
    familia, y luego lista solo las de esa familia, en orden natural de
    código;
  - si la referencia aparece en otra familia, se muestra «También aparece en:
    …» bajo la lista;
  - encima de la lista de familias hay un cuadro «Buscar por nombre o código».
    Lo escrito (p. ej. «Kim», «puerta», «744») deja en la lista solo las
    familias que coinciden, sin importar mayúsculas ni tildes, y el primer
    renglón dice cuántas coinciden o que ninguna. Vacío, muestra todas. La
    familia ya elegida no se pierde aunque no coincida con lo escrito.
- Las demás pantallas que usan los selectores (cotización, compras, lotes,
  filtros) no cambian.
- Administrador de referencias: códigos con espacio y el campo «También
  aparece en…».

**Pruebas.**
- Suite nueva `catalog-import.e2e-spec.ts` (6 pruebas):
  - el archivo real es válido (23 familias, 218 referencias, 9 por validar);
  - simular no escribe; aplicar crea; repetir no cambia nada;
  - conflictos conservados y reemplazados solo con `--overwrite`;
  - un archivo inválido no escribe;
  - búsqueda;
  - código con espacio y escritura solo de ADMIN.
- API unitarias 43/43; e2e 197/197.
- Navegador a 375 px:
  - catálogo real importado en la BD de pruebas con el script (y una segunda
    ejecución sin cambios);
  - búsqueda «387»; familia KALIMA - KIMBAYA con sus 14 referencias; pista de
    la 177; «Últimas usadas»;
  - sin desbordamiento;
  - limpieza por códigos exactos del CSV (218 referencias, 23 familias,
    usuario, ubicación y acabados de prueba).
- Web: `tsc`, `oxlint` y build.

**Selector descartado (06/11/2026).** Se probó un selector con pestañas,
tarjetas de familia y búsqueda por código. El usuario prefirió volver a las
listas desplegables con la familia obligatoria, y se retiró
(`ReferencePicker`, «Últimas usadas»). Se conservan del API:
- `activeReferences` en `GET /catalog/families`;
- la búsqueda `?search=` (código exacto primero y luego por longitud).

Quedan también las correcciones de pruebas hechas entonces: la suite
`catalog-import` borra todas sus auditorías y la prueba de la lista completa
de `catalog-families` tolera suites en paralelo.

**Pendiente para usar el catálogo.** En la base de desarrollo faltan las
migraciones `20261104120000_quote_manual_price` y
`20261106120000_reference_family_hint`; después de aplicarlas, ejecutar la
simulación y luego `--apply`. Igual en el servidor.

## Almacenes sin pasillo ni burro y traslado de varios paquetes (12/11/2026)

**Objetivo.** La bodega de la 116 manda paquetes completos al almacén del 7
de agosto, que vende todo por sueltos y no recibe de China. Decisiones del
usuario:
- Todos los almacenes trabajan sin pasillo ni burro; esa organización es solo
  de las bodegas.
- El traslado es inmediato (sin estado «en camino») y de paquetes completos.
- Se pueden trasladar varios paquetes en una sola operación.

**Regla.** La define el tipo de ubicación existente, sin migración nueva:
- `WAREHOUSE` (bodega): exige pasillo y burro.
- `RETAIL_STORE` (almacén): rechaza burro.

Todo paquete que llega a un almacén queda abierto en la misma transacción,
con un movimiento `OPENING` después del registro o traslado y un motivo que
lo explica. Aplica a:
- el registro de paquetes;
- la recepción de prerregistros de China;
- el traslado individual;
- el traslado múltiple.

Un paquete abierto que vuelve a una bodega sigue abierto y necesita burro. Los
paquetes cerrados que ya estuvieran en un almacén no se tocan.

**API.**
- `inventory.shared.ts`: `requirePlace` (ubicación activa y burro según el
  tipo) y `storeOpeningReason`.
- `rackId` pasa a ser opcional en el registro, el traslado y la recepción. Lo
  exige o lo rechaza el tipo de ubicación; la cadena vacía cuenta como
  ausente.
- Nuevo `POST /inventory/bundles/transfer` (ADMIN, WAREHOUSE):
  - recibe `{operationKey, bundleIds[1..200], inventoryLocationId, rackId?,
    reason?}`;
  - es todo o nada en una transacción, con las filas bloqueadas en orden;
  - si hay problemas (agotado, reservado, ya en el destino, inexistente), los
    informa todos juntos en `problems` y no mueve nada;
  - claves `bundle-transfer:<key>:<bundleId>` (`:open` para la apertura);
  - un reintento con la misma clave devuelve el resultado guardado (200), y
    con otros datos responde 409;
  - responde `{count, profiles, opened, bundles}`.
- `POST /locations/aisles` rechaza almacenes.

**Web.**
- `LocationSelectors` guarda el tipo de ubicación y oculta pasillo y burro en
  los almacenes, con un aviso.
- `placeReady` y `placePayload` (en `lib/forms.ts`) se usan en el registro, la
  recepción de China y el traslado individual.
- El traslado individual avisa que el paquete queda abierto al llegar a un
  almacén.
- Lectura masiva:
  - para ADMIN y WAREHOUSE, panel «Trasladar los paquetes leídos»
    (`BulkTransferPanel`) con destino, motivo o remisión, revisión y
    confirmación;
  - excluye agotados y los que ya están en el destino, y avisa cuántos
    quedarán abiertos;
  - conserva la clave mientras el resultado sea incierto;
  - «Quitar» por chip para descartar paquetes vecinos leídos por error.

**Pruebas.**
- Suite nueva `retail-store-loose.e2e-spec.ts` (5 pruebas):
  - burro exigido o rechazado según el tipo;
  - pasillos rechazados en almacenes;
  - registro en almacén abierto desde el inicio;
  - traslado de 4 paquetes, 3 abiertos al llegar, con sueltos sumados y
    reintento idempotente;
  - todo o nada con varios problemas y validaciones;
  - traslado individual de ida y vuelta.
- API unitarias 43/43; e2e 202/202; `oxlint` del API y la web; build web.
- Navegador, BD de pruebas:
  - seed `sdui/seed10.mjs` con sucursal 116 (bodega), 7 de agosto (almacén) y
    3 paquetes;
  - lectura manual de los 3 chips y uno inexistente («Quitar»);
  - traslado al almacén: 3 abiertos;
  - resumen del almacén con 60 sueltos;
  - registro con pasillo y burro ocultos;
  - 375 px sin desbordamiento;
  - limpieza con `--clean` por IDs exactos.

**Datos agregados en desarrollo (autorizado por el usuario).** En
`solaluminios_dev` se creó la sucursal `7-AGOSTO` («7 de agosto») con su
almacén `ALM-7-AGOSTO` («Almacén 7 de agosto», `RETAIL_STORE`). Solo se
agregaron registros; el script del scratchpad (`sdui/create-7agosto.mjs`) no
hace nada si ya existen.

**Verificación «Consultar chip → Traslado» (BD de pruebas).**
- La consulta encuentra el paquete aunque el código se escriba en minúsculas;
  un chip inexistente ofrece registrarlo.
- Traslado entre burros de la bodega: el mismo burro queda bloqueado con
  aviso.
- Traslado al almacén: pasillo y burro se ocultan; el paquete queda abierto y
  el historial muestra el traslado (con remisión) y la apertura.
- Volver a trasladar al mismo almacén queda bloqueado.
- Se corrigió la redacción del motivo de apertura, que repetía «almacén
  Almacén…».

**Pantalla blanca en «Consultar chip → Traslado» y traslado de pocos
paquetes (12/11/2026).**
- No se reprodujo con el código actual. Se probó con los datos reales de
  desarrollo mediante un API alterno (puerto 3101) y un usuario temporal
  WAREHOUSE (luego ADMIN):
  - paquete cerrado y paquete abierto;
  - escritorio y 375 px;
  - el usuario se borró por ID y sin movimientos;
  - no se confirmó ningún traslado.
- Causa probable: una pestaña abierta desde antes de los cambios, con la
  recarga en caliente de Vite en estado inconsistente.
- `ViewErrorBoundary` envuelve cada pantalla de `App.tsx`: si una falla, en
  vez de quedar en blanco muestra el mensaje con «Intentar de nuevo» e «Ir al
  inicio», y lo registra en la consola.
- La pestaña «Traslado» del paquete (`TransferForm`) usa ahora
  `BulkTransferPanel` en modo `embedded`:
  - lista «Este paquete» y permite agregar otros por chip (pistola en modo
    teclado o escrito, con Enter);
  - avisa chips repetidos, inexistentes o agotados;
  - permite quitar paquetes;
  - un paquete solo también se traslada por `POST /inventory/bundles/transfer`.
- Verificación en la BD de pruebas:
  - un paquete al almacén: quedó abierto, con traslado y apertura en el
    historial;
  - dos paquetes juntos a otro burro: después figuran como «ya están en el
    destino»;
  - sin errores de consola.
- Web: `tsc`, `oxlint` y build.

## QA exploratorio de usuario y correcciones (12/11/2026)

**Sesión de QA.** En la BD de pruebas, con el script `sdui/seed11.mjs`
(base, http y clean; limpieza por IDs y restauración de ajustes):
- 6 usuarios de todos los roles, sucursales 116 y 7 de agosto, catálogo,
  compras y precios, y 11 paquetes.
- Se recorrieron como usuario: registro, consulta, lectura masiva y
  traslado, operaciones, ventas (descuentos, precio manual, conversión,
  reserva, cancelación), despachos en almacén y en bodega, permisos,
  administración, 375 px y corte del API.
- Sin errores 500.

**Correcciones de los hallazgos importantes.**
1. **Doble clic al guardar una cotización creaba dos.** `QuoteView` atiende
   una solicitud a la vez (`once`, con ref) en guardar, convertir, crear
   cliente y cancelar.
2. **Descuento por renglón sin tope.** `SELLER_LINE_DISCOUNT_LIMIT` = 3 %
   para vendedores.
   - Más solo con precio manual, porque el administrador autoriza el renglón
     con su descuento.
   - Un renglón guardado antes con más se conserva si no cambia.
   - ADMIN no tiene tope.
   - La pantalla explica la regla.
   - Las pruebas que usaban 10 % con SALES pasan a 3 %.
3. **Precios con separador de miles.** `parseMoney` (`lib/numbers.ts`, con
   pruebas en `scripts/numbers.test.mts`) acepta «12.000», «$ 1.500» y
   «1.500,50», en el precio manual, el costo estimado y la aprobación del
   administrador.
   - Mensaje claro cuando el valor no es válido.
   - El motivo por el que no se puede guardar se muestra junto al botón (antes
     solo era un `title`).
   - El descuento global y el de renglón muestran su error.
4. **Límites por IP.** El inicio de sesión pasa de 5 a 30 por minuto y el
   límite general de 120 a 600, porque una sucursal comparte IP. El bloqueo
   por cuenta (5 fallos → 15 min) no cambia.
   - Mensaje 429 en español.
   - El cliente web traduce los mensajes técnicos de validación
     (`friendlyValidation`: «Paquete 2: La cantidad…»).
5. **Cantidades absurdas.** El registro tiene tope de 1.000.000 en pantalla.
   Más de 1.000 perfiles pide confirmar una vez. El DTO da el mensaje en
   español.
6. **Clientes duplicados.** No se repite un NIT en cualquier formato (se
   ignoran puntos, espacios y el dígito tras el guion), al crear ni al
   editar. Respuesta 409 con el nombre del cliente existente; los clientes
   sin NIT no se comparan.

Además: concordancia y separador de miles en el panel de traslado.

**Pruebas.**
- API: unitarias 43/43; e2e 204/204 (nuevas: tope por renglón en
  `quote-discounts` y NIT duplicado en `customers-search`); `oxlint`.
- Web: `tsc`, `oxlint`, `pnpm test` (chafon 7/7, numbers 14/14) y build.
- Navegador (BD de pruebas):
  - «Para guardar: Elige la forma de pago»;
  - aviso de 10 % por renglón;
  - «12.000» → $120.000;
  - triple clic → una sola cotización;
  - NIT duplicado rechazado;
  - aprobación con «1.800»;
  - 2.000.000 frenado y 999.999 confirmado;
  - 32 inicios de sesión → 429 con mensaje en español.

**Notificaciones.** El API las tiene activas (`/push/config` entrega la
llave pública) y las 9 pruebas e2e de push pasan con un emisor simulado. En
el navegador integrado el permiso está bloqueado y la app lo explica. La
entrega real a un celular no se verificó.

## Forma de pago al convertir, no al cotizar (13/11/2026)

**Problema.** Una cotización puede ser solo una consulta, así que la forma de
pago pasa a ser **opcional en la cotización** y **obligatoria al convertirla
en orden de venta**. No hace falta migración: las columnas ya admitían NULL.

**API.**
- `SaveQuoteDto.paymentMethod` es opcional.
- `ConvertQuoteDto` acepta `paymentMethod` y `paymentTerms` opcionales.
  - Al convertir se usa la forma enviada o la guardada en la cotización.
  - Si no hay ninguna, responde 400: «Elige la forma de pago para convertir
    la cotización en orden de venta».
  - Lo elegido también queda guardado en la cotización, y la auditoría
    `CONVERTED` registra la forma de pago.
  - Abono y crédito siguen naciendo con pago pendiente.
- El PDF de una cotización sin forma de pago omite esa línea.

**Web.**
- El campo de la cotización se llama «Forma de pago (opcional)», con la
  opción «Por definir». Ya no bloquea el guardado.
- La cabecera muestra «por definir (se elige al convertir en orden de venta)».
- «Convertir en orden de venta» en una cotización sin forma de pago abre un
  paso con forma (obligatoria) y condiciones, con la sugerencia según la
  forma elegida.
- Si la cotización ya tiene forma de pago, convierte directo, como antes.

**Pruebas.**
- `sales-dispatch`: una cotización sin forma de pago se guarda y no se
  convierte (400); con una forma inválida también responde 400; con
  forma y condiciones se convierte y la cotización las conserva.
- Se quitó la aserción antigua que exigía la forma de pago al cotizar.
- API: unitarias 43/43, e2e 204/204 y `oxlint`. Web: `tsc`, `oxlint` y build.
- Navegador (BD de pruebas, `seed11` con limpieza):
  - cotización guardada sin forma de pago, con cabecera «por definir»;
  - el paso de conversión exige elegir;
  - con Abono y «Anticipo del 50 %», doble clic → una sola orden
    (OV-010164) con pago pendiente.

## Aviso al vendedor cuando el administrador responde (13/11/2026)

**Objetivo.** El proceso de solicitudes (descuento global y precio manual) no
cambia. Ya existía un push «Respondieron tu solicitud…», pero solo llega con
la app compilada y el dispositivo suscrito. Ahora el vendedor también se
entera dentro de la app.

**Migración nueva:** `20261113120000_request_answer_seen`.
- Agrega `quote_discount_requests."requesterSeenAt"` (TIMESTAMPTZ, nulo) y
  el índice (`requestedById`, `requesterSeenAt`).
- Las solicitudes ya respondidas se marcan vistas en su `resolvedAt`, para no
  anunciarlas de nuevo.
- Se verificó con `prisma migrate diff` (sin diferencias) en la BD de
  pruebas.
- **Pendiente aplicarla en desarrollo y en el servidor** (`prisma migrate
  deploy`).

**API.**
- Push con el resultado: `discount-approved`, `discount-rejected`,
  `price-approved` y `price-rejected`. Se conservan los `*-resolved` para
  avisos ya encolados.
- `GET /sales/request-updates` (ADMIN, SALES) devuelve las respuestas no vistas
  de las solicitudes del usuario de la sesión: cuántas y las 20 más recientes,
  con cotización, cliente, estado, quién respondió y motivo.
- `POST /quotes/:id/request-updates/seen` las marca vistas. Solo actúa sobre
  las del propio usuario y repetirlo no cambia nada.

**Web.**
- `lib/requestUpdates.ts` las carga cada minuto, al volver a la ventana y al
  marcarlas vistas.
- Contador en «Ventas» del menú.
- Aviso «Tienes N respuestas nuevas a tus solicitudes» (`RequestUpdatesNotice`)
  en Inicio y en Ventas:
  - aprobado: «Descuento global de 5 % aprobado por …: ya quedó aplicado»;
  - rechazado: «… rechazado por …: «motivo»»;
  - con «Ver cotización».
- Al abrir la cotización, sus respuestas quedan vistas y el aviso desaparece.
- Textos push en `sw.ts`, discretos para la pantalla bloqueada.

**Pruebas.**
- Nueva e2e en `quote-discounts`:
  - push aprobado y rechazado;
  - aviso con motivo, visible solo para el vendedor;
  - otro vendedor no puede marcarlo como visto;
  - visto al abrir;
  - WAREHOUSE recibe 403.
- Se actualizaron los tipos en `quote-discounts` y `quote-manual-price`.
- API: unitarias 43/43, e2e 205/205 y `oxlint`. Web: `tsc`, `oxlint` y build.
- Navegador (BD de pruebas, `seed11` con limpieza):
  - la vendedora pide 5 % y un precio manual;
  - la administradora aprueba el descuento y rechaza el precio con motivo;
  - la vendedora ve «2» en Ventas y las dos respuestas en Inicio;
  - «Ver cotización» limpia el contador y el aviso;
  - el outbox tiene `discount-approved` y `price-rejected`.

## Cotizaciones de Detal y Ventanería (17/11/2026)

**Decisiones del usuario.**
- Ensamble e instalación **sin IVA** y **sin descuentos**.
- Sin tope, pero desde $1.000.000 se pide confirmar.
- **No cuentan en la base de comisión.**
- La lista de cotizaciones marca las que tienen mano de obra.
- Las cotizaciones existentes quedan como Detal.

**Migración** `20261117120000_quote_sale_type_services`:
- Enum `SaleType` (RETAIL/WINDOWS).
- En `quotes` y `sales_orders`: `saleType` (por defecto RETAIL) y
  `assemblyAmount`/`installationAmount` (decimal, por defecto 0).
- CHECK `*_services_valid`: valores ≥ 0, y RETAIL ⇒ ambos en 0.
- Los valores existentes no cambian.

**API.**
- `documentTotals(lines, services)`: total = Σ líneas + ensamble +
  instalación. El servicio es obligatorio en la firma, así que el compilador
  obliga a pasarlo en guardar, recalcular, aplicar el descuento global y
  proyectar la solicitud (`servicesOf`).
- `saleOf`: Detal con servicios responde 400; no se descarta en silencio.
- La conversión copia la modalidad y los servicios a la orden. Los servicios
  no son renglones, así que no se reservan ni se despachan.
- El PDF agrega el bloque «SERVICIOS DE VENTANERÍA (SIN IVA, SIN DESCUENTO)»
  y separa materiales, IVA de materiales, ensamble e instalación.
- La base de comisión sigue siendo subtotal − descuentos.

**Web.**
- Selector de modalidad.
- Tarjeta «Mano de obra (Ventanería)» con `parseMoney`.
- Pasar a Detal limpia los valores con un aviso visible.
- Confirmación desde $1.000.000.
- Vista previa con servicios; `totalsParts` los muestra.
- Marca «Ventanería · con mano de obra» en la lista.
- Modalidad visible en la cotización y en la orden («no se despacha»).

**Pruebas.**
- `pricing.spec`: servicios sin IVA ni descuento.
- `sales-pdf.spec`: bloque de servicios, solo los cobrados.
- e2e en `quote-discounts`:
  - Detal con servicios responde 400;
  - el descuento global de 3 % no toca los servicios;
  - la aprobación conserva el total con servicios;
  - la orden hereda modalidad y servicios, con solo los renglones de
    material;
  - CHECK en la BD.
- Navegador:
  - COT con ensamble $150.000 e instalación $1.200.000 (pidió
    confirmación): total $1.439.285,11, igual en la vista previa y en el
    servidor;
  - pasar a Detal mostró el aviso;
  - la orden conservó los servicios.

## Solicitud de materiales Ventas → Bodega → 7 de agosto (17/11/2026)

**Decisiones del usuario.**
- Paquetes completos, que pasan a sueltos al enviarse al almacén.
- Los bodegueros preparan por **turnos**; Ventas puede cambiar al
  responsable.
- El 7 de agosto tiene una tarea para marcar el pedido como recibido.
- El material queda disponible en el almacén **desde que sale** de bodega.

**Diseño.** Es un flujo propio, porque el despacho de ventas asume salidas
parciales por línea de orden y «preparado = autorizado». Reutiliza:
- `stock_reservations` y su trigger por paquete;
- `matchBundle` (referencia, color, origen, proveedor, ubicación);
- `moveBundle`, extraída de los traslados (TRANSFER y apertura en el
  almacén);
- tareas y outbox.

**Migración** `20261117130000_material_requests`. Se generó con
`prisma migrate diff` y se le agregaron reglas propias:
- tablas `material_requests`, `material_request_lines` y
  `material_request_picks`;
- secuencia `material_request_number_seq` (`SM-000001`);
- `TaskKind` + `MATERIAL_REQUEST`/`MATERIAL_RECEPTION`, con
  `tasks.materialRequestId` (único por solicitud y tipo);
- `stock_reservations.salesOrderLineId` pasa a admitir NULL, más
  `materialRequestLineId`, con CHECK «exactamente uno»;
- `inventory_movements.materialRequestId`;
- CHECK de coherencia de estados, origen ≠ destino, cantidades > 0 y
  longitudes;
- los datos existentes no cambian.

**API** (`modules/material-requests`).
- `GET /material-requests/workers?sourceLocationId` da los bodegueros de esa
  bodega y a quién le toca. El turno se calcula con la última solicitud de la
  misma bodega, con un bloqueo de asesoría para que dos envíos simultáneos no
  le lleguen a la misma persona.
- `POST /material-requests` crea y envía. El origen es una bodega y el
  destino un almacén.
  - No mueve ni reserva nada.
  - Crea la tarea `MATERIAL_REQUEST` y el push `material-request-assigned`.
  - Es idempotente con `operationKey`.
- Lista y detalle con alcance por rol: ADMIN todo; SALES las propias;
  WAREHOUSE las que prepara o recibe y las de su ubicación. El detalle trae
  solicitado / preparado / despachado / pendiente por renglón, sugerencias de
  paquetes libres (sueltos primero) y permisos.
- `POST :id/picks` (bodeguero asignado o ADMIN):
  - por chip, o sueltos de un paquete abierto por id;
  - valida con `matchBundle`;
  - rechaza paquetes con reservas;
  - reserva el paquete **completo**;
  - lo preparado puede superar lo pedido, y se avisa cuánto sobra.
  `POST :id/picks/:pickId/remove` libera la reserva.
- `POST :id/ship` (idempotente):
  - verifica cantidad, ubicación y reserva de cada paquete;
  - consume las reservas;
  - registra TRANSFER y OPENING con `materialRequestId`;
  - completa la tarea de preparación;
  - crea la tarea `MATERIAL_RECEPTION` para el personal del almacén, por
    turnos (o para quien la pidió si no hay personal);
  - envía push a quien recibe y a quien la pidió.
- `POST :id/receive` (personal del almacén o ADMIN; nota opcional) completa
  la tarea y avisa a quien la pidió.
- `POST :id/assignee` y `POST :id/cancel`: solo quien la creó o ADMIN, antes
  de la salida. Cancelar libera las reservas y cancela la tarea.
- Las tareas de estos tipos no se cierran con la ruta genérica (409).

**Web.**
- Menú «Solicitudes a bodega» y mosaico «Solicitudes» en Inicio (para
  celular).
- `MaterialRequestsView`: pestañas por estado.
- `MaterialRequestView`:
  - crear: bodega y almacén preseleccionados cuando hay uno, bodeguero por
    turno («(turno)») cambiable, fecha límite, renglones con catálogo, origen,
    proveedor opcional y disponibilidad en la bodega;
  - detalle: preparar por chip o «Tomar sueltos», quitar, confirmar salida,
    recibir con novedades, cambiar responsable y cancelar.
- `TaskCard` con «Preparar solicitud» y «Revisar y marcar recibido».
- Textos push en `sw.ts`.

**Pruebas.**
- Nueva `material-requests.e2e-spec.ts` (7 pruebas):
  - turnos e idempotencia;
  - validaciones y alcance;
  - cambio de responsable;
  - preparación (origen, material, inexistente, repetido, excedente,
    reservado, sueltos, quitar);
  - salida concurrente con la misma clave: un solo TRANSFER y OPENING por
    paquete, reservas consumidas, `ledgerProblems` vacío, tareas y push;
  - recepción;
  - cancelación y el CHECK de reservas.
- Crea su paquete de China con su lote directamente, sin tocar el ajuste
  global del proveedor de China, que revisa la suite `sales-dispatch` en
  paralelo.
- API: unitarias 45/45, e2e 213/213 (26 suites) y `oxlint`. Web: `tsc`,
  `oxlint`, `pnpm test` y build.
- Navegador (BD de pruebas, `seed11` con limpieza ampliada):
  - SM-000007 de 50 perfiles, sin chips, asignada por turno;
  - el bodeguero rechazó un chip de China, no sumó la lectura repetida y
    preparó 60 de 50;
  - doble clic al confirmar → un solo TRANSFER y OPENING por paquete;
  - la cotera recibió la tarea y la marcó recibida con nota;
  - a 375 px sin desbordes.
- Un intento intermedio de la prueba creó el ajuste global del proveedor de
  China. Al limpiar, quedaron restos de una ejecución fallida de
  `sales-dispatch` (sufijo `855BB9D1`). Se borraron solo sus dos filas de
  `settings`; sus demás registros siguen en la BD de pruebas.

**Pendiente.** Aplicar las migraciones `20261117120000` y `20261117130000` en
desarrollo y en el servidor (`prisma migrate deploy`).

**Pendientes de QA (no corregidos).**
- Contraseñas solo con regla de longitud; no hay cambio de contraseña.
- Avisos viejos que no se limpian.
- Colores en minúscula en incidencias.
- Sueltos sin separar por origen en Resumen.
- No probados: pistola y lectores físicos, entrega real de push, iPhone,
  PDF y recepción de China.

**Pendientes.**
- No hay pantalla para crear ubicaciones: el almacén del 7 de agosto debe
  crearse con tipo `RETAIL_STORE`, porque el tipo no se edita.
- El resumen no separa los sueltos por origen. Las reservas y despachos sí
  los separan.

## Exportación a Excel de ventas para comisiones (17/11/2026)

**Decisiones del usuario.** Solo el administrador exporta. La comisión la
calculan ellos; el archivo trae la base. La segunda hoja trae el detalle de
cada renglón. Las órdenes canceladas se incluyen, marcadas en rojo.

**API.**
- `GET /sales-orders/export` (`@Roles('ADMIN')`, declarada antes de
  `sales-orders/:id`) acepta los mismos filtros que la lista y el resumen
  (`OrderListQueryDto`: vendedor, desde, hasta, pago, estado) y devuelve un
  `.xlsx` con nombre `ventas[_vendedor]_<desde|inicio>_a_<hasta|hoy>.xlsx`.
- `sales-export.ts` genera el libro con ExcelJS 4.4.0 (nueva dependencia del
  API, versión fija):
  - «Órdenes»: una fila por orden con vendedor, quién la convirtió, cliente y
    NIT, modalidad, forma y estado de pago, estado de la orden, cotización,
    materiales antes de descuentos, descuentos, **base de comisión** (sin IVA,
    sin ensamble ni instalación), IVA, ensamble, instalación, total y motivo
    de cancelación;
  - «Renglones»: una fila por renglón con referencia, color, origen,
    proveedor, cantidad, precio (y si fue manual), descuentos, base, IVA y
    total;
  - «Resumen»: filtros usados, quién generó el archivo y los totales por
    vendedor de `ordersSummary` (sin canceladas, salvo filtro «Cancelada»);
  - montos como celdas numéricas con formato de pesos; fechas a la hora de
    Bogotá; encabezado fijo con autofiltro; canceladas con fondo rojo en
    «Órdenes» y «Renglones».
- Tope de 10.000 órdenes por archivo: por encima responde 400 pidiendo acotar
  fechas.
- CORS expone `Content-Disposition` para que la web lea el nombre del archivo
  (también aplica al PDF).

**Web.** Ventas → Órdenes (administrador): botón «Exportar a Excel» bajo los
filtros. `DownloadPdfButton.tsx` ahora exporta un `DownloadButton` genérico.

**Pruebas.**
- `sales-export.spec.ts` (6): hojas y orden, montos numéricos, hora de
  Bogotá, rojo solo en canceladas, texto con «=» queda como texto, resumen.
- `sales-commissions.e2e-spec.ts`: exportación filtrada por vendedor y día,
  cancelada en rojo, renglones, resumen, 400 por fechas invertidas y 403 para
  SALES.
- API: unitarias 51/51, e2e 214/214 (26 suites), `oxlint` y build. Web:
  `tsc`, `oxlint`, `pnpm test` y build.
- Navegador (BD de pruebas, administrador temporal creado y borrado): descarga
  sin filtros (12 órdenes, 6 canceladas en rojo) y con filtro de vendedor; a
  375 px sin desbordes.
- `pnpm audit`: ExcelJS solo añade un aviso moderado de `uuid@8` (funciones
  v3/v5/v6 con buffer, que ExcelJS no usa).

## Catálogo de accesorios (17/11/2026)

**Decisiones del usuario.** Dos familias, «Accesorios» y «Accesorios Yale».
El código de cada accesorio es interno e inventado; en pantalla se ve el
código del proveedor o, si no tiene, solo la descripción. Se guarda la marca.
Alcance: **solo catálogo**. Venderlos o inventariarlos queda pendiente de
definir color y unidad (unidad, metro o rollo).

**Cambio de alcance explícito.** AGENTS.md describe la referencia como perfil.
Los accesorios entran como referencias de familias de tipo `ACCESSORY` y no
participan en operaciones. No se añadió Product, SKU ni unidad.

**Migración `20261117140000_accessory_catalog`** (aditiva; aplicada en la BD
local de desarrollo el 17/11/2026):
- enum `ProductKind` (`PROFILE`, `ACCESSORY`);
- `product_families.kind`, por defecto `PROFILE`, así que las familias
  existentes no cambian;
- `references.supplierCode` (puede repetirse; conserva ceros iniciales) y
  `references.brand`.

**API.**
- `catalog-kind.ts`: `withFamilyKind`, `isAccessory` y el mensaje común.
- Rechazan referencias de accesorios (400): registro de paquetes, prerregistro
  de China, lotes de apertura, compras, cotizaciones y solicitudes de
  materiales.
- Catálogo:
  - la búsqueda incluye código de proveedor y marca;
  - las referencias aceptan `supplierCode` y `brand` al crear y editar;
  - las familias aceptan `kind` al crearse; no se cambia después.
- Importador: columnas opcionales `familyKind,supplierCode,brand`. Un valor
  vacío no borra nada. Un código de proveedor o una marca distintos son
  conflicto, y el tipo de una familia existente solo cambia con `--overwrite`.

**Datos.**
- `prisma/data/catalog-accessories.csv`, generado del libro
  `Catalogo_Accesorios_Solualuminios.xlsx`:
  - 100 en ACCESORIOS (`ACC-001`…`ACC-100`) y 28 en ACCESORIOS-YALE
    (`YALE-001`…`YALE-028`), en el orden del libro;
  - 61 sin código de proveedor.
- Cargado en la BD local con
  `pnpm catalog:import --file prisma/data/catalog-accessories.csv --apply`.
  Una segunda corrida da 0 cambios.
- Notas del libro conservadas tal cual:
  - UA-138 y UA138 están por validar;
  - las filas 91 y 97 se consolidaron;
  - hay erratas de origen, como «DUMI SENCIILA» y «NAYLON».

**Web.**
- `CatalogSelectors` no ofrece familias ni referencias de accesorios, así que
  quedan fuera de todos los selectores operativos.
- Administración → Familias: columna Tipo y tipo al crear.
- Administración → Referencias: código del proveedor o «Sin código», con el
  código interno en pequeño; marca junto a la descripción; edición del código
  de proveedor y la marca; búsqueda por esos campos.
- `referenceLabel(ref, accessory)` arma la etiqueta sin el código interno.

**Pruebas.**
- `catalog-accessories.e2e-spec.ts` (6): archivo real válido; importación
  idempotente; conflictos y tipo; búsqueda; rechazo en paquetes y
  cotizaciones; creación de familia y edición.
- API: unitarias 51/51, e2e 220/220 (27 suites), `oxlint` y build. Web:
  `tsc`, `oxlint` y build.
- Navegador sobre la BD local (API aparte en el puerto 3101): Referencias
  muestra «S38312F · BISAGRA REVERSIBLE · PRODUCTOS EUROPEOS» y «Sin código ·
  BRAZOS DE 8"». Los filtros de Paquetes no ofrecen accesorios.

**Pendiente.**
- ~~En el servidor: `prisma migrate deploy` y la importación del CSV~~
  (hecho el 18/11/2026; ver «Despliegue en producción»).
- Para venderlos: color (o «sin color»), unidad (unidad, metro o rollo) y
  cómo se muestran en cotizaciones y PDF.

## Rol Facturación (18/11/2026)

**Decisiones del usuario.**
- La factura electrónica se hace en otro software; la app solo centraliza la
  información.
- El vendedor marca «Requiere facturación» al convertir la cotización o
  después en la orden.
- Hay una sola persona de facturación.
- Al marcarla, el cliente necesita NIT o cédula y correo.
- El número de factura es obligatorio al marcar la orden como facturada.

**Migración `20261118120000_order_billing`** (aditiva; aplicada en la BD local
de desarrollo el 18/11/2026):
- `UserRole.BILLING` y `TaskKind.BILLING`;
- en `sales_orders`: `requiresBilling`, `billingRequestedAt`, `invoiceNumber`,
  `billedAt` y `billedById`, más un índice por `(requiresBilling, billedAt)`;
- `tasks.salesOrderId`, único por `(salesOrderId, kind)`;
- CHECK `tasks_sales_order_link` y `sales_orders_billing_valid`. La factura
  solo existe si se requiere, y número, fecha y autor van juntos.

**API.**
- `RolesGuard`: BILLING, como CHINA_OPERATOR, solo entra a rutas que lo
  nombran. Se añadieron roles explícitos a las lecturas de tareas y a
  `push/config`. No ve inventario, cotizaciones, resumen ni usuarios.
- Rutas:
  - `GET /sales-orders`, `/:id` y `/:id/pdf` admiten BILLING, que solo ve
    las órdenes con `requiresBilling`;
  - filtro `billing=PENDING|BILLED`;
  - `PATCH /sales-orders/:id/billing {required}` (ADMIN, SALES dueño);
  - `POST /sales-orders/:id/invoice {invoiceNumber}` (ADMIN, BILLING):
    completa la tarea y avisa al vendedor;
  - `PATCH /customers/:id/billing-data {taxId, email}`: solo esos dos campos.
- `ConvertQuoteDto.requiresBilling`. Sin NIT y correo del cliente responde
  400 y no crea la orden.
- Asignación de la tarea:
  - al único usuario activo de facturación;
  - si hay varios, por turno;
  - si no hay ninguno, al administrador activo más antiguo, con una nota en
    la tarea.
- Desmarcar antes de facturar cancela la tarea y avisa a facturación. Volver
  a marcar reabre la misma tarea. No se desmarca una orden ya facturada (409).
- Cancelar la orden:
  - sin factura, cancela la tarea;
  - ya facturada, crea una tarea GENERAL «Anular factura …» para facturación,
    con aviso.
- El mismo número de factura dos veces no cambia nada; uno distinto da 409.
- Avisos: `billing-requested`, `billing-cancelled`, `billing-void-needed` y
  `order-billed`.
- El Excel de comisiones suma las columnas «Requiere facturación», «N° de
  factura» (o «Pendiente») y «Facturada el».

**Web.**
- Rol «Facturación» con menú propio (Inicio, Facturación y Tareas) y vista
  `BillingView`, con las pestañas «Por facturar» y «Facturadas».
- Orden:
  - tarjeta «Facturación electrónica», con la casilla «Requiere facturación»
    para el vendedor o el administrador y el registro del número de factura
    para facturación;
  - si faltan datos del cliente, los pide ahí mismo;
  - facturación no ve las acciones de confirmar, despachar, cobrar ni
    cancelar.
- Conversión: el diálogo siempre se abre (forma de pago precargada) e incluye
  la casilla, con NIT y correo si faltan.
- Lista de órdenes: etiquetas «Por facturar» y «Factura FE-…».
- Tarea BILLING: «Ver orden y facturar».

**Pruebas.**
- `order-billing.e2e-spec.ts` (5): datos del cliente obligatorios; tarea
  asignada; alcance de facturación (403 o 404 fuera de sus órdenes); factura
  idempotente y 409; anulación al cancelar una orden facturada; marcar,
  desmarcar y reabrir; tareas propias.
- `sales-export.spec.ts`: columnas de facturación (7 en total).
- API: unitarias 52/52, e2e 225/225 (28 suites), `oxlint` y build. Web:
  `tsc`, `oxlint`, `pnpm test` y build.
- Navegador (BD de pruebas, `seed11` con un usuario de facturación, ya
  limpiada):
  - la vendedora convirtió COT-016292 con «Requiere facturación»; pidió el
    correo y dejó el NIT precargado;
  - facturación vio solo su menú y la tarea, descargó el PDF de OV-014439 y
    registró FE-20931;
  - la vendedora ve «Factura FE-20931»;
  - a 375 px sin desbordes.

**Pendiente.**
- Crear el usuario real con rol Facturación (Administración → Usuarios).
- ~~En el servidor: `prisma migrate deploy`~~ (hecho el 18/11/2026).

## Disponibilidad por ubicación en la cotización (18/11/2026)

**Problema.** La 177 negro pintura mostraba «Disponible China: 18 perfiles»
a Wesales, cuya ubicación es Bodega de prueba. Los 18 estaban en Almacén 7 de
agosto (1 paquete, lote China). `GET /sales/availability` sin
`inventoryLocationId` sumaba todas las ubicaciones. La orden se reserva en una
sola ubicación al confirmarla, así que el sistema no reservaba lo que no hay,
pero la cifra de la cotización confundía. No hubo error de datos.

**API.** Sin cambios en el contrato: cada grupo (origen + proveedor)
conserva sus totales y agrega `locations` con `id`, `name`, `type`,
`bundles`, `physical`, `reserved` y `available`. Las ubicaciones se ordenan
de mayor a menor disponible.

**Web (cotización).**
- La cifra principal es la de la ubicación predeterminada del vendedor:
  «Disponible China en Bodega de prueba (tu ubicación): 0 perfiles».
- El resto aparece aparte: «En otras ubicaciones: Almacén 7 de agosto: 18».
- **Aviso** cuando la cantidad pedida supera lo que hay en su ubicación:
  - si hay en otras ubicaciones: se reserva en una sola; elegir la ubicación
    al confirmar o pedir un traslado;
  - si no hay en ninguna: la orden quedaría pendiente de abastecimiento.
- **Sin ubicación predeterminada** (p. ej. un administrador): el total, con
  el desglose entre paréntesis.
- El origen desconocido se cuenta en el mismo alcance.

**Archivos.** `sales/reservations.service.ts`; `web/lib/commerce.ts`
(`locations`, `availableByLocation`); `web/views/QuoteView.tsx`; `App.css`
(`.stock-warning`); `test/sales-dispatch.e2e-spec.ts`.

**Pruebas.**
- e2e `sales-dispatch`: 27/27. Comprueba el desglose filtrado (solo esa
  ubicación) y sin filtro (la suma por ubicación cuadra con el grupo).
- API: unitarias 52/52, `oxlint` y build. Web: `tsc` y `oxlint`.
- **Navegador** (BD de desarrollo, vendedor temporal en Bodega de prueba;
  se abrió una cotización sin guardar y el vendedor se borró por su id):
  - 177 negro pintura: tu ubicación 0, Almacén 7 de agosto 18;
  - con 5 perfiles aparece el aviso;
  - sin ubicación: «18 perfiles (Almacén 7 de agosto: 18)»;
  - a 375 px sin desbordes.

## Despliegue en producción (18/11/2026)

Lo hizo el usuario en el servidor (`/srv/solaluminios`, base
`solaluminios_prod`, commit `b427d499`). Aquí se resume la salida que pegó.

**Migraciones** (`prisma migrate deploy`): se aplicaron
`20261106120000_reference_family_hint`, `20261113120000_request_answer_seen`,
`20261117120000_quote_sale_type_services`, `20261117130000_material_requests`,
`20261117140000_accessory_catalog` y `20261118120000_order_billing`. El
resultado fue «Database schema is up to date».

**Comprobación:** la página responde HTTP 200 y `/api/tasks` sin sesión
responde 401.

**Catálogo** (`pnpm catalog:import` desde `apps/api`; primero simulación,
luego `--apply`). Producción no tenía familias ni referencias: no hubo
conflictos.
- **Perfiles** (`catalog-references.csv`): 23 familias y 218 referencias
  nuevas. Las 9 «por validar» (177, 413, 1122, 1123, 840, 3709, T166, 315,
  T237) entraron con la familia propuesta.
- **Accesorios** (`catalog-accessories.csv`): 2 familias (ACCESORIOS y
  ACCESORIOS-YALE) y 128 referencias.
- Una segunda corrida dio «0 nuevas, 218 sin cambios».

**Pendiente en producción.**
- Crear el usuario de Facturación.
- Revisar la ubicación predeterminada de cada vendedor: de ella depende la
  disponibilidad que muestra la cotización.
- Validar las 9 referencias «por validar».

## Base limpia para arrancar en producción (18/11/2026)

**Decisión del usuario:** en una semana, arrancar con una base sin pruebas,
solo con el catálogo. Opción elegida: base nueva. La actual se renombra a
`solaluminios_pruebas` y se conserva; no se borra tabla por tabla.

**Hallazgo.** No hay pantallas para crear acabados, sucursales, ubicaciones,
pasillos ni burros (solo `POST` del API). Una base vacía los perdería.

**Script nuevo `pnpm structure:copy`** (`src/scripts/copy-structure.ts`):
- copia esas cinco tablas desde otra base del mismo servidor, con sus mismos
  ids; ninguna tiene relación con usuarios;
- por defecto solo simula; `--apply` aplica en una transacción y deja la
  auditoría `STRUCTURE_COPIED`;
- solo copia lo activo;
- `--exclude-branch` y `--exclude-location` dejan fuera la estructura de
  prueba; un código inexistente da error;
- se niega a aplicar sobre la misma base o sobre una que ya tenga estructura;
- solo imprime nombres de base, nunca credenciales.

**Guía:** `docs/deploy/base-limpia.md`:
- días antes: desplegar, revisar con la simulación, anotar la configuración;
- el corte: detener, respaldar, renombrar, crear, migrar, catálogo,
  estructura, administrador con `read -s`, iniciar y configurar en la app;
- cómo volver atrás.

**Ensayo local completo** (PostgreSQL 18; la base de desarrollo hizo de
producción actual y solo se leyó):
- renombrar con conexiones cerradas y crear con el mismo dueño, codificación
  y configuración regional;
- 20 migraciones y los dos catálogos;
- la simulación de `structure:copy` mostró 6 acabados activos, omitió el
  inactivo y rechazó un código inexistente;
- `--apply` excluyendo `TEST-C7923B31` copió solo 7 de agosto;
- en una segunda base, la copia de pasillos y burros conservó sus relaciones;
- una segunda aplicación y origen igual a destino se rechazaron;
- `create-admin` creó uno y rechazó el segundo;
- resultado: solo catálogo (25 familias, 346 referencias), 6 acabados, una
  sucursal, 1 usuario y 3 auditorías; contadores de numeración en cero;
- **navegador** (API apuntando a la base del ensayo): inicio de sesión
  correcto; Registrar paquete ofreció las 23 familias de perfiles, los 6
  acabados y solo 7 de agosto; Ventas, «Sin cotizaciones»;
- después se borraron las tres bases del ensayo y se quitó la entrada
  temporal de `.claude/launch.json`.

**Pendiente.**
- Desplegar el commit con `structure:copy` antes del corte.
- Pasar a los CSV las correcciones del catálogo antes del corte.

## Manual de usuario: Ventas (18/11/2026)

El usuario pidió manuales en PDF: primero Ventas, luego Bodega y Administración.

- **Entregado:** `docs/manual/Manual-Ventas.pdf`, de 29 páginas. Fuente en
  `manual-ventas.html` con estilos compartidos en `assets/manual.css`; cómo
  regenerarlo, en `docs/manual/README.md`.
- **Contenido:**
  - ingreso, menú y celular;
  - consulta de inventario;
  - cotizaciones, con disponibilidad por ubicación, precio manual y descuentos;
  - órdenes: conversión, reserva, pago y facturación;
  - despachos, solicitudes a bodega, tareas y preguntas frecuentes.
- **Pantallazos** (41, en `docs/manual/img`):
  - tomados con Edge sin ventana, nítidos y del mismo tamaño;
  - la captura del panel del navegador recortaba la imagen por el escalado al
    125 %;
  - en una base local de demostración, `solaluminios_ensayo_manual`: catálogo
    real y personas, clientes y proveedores ficticios;
  - las capturas que requieren un celular o hardware real quedan marcadas como
    «Pantallazo pendiente».
- **Base de demostración:** se conserva para los manuales de Bodega y
  Administración; se borra al terminarlos.

**Manual de Bodega** (`Manual-Bodega.pdf`, 27 páginas, 33 pantallazos
`bodega-*`):
- registrar paquetes: inventario existente o entrada nueva, la lista por
  guardar y el guardado definitivo;
- consultar y operar un paquete: abrir, salida, traslado e historial (los
  ajustes son del administrador);
- lectura masiva y traslado masivo;
- despachos: lectura, incidencia resuelta y salida confirmada;
- solicitudes de materiales: preparar, despachar y recibir en el almacén;
- tareas y preguntas frecuentes.

Por decisión del usuario se omite Recepción China.

## Documentos actualizados para el cambio de equipo (20/11/2026)

El usuario cambia de computador y pidió dejar el contexto completo en GitHub.

**Documentos reescritos:**
- **`docs/project-context.md`:** contexto vigente completo, que reemplaza la
  versión del 13/10. Cubre qué hace, roles, reglas, arquitectura, entornos,
  comandos, estado y pendientes, más un anexo con los hallazgos de fase 1 que
  siguen vigentes (Excel, China, pisos, fase 2).
- **`docs/next-task.md`:** próximas tareas reales: el corte a base limpia, el
  manual de Administración y la configuración de producción.
- **`CLAUDE.md` y `START-HERE.md`:** quitan la restricción vieja «no ampliar al
  cotizador ni al frontend» y la tarea de familias, ya hecha. Ya no suponen una
  ruta fija de Windows. Agregan el primer encargo para retomar el proyecto en un
  equipo nuevo.
- **`README.md` de la raíz:** era de un paquete antiguo y estaba en UTF-16;
  ahora es un índice en UTF-8.

**Herramientas de los manuales en el repositorio** (`docs/manual/herramientas/`):
- `driver.mjs` y `m.sh`: Edge sin ventana para los pantallazos;
- `demo-db.mjs`: la base de demostración;
- `seed-manual.mjs`: los datos, sin depender de otra base;
- `demo-api.mjs`: preparar estados por el API.

Las rutas son relativas al repositorio. Los `.json` con contraseñas de
demostración y las salidas quedan fuera de Git. `.claude/launch.json` suma la
configuración `api-manual`.

**Verificado:** sintaxis de los cuatro scripts. `counts` sobre la base de
demostración funciona con las rutas nuevas. El guard rechaza
`DROP DATABASE solaluminios_dev` y la base de desarrollo sigue intacta.

## Proyecto retomado en el equipo nuevo (20/11/2026)

Primer encargo de `START-HERE.md`. No se cambió código.

**Equipo:**
- Git 2.56, Node 24.22.3 (MSI de nodejs.org, con checksum y firma
  verificados), pnpm 11.4.0, PostgreSQL 18.7 y VS Code;
- repositorio en `C:\dev\Aduvidrios`, rama `main` al día con `origin/main`;
- los tres `.env` de `apps/api` vienen de la USB y Git los ignora.

**Base local:**
- `solaluminios_dev` y `solaluminios_ensayo_manual` se restauraron con
  `pg_restore --single-transaction` desde volcados del equipo anterior
  (PostgreSQL 18.6, formato custom), copiados a `C:\dev\respaldos`, fuera
  del repositorio;
- ambas tienen UTF8 y `Spanish_Colombia.1252`;
- `prisma migrate status`: 20 migraciones, «Database schema is up to date»;
- `solaluminios_dev`: 8 usuarios, 26 familias, 348 referencias, 35 paquetes
  y 31 cotizaciones; la de demostración: 6 usuarios, 25 familias y 346
  referencias;
- `pnpm test:db:setup` creó `solaluminios_dev_e2e_test`.

**Verificación:**
- API: `prisma generate`, `build` y `lint` correctos; `pnpm test` 52/52.
- Web: `build` y `lint` correctos (aviso de un archivo JS de más de 500 kB);
  `pnpm test` con Chafon 7/7 y números 14/14.
- API `pnpm test:e2e`:
  - primera corrida, 223/225: fallaron 2 de `material-requests.e2e-spec.ts`;
  - el archivo solo dio 7/7;
  - segunda corrida completa, 225/225.

**Diferencias con lo documentado:**
- En un clon nuevo hay que ejecutar `pnpm exec prisma generate` en `apps/api`
  antes de `pnpm build`, porque `src/generated/prisma/` no está en Git. La
  sección 10 de `docs/project-context.md` no lo menciona.
- **Fallo intermitente en `material-requests.e2e-spec.ts`.** El test «the
  shipment transfers…» usa `s.bundle2`, que se asigna al final del test
  anterior («preparing by chip…»). Si ese falla, el siguiente cae en cadena
  con `findUniqueOrThrow` sin id. La causa del primer fallo no quedó en la
  salida guardada; queda por reproducir.

## Diseño del rol Accesorios (24/11/2026)

El usuario pidió plantear un rol de Accesorios. Solo diseño: no se cambió
código ni la base.

**Decisiones del usuario:**
- las cajas son canastas fijas de la bodega, con un chip por canasta
  (referencia y color);
- las compras se echan en la canasta y la entrada se digita a mano;
- los accesorios se venden completos;
- los colores son los mismos acabados;
- la persona de Accesorios genera un despacho que le llega a ella misma y
  registra la salida, todo auditable.

**Propuesta** (`docs/accesorios-fase-1.md`):
- canasta = `Bundle`;
- recarga con `ENTRY` sobre la canasta existente, que el CHECK
  `inventory_movements_balance_consistent` ya admite;
- vale de salida asignado a sí misma, con salidas `EXIT` vinculadas;
- rol `ACCESSORIES` restringido como `BILLING`;
- ajustes solo del administrador.

**Revisado en el código:**
- las salidas parciales ya existen (`BundleExitDto.quantity`);
- los despachos actuales exigen una orden de venta (`Dispatch.salesOrderId`),
  por eso el vale es un documento aparte;
- el registro de paquetes rechaza accesorios en `inventory.service.ts`.

**Segunda ronda de decisiones (mismo día):**
- todo lo que sale es para la venta;
- en las entradas basta el soporte, y el administrador recibe una tarea
  informativa sin autorizar;
- no hay canastas repetidas;
- si Ventas cotiza y despacha accesorios, a Bodega solo le llegan los
  perfiles y a Accesorios, los accesorios.

**Cambios en el diseño:**
- se quita el vale de salida propio: toda salida de accesorios sale de un
  despacho de una orden;
- una orden mixta genera dos despachos;
- el ingreso es un documento (`IA-0001`) con su tarea al administrador;
- la canasta es única por referencia y color, con un índice en la base.

**Revisado en el código:**
- `SalePrice` exige una línea de compra;
- la orden reserva en una sola ubicación (`SalesOrder.inventoryLocationId`);
- `eligibleAssignees` solo ofrece bodegueros de esa ubicación.

**Tercera ronda de decisiones (mismo día):**
- las órdenes mixtas de Ventas entran en la fase 1;
- Accesorios vende solo accesorios, con un cliente genérico de mostrador, y
  el despacho le llega a ella misma;
- Accesorios también registra salidas sin venta (muestras, garantías,
  consumo interno), con motivo y tarea al administrador;
- el precio nace de la compra, como en los perfiles.

**Hallazgo.** La reserva solo usa paquetes con un lote del origen pedido
(`eligibleWhere`), pero una canasta se rellena con varias compras. Propuesta:
- la canasta tiene un lote fijo que dice su origen;
- el costo de cada compra queda en su ingreso;
- un ingreso de otro origen se rechaza.

El usuario confirmó que un mismo accesorio nunca se compra de los dos
orígenes, así que queda decidido.

**Pendiente:** las cinco preguntas de «Por confirmar» del documento. Se
sugieren tres entregas: inventario, venta de mostrador y ventas mixtas.

## Rol Accesorios creado (24/11/2026)

El usuario pidió crear el rol antes de cerrar las preguntas del diseño. Solo el
rol: todavía sin canastas, ingresos, ventas ni despachos de accesorios.

**Migración `20261124120000_accessories_role`** (aditiva; aplicada en
`solaluminios_dev` el 24/11/2026):
- solo `ALTER TYPE "UserRole" ADD VALUE 'ACCESSORIES'`; los usuarios
  existentes no cambian;
- `migrate status`: 21 migraciones, al día;
- `migrate diff` entre la base y el esquema: «No difference detected»;
- no se aplicó en producción. En `solaluminios_ensayo_manual` se aplicó
  después, junto con la de la entrega 1 (ver «Accesorios, entrega 1»).

**API:**
- `RolesGuard`: la lista `RESTRICTED_ROLES` (`CHINA_OPERATOR`, `BILLING` y
  `ACCESSORIES`) solo llega a las rutas que la nombran;
- `ACCESSORIES` se agregó a las rutas de tareas y de avisos (`push`);
- se actualizó el mensaje de validación del rol en `UpdateUserRoleDto`.

**Web:**
- tipo `UserRole`;
- nombre «Accesorios» y su descripción en Administración → Usuarios;
- menú e Inicio del rol: solo Inicio y Tareas, como Facturación sin su
  pantalla;
- `allowed()` no deja abrir otras vistas desde una URL o un aviso.

**Pruebas** (`accessories-role.e2e-spec.ts`, 3):
- el administrador crea un usuario de Accesorios y le cambia el rol a otro
  usuario; el cambio aplica desde la siguiente petición;
- un rol inválido da 400;
- Accesorios maneja sus tareas y sus avisos, y no asigna tareas a otros;
- da 403 en inventario, catálogo, ubicaciones, cotizaciones, órdenes,
  despachos, solicitudes, proveedores, precios, lotes y usuarios.

**Verificación:**
- API: `build`, `oxlint` y `pnpm test` 52/52; `pnpm test:e2e` 228/228 (29
  archivos);
- web: `build`, `oxlint` y sus pruebas (7/7 y 14/14);
- no se probó en el navegador: hace falta iniciar sesión con un usuario de
  Accesorios.

**Pendiente:**
- crear en la app la «Bodega de accesorios» y el usuario real, y asignarle esa
  ubicación. El usuario indicó que va en la sede de la **139**: «116» fue un
  error suyo y **solo se renombra en producción**, si allí existe (por
  confirmar con la salida del paso A3 de `docs/deploy/base-limpia.md`; el
  cambio sería un `UPDATE` del nombre o el código, sin cambiar IDs). Por
  decisión del usuario, los manuales, `seed-manual.mjs`, la base de
  demostración y las pruebas conservan «Bodega 116» como ejemplo;
- desplegar la migración cuando se publique;
- las preguntas del diseño antes de la primera entrega.

## Accesorios, entrega 1: inventario por canastas (24/11/2026)

**Decisiones del usuario (mismo día):**
- los rollos se sacan completos;
- no hay accesorios sin color;
- las salidas sin venta son «Venta no registrada» o «Consumo interno»;
- una sola persona tendrá el rol;
- la bodega de accesorios va en la sede de la 139.

Diseño completo en `docs/accesorios-fase-1.md`. Las compras y los precios de
accesorios pasan a la entrega 2.

**Migración `20261124130000_accessory_inventory`** (aditiva; aplicada en
`solaluminios_dev`; `migrate diff`: «No difference detected»):
- enums:
  - `InventoryLocationType.ACCESSORY_WAREHOUSE`;
  - `LotKind.ACCESSORY_BASKET`;
  - `TaskKind.ACCESSORY_NOTICE`;
  - `AccessoryVoucherKind` (`ENTRY`, `EXIT`);
  - `AccessoryExitType` (`UNREGISTERED_SALE`, `INTERNAL_USE`);
- `bundles.basket` (por defecto `false`: nada existente cambia);
- tabla `accessory_vouchers`, más `accessoryVoucherId` en
  `inventory_movements` y en `tasks`;
- reglas en la base:
  - una canasta por referencia, color y ubicación (índice único parcial);
  - una canasta nunca se abre;
  - el lote de canasta puede ser nacional sin proveedor (se rehízo
    `stock_lots_national_supplier`);
  - encabezado válido según el tipo de comprobante;
  - las líneas de un comprobante son movimientos `ENTRY` o `EXIT`, una por
    canasta;
  - la tarea `ACCESSORY_NOTICE` siempre apunta a su comprobante;
- secuencias `IA-` (ingresos) y `SS-` (salidas sin venta).

**API (módulo `accessories`, solo `ADMIN` y `ACCESSORIES`):**
- `GET /accessories/catalog`: accesorios, colores y bodegas de accesorios
  (para Accesorios, solo la suya);
- `GET /accessories/baskets` (búsqueda), `GET /accessories/baskets/epc/:epc` y
  `GET /accessories/baskets/:id`, este último con su historial;
- `POST /accessories/baskets`: registro con chip, accesorio, color, origen y
  conteo de hoy.
  - Crea un lote `ACCESSORY_BASKET` con solo el origen.
  - Con 0 unidades no hay movimiento (la base exige cantidad > 0): el
    historial empieza con el primer ingreso. Los reintentos se reconocen por
    la clave guardada en la auditoría.
- `GET /accessories/vouchers` y `GET /accessories/vouchers/:id`;
- `POST /accessories/vouchers/entries`: proveedor, factura o remisión y fecha
  de llegada;
- `POST /accessories/vouchers/exits`: tipo y detalle obligatorios, y quién
  recibe;
- en cada comprobante:
  - todas las canastas cambian o ninguna, con bloqueo de filas, clave de
    operación idempotente y sin superar el saldo libre de reservas;
  - auditoría `ACCESSORY_ENTRY_CREATED` o `ACCESSORY_EXIT_CREATED`;
  - si lo hace Accesorios, una tarea `ACCESSORY_NOTICE` al administrador
    activo más antiguo, con aviso `accessory-entry` o `accessory-exit`. El
    administrador la marca como vista en cualquier momento.
- **Protecciones en los flujos de perfiles:**
  - salida, apertura y traslado (uno o varios) rechazan una canasta; solo el
    ajuste del administrador la toca;
  - `requirePlace` rechaza la bodega de accesorios;
  - no se crean pasillos en ella;
  - Paquetes y Resumen no muestran canastas;
  - los lotes de canasta no salen en Administración → Lotes.

**Web:**
- **Accesorios:** menú Inicio, Canastas, Comprobantes y Tareas.
- **Pantallas:**
  - Canastas: leer chip o buscar; ofrece registrar un chip desconocido;
  - Registrar canasta;
  - detalle de la canasta con su kárdex;
  - Ingreso y Salida sin venta: el chip se lee con la pistola o se elige la
    canasta; la pantalla no deja guardar una salida mayor que lo disponible;
  - Comprobantes y su detalle.
- **Administrador:** entrada «Accesorios» y tarjeta en Inicio.
- **Tareas:** el aviso tiene «Ver IA-…» y «Marcar como visto».
- **Service worker:** textos de los dos avisos nuevos.

**Pruebas** (`accessories-inventory.e2e-spec.ts`, 6):
- registro, reintento y canasta repetida;
- chip ajeno, referencia de perfil y usuario sin bodega;
- ingreso con tarea y aviso, reintento y clave reutilizada;
- salida que no supera el saldo, kárdex y consistencia del historial
  (`ledgerProblems`);
- el aviso solo lo cierra el administrador;
- protecciones de perfiles: salida, traslado, apertura, registro y pasillos;
  el ajuste del administrador sí funciona;
- alcance por bodega: Accesorios solo ve y mueve su bodega.

**Verificación:**
- API: `build`, `oxlint`, `pnpm test` 52/52.
- API `pnpm test:e2e`:
  - en paralelo, por defecto, hubo tiempos de espera vencidos en archivos que
    pasan solos (`authorization-idor`, `security`, `sales-dispatch`, entre
    otros);
  - con `--maxWorkers=2`: **234/234** en 30 archivos.
  - En este equipo la corrida en paralelo es sensible a la carga.
- Web: `build`, `oxlint` y pruebas (7/7 y 14/14).
- **Navegador** (API aparte en el puerto 3101 y web en el 5174, sobre
  `solaluminios_dev`, con un usuario de Accesorios de prueba):
  - menú del rol;
  - registro de canasta (40);
  - ingreso IA-000001 (+10, de 40 a 50) con el chip leído;
  - la pantalla bloquea una salida de 60;
  - salida SS-000001 (Consumo interno, −3, de 50 a 47);
  - vista de celular; sin errores en la consola.
  - No se probó como administrador en el navegador (marcar el aviso como
    visto está cubierto por la prueba e2e).

**Datos de prueba creados en `solaluminios_dev`** (se conservan para que el
usuario los vea):
- sucursal `139` «Sede 139» con la ubicación `ACCESORIOS-139` «Bodega de
  accesorios»;
- usuario «QA Accesorios» (`qa-accesorios@test.local`, rol Accesorios); sus
  credenciales están en `.env.browser-test`, ignorado por Git;
- la canasta `E2800QA00010001` (rodachina 744 doble nailon, NP), con
  IA-000001 y SS-000001;
- dos tareas de aviso para el administrador «Wetracking».

**Base de demostración** (`solaluminios_ensayo_manual`), a pedido del
usuario:
- se aplicaron las dos migraciones de accesorios con
  `node docs/manual/herramientas/demo-db.mjs run solaluminios_ensayo_manual pnpm exec prisma migrate deploy`;
- `migrate status`: 22, al día;
- `migrate diff`: «No difference detected»;
- `counts` antes y después: mismas filas en todas las tablas, más la tabla
  nueva `accessory_vouchers`, vacía. Ninguna canasta.

**Pendiente:**
- reiniciar el API local del usuario (`pnpm start:dev`): seguía sin el módulo
  y respondía 404 en `/accessories/...`;
- **las referencias «por metro» no se bloquean al registrar una canasta.** El
  catálogo no tiene un campo que las distinga; decidir si se marca en el
  catálogo;
- producción:
  - desplegar las dos migraciones;
  - crear la bodega de accesorios en la sede 139 y asignarla al usuario;
- entrega 2 (compras, precios y venta de mostrador) y entrega 3 (órdenes
  mixtas; antes, confirmar qué pasa con una orden mixta sin existencias).

## Pagos de contado mixtos y abonos en la orden (24/11/2026)

Pedido del cliente: contado en efectivo y transferencia combinados, y abonos
sucesivos con fecha, valor y saldo.

**Cómo funcionaba antes:**
- **Cotización:** guardaba la forma de pago esperada (`CASH`, `TRANSFER`,
  `PARTIAL` o `CREDIT`) y unas condiciones en texto libre; no registraba
  dinero.
- **Conversión:** exigía la forma de pago y la copiaba a la orden.
- **Orden:**
  - contado: sin estado («pagada al vender»);
  - abono o cartera: empezaba en `PENDING`, y el dueño o el administrador la
    marcaba `PAID` a mano, con auditoría `PAYMENT_STATUS_CHANGED`;
  - no se guardaban valores, fechas ni medios.

**Migración `20261124140000_order_payments`** (aditiva; aplicada en
`solaluminios_dev`):
- `PaymentMethod.CASH_TRANSFER` («Contado – efectivo y transferencia») y
  el enum `PaymentMedium` (`CASH` o `TRANSFER`);
- tabla `sales_order_payments`: orden, medio, valor `Decimal(18,2)`, fecha
  del pago (`DATE`), observación, `atSale` (contado registrado al
  convertir), `operationKey` única, autor, y autor y fecha de la última
  corrección;
- reglas en la base:
  - CHECK de valor mayor que 0;
  - un trigger que bloquea la orden y rechaza que los pagos superen su total;
  - un trigger que impide mover un pago a otra orden.
- **Registros anteriores:** no se crea ningún pago (no se inventan valores,
  fechas ni medios).
  - Una orden de contado anterior sigue entendiéndose como pagada al vender,
    sin detalle de medios.
  - Una de abono o cartera conserva su estado, que se sigue cambiando a mano
    mientras no tenga abonos registrados.

**API:**
- **Al convertir** (`POST /quotes/:id/convert`), con `cashAmount` y
  `transferAmount` opcionales (`order-payments.ts`, `contadoSplit`):
  - `CASH` o `TRANSFER` registran un pago por el total en ese medio, fechado
    hoy;
  - `CASH_TRANSFER` exige ambos valores mayores que 0 y que sumen
    exactamente el total. Si no, responde 400 con lo que falta o sobra.
  - Abono y cartera no aceptan reparto.
- **`POST /sales-orders/:id/payments`** (`ADMIN` y `SALES` dueño):
  - abono con valor, fecha y medio, y observación opcional;
  - solo en órdenes de abono o cartera, no canceladas;
  - el valor debe ser mayor que 0 y no superar el saldo; la fecha, real y no
    posterior a hoy;
  - idempotente por `operationKey`.
  - Una orden marcada pagada a mano sin abonos pide volverla a pendiente.
- **`PATCH /sales-orders/:id/payments/:paymentId`** (mismos roles):
  - corrige valor, fecha, medio u observación;
  - el saldo se calcula reemplazando el valor anterior;
  - en un pago de contado el valor no cambia; el medio, la fecha y la
    observación sí;
  - auditoría `PAYMENT_EDITED`, con autor y cada campo de antes y después;
  - repetir la misma corrección no cambia nada.
- **Estado de pago:** en abono o cartera con abonos se calcula solo (`PAID`
  con saldo 0; `PENDING` si una corrección lo reabre), auditado. El cambio
  manual (`PATCH …/payment-status`) responde 409 si hay abonos.
- **`GET /sales-orders/:id`** agrega `payments` y `paymentSummary` (total,
  abonado, saldo, completo), y las correcciones de cada pago.
  - Solo para `ADMIN` y el vendedor dueño. Facturación lee la orden sin
    ellos.
  - Los autores solo los ve el administrador, como en el resto de la orden.
- **Concurrencia:** cada escritura bloquea la fila de la orden
  (`lockOrder`, que también aplica el alcance por rol) antes de leer el
  saldo.

**Web:**
- **Cotización:** la forma de pago ofrece «Contado – efectivo y
  transferencia».
- **Diálogo de conversión:**
  - con el contado mixto pide efectivo y transferencia y muestra, mientras se
    escribe, cuánto falta por distribuir o cuánto sobra;
  - no deja convertir si no suma el total;
  - con contado de un solo medio informa que se registra el total.
- **Orden: panel «Pagos»** (`OrderPaymentsPanel`):
  - total, abonado, saldo y «Pago completo»;
  - historial con fecha, medio, valor, observación y correcciones;
  - «Agregar abono»: valor, fecha (hoy por defecto) y medio; muestra el saldo
    que quedará;
  - «Editar» en cada pago.
  - Los botones manuales de estado se ocultan cuando hay abonos.

**Pruebas:**
- `order-payments.e2e-spec.ts` (6):
  - contado de un solo medio;
  - contado mixto 35.000 / 65.000 sobre 100.000;
  - suma que falta o que sobra, rechazada y sin crear la orden;
  - abonos de 5.000 (ayer, efectivo) y 1.000 (hoy, transferencia): 6.000
    abonados y 4.000 pendientes;
  - corrección del segundo a 1.500: 6.500 y 3.500, con auditoría;
  - rechazo de 0, negativos, más que el saldo y fecha futura;
  - abono final con saldo 0, pagada;
  - doble clic con la misma clave (un solo abono) y dos abonos simultáneos
    que no caben (uno pasa, el otro 400);
  - permisos;
  - órdenes anteriores sin registros.
- `order-payments.spec.ts` (5 unitarias): reparto con centavos y validación
  de fechas.
- **Ajuste a 8 pruebas existentes:** su limpieza borra sus propias órdenes de
  prueba y ahora borra antes sus pagos, porque la llave foránea es RESTRICT.
  - Un corte de esa limpieza dejó en la base de pruebas dos valores de
    configuración (`china.supplierId` y `dispatch.supervisorUserId`), del
    administrador de prueba de esa corrida. Se borraron solo esas dos filas.

**Verificación:**
- API: `build`, `oxlint`, `pnpm test` 57/57;
- `test:e2e --maxWorkers=2`: **240/240** en 31 archivos;
- web: `build`, `oxlint` y pruebas.
- **Navegador** (API aparte en el puerto 3101 y web en el 5174, sobre
  `solaluminios_dev`, con el usuario de prueba «QA Ventas»):
  - COT-000033 → OV-000031 con contado mixto:
    - el aviso mostró «falta por distribuir $1.145,75» y no dejó convertir;
    - con $5.000 + $7.145,75 quedó pagada, saldo $0, «Pago completo».
  - COT-000034 → OV-000032 con abono:
    - $5.000 en efectivo el 23/11 y $1.000 por transferencia el 24/11:
      abonado $6.000;
    - «Editar» el segundo a $1.500: abonado $6.500 y saldo $5.645,75, con la
      nota «Corregido … Valor $1.000 → $1.500»;
    - los botones manuales de estado se ocultaron.
  - Vista de celular sin desborde de página.

**Migración en las bases locales** (24/11/2026, a pedido del usuario):
- `solaluminios_dev` y `solaluminios_dev_e2e_test`: 23, al día.
- `solaluminios_ensayo_manual`: se aplicó `20261124140000_order_payments` con
  `demo-db.mjs run … pnpm exec prisma migrate deploy`.
  - `migrate status`: al día; `migrate diff`: «No difference detected».
  - `counts` antes y después: mismas filas, más la tabla
    `sales_order_payments`, vacía.
- En producción sigue pendiente: se aplica con el script de despliegue.

**Datos de prueba en `solaluminios_dev`:**
- el usuario «QA Ventas» (`qa-ventas@test.local`); sus credenciales están en
  `.env.browser-test`, ignorado por Git;
- COT-000033 / OV-000031 y COT-000034 / OV-000032, con sus pagos.

**Pendiente (decisiones del usuario):**
- **Quién corrige un abono ya registrado:** hoy los mismos que lo registran
  (el vendedor dueño y el administrador); no se amplió a nadie más. ¿Solo el
  administrador?
- **Botones manuales de estado:** en órdenes nuevas de abono o cartera sin
  abonos siguen visibles «Marcar como pagada» y «Volver a pendiente», como
  antes. ¿Se ocultan para que solo decidan los abonos?
- **Reparto de un contado ya registrado:** se corrigen el medio, la fecha y la
  observación, no los valores (por ejemplo, 30/70 en lugar de 35/65).
- **Abono registrado por error:** no se puede anular ni borrar; solo
  corregir.
- **Cartera:** también recibe abonos; confirmar.
- **Facturación:** no ve los abonos; confirmar si debe verlos en solo
  lectura.
- **Sin cambios:** el PDF y el Excel de comisiones no muestran lo abonado ni
  el saldo (fuera del alcance pedido).

## Entidad donde se recibe cada transferencia (24/11/2026)

Pedido: guardar dónde recibió Solaluminios cada transferencia (por ejemplo,
Nequi), para informes futuros.

**Cómo quedó almacenado:**
- **Tabla `transfer_entities`:** es la única lista de entidades. Tiene `id`
  estable en texto, `name`, `active` y `sortOrder`. Empieza con `NEQUI`
  (Nequi) y `BANCO_CAJA_SOCIAL` (Banco Caja Social). Una entidad nueva es una
  fila más, agregada por migración; no hay pantalla.
- **`sales_order_payments.transferEntityId`:** llave foránea a esa tabla, en
  cada pago. Así cada importe transferido lleva su entidad, su fecha y su
  valor; no se guarda en la orden ni como texto libre.
- **Informe por entidad:** `SUM(amount) … GROUP BY "transferEntityId"` sobre
  los pagos con medio `TRANSFER`.
- **Reglas en la base:**
  - CHECK: solo una transferencia tiene entidad;
  - trigger: toda transferencia nueva, y todo pago que pasa a transferencia,
    exige entidad, y una entidad conocida no se borra.

**Migración `20261124150000_transfer_entities`** (aditiva; aplicada en
`solaluminios_dev`, `solaluminios_dev_e2e_test` y
`solaluminios_ensayo_manual`):
- crea la tabla, las dos filas, la columna y las reglas;
- **registros anteriores:** las transferencias ya registradas quedan sin
  entidad y se muestran como «Sin especificar»; no se asigna ninguna por
  suposición.

**API:**
- **`GET /transfer-entities`** (`ADMIN` y `SALES`): entidades activas.
- **`POST /quotes/:id/convert`** con `transferEntityId`:
  - obligatorio en `TRANSFER` y en la parte transferida de `CASH_TRANSFER`;
  - rechazado con `CASH`;
  - debe ser de la lista y estar activa.
- **`POST /sales-orders/:id/payments`:** la misma regla, según el medio.
- **`PATCH /sales-orders/:id/payments/:paymentId`:**
  - pasar a efectivo quita la entidad;
  - pasar a transferencia la exige;
  - se puede cambiar por otra de la lista;
  - una transferencia «Sin especificar» puede corregir su fecha u
    observación sin inventarle entidad;
  - todo cambio queda en `PAYMENT_EDITED` (`transferEntityId` de → a).
- **`GET /sales-orders/:id`:** cada pago trae `transferEntity` (`id` y
  `name`, o null).

**Web:**
- **Conversión:** con «Contado – transferencia» y con la parte transferida del
  contado mixto aparece el desplegable obligatorio «¿Dónde se recibió la
  transferencia?».
  - Empieza en «Selecciona una entidad», sin opción por defecto.
  - No deja convertir sin elegir.
- **«Agregar abono» y «Editar»:** el mismo desplegable aparece al elegir
  Transferencia y desaparece con Efectivo. Una transferencia histórica
  muestra «Sin especificar (sin cambiar)».
- **Historial de pagos:** muestra la entidad bajo «Transferencia», o «Sin
  especificar», y las correcciones como «Entidad Nequi → Banco Caja Social».

**Pruebas:**
- `order-payments.e2e-spec.ts`, ahora con 9 casos. Los 3 nuevos:
  - **aceptación:** orden de $100.000 = $35.000 en efectivo (sin entidad) +
    $65.000 por transferencia a Banco Caja Social. El `groupBy` por entidad
    da `BANCO_CAJA_SOCIAL = 65.000`, no el total. Se rechazan una
    transferencia sin entidad, una entidad fuera de la lista y efectivo con
    entidad;
  - **dos abonos de una orden** en Nequi (ayer) y Banco Caja Social (hoy),
    cada uno con su fecha e importe. Se rechazan el abono por transferencia
    sin entidad, una entidad inexistente y efectivo con entidad. Pasar a
    efectivo quita la entidad, con auditoría de antes y después; volver a
    transferencia la exige; cambiar a otra entidad queda auditado;
  - **transferencia histórica:** escrita sin entidad con los triggers
    desactivados en la sesión. Se ve «Sin especificar», se corrige su
    observación sin asignarle entidad, y la base rechaza una transferencia
    nueva sin entidad aunque se inserte fuera del API.
- Las transferencias de los casos anteriores ahora envían su entidad.
- **Ajuste de 2 pruebas existentes** que convertían «Contado – transferencia»
  sin entidad (`sales-commissions` y `sales-dispatch`): ahora envían
  `NEQUI`.
- `order-payments.spec.ts`: 6 unitarias.

**Verificación:**
- API: `build`, `oxlint`, `pnpm test` 58/58;
- `test:e2e --maxWorkers=2`: **243/243** en 31 archivos;
- web: `build`, `oxlint` y pruebas.
- **Navegador** (API aparte en el puerto 3101 y web en el 5174, «QA
  Ventas»):
  - COT-000035 con «Contado – transferencia»: el desplegable empieza en
    «Selecciona una entidad» con Nequi y Banco Caja Social, no deja convertir
    sin elegir y desaparece con efectivo. Con Nequi, OV-000033 muestra
    «Transferencia · Nequi $12.145,75».
  - En OV-000032:
    - el abono por transferencia registrado antes se ve «Sin especificar»;
    - un abono nuevo por transferencia exige la entidad; con Banco Caja Social
      se ve como tal;
    - «Editar» muestra la entidad guardada; al pasarlo a efectivo el
      desplegable desaparece y la corrección dice «Medio Transferencia →
      Efectivo · Entidad Banco Caja Social → (sin entidad)»;
    - la transferencia histórica muestra «Sin especificar (sin cambiar)» y
      deja guardar.

**Pendiente:**
- desplegar la migración en producción;
- agregar las entidades que indique el cliente (una fila por entidad, por
  migración);
- el informe por entidad, que queda para después, como se pidió.

## Buscador de familia en la cotización (24/11/2026)

Pedido: al cotizar, un campo para escribir que filtre la lista de familias, y
solo la de familias.

- **`CatalogSelectors`:** prop nueva `searchFamily`; por defecto toma el valor
  de `requireFamily`, así que Registrar paquete sigue igual.
  - Muestra «Buscar por nombre o código» sobre la lista de familias, que se
    reduce a las que contienen lo escrito (nombre o código, sin tildes ni
    mayúsculas).
  - La familia sigue siendo opcional en la cotización.
  - La referencia, el acabado y el resto de pantallas no cambian.
- **`QuoteView`:** cada renglón usa `searchFamily`.
- **Verificación:**
  - web: `build`, `oxlint` y pruebas;
  - navegador, con «QA Ventas» en una cotización nueva: «kim» deja «KALIMA -
    KIMBAYA (14)» y «puerta» deja 744, 7038 y 8025 PUERTA CORREDIZA.

## Devoluciones de clientes con saldo a favor (25/11/2026)

Pedido: desarrollar la opción 3 del plan de devoluciones (devolución formal
con saldo a favor). Caso típico: el cliente se llevó la referencia X en negro
y necesitaba la Y en blanco. Diseño completo, reglas y decisiones en
`docs/devoluciones.md`.

**Flujo:**
1. **Solicitud.** Ventas, o el administrador, registra la devolución desde la
   orden (`DV-000001`):
   - perfiles por renglón, hasta lo entregado y no devuelto;
   - motivo, saldo a favor o reintegro, y observación.
2. **Autorización.** El administrador que eligió el vendedor la autoriza o la
   rechaza, por tarea. Si la pide un administrador, queda autorizada al
   guardar.
3. **Recepción.** Un bodeguero de la ubicación de salida la recibe por tarea:
   - cuenta los perfiles en buen estado y los dañados;
   - lee el chip de los paquetes que vuelven cerrados.
4. **Inventario.** Lo bueno vuelve a los paquetes de donde salió, con
   movimientos `RETURN`. Lo dañado no entra al inventario.
5. **Valor.** Es proporcional al renglón, con y sin IVA.
   - Primero baja lo que el cliente debía.
   - Lo pagado de más queda como saldo a favor del cliente o como reintegro
     por registrar.
6. **Orden facturada.** Facturación recibe la tarea de nota crédito.
7. **Saldo a favor.** Se usa al convertir una cotización y en «Agregar
   abono».

**Migración `20261125120000_sales_returns`** (aditiva; aplicada en
`solaluminios_dev`, `solaluminios_dev_e2e_test` y
`solaluminios_ensayo_manual`; `migrate status` con 25 migraciones y sin
diferencias):
- **Tablas:** `sales_returns` y `sales_return_lines`.
- **Enums nuevos:** estado, motivo y liquidación.
- **Valores nuevos en enums existentes:**
  - `InventoryMovementType.RETURN`;
  - `PaymentMedium.CREDIT_BALANCE`;
  - `TaskKind`: `RETURN_APPROVAL`, `RETURN_RECEPTION` y `CREDIT_NOTE`.
- **Columnas nuevas:** `inventory_movements.salesReturnLineId` y
  `tasks.salesReturnId`.
- **Secuencia:** `sales_return_number_seq`.
- **Reglas en la base:**
  - CHECK de cada estado: quién y cuándo, valor, reintegro, nota crédito y
    cancelación;
  - CHECK de los renglones;
  - `RETURN` suma al saldo y siempre va ligado a un renglón de devolución;
  - devolución recibida inmodificable (trigger);
  - pagos ≤ total neto: se reemplaza la función
    `sales_order_payments_within_total`;
  - pagos con saldo a favor ≤ lo acreditado al cliente (trigger con bloqueo
    del cliente).

**API:**
- **Módulo `returns`:**
  - `GET /sales-orders/:id/returnable`;
  - `POST /sales-orders/:id/returns`;
  - `GET /sales-returns` y `GET /sales-returns/:id`;
  - `POST /sales-returns/:id/approve`, `reject`, `cancel`, `receive`,
    `refund` y `credit-note`.
- **Roles:**
  - Ventas: solo sus órdenes;
  - Bodega: su ubicación o lo que tiene asignado, sin valores;
  - Facturación: las recibidas de órdenes con factura.
- **Ventas:**
  - `GET /customers/:id/credit`;
  - `creditAmount` al convertir, con cualquier forma de pago;
  - medio `CREDIT_BALANCE` en abonos;
  - saldo y estado de pago con devoluciones;
  - `getOrder` trae `returns`, `returnSummary` y `customerCredit`.
- **Excel y resumen:**
  - el resumen por vendedor trae `returned`;
  - el Excel suma columnas en Órdenes, la hoja «Devoluciones» y la base neta
    en el Resumen.
- **Tareas y avisos:** las tareas nuevas solo se completan con su flujo; hay
  7 avisos push nuevos.

**Web:**
- **Orden:** tarjeta «Devoluciones», con «Registrar devolución».
- **Pantalla nueva «Registrar devolución».**
- **Pantalla de la devolución:**
  - autorizar o rechazar;
  - recibir, con conteo y lectura de chips;
  - reintegro;
  - nota crédito;
  - cancelar.
- **Ventas:** pestaña «Devoluciones».
- **Pagos:**
  - total neto en el panel;
  - medio «Saldo a favor» en el panel de pagos;
  - «Usar saldo a favor» al convertir.
- **Otros:** columna «Devuelto» en el resumen por vendedor, botón de la tarea
  y textos de los avisos.

**Pruebas:**
- **`sales-returns.e2e-spec.ts`** (5 casos):
  - contado con un paquete que vuelve cerrado por chip, y saldo a favor;
  - carrera por el saldo a favor entre dos conversiones (una gana);
  - abono con perfiles sueltos y uno dañado: baja el saldo y lo demás es
    reintegro;
  - cartera facturada: rechazo, cancelación, recepción repetida con la misma
    clave y nota crédito;
  - resumen y Excel.
- **`returns.spec.ts`:** 12 unitarias (proporción, saldo, reparto en
  paquetes, saldo a favor en el contado).
- **Ajustadas:** `sales-export.spec.ts` (columnas y hoja nuevas) y
  `sales-commissions.e2e-spec.ts` (4 hojas).

**Verificación:**
- **API:**
  - `build` y `oxlint`;
  - `pnpm test`: 72/72;
  - `test:e2e --maxWorkers=2`: **248/248** en 32 archivos (corrida final,
    después de ajustar el nombre de las hojas en `sales-commissions`).
- **Web:** `tsc`, `oxlint`, `build` y pruebas.
- **Recorrido en `solaluminios_dev`** (API aparte en el puerto 3101), con
  las mismas llamadas que hacen las pantallas, rol por rol:
  1. OV-000036: 10 perfiles PRUEBA-001 NP entregados.
  2. QA Ventas pide DV-000001 (aprox. $65.725,25); Bodega todavía no la ve.
  3. QA Admin la autoriza; la tarea de recepción le llega a un bodeguero de
     «Bodega de prueba».
  4. Bodega la ve sin valores: 9 buenos y 1 dañado; los 9 vuelven a su
     paquete.
  5. Saldo a favor de $65.725,25; la orden queda con neto $0.
  6. El reemplazo OV-000037, en CH, se paga con saldo a favor $65.725,25 +
     efectivo $78.809,18.
- **Navegador** (web en el puerto 5174 y API en el 3101; el usuario inició
  cada sesión de prueba):
  - **QA Accesorios:** no ve Ventas ni devoluciones.
  - **QA Ventas:**
    - cantidades 11, 2,5 y −1 bloqueadas; motivo y administrador
      obligatorios;
    - una observación con `'; DROP TABLE sales_returns;-- <script>…` se
      guarda literal y se muestra como texto;
    - el doble clic en «Enviar» crea una sola DV (DV-000002), y sin nada
      por devolver no deja pedir otra.
  - **QA Admin:**
    - un rechazo con motivo de 2 letras queda bloqueado;
    - el doble clic al autorizar crea una sola tarea de recepción (le tocó
      a QA Bodega por turno) y una sola aprobación auditada;
    - la recepción bloquea 11 buenos y 0 + 0; con 8 buenos y 1 dañado, el
      paquete pasa de 799 a 807 una sola vez y el valor es $59.152,73;
    - al convertir COT-000040 se bloquea un saldo a favor mayor al
      disponible o con texto hostil; con saldo $59.152,73 + efectivo
      $50.000 + Nequi $35.381,70 queda OV-000038, una sola orden;
    - la DV-000003, pedida por el administrador para el perfil que faltó,
      sale autorizada y se recibe como dañado, sin volver al inventario;
    - el reintegro con fecha futura se rechaza y por Banco Caja Social se
      registra;
    - las dos DV de la OV-000035 suman exactamente su total;
    - el resumen por vendedor muestra lo devuelto (base $110.462,60).
  - **Corregido durante la prueba:**
    - el valor aproximado redondeaba ($65.725,30 en vez de $65.725,25);
    - faltaba el aviso «no queda nada por devolver»;
    - la fecha del reintegro no se validaba antes de enviar y se mostraba
      como AAAA-MM-DD;
    - en la recepción faltaba «ya volvieron N».
- **Pruebas de choque, `test/sales-returns-hardening.e2e-spec.ts`** (22
  casos, base de pruebas):
  - **Concurrencia:** peticiones simultáneas reales, con barrera al inicio
    de la transacción:
    - 6 solicitudes por lo mismo, con distinta clave → 1 creada;
    - la misma clave 6 veces → 1 devolución;
    - autorizar contra rechazar, y autorizar contra cancelar;
    - 6 recepciones → el inventario se mueve una vez;
    - recibir contra cancelar;
    - dos recepciones de la misma orden → lo devuelto al cliente nunca
      supera lo pagado;
    - carrera por el saldo a favor en abonos y conversiones → nunca
      negativo;
    - nota crédito y reintegro simultáneos.
  - **Entradas hostiles:**
    - 15 ids con inyección SQL (`' OR '1'='1`, `DROP TABLE`, `UNION`…) en
      las 12 rutas → 404, sin cambios;
    - 17 filtros hostiles → 400;
    - enums e ids hostiles en el cuerpo → 400;
    - textos con SQL y `<script>` → guardados literales.
  - **Permisos:**
    - otro vendedor y otra bodega → 404;
    - bodega sin valores en pesos;
    - Facturación limitada;
    - solo lectura, accesorios y operador China → 403;
    - sin sesión → 401.
  - **Validaciones:** 31 cuerpos inválidos en la solicitud, 23 en la
    recepción, reintegro, nota crédito y saldo a favor.
  - **Reglas de la base, saltándose el API:** devolución recibida
    inmodificable, movimientos `RETURN`, saldo a favor, total neto, estados
    y tareas.
- **Defectos que encontró la batería, corregidos** (respondían 500; los
  datos nunca quedaban mal):
  1. **Misma clave de operación en dos órdenes a la vez:** ahora responde
     409 «ya se usó con otra orden».
  2. **Clave de recepción ya usada por otra devolución:** ahora responde 409.
     Se revisa antes de recibir, y el servicio traduce cualquier choque de
     clave a 409.
  3. **Carácter nulo (`\u0000`) en una ruta o un texto:** PostgreSQL no lo
     acepta y el error afectaba a **todo el API**. Nuevo pipe global
     `RejectNulPipe` (`src/infrastructure/http/reject-nul.pipe.ts`, con
     prueba unitaria), registrado en `app.setup.ts` antes de la
     validación: responde 400 en rutas, filtros y cuerpos.
- **Ajuste de una prueba existente** (`quote-discounts.e2e-spec.ts`): buscaba
  su tarea en la primera página de «todas las pendientes» del
  administrador. Con más datos en la base de pruebas quedaba en otra página.
  Ahora filtra por el administrador asignado, también en la comprobación de
  «ya no está pendiente», que antes pasaba aunque estuviera mal.
- **Verificación final:**
  - **API:** `build` y `oxlint`; `pnpm test` 75/75; `test:e2e
    --maxWorkers=2` **270/270** en 33 archivos.
  - **Web:** `tsc`, `oxlint`, `build` y pruebas.

**Datos de prueba creados en `solaluminios_dev`:**
- usuarios locales «QA Admin» (`ADMIN`) y «QA Bodega» (`WAREHOUSE`, en
  Bodega de prueba), con credenciales en `.env.browser-test` (ignorado por
  Git);
- COT-000037 → OV-000035, con DV-000002 (saldo a favor) y DV-000003
  (reintegro);
- COT-000038 → OV-000036, con DV-000001;
- COT-000039 → OV-000037;
- COT-000040 → OV-000038, pagada con saldo a favor, efectivo y Nequi.

No se borró nada.

**Pendiente:**
- desplegar la migración en producción;
- probar en el navegador la pantalla de bodega (QA Bodega) y la lectura de
  chips de paquetes cerrados (cubiertas por API y pruebas automáticas);
- confirmar las 7 decisiones por defecto de `docs/devoluciones.md`;
- desactivar los usuarios QA si ya no se usan.

## Decimales al escribir pesos (25/11/2026)

Reporte del usuario: en el reparto «Contado – efectivo y transferencia», al
escribir la coma decimal, el monto «se reiniciaba».

**Causa:**
- El campo no se borraba. `parseMoney` no aceptaba un monto con la coma o el
  punto final todavía sin decimales («3.453,»): lo dejaba como inválido.
- Mientras se escribía, el cálculo tomaba ese campo como vacío y el aviso
  saltaba a «falta por distribuir $3.453,11» hasta escribir el primer
  decimal.
- Pasaba en todos los campos de dinero: reparto, saldo a favor, abonos y
  precios manuales.

**Corrección:**
- **`lib/numbers.ts`:** el separador final sin decimales cuenta como el
  número entero («3.453,» = 3453; «3453.» = 3453). Lo demás no cambia:
  formato colombiano con punto de miles y coma decimal. Se agregaron 10
  casos a `scripts/numbers.test.mts`, que ahora tiene 24.
- **Conversión con contado repartido:** botón «Poner lo que falta: $…» en
  efectivo o en transferencia. Llena el valor exacto, centavos incluidos, y
  solo aparece cuando el otro medio ya tiene un monto.
- **«Agregar abono»:** botón «Pagar todo el saldo: $…».

**Verificación:**
- **Web:** `tsc`, `oxlint`, pruebas (24/24) y `build`.
- **Navegador** (5174, QA Ventas):
  - **COT-000042 ($14.453,44):** se escribió «11.453,44» tecla por tecla
    en transferencia, con $3.000 en efectivo.
    - Con «11.453» y con «11.453,» el aviso dice «falta $0,44», sin
      saltar.
    - Con «11.453,4» dice «falta $0,04»; con «11.453,44», «distribución
      completa».
    - «Poner lo que falta» llena «11453,44».
    - Convertida: OV-000039, efectivo $3.000 + Nequi $11.453,44.
  - **OV-000040 (abono):**
    - «5.000,» calcula el saldo después en $9.453,44;
    - «Pagar todo el saldo» llena «14453,44»;
    - guardado: la orden queda «Pagada».

## Ingreso por usuario y cédula como clave inicial (27/11/2026)

Pedido del cliente: ingresar con un usuario tipo `pedro.alvarez` y la cédula
como contraseña.

Decisión del usuario (26/11/2026): la cédula **solo como clave inicial**, con
cambio obligatorio en el primer ingreso. Diseño, protecciones y transición en
`docs/usuarios-y-contrasenas.md`.

**Migraciones** (aditivas; aplicadas en `solaluminios_dev`,
`solaluminios_dev_e2e_test` y `solaluminios_ensayo_manual`; 27 en total,
`migrate status` al día y sin diferencias):
- **`20261127120000_usernames_password_policy`:**
  - **`users.username`:** único y obligatorio, con CHECK de formato. Los
    usuarios existentes reciben lo que va antes de la @ de su correo; si dos
    coinciden, se numeran.
  - **`users.mustChangePassword` y `users.passwordChangedAt`.**
  - **`users.email`:** pasa a opcional, en minúsculas (CHECK).
  - **Tabla `login_events`** (enum `LoginEventType`), con CHECK de textos
    acotados.
- **`20261127130000_login_events_outlive_users`:** el registro se conserva si
  se borra un usuario (vínculo a `SET NULL`). La necesitaron las limpiezas de
  las pruebas.

**API:**
- **`POST /auth/login`:** con `username`. Un correo se acepta en ese mismo
  campo o en `email`, durante la transición. El mensaje es único: «Usuario o
  contraseña incorrectos».
- **Bloqueo:** el contador es por cuenta, se escriba el usuario o el correo.
- **Registro:** cada intento queda en `login_events`, con IP y navegador.
- **`POST /auth/change-password`:**
  - valida la clave actual y las reglas (`auth/password-policy.ts`);
  - devuelve una sesión nueva;
  - lo pueden usar todos los roles.
- **Guardia:**
  - con `mustChangePassword`, solo responde `/auth/me` y el cambio; lo demás
    responde 403 `PASSWORD_CHANGE_REQUIRED`;
  - los tokens emitidos antes de `passwordChangedAt` responden 401.
- **Usuarios** (rol ADMIN):
  - crear con `username` + `idNumber` (cédula de 5 a 12 dígitos) + correo
    opcional, con cambio obligatorio;
  - `POST /users/:id/reset-password`: no sobre la propia cuenta;
  - `PATCH /users/:id/username`;
  - `GET /users/login-events` (filtro por usuario y por tipo);
  - la lista trae el último ingreso.
- **Errores de reglas:** una violación de CHECK responde 400, nunca 500.
- **`create-admin` y `Create-Admin.ps1`:** piden el usuario.
  `docs/deploy/base-limpia.md`, actualizado.

**Web:**
- **Ingreso:** campo «Usuario (p. ej. pedro.alvarez)», con la ayuda del primer
  ingreso.
- **Primer ingreso:** pantalla obligatoria «Es tu primer ingreso», con las
  reglas en vivo.
- **Cambiar mi contraseña:** con el ícono de llave junto a «Cerrar sesión».
- **Administración → Usuarios:**
  - formulario con usuario sugerido desde el nombre, cédula (solo dígitos) y
    correo opcional;
  - acciones «Restablecer clave» y «Cambiar usuario»;
  - marca «Con clave inicial» y el último ingreso;
  - «Registro de ingresos» con filtros.

**Pruebas:**
- **Nuevas:**
  - `users-login.e2e-spec.ts` (6 casos): primer ingreso y bloqueo, reglas,
    fin de sesiones viejas, errores iguales, nombres hostiles, correo
    aceptado, bloqueo por cuenta, restablecimiento, cambio de usuario,
    registro sin contraseñas y reglas de la base;
  - `password-policy.spec.ts` (3 unitarias).
- **Ajustadas:**
  - `users-admin` y `accessories-role`: crean usuarios con el formato nuevo;
  - `users-admin`: cada petición sale de su propia dirección, por el límite
    de creaciones;
  - `tasks`: la lista de todas las pendientes del administrador dependía de
    la primera página de una base de pruebas compartida.
- **Defectos que encontraron las pruebas:**
  - el cambio de contraseña estaba bloqueado por el guardia de roles para
    todos menos ADMIN;
  - un usuario de 2 letras respondía 500;
  - al pegar una cédula con puntos, el límite del campo la cortaba.

**Verificación:**
- **API:** `build` y `oxlint`; `pnpm test` 78/78; `test:e2e --maxWorkers=2`
  **276/276** en 34 archivos.
- **Web:** `tsc`, `oxlint`, pruebas y `build`.
- **Navegador** (5174, el usuario ingresó como QA Admin):
  - **Lista de usuarios:** muestra usuario, correo, último ingreso y las
    acciones nuevas.
  - **Usuario de prueba creado** «Prueba Cédula Gómez»:
    - se sugirió `prueba.cedula`;
    - la cédula pegada con puntos queda completa.
  - **Primer ingreso:** con `Prueba.Cedula` (mayúsculas) y la cédula aparece
    «Es tu primer ingreso».
    - Las reglas bloquean la cédula como clave nueva, la que contiene el
      usuario y la repetición distinta.
    - Con `Perfiles2026` entra como Ventas.
  - **Después del cambio:** la cédula ya no entra y la clave nueva entra sin
    la pantalla obligatoria.
  - **«Cambiar mi contraseña»:** se abre desde la llave.
  - **Registro en la base:** 6 eventos (fallido con usuario inexistente,
    ingreso del administrador por correo, primer ingreso, cambio, fallido con
    la cédula vieja e ingreso), sin contraseñas.

**Datos de prueba en `solaluminios_dev`:**
- el usuario «Prueba Cédula Gómez» (`prueba.cedula`, Ventas);
- los eventos de ingreso de este recorrido.

**Pendiente:**
- desplegar las 2 migraciones en producción y avisar a los usuarios su nombre
  de usuario (el correo sigue sirviendo mientras tanto);
- actualizar los manuales de Ventas y Bodega, que dicen «correo»;
- botón de cambio de contraseña para el operador China;
- decidir cuándo dejar de aceptar el correo.

## Auditoría QA: autorización de descuentos, SEC-01 (27/11/2026)

**Origen:**
- informe de QA del 27/11/2026 sobre `main` en `0c499be`: calificación 0/100
  por el hallazgo SEC-01;
- verificación, corrección y evidencia en `docs/auditoria-qa-2026-11-27.md`.

**Verificación (antes de cambiar nada):**
- **SEC-01 reproducido de punta a punta** con una prueba temporal en la base de
  pruebas:
  - el vendedor guardaba un precio manual sin autorizar con 50 %;
  - lo volvía a guardar con el precio habilitado y el mismo 50 %;
  - convertía la orden con 50 % de descuento;
  - lo mismo funcionaba tras un rechazo (orden con 40 %);
  - el 10 % de un administrador se conservaba con 1.000 perfiles en vez de 10.
- **También ciertos:** la edición simultánea, el redondeo, la fecha
  inexistente y el doble sondeo.
- **Falso:** el «margen» divide por el precio, no por el costo.
- **Secretos:** no hay en el repositorio ni en su historial.
- **Decisión del usuario:** no tocar los archivos grandes ni las observaciones
  de escalabilidad. Corregir SEC-01 con registro de quién autorizó.

**Migración `20261127140000_discount_authorization`** (aditiva):
- aplicada en `solaluminios_dev`, `solaluminios_ensayo_manual` y la base de
  pruebas, sin diferencias con el esquema; 28 migraciones;
- **Columnas:**
  - `quote_lines` y `sales_order_lines`: `discountApprovedById` y
    `discountApprovedAt`;
  - `quotes`: `globalDiscountApproved{Percent,Base,ById,At}`;
  - `sales_orders`: `globalDiscountApprovedById` y `globalDiscountApprovedAt`.
- **CHECK:** quién y cuándo van juntos.
- **Traslado:** las solicitudes globales ya aprobadas, ligadas a la base actual
  de cada cotización.
- **Disparadores:** al **insertar**, rechazan órdenes o renglones con más de
  3 % sin autorización.
- **No se rellenan** los descuentos por renglón antiguos: nada registra quién
  los puso.

**API:**
- **Nuevo** `sales/discount-authorization.ts`: reglas puras con
  `LineDiscountPool`, `globalApprovalCovers` y `sellerGlobalLimit`.
- **Al guardar** (`writeQuoteLines`):
  - un descuento de más de 3 % sobre el precio habilitado lo autoriza el
    administrador que lo guarda;
  - el vendedor lo conserva para el mismo material y porcentaje, sin más
    perfiles, una vez por autorización.
  - El descuento global se autoriza con su base y el vendedor lo conserva
    mientras no suba. El mensaje explica cuando la base creció.
- **Al aprobar:**
  - aprobar la solicitud global registra la autorización;
  - autorizar precios manuales que suben la base mueve la autorización
    global a la nueva base, con auditoría.
- **Al convertir:**
  - se revisa otra vez: el vendedor recibe 409;
  - si convierte un administrador, autoriza lo que falte (auditado);
  - la orden copia quién autorizó.
- **La orden** muestra `discountApprovedBy` y `globalDiscountApprovedBy`.

**Web:**
- **Misma regla** antes de guardar, con «Autorizado por …» en el descuento.
- **Descuento global:**
  - el límite se calcula con la base del borrador;
  - si la base creció, se guarda lo que el vendedor puede aplicar solo y se
    pide de nuevo, con un aviso.
- **Redondeo exacto en la vista previa:** `percentOfCents` en
  `lib/numbers.ts`. Sin eso, una diferencia de un centavo en la base podía
  dar por perdida una autorización.

**Pruebas:**
- **Nuevas:**
  - `test/discount-authorization.e2e-spec.ts` (7 casos);
  - `discount-authorization.spec.ts` (6 unitarias);
  - 9 casos de `percentOfCents`.
- **Ajustada:** `quote-discounts`. El descuento antiguo sin autor ya no se
  conserva; es el comportamiento que el informe objetó.
- **API:**
  - `build` y `oxlint` sin advertencias nuevas;
  - `pnpm test` 84/84;
  - `test:e2e --maxWorkers=2` **283/283** en 35 archivos.
- **Web:** `tsc`, `oxlint`, pruebas (7/7 Chafon y 33/33 números) y `build`.
- **Prueba temporal del informe**, repetida después: guardar responde 400 y
  convertir 409 en los tres casos. Se borró del repositorio.

**Navegador** (5174, como `prueba.cedula`, Ventas):
- se creó COT-000044: 177 NP China, 2 perfiles, precio manual con 50 % y
  solicitud a QA Admin;
- al quitar el precio manual aparece «Puedes dar hasta 3 % por renglón» y
  «Guardar cambios» queda deshabilitado;
- **Limpieza:** COT-000044 se canceló y su solicitud quedó cancelada.
- **No recorrido en el navegador:** el descuento global ligado a la base (lo
  cubren las pruebas e2e).

**Pendiente:**
- antes de desplegar, contar los borradores afectados y revisar si la falla se
  usó (consultas en `docs/auditoria-qa-2026-11-27.md`);
- desplegar la migración;
- entregar a QA el commit correctivo;
- edición simultánea, vigencia con día inexistente y doble sondeo.


## Reauditoría QA: SEC-02, descuento global ampliado (27/11/2026)

**Origen:** reauditoría de `nuevo-login` @ `5cd2495`. QA confirmó la corrección
de SEC-01 y retiró el hallazgo del «margen». Mantuvo el 0 por SEC-02. Detalle
en `docs/auditoria-qa-2026-11-27.md`.

**Verificación:** reproducido con una prueba temporal, ya borrada.
- Con 10 % aprobado y 5 % aplicado, al autorizar un precio manual corregido al
  alza, `followGlobalApproval` ampliaba la base y conservaba el 10 %.
- La auditoría decía 5 %; el vendedor subió a 10 % y la orden salió con 10 %.
- Defecto introducido por la corrección de SEC-01.

**Corrección** (`sales.service.ts`, `followGlobalApproval`):
- al ampliar la base se guarda también el porcentaje aplicado: porcentaje y
  base son una sola decisión;
- la auditoría registra `previousPercent` y `previousBase`.
- Sin migración ni cambios en la web.

**Pruebas:**
- 2 casos e2e nuevos en `discount-authorization.e2e-spec.ts`: ampliación
  sin permiso (se rechaza el 10 % y la orden sale con 5 %) y aprobación
  legítima (10 % hasta la orden).
- El primero falla con el código de `5cd2495`.
- API: `build`, `oxlint`, 84/84 unitarias y **285/285 e2e** en 35 archivos.

**Pendiente (decisión del usuario):**
- tratamiento de las aprobaciones globales trasladadas por la migración;
- si cambiar origen o proveedor de una orden debe invalidar el descuento;
- evidencia de pruebas ligada al commit (QA no la pudo correr).

## Venta sin inventario, piloto (27/11/2026)

**Pedido:** el cliente inventariará solo unas referencias (177, 1101, 391)
pero quiere vender todo en el software. Rama `venta-sin-inventario`, que sale
de `nuevo-login`. Diseño en `docs/venta-sin-inventario.md`.

**Decisiones del usuario:**
- todo se vende sin inventario salvo las referencias marcadas;
- precios de una lista del administrador;
- tarea de entrega a un usuario de bodega por turnos.

**Migración `20261128120000_untracked_sales`** (aditiva):
- aplicada en `solaluminios_dev`, `solaluminios_ensayo_manual` y la base de
  pruebas, sin diferencias; 29 migraciones;
- **Cambios:**
  - `references.stockTracked` (por defecto false), marcado solo en las
    referencias con paquetes; en desarrollo quedan 177 y dos de prueba;
  - tabla `list_prices`;
  - `PricingMethod.PRICE_LIST` y `quote_lines.listPriceId`;
  - en `sales_order_lines`: `stockTracked`, `listPriceId`, `deliveredAt`
    y `deliveredById`;
  - `TaskKind.UNTRACKED_DELIVERY` ligado a la orden.
- **CHECK:** `quote_lines_values` recreado, entrega solo en renglones sin
  inventario y vínculo de tareas con la orden.
- **Disparadores:** `stock_reservations` y `dispatch_lines` rechazan
  renglones vendidos sin inventario.

**API:**
- **Catálogo:** `stockTracked` en crear y editar referencia.
- **`supply/list-prices`** (ADMIN, auditado): `GET /list-prices`,
  `POST /list-prices` y `PATCH /list-prices/:id`.
- **Ventas:**
  - `catalogPrice` elige el precio de compra o el de lista según la
    referencia;
  - `GET /sales/price` indica `stockTracked`;
  - la cotización guarda `PRICE_LIST`;
  - la conversión copia `stockTracked` y `listPriceId`.
- **Confirmación:**
  - reserva solo lo que tiene inventario;
  - abre la tarea con `UntrackedDeliveryService` (turno entre la bodega de
    la ubicación; si no hay, otra bodega o un administrador);
  - cancelar la orden retira la tarea.
- **`POST /sales-orders/:id/untracked-delivery`** (ADMIN, WAREHOUSE): solo
  el asignado o un administrador marca entregado; queda auditado y se avisa
  al vendedor.
- **Cierre de la orden:** `sales/order-completion.ts`, compartido por despacho
  y entrega.
- **Despacho:** rechaza renglones sin inventario.
- **Devoluciones:** cuentan lo entregado sin inventario y no lo devuelven al
  stock.
- **Avisos:** `untracked-delivery` y `untracked-delivered`.

**Web:**
- **Administración:**
  - Referencias: columna «Inventario» con «Inventariar» / «Vender sin
    inventario»;
  - pestaña nueva «Lista de precios (sin inventario)».
- **Cotización:** «Precio de lista sin IVA» y la etiqueta «Sin inventario» en
  lugar de la disponibilidad.
- **Orden:**
  - «Sin inventario · Bodega marca la entrega» o «Entregado por … el …»;
  - aviso en «Confirmar y reservar».
- **Tareas:** botón «Marcar entregado» con confirmación.

**Pruebas:**
- **Nueva** `test/untracked-sales.e2e-spec.ts` (8 casos): marca, lista de
  precios, cotización, reserva y turnos, entrega y cierre, orden mixta,
  cancelación y devolución.
- **Ajustadas:** las pruebas que crean referencias directo en la base ahora
  las marcan `stockTracked: true` (el nuevo valor por defecto las dejaba sin
  inventario). También `sales-dispatch` #8, por el campo nuevo de
  `/sales/price`.
- **API:** `build`, `oxlint` sin advertencias nuevas, 84/84 unitarias y
  **293/293 e2e** (36 archivos).
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**Navegador** (5174, QA Admin):
- precio de lista de 1101 NP China en $48.500;
- en Referencias, 177 «Se inventaría» y 1101 «Sin inventario»;
- COT-000045 toma el precio de lista y muestra «Sin inventario»;
- OV-000042 quedó «Reservada» sin reservas, con la tarea a bodega. En
  desarrollo no hay bodega en «Almacén 7 de agosto», así que la recibió otro
  usuario de bodega con la nota.
- **«Marcar entregado»:** la orden pasa a «Entregada · Entregado por QA
  Admin».
- **Ajuste encontrado:** «En despachos» mostraba la cantidad en renglones sin
  inventario; ahora muestra 0.

**Datos de prueba en `solaluminios_dev`:**
- el precio de lista de 1101 NP China;
- COT-000045 y OV-000042 (contado $115.430).

**Pendiente:**
- desplegar;
- cargar la lista de precios real;
- exportación de ventas separando con y sin inventario;
- no hay commit.

## Chips serializados del packing list (01/12/2026)

**Pedido:** China no codifica los chips. Solualuminios los remarca con una
impresora RFID según el packing list, y el sistema debe leerlos. Diseño y
tablas en `docs/chips-serializados.md`.

**Análisis de las lecturas** (122 chips de la primera página):
- **Formato:** REF(6) COLOR(2) ORIGEN(2) QTY(3) FECHA DDMMAA(6) CONSEC(5),
  24 caracteres hexadecimales; 117 lecturas lo cumplen.
- **Referencias:** se resuelven quitando los ceros (A009, F06, SLU1101 = 1101),
  salvo S351 → `00E351` y 3771 → `F03771`.
- **Colores:** C1 P.Black, C2 Silver, C3 P.White, C4 Crudo, C5 Champagne.
- **Origen:** B1 = China (confirmado por el usuario).
- **Chips de fábrica:** los que empiezan con `E280` eran chips de fábrica
  cercanos, según el usuario.

**Migración `20261201120000_epc_serial_codes`** (aditiva; 30 migraciones):
- aplicada en `solaluminios_dev`, `solaluminios_ensayo_manual` y la base de
  pruebas, sin diferencias;
- **Columnas y tabla:** `references.epcCode` (6 hex, único),
  `finishes.epcCode` (2 hex, único) y la tabla `epc_origin_codes`, con
  CHECK de formato;
- **Carga inicial:** B1 = China.

**API:**
- **Formato** en `inventory/epc-serial.ts` (`parseSerialEpc`): rechaza
  fechas inexistentes, cantidad o consecutivo en cero y largo distinto.
- **`EpcSerialService`:**
  - traduce la referencia (primero su código propio, si no el código sin
    ceros), el color y el origen, y reporta lo que falta;
  - `requireMatches` en el registro de paquetes rechaza registrar un chip
    completo como otro material.
- **Rutas:**
  - `GET /inventory/epc/:epc/serial`;
  - `decoded` en `POST /inventory/bundles/lookup`;
  - `epcCode` en `PATCH` de referencias y colores;
  - `GET` y `PATCH /catalog/epc-origin-codes`, y
    `POST /catalog/epc-origin-codes/:code/remove` (ADMIN).

**Web:**
- **Administración → «Códigos de chip»:** probador de chips, colores,
  orígenes y referencias con código propio.
- **Registrar paquete:** al leer el chip llena familia, referencia, color,
  origen y perfiles.
- **Lectura masiva y Consultar chip:**
  - muestran lo que dice el chip;
  - «Registrar» abre el formulario ya lleno;
  - el chip interpretado viaja en la navegación, sin efectos de React.

**Pruebas:**
- **Unitarias:** `epc-serial.spec.ts`, con las lecturas reales.
- **E2E:** `test/epc-serial.e2e-spec.ts` (tablas y permisos,
  interpretación, lectura masiva y bloqueo del registro).
- **API:** `build`, `oxlint`, **87/87** unitarias y **297/297** e2e (37
  archivos).
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**Navegador** (5174, QA Admin):
- **Probador:** con 6 lecturas reales reconoció A009 y 1101, pidió S351, 3771
  y los colores, y separó el chip de fábrica y el dañado.
- **Después de cargar los códigos:** solo faltó C2.
- **Registrar paquete:** con `00E351C1B100201122600003` se llenó VARIOS ·
  S351 · NP · China · 2 perfiles, sin guardar.
- **Consultar chip:** con `001101C5B100801122600007` mostró «1101 · Champaña ·
  China · 8 perfiles…», y «Registrar con este chip» abrió el formulario lleno.

**Silver = BM Blanco mate** (decisión del usuario, 01/12/2026).

**Datos en `solaluminios_dev`:**
- colores NP = C1, BM = C2, BP = C3, CR = C4 y CH = C5;
- referencias 3771 = F03771, S351 = 00E351, S369 = 00E369, S391 = 00E391 y
  S463 = 00E463.

**Prueba final:** con las 122 lecturas de la primera página en el probador,
117 se traducen completas, 3 no son serializadas (de fábrica o dañadas) y 2
traen códigos inexistentes (`E28059…`, de fábrica sin remarcar del todo, y
`001102C20000…`, con origen `00`).

**Pendiente:**
- cargar los códigos en producción después de desplegar;
- reimprimir los chips dañados;
- no hay commit.

## Administrador limitado (01/12/2026)

**Pedido:** el Excel de roles pide un «administrador diferente a Gabi» que no
vea ni cambie valores. El usuario lo precisó así: no ve los valores de
compra ni los precios de venta habilitados, porque ahí se ve cuánto se espera
ganar, y eso solo lo sabe la dueña. Diseño en `docs/administrador-limitado.md`.

**Decisiones del usuario:**
- el administrador limitado autoriza descuentos, pero los precios manuales
  los autoriza solo quien tiene acceso a costos;
- gestiona usuarios, menos las cuentas de administrador;
- Facturación queda como está.

**Diseño:** una marca `users.costAccess` en el usuario, no un rol nuevo. Así
siguen valiendo las reglas que dicen «si es `ADMIN`».

**Migración `20261201150000_admin_cost_access`** (aditiva; 31 migraciones):
- aplicada en `solaluminios_dev`, `solaluminios_ensayo_manual` y la base de
  pruebas, sin diferencias;
- marca con acceso a todos los administradores que ya existían;
- CHECK `users_cost_access_admin_only`.

**API:**
- **`@CostAccess()`** (`auth/cost-access.ts` y `RolesGuard`): compras,
  precios de venta, lista de precios, lotes, y aprobar o rechazar un precio
  manual.
- **Cotizaciones:** sin acceso a costos no salen la regla de precio, el margen
  ni el costo base. Los precios manuales del administrador limitado quedan por
  autorizar, y la solicitud solo va a un administrador con acceso
  (`GET /sales/price-approvers`).
- **Usuarios:**
  - sin acceso a costos no se crean ni se modifican administradores, ni se
    asciende a nadie a administrador;
  - `PATCH /users/:id/cost-access` es solo para quien tiene acceso;
  - siempre queda al menos un administrador activo con acceso, con un
    bloqueo `FOR UPDATE` contra cambios simultáneos.
- **Sesión:** `/auth/me` y el inicio de sesión devuelven `costAccess`.

**Web:**
- **Administración:** sin acceso a costos se ocultan Lotes, Compras, Precios
  de venta y Lista de precios.
- **Usuarios:**
  - las cuentas de administrador quedan de solo lectura y «Administrador» no
    aparece como opción;
  - la dueña da o quita el acceso a costos de cada administrador.
- **Cotización:** el administrador limitado envía sus precios manuales a
  autorizar, como un vendedor.

**Pruebas:**
- **Unitarias:** `users.service.spec.ts`, con 13 casos.
- **E2E:** `test/admin-cost-access.e2e-spec.ts`, con 6 casos. El ayudante
  `createTestUser` crea los administradores con acceso a costos, salvo
  `{ costAccess: false }`.
- **Prueba aislada:** `users-last-admin.isolated-spec.ts` quedó ajustada; no
  se ejecutó.
- **API:** `build`, `oxlint` (solo los 2 avisos que ya había en
  `order-payments`), **93/93** unitarias y **303/303** e2e (38 archivos).
- **Web:** `tsc`, `oxlint`, pruebas (33/33 de números y 7/7 del lector).

**Navegador** (5174, cuenta temporal `prueba.limitada` en
`solaluminios_dev`, borrada al terminar junto con sus registros de ingreso):
- **Administración:** muestra solo Familias, Referencias, Proveedores,
  Códigos de chip, Lectores fijos y Usuarios.
- **Usuarios:**
  - la fila del administrador aparece sin selector de rol, con la ubicación
    bloqueada y el aviso «La gestiona la administración con acceso a
    costos»;
  - en los roles no aparece «Administrador».

**Pendiente:**
- desplegar la migración; después, Gabi quita el acceso a los demás
  administradores;
- no hay commit.

## Compra y venta de accesorios, rol «Ventas y accesorios» (02/12/2026)

**Pedido:** seguir con los permisos del Excel de roles.

**Decisiones del usuario:**
- Accesorios digita los valores de la compra de accesorios;
- Gabi fija el precio de venta con margen sobre el costo;
- el alcance es todo, incluida la entrega 3;
- se crea el rol nuevo «Ventas y accesorios»;
- la orden mixta sin existencias es todo o nada.

Diseño en `docs/accesorios-venta.md`. Antes de empezar se hizo el merge de
`chips-y-administrador-limitado` en `main` (fast-forward, sin push).

**Migraciones** (aditivas; 34 en total), aplicadas en `solaluminios_dev`,
`solaluminios_ensayo_manual` y la base de pruebas, sin diferencias:
- `20261202100000_sales_accessory_access`: `users.accessoryAccess`, con
  CHECK solo para `SALES`.
- `20261202110000_accessory_purchases`:
  - `TaskKind.SALE_PRICE_PENDING` y `tasks.purchaseId` (CHECK);
  - `accessory_vouchers.purchaseId`;
  - `inventory_movements.purchaseLineId`, con CHECK y un trigger que exige
    el mismo accesorio, color, origen y unidades;
  - las referencias de accesorios quedan controladas en inventario.
- `20261202120000_accessory_sales`:
  - `customers.counter`, con índice único parcial (un solo «Mostrador»);
  - `sales_orders.accessoryLocationId`.

**API:**
- **Rol:**
  - `auth/accessory-access.ts`: el guard admite a «Ventas y accesorios»
    en las rutas de `ACCESSORIES`;
  - `accessories/accessory-warehouse.ts`: la bodega que opera cada
    persona.
- **Compra:**
  - `POST /accessories/purchases`: compra confirmada, ingreso `IA`
    vinculado y la tarea de precio a la dueña (sin valores en la tarea);
  - `supply/purchase-rows.ts`: cálculo compartido con las compras del
    administrador;
  - un precio habilitado para cada renglón cierra la tarea; la dueña también
    puede cerrarla a mano.
- **Venta:**
  - cotizaciones con accesorios, sin proveedor; Accesorios solo cotiza
    accesorios;
  - los accesorios siempre se venden con inventario;
  - `GET /sales/counter-customer`;
  - `confirmOrder` reserva los accesorios en su bodega y los perfiles en su
    ubicación, todo o nada;
  - el despacho lleva perfiles o accesorios, y el de accesorios va a
    Accesorios;
  - la canasta nunca se abre.
- **Permisos:** `ACCESSORIES` lee catálogo, ubicaciones y proveedores, y
  usa las rutas de Ventas y de despachos sobre sus documentos.
- **Devoluciones:** las de accesorios se rechazan con un mensaje.

**Web:**
- **Usuarios:** la opción «Ventas y accesorios».
- **Canastas → Compra:** formulario con proveedor, factura y valores por
  canasta, con el cálculo del total y del costo por unidad.
- **Tareas:** «Fijar precios de venta» abre Precios de venta con la compra
  elegida; «Mantener precios actuales» cierra la tarea.
- **Accesorios en el menú:** «Ventas de mostrador» y «Despachos».
- **Cotización:**
  - el selector ofrece accesorios: solo accesorios para Accesorios, todo
    para Ventas;
  - los accesorios se cuentan en «Unidades»;
  - botón «Cliente de mostrador».
- **Orden:**
  - confirmar sin ubicación cuando solo hay accesorios;
  - despachos separados de perfiles y accesorios.

**Pruebas:**
- **Nuevas:**
  - `accessories-purchases.e2e-spec.ts` (5 casos);
  - `accessories-sales.e2e-spec.ts` (3 casos).
- **Ajustadas a las decisiones nuevas:**
  - `accessories-role`: Accesorios lee el catálogo y vende;
  - `catalog-accessories`: una cotización acepta accesorios con precio;
  - `sales-returns-hardening`: Accesorios consulta el saldo a favor.
- **API:** `build` y `oxlint` (solo los 2 avisos que ya había) y **93/93**
  unitarias.
- **E2E:** la última corrida completa dio 308 de 311. Las 3 fallas venían del
  campo nuevo `accessory` en `GET /sales/price`: dos comparaciones exactas, más
  una falla en cadena. Se ajustaron, y `sales-dispatch` y `untracked-sales`
  pasaron 35/35.
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**Navegador** (5174, cuenta temporal `prueba.accesorios` en
`solaluminios_dev`, ya borrada):
- **Compra:** con 10 unidades, $100.000, 10 % de descuento y 19 % de IVA
  mostró «Total $ 107.100 · costo por unidad $ 10.710». No se guardó.
- **Ventas de mostrador:**
  - el selector solo ofreció familias de accesorios;
  - «Cliente de mostrador» eligió «Mostrador»;
  - la rodachina mostró «Unidades», «Disponible en las canastas: 50
    unidades» y el aviso de precio pendiente del accesorio.
- **Datos que quedaron:** el cliente «Mostrador» quedó creado en desarrollo
  y se le asignó como creador el administrador más antiguo.

**Pendiente:**
- desplegar las migraciones;
- devoluciones de accesorios y venta «por metro»;
- no hay commit.

## Sucursales nuevas y pasillos sin burros (02/12/2026)

**Pedido:**
- sucursal principal Solualuminios con bodega y almacén;
- sucursal Siberia;
- pasillos 1 a 12 en la principal;
- que todo quede en el servidor al desplegar.

**Decisiones del usuario:**
- la principal es la Sede 139;
- Siberia lleva solo bodega;
- **se quitan los burros:** en pantalla solo el pasillo, y por dentro un
  burro oculto por pasillo.

Detalle en `docs/pasillos-sin-burros.md`.

**Migración `20261202130000_main_branch_and_aisles`** (solo datos, no duplica
nada si algo ya existe; 35 migraciones):
- **Desarrollo:** la Sede 139 quedó como Solualuminios, con Bodega
  Solualuminios (pasillos 1 a 12, cada uno con su burro 1), Almacén
  Solualuminios y su bodega de accesorios; además, Siberia con Bodega
  Siberia.
- **Bases:** aplicada en `solaluminios_dev`, `solaluminios_ensayo_manual` y la
  base de pruebas.

**API:**
- `locations/aisle-rack.ts`: con `aisleId`, el paquete va al burro oculto
  del pasillo (lo crea si falta). Lo usan el registro, el lote, los traslados
  y la recepción de China.
- Un pasillo nuevo trae su burro 1.
- Los mensajes hablan del pasillo.

**Web:**
- `LocationSelectors` ya no muestra el burro.
- Los formularios envían `aisleId`.
- Paquetes, resumen, despachos, solicitudes y sueltos muestran solo el
  pasillo.

**Pruebas:**
- `test/aisles-without-racks.e2e-spec.ts` (2 casos).
- **API:** `build`, `oxlint` (los 2 avisos que ya había) y **93/93**
  unitarias.
- **E2E:** la corrida completa dio 309 de 313. Las 4 fallas eran pruebas que
  esperaban «Burro» en los textos (una de ellas arrastró a dos más). Se
  ajustaron, y `loose-profiles` y `retail-store-loose` pasaron 13/13.
- Web: `tsc`, `oxlint` y pruebas.

**Navegador** (5174, cuenta temporal de bodega, ya borrada): el registro pide
sucursal, bodega y pasillo. Bodega Solualuminios lista los pasillos 1 a 12 y
aparece Siberia. No se guardó ningún paquete.

**Pendiente:**
- desplegar;
- asignar las ubicaciones a los usuarios;
- definir los pasillos de Siberia;
- no hay commit.

## Códigos de chip en producción (02/12/2026)

**Pedido:** los códigos de chip solo estaban en desarrollo (cargados a mano);
el usuario pidió que lleguen al servidor con el despliegue.

**Migración `20261202140000_epc_codes_data`** (solo datos; 36 migraciones):
- colores NP = C1, BM = C2, BP = C3, CR = C4 y CH = C5;
- referencias S351, S369, S391, S463 y 3771;
- B1 = China, que ya existía;
- solo asigna un código si el color o la referencia existe, no tiene código
  y el código no lo usa otro.

Las referencias T y U de la segunda hoja quedan fuera hasta que se
confirmen.

**Pruebas:**
- aplicada en `solaluminios_dev` (sin cambios: ya estaban), en
  `solaluminios_ensayo_manual` y en la base de pruebas;
- `epc-serial.e2e-spec.ts` 4/4.

## Bodega de accesorios en la sucursal principal (02/12/2026)

**Pedido:** que la bodega de accesorios esté en la sucursal principal, por
migración. El usuario ya está creando usuarios de prueba en el servidor.

**Migración `20261202150000_principal_accessory_warehouse`** (solo datos; 37
migraciones):
- **Si la principal ya la tiene:** no cambia nada.
- **Si hay una sola en otra sucursal:** la mueve a Solualuminios. Si el
  código ya existe ahí, le agrega `-ACC`.
- **Si no hay ninguna:** crea «Bodega de accesorios».

**Pruebas:**
- aplicada en `solaluminios_dev` (sin cambios, ya estaba en Solualuminios),
  en `solaluminios_ensayo_manual` y en la base de pruebas;
- `aisles-without-racks` 2/2;
- el caso de mover se probó en desarrollo dentro de una transacción
  revertida: la bodega pasó de «7 de agosto» a Solualuminios, y la base
  quedó como estaba.

## Chips: la T se escribe D y la U se escribe C (02/12/2026)

**Pedido:** «los chips no llegan en la nomenclatura hasta la T»: el
hexadecimal termina en F, y por eso se usa la D para la T. Debe quedar en
producción.

**Lector** (`inventory/epc-serial.ts`, `substitutedReferenceCode`):
- Si la referencia no tiene código propio ni existe con el código sin
  ceros, lee la D como T y la C como U: `00D094` es T094, `000D82` es T82
  y `00C068` es U068.
- La U → C la anotó el planificador en la hoja («U cambia por C»).
- Sirve también para las referencias T y U que se creen después.

**Migración `20261202160000_epc_codes_t_u`** (solo datos; 38 migraciones):
- carga el código propio de las referencias T y U que ya existen, con relleno
  de ceros hasta 6 caracteres;
- no pisa códigos y no repite un código que ya tenga otra referencia;
- en desarrollo asignó 27 (21 T y 6 U).

**Web:** la pantalla Códigos de chip explica la regla.

**Pruebas:**
- unitaria `epc-serial.spec.ts` (D→T y C→U);
- e2e `epc-serial.e2e-spec.ts`: una referencia T nueva, sin código, se
  reconoce por la D del chip;
- la migración se aplicó en `solaluminios_dev`, `solaluminios_ensayo_manual`
  y la base de pruebas;
- API: `oxlint` (los 2 avisos que ya había), **94/94** unitarias y **313/313**
  e2e (41 archivos).

## Registro masivo de chips serializados por pasillo (03/12/2026)

**Pedido:** con los chips serializados, leer en corto con la pistola, elegir
el pasillo (y con él la bodega y la sucursal) y registrar todo, sin uno a uno.
Con la misma «Distancia de lectura» de la lectura masiva.

**Decisiones del usuario:**
- el tipo de registro se elige una vez por tanda;
- la llegada es la del chip: el campo es `0` + mes + quincena + año, y se
  guarda solo el mes y el año;
- los chips ya registrados solo se informan;
- se guardan los chips buenos y los demás quedan aparte.

Plan y detalle en `docs/registro-masivo-serializado.md`.

**Cambios:**
- **Lector** (`epc-serial.ts`): `arrival {month, half, year}` en lugar de
  `printedOn`. `012126` (diciembre, 1.ª quincena) ya no se rechaza.
- **API:** `POST /inventory/bundles/serialized-batch` y
  `SerialBatchService`; la búsqueda de reintentos del lote cubre 200.
- **Web:**
  - Lectura masiva → «Registrar tanda en pasillo»;
  - `chipArrival` en `lib/epc.ts`;
  - Registrar paquete llena la llegada desde el chip.
- **Base de datos:** sin migración.

**Pruebas:**
- unitarias del campo de fecha;
- `serialized-batch.e2e-spec.ts` (2 casos);
- API: `oxlint` (los 2 avisos que ya había), **94/94** unitarias y **315/315**
  e2e (42 archivos);
- web: `tsc`, `oxlint`, pruebas y `build`.

**Navegador** (cuenta temporal de bodega, ya borrada):
- se leyeron 5 chips en modo teclado;
- 3 T094 quedaron registrados en el Pasillo 3 de Bodega Solualuminios;
- 2 quedaron aparte con su motivo;
- los paquetes y el lote de prueba se borraron.

## Interfaz: barras, usuarios, menú lateral y lectura masiva (03/12/2026)

**Pedido:** las barras de desplazamiento se veían antiguas y costaba
deslizarlas; en Usuarios la información no se veía; la llave del menú lateral
quedaba encima del texto; hacer la lectura masiva más intuitiva, con el
manual de marca.

**Cambios (solo web, sin API ni permisos):**
- **Barras:** delgadas, redondeadas y en tonos de marca (`index.css`); claras
  sobre el azul marino del menú lateral.
- **Pestañas** (`.tabs`): pasan a una segunda línea en vez de deslizarse. Las
  de Administración (`.tabs-scroll`) en celular son una sola línea que se
  desliza con el dedo, con bordes difuminados, y la pestaña abierta queda a la
  vista.
- **Usuarios** (`UsersAdmin.tsx`): la tabla pasa a tarjetas, una por persona:
  - cabecera con iniciales, nombre, usuario, correo y estado;
  - rol, ubicación y último ingreso;
  - acciones al pie.
  
  Las tarjetas angostas (menos de 620 px) quedan en una columna. Los selects
  tienen el estilo de los campos de la marca. Lógica y permisos sin cambios.
- **Menú lateral:**
  - nombre, usuario y rol en líneas propias, cortados con «…» si son largos;
  - debajo, los botones «Contraseña» y «Salir»;
  - la llave se redibujó;
  - el menú es un poco más compacto: los 12 accesos de administración caben
    en 860 px de alto;
  - `overflow: clip` evita que el menú se desplace solo y esconda el logo
    (pasaba antes al pulsar un acceso de abajo).
- **Lectura masiva:**
  - guía de 3 pasos: prepara la pistola, lee, elige qué hacer;
  - aviso de que al conectar se elige la distancia de lectura;
  - secciones «Lo que leíste, por referencia», «¿Qué quieres hacer con lo
    leído?» (trasladar o registrar tanda) y «Chip por chip»;
  - en la tanda: «¿Dónde quedan?», «¿Qué es?» con dos botones grandes en
    lugar de los radios, que se veían rotos, y «Listos para registrar».
- `initialsOf` pasa a `lib/format.ts`; la usan el menú y las tarjetas.

**Pruebas:**
- web: `tsc`, `oxlint`, pruebas y `build`;
- navegador a 1520, 1280 y 375 px con una cuenta temporal de administrador,
  ya borrada:
  - Usuarios: tarjetas con toda la información; «Cambiar usuario» se abrió y
    se canceló sin guardar;
  - menú lateral y pestañas;
  - Lectura masiva con 10 chips en modo teclado, sin guardar nada.

## Recepción China oculta (03/12/2026)

**Pedido:** quitar la pantalla de Recepción China, que por el momento no se usa.

**Cambios (solo web):**
- `lib/features.ts`: `CHINA_RECEPTION = false`.
- `App.tsx`: sin la entrada del menú; la vista `receive` ya no se abre por
  URL, acceso directo ni notificación.
- `HomeView.tsx`: sin el mosaico «Recepción China».
- El código de la pantalla y la API `/inbound` se conservan. Para volver a
  mostrarla basta poner `CHINA_RECEPTION = true`.

**Pruebas:**
- web: `tsc`, `oxlint`, pruebas y `build`;
- navegador (cuenta temporal de bodega, ya borrada): ni el menú ni el inicio
  muestran Recepción China.

## Manual de Lectura masiva (03/12/2026)

**Pedido:** un manual de la nueva lectura masiva, con pantallazos.

**Archivos:**
- `docs/manual/manual-lectura-masiva.html` y `Manual-Lectura-Masiva.pdf`
  (16 páginas, A4, misma plantilla de los manuales de Bodega y Ventas). Cubre:
  - los tres pasos;
  - distancia de lectura y modo teclado;
  - contadores, resumen por referencia y chip por chip;
  - registrar tanda en pasillo, con la estructura del chip serializado y los
    motivos de rechazo;
  - traslado masivo, celular y preguntas frecuentes.
- `docs/manual/img/lectura-01…13-*.jpg`: 11 pantallazos de computador
  (1280×800, escala 1,5) y 2 de celular (390×844, escala 2).
- `docs/manual/README.md`: el manual en la tabla.
- `herramientas/seed-manual.mjs`: el administrador de demostración se crea con
  `costAccess`, que ahora piden las compras y los precios.

**Cómo se hizo:**
- Base local `solaluminios_ensayo_manual` recreada con
  `herramientas/README.md`, con datos ficticios. Además:
  - códigos de chip de los colores (C1–C5) cargados por el API, porque la
    migración de datos corre antes de que el seed cree los colores;
  - usuarios `andres.rojas` y `paola.herrera`.
- Lecturas simuladas en modo teclado, 17 chips:
  - 5 paquetes registrados;
  - 6 chips 387 Blanco pintura y 4 T094 Negro pintura, serializados de China;
  - 1 chip de fábrica;
  - 1 chip con color C9 sin código.
- Se guardó la tanda (10 paquetes en Bodega 116 · Pasillo 1) y se hizo un
  traslado de 13 paquetes al Pasillo 2.
- Al terminar se borraron la base de demostración y `seed-manual.json`, y se
  detuvieron el API, la web y Edge.

**Pendiente:**
- pantallazos con la pistola real: conectada, el selector «Distancia de
  lectura» y una lectura en curso. En el manual están marcados como pendientes.
- Detalle visual visto en los pantallazos: la tarjeta «Registrar tanda en
  pasillo» tiene un espacio vacío arriba (margen superior del título
  `h2.subtitle` dentro de la tarjeta). No se cambió.

## Chip de la SLU82 (04/12/2026)

**Problema:** los chips `000082C1B100801122600001` (SLU82 negro) y
`000082C2B100801122600004` (SLU82 silver) no se reconocían. Los colores sí
(C1 = NP, C2 = BM). La referencia no: el lector quita los ceros y busca la
referencia «82», pero en el catálogo es **SLU82**. Las otras SLU (1101, 1102…)
están en el catálogo sin «SLU», por eso no fallaban.

**Cambio:**
- migración de datos `20261204100000_epc_code_slu82`: código de chip `000082`
  para SLU82, solo si no tiene código y nadie usa `000082`; no sobrescribe
  nada;
- `docs/chips-serializados.md`: la fila de SLU82.

**Pruebas (desarrollo):**
- `prisma migrate deploy` en `solaluminios_dev`: aplicada;
- `EpcSerialService.decodeMany` sobre la base de desarrollo, solo lectura:
  - los dos chips dan SLU82, Negro pintura / Blanco mate, China, 8 perfiles,
    2.ª quincena de noviembre de 2026, sin problemas;
- SLU82 es un perfil (familia TUBULARES-ALETA), así que entra en la tanda.

**Producción:** entra con el siguiente despliegue (`prisma migrate deploy`).
Mientras tanto se puede asignar a mano en Administración → Códigos de chip.

## Recargar la página ya no cierra la sesión (07/12/2026)

**Pedido:** que recargar no saque de la sesión, porque molestaba a los
clientes, y revisar posibles fallas alrededor de esto.

**Cambios (solo web; API, JWT y permisos sin cambios):**
- `session/storage.ts` (nuevo): la sesión (token, usuario y vencimiento) se
  guarda en el **`sessionStorage` de la pestaña**.
  - Recargar o actualizar la app la conserva.
  - Cerrar la pestaña o la app, «Salir», un 401 o la hora del token la
    terminan.
  - No se restaura una sesión vencida, a punto de vencer (menos de 15 s) o
    dañada; la vencida avisa «Tu sesión venció».
  - Si el navegador no deja guardar, funciona como antes (en memoria).
- `SessionProvider.tsx`:
  - restaura la sesión antes del primer render, sin parpadeo del ingreso;
  - pregunta a `/auth/me` quién es el usuario y actualiza rol, acceso a
    costos, ubicación y cambio de clave pendiente;
  - un 401 (usuario desactivado, clave cambiada, token inválido) lleva al
    ingreso con aviso; sin conexión se conserva la sesión.
- `pwa/launchView.ts` y `App.tsx`: al recargar se vuelve a la **misma
  sección** (por usuario y pestaña); «Salir» la olvida.
- `LoginView.tsx`: «Si recargas la página sigues dentro. Al cerrar la pestaña
  o la aplicación, o después de una hora, tendrás que ingresar de nuevo.»
- Manuales de Bodega, Ventas y Lectura masiva (HTML y PDF), su README y
  `project-context.md`: el texto sobre recargar.

**Pruebas:**
- web: `tsc`, `oxlint`, `pnpm test` (chafon 7/7, numbers 33/33, nuevo
  `session.test.mts` 7/7) y `build`;
- navegador (cuenta temporal `prueba.bodega` en desarrollo, ya borrada):
  1. recargar en Lectura masiva sigue dentro y en Lectura masiva;
  2. rol cambiado a mano en el almacenamiento: `/auth/me` lo corrige a Bodega;
  3. token dañado: vuelve al ingreso con aviso y borra lo guardado;
  4. sesión vencida: vuelve al ingreso con «Tu sesión venció»;
  5. «Salir» y recargar: queda en el ingreso, sin nada guardado.

**Revisado y no cambiado (para decidir):**
- **La hora del token:** a la hora se sale aunque se esté trabajando. No hay
  refresh token; cambiarlo toca el API.
- **Recargar sigue perdiendo** la lectura masiva en pantalla y la conexión
  Bluetooth. La lista por guardar de Registrar sí se conserva. F5 no avisa;
  solo la actualización de la app avisa.
- **Rol cambiado por un administrador** mientras la persona trabaja: tras
  recargar, durante un instante la pantalla usa el rol anterior hasta que
  responde `/auth/me`. El API bloquea igual; puede verse un 403 suelto.
- **Pestaña duplicada:** copia la sesión. «Salir» en una no cierra la otra:
  el token sigue válido hasta su hora, como antes, porque el API no revoca
  tokens al salir.
- **Navegadores que restauran pestañas al reabrirse** pueden restaurar la
  sesión si no ha pasado la hora.

## Pruebas de teclados en celular (07/12/2026)

**Pedido:** probar y analizar cómo se comportan los teclados en los celulares.

**Resultado:** `docs/teclados-celular.md`. Solo análisis, sin cambios de
código.

**Cómo se probó:**
- inventario de 150 campos;
- Edge emulando Android (390×844, toque) con teclas reales por DevTools,
  incluida la pistola HID (chip + Enter);
- teclado abierto simulado con 500 px de alto;
- cuentas temporales `prueba.bodega` y `prueba.admin` en desarrollo, ya
  borradas. Ningún paquete se guardó: se verificó en la base.

**Principales hallazgos:**
- 97 de 99 campos con letra de menos de 16 px: zoom al tocarlos en iPhone;
- con el teclado abierto, la barra superior, el aviso «sin guardar» y la
  barra de abajo dejan poco espacio;
- Android oculta el teclado en pantalla cuando la pistola está en modo HID;
- `autoFocus` abre el teclado al entrar a Consultar chip y a otras
  pantallas;
- ningún campo tiene `enterKeyHint`.

Los flujos con la pistola HID (Consultar, Registrar y Lectura masiva)
funcionan bien. No se probó en un celular real.

## Packing list del contenedor contra los chips leídos (10/12/2026)

**Pedido:** subir el Excel del packing list al llegar el contenedor, leer los
chips los días siguientes y comparar lo que hay con lo que debería haber.
Diseño y reglas en `docs/packing-list.md`.

**Decisión de diseño:**
- **Cómo se une con los paquetes:** por la quincena de llegada grabada en el
  chip (`0` + mes + quincena + año). No hace falta enlazar cada paquete a mano.
- **Una quincena, un packing list:** subir otro pide reemplazarlo.
- **No suma inventario:** solo guarda lo esperado. El documento de contexto lo
  tenía como fase 2 («cargamentos esperados»); el usuario lo pidió
  explícitamente.

**Migración `20261210100000_packing_lists`** (aditiva, 41 migraciones):
- tablas `packing_lists` y `packing_list_lines`, con CHECK de la llegada;
- aplicada en `solaluminios_dev` y en la base de pruebas e2e.
- **En producción:** `prisma migrate deploy` al desplegar.

**API** (módulo `packing-lists`, ADMIN y WAREHOUSE; quitar solo ADMIN):
- `GET /packing-lists`, `POST /packing-lists` (multipart con el .xlsx),
  `GET /packing-lists/:id` y `POST /packing-lists/:id/remove`;
- lector del Excel por títulos de columna (`packing-list-excel.ts`) y
  comparación pura (`packing-list-compare.ts`).

**Web:**
- **Inventario → «Packing list»:** menú lateral y mosaico de Inicio, para
  administrador y bodega;
- **Subir:** Excel, nombre y llegada (muestra cómo se ve en el chip);
- **Detalle:** totales, pestañas Faltan / Sobran / Completos / Todo, tamaños
  `16×6 + 1×5` y n.º de chip que faltan;
- **Cliente API:** `apiRequest` acepta `FormData` (sin `Content-Type` JSON).

**Con el Excel real** (`PACKING CONTENEDOR NOVIEMBRE 2.xlsx`):
- 160 filas, sin avisos: todas las cantidades totales cuadran;
- todas las referencias y colores se reconocen, incluidos SLU391 → 391,
  S391, SLU82, 3771, T y U, y P.Negra;
- esperado: 1.289 paquetes y 14.571 perfiles.

**Prueba en navegador** (5174 contra 3101, base de desarrollo):
- **Datos de prueba:** cuenta temporal `prueba.bodega` y 46 chips de prueba de
  `011226` registrados por lectura masiva (3771 NP completo, 20 de 23 SLU1101
  Silver, 4 de 6 S391 NP, A009 Silver con un paquete de 33 en vez de 34 y un
  3771 Crudo que no está en el packing list).
- **Resultado:** 46 registrados, 1.245 faltan y 2 sobran.
  - 3771 NP completo;
  - S391: faltan 1×8 + 1×5, «Chips n.º 5, 6»;
  - 1101: faltan 3×8, «Chips n.º 21, 22, 23»;
  - A009 BM: «Otros tamaños»;
  - 3771 CR: «No está en el packing».
- **Reemplazo:** subir de nuevo la misma quincena pidió confirmación y
  reemplazó.
- **Limpieza** por EPC exacto y en una transacción: 46 movimientos, 46
  paquetes, 5 lotes creados por la cuenta temporal, el packing list y la
  cuenta. Verificado: 0 paquetes `011226` y 0 packing lists.

**Pruebas:**
- **API:** `build`, `oxlint` sin avisos nuevos y **102/102** unitarias
  (8 nuevas en `packing-list.spec.ts`);
- **e2e:** `test/packing-lists.e2e-spec.ts` con 3 casos (comparación,
  reemplazo, archivos malos, roles y quitar).
  - **Suite completa:** **318/318** (43 archivos) con `pnpm test:e2e
    --maxWorkers=2`.
  - **Con el paralelismo por defecto:** dos corridas fallaron por *timeouts*
    de conexión a PostgreSQL (503 y «Connection terminated»), con el API y
    la web de prueba abiertos y también sin ellos. Los mismos archivos
    pasan solos. Es carga del equipo, no del código.
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**Límites:**
- los chips registrados a mano (de fábrica o dañados) no cuentan, porque no
  dicen su quincena;
- dos contenedores en la misma quincena se suben como un solo Excel;
- los n.º de chip que faltan solo se muestran si los consecutivos leídos están
  entre 1 y el total esperado.

## Cerrar packing lists y serializado para el remarcado (10/12/2026)

**Pedido:**
- poder marcar un packing list como cerrado para distinguir dos contenedores
  de la misma quincena (ya hay muchos chips impresos, así que el formato del
  chip no cambia);
- el serializado de todo el packing list en Excel, con llegada `012126`, para
  el software de remarcado.

**Serializado:** `docs/serializado/Serializado-Packing-Llegada-012126.xlsx`
(no está en Git).
- **Contenido:** 264 trabajos (uno por celda PAQ*UNID) y 1.289 chips, con la
  referencia, el color, el origen, los perfiles, la llegada y el contador
  inicio–fin por referencia y color.
- **Verificado:** cada EPC pasó por `EpcSerialService` contra
  `solaluminios_dev` y se lee como su fila. Todos son únicos.

**Cierre** (diseño en `docs/packing-list.md`):
- **Migración `20261210120000_packing_list_close`** (aditiva, 42
  migraciones; aplicada en desarrollo y en pruebas):
  - `closedAt` y `closedById`;
  - índice único parcial de un abierto por quincena;
  - tabla `packing_list_bundles`.
- **API:**
  - `POST /packing-lists/:id/close` (ADMIN, WAREHOUSE) y `/reopen` (ADMIN);
  - el reemplazo y el 409 de la subida aplican solo al abierto;
  - el detalle trae `closedAt`, `closedBy` y `sameArrival`.
- **Web:**
  - botones «Cerrar packing list» (pide confirmación con lo que falta) y
    «Reabrir» (administrador);
  - etiqueta «Cerrado» en la lista;
  - avisos del cierre y de otro contenedor cerrado en la misma quincena.

**Prueba en navegador** (5174 contra 3101, base de desarrollo, cuenta
temporal `prueba.bodega`):
- **Contenedor 1:** 37 chips `011226`; se cerró con 37.
- **Contenedor 2:** se subió para la misma quincena sin pedir reemplazo y
  empezó en 0. Con 10 chips nuevos contó 10, y el 1 siguió en 37.
- **Chips atrasados:** los 1101 n.º 21 a 23 del contenedor 1, registrados
  después del cierre, contaron para el 2 (regla documentada).
- **Incidente:** la prueba cerró primero por error el packing list del
  usuario «PACKING CONTENEDOR NOVIEMBRE 2(1)» (`012126`, 19 paquetes), por
  abrir la primera fila de la lista.
  - Se revirtió de inmediato: se borraron sus 19 asignaciones y se vaciaron
    `closedAt` y `closedById`.
  - Su `updatedAt` quedó con la hora de ese cierre.
- **Limpieza** por EPC exacto: 47 paquetes, 47 movimientos, 5 lotes, los 2
  packing lists de prueba y la cuenta temporal.
  - **Verificado:** queda solo el packing list del usuario, abierto, con sus
    19 paquetes, y 0 asignaciones.

**Pruebas:**
- **API:** `build`, `oxlint` y 102/102 unitarias;
- **e2e:** `packing-lists.e2e-spec.ts` 4/4, con el caso de dos contenedores:
  cerrar, subir el segundo, contar solo lo nuevo, y reabrir solo el
  administrador y sin otro abierto;
- **e2e completa:** **319/319** (43 archivos) con `--maxWorkers=2`;
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**Commit:** subido a main el 11/12/2026.

## Revisión de la venta sin inventario (11/12/2026)

Revisión de solo lectura, a pedido del usuario, con tres subagentes (API,
pantallas y aviso de «vender con chip»). No se cambió código.

**¿Avisa si hay chips de una referencia «Sin inventario»?** **No.**
- Registrar paquetes de una referencia sin inventario no la marca, no la
  bloquea ni avisa: registro, cola, lectura masiva por pasillo y Recepción
  China (`inventory.service.ts:266`, `inbound.service.ts:283`). Solo los
  accesorios se marcan solos (`accessories.service.ts:245`).
- La migración `20261128120000_untracked_sales` marcó una sola vez las
  referencias que ya tenían paquetes; lo registrado después queda «Sin
  inventario».
- `GET /sales/price` solo mira `stockTracked`. La cotización pide la
  disponibilidad, pero la oculta en un perfil sin inventario
  (`QuoteView.tsx:624-633`).
- Administración → Referencias no muestra cuántos paquetes tiene cada una.
- En la base de desarrollo, T094 está «Sin inventario» con 1 paquete vivo
  (8 perfiles NP). Consulta de solo lectura.

**Hallazgos principales (verificados en el código):**
- Cambiar la marca con órdenes abiertas: el renglón conserva la marca de la
  conversión. Una entrega sin inventario de material que luego se registró
  con chip deja el stock inflado. La marca cambia con un clic, sin
  confirmación ni auditoría.
- La tarea de entrega se abre antes de revisar faltantes
  (`sales.service.ts:1990` frente a `:2023`); bodega puede entregar con la
  orden en PENDING_SUPPLY, y luego la orden se puede cancelar con material ya
  entregado, sin devolución posible.
- Una cotización a precio de lista que se convierte después de marcar la
  referencia queda como renglón con inventario y precio de lista (y al revés).
- En la cotización, al cambiar referencia, color u origen se ve un instante
  el precio y la marca de la anterior (`useLoad` conserva el dato mientras
  carga); «Guardar» no avisa de un renglón sin precio y el API lo rechaza.
- En una orden cancelada o en borrador, el renglón dice «Bodega marca la
  entrega».

**Decisión del usuario:** aviso y arreglos (abajo).

## Aviso de chips y arreglos de la venta sin inventario (11/12/2026)

**Comportamiento (detalle en `docs/venta-sin-inventario.md`):**
- **Cotización:** un perfil «Sin inventario» con paquetes con chip de esa
  referencia y color avisa que se debe vender con chip y que administración
  la marque «Se inventaría». Es un aviso, no bloquea. `GET /sales/price` trae
  `chips: { bundles, quantity }`.
- **Administración → Referencias:**
  - «N paquetes con chip: debería inventariarse» junto a «Sin inventario»;
  - «Inventariar» y «Vender sin inventario» piden confirmación, con paquetes
    y renglones de órdenes abiertas;
  - `GET /catalog/references` trae `liveBundles` y `openOrderLines`.
- **Auditoría** `REFERENCE_STOCK_TRACKED_CHANGED` en cada cambio de la marca.
  El responsable sale de la sesión.
- **Conversión:** una cotización guardada con la otra forma de venta (precio
  de lista y ahora se inventaría, o al revés) responde 409 «Vuelve a guardar
  la cotización…».
- **Cancelar:** una orden con un renglón sin inventario ya entregado y no
  devuelto responde 409; con la devolución recibida completa, sí se cancela.
- **Cotización (web):**
  - mientras carga otra referencia, color u origen no se muestra el precio ni
    la marca de la anterior;
  - «Guardar» avisa de un renglón sin precio.
- **Orden (web):**
  - el renglón sin inventario dice «No se entregó: la orden se canceló» o, en
    borrador, que bodega recibe la tarea al confirmar;
  - la fecha de entrega usa la hora de Bogotá;
  - el aviso de faltantes dice que bodega ya tiene la tarea de lo que no
    lleva chip;
  - si todo es sin inventario, la tarjeta de confirmar no habla de reservar.

**Archivos:**
- API: `catalog.service.ts`, `catalog.controller.ts`, `sales.service.ts`,
  `test/untracked-sales.e2e-spec.ts`;
- web: `QuoteView.tsx`, `OrderView.tsx`, `ReferencesAdmin.tsx`,
  `api/types.ts`, `App.css`;
- docs: `venta-sin-inventario.md`.

Sin migración.

**Pruebas:**
- **API:** `build`, `lint` (solo los 2 avisos previos de
  `order-payments.e2e-spec.ts`) y 102/102 unitarias;
- **e2e:** `untracked-sales` 11/11, con 3 casos nuevos (aviso de chips y
  auditoría, cotización que se vuelve a guardar, cancelar con material
  entregado);
- **e2e completa:** **322/322** (43 archivos) con `--maxWorkers=2`;
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**No verificado en el navegador:** no se creó la cuenta temporal de
administrador que hacía falta para entrar.

**Datos:** ninguno en la base de desarrollo. La e2e usa su propia base, con
sufijos únicos.

**Commit:** subido a main el 11/12/2026, después del cierre de packing lists.

## Burro en el registro masivo: 12 por pasillo (11/12/2026)

Pedido del usuario: el registro masivo de chips serializados vuelve a pedir
el burro, y cada pasillo tiene 12 burros.

**Comportamiento** (detalle en `docs/registro-masivo-serializado.md`):
- **Pantalla** (Lectura masiva → «Registrar tanda en pasillo»): después del
  pasillo se elige el burro 1 a 12; sin burro no se guarda.
- **API** `POST /inventory/bundles/serialized-batch`: `rackId` opcional con
  `aisleId`, debe ser un burro activo de ese pasillo. Sin `rackId` (pantalla
  vieja en caché), el burro 1.
- **Pasillos nuevos** nacen con los burros 1 a 12.
- **Las demás pantallas** siguen eligiendo solo el pasillo (burro 1).
- **Se ve el burro** (segundo pedido del mismo día) en la lista y el detalle
  de paquetes, la lectura masiva y el historial de movimientos: «Pasillo 3 ·
  Burro 7» (`lib/format.ts`, `views/BundlesView.tsx`). Lo registrado antes o
  por las otras pantallas aparece en el burro 1 aunque no se sepa en cuál
  está. Web: `tsc`, `oxlint`, pruebas y `build`.

**Migración de datos** `20261211100000_twelve_racks_per_aisle`: agrega los
burros 1 a 12 que falten en cada pasillo; no cambia ni borra nada. Aplicada
en desarrollo: Bodega Solualuminios pasó de 12 a 144 burros (12 pasillos ×
12), y la bodega de prueba de 1 a 12.

**Archivos:**
- API: `locations/aisle-rack.ts`, `locations/locations.service.ts`,
  `inventory/serial-batch.service.ts`, `inventory/dto/serial-batch.dto.ts`,
  la migración, `test/serialized-batch.e2e-spec.ts`,
  `test/aisles-without-racks.e2e-spec.ts`;
- web: `components/LocationSelectors.tsx` (prop `racks`),
  `components/SerialBatchPanel.tsx`;
- docs: `registro-masivo-serializado.md`, `pasillos-sin-burros.md`.

**Pruebas:**
- **API:** `build`, `lint` (solo los 2 avisos previos) y 102/102 unitarias;
- **e2e:** `serialized-batch` y `aisles-without-racks` 5/5, con el caso
  nuevo (burro elegido, burro de otro pasillo rechazado, burro sin pasillo) y
  los 12 burros por pasillo y de la migración;
- **e2e completa** (`--maxWorkers=2`): 322 de 323. Falló `sales-dispatch` «purchase list filters»: sin filtros, la lista de compras trae las 200 más recientes de toda la base de pruebas, y con los datos acumulados de otras corridas ya no traía las de esta prueba. Se corrigió la prueba (ahora filtra por el proveedor de la corrida) y el archivo pasó solo 27/27. No tenía que ver con los burros;
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Al desplegar:** `prisma migrate deploy` aplica la migración de datos.

**Commit:** subido a main el 11/12/2026.

## Sesión sin cierre por tiempo (11/12/2026)

Pedido del usuario: quitar el cierre de sesión automático (antes, a la hora).

**Comportamiento:**
- **API:** el token dura 30 días (`SESSION_SECONDS` en `auth.service.ts`).
  Nueva ruta `POST /auth/refresh` (todos los roles, también con la clave
  inicial pendiente) que entrega un token nuevo para la sesión en uso. Usa el
  límite general por IP (una sucursal comparte IP).
- **Pantalla** (`session/SessionProvider.tsx`):
  - ya no cierra la sesión a la hora;
  - renueva el token cada hora mientras está abierta, al volver a la
    pantalla si pasó más de una hora y al recargar;
  - las peticiones leen el token vigente al hacerse, así la renovación no
    vuelve a cargar las pantallas;
  - sin conexión lo intenta después; un 401 cierra la sesión.
- **Sigue cerrando la sesión:** cerrar la pestaña o la app (`sessionStorage`),
  «Salir», desactivar al usuario o cambiar su contraseña (lo revisa cada
  petición).
- **Riesgo aceptado:** un token copiado sirve hasta 30 días aunque se pulse
  «Salir»; se corta cambiando la contraseña o desactivando al usuario.
- **Pantalla de ingreso:** el aviso ya no habla de una hora.

**Archivos:** `auth.module.ts`, `auth.service.ts`, `auth.controller.ts`,
`test/users-login.e2e-spec.ts`, `web/src/session/SessionProvider.tsx`,
`web/src/views/LoginView.tsx`, `docs/project-context.md`,
`docs/usuarios-y-contrasenas.md`. Sin migración.

**Pruebas:**
- **API:** `build`, `lint` (solo los 2 avisos previos) y 102/102 unitarias;
- **e2e:** `users-login` y `security` 13/13, con el caso nuevo (token de 30
  días, renovación, sin sesión 401, usuario desactivado 401);
- **e2e completa:** **324/324** (43 archivos) con `--maxWorkers=2`;
- **Web:** `tsc`, `oxlint`, pruebas y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Commit:** subido a main el 11/12/2026.

## Packing list: quincenas mezcladas (12/12/2026)

Pedido del usuario: si los chips de un contenedor tienen quincenas distintas
(ej. 3 paquetes de 177 negra, cada uno con otra quincena), cuentan igual
mientras el packing list esté abierto. Primero se armó una versión con
«quincenas adicionales» elegidas a mano y sugerencias; el usuario pidió esta
más simple y esa se descartó antes del commit (sin migración).

**Comportamiento** (detalle en `docs/packing-list.md`, «Quincenas mezcladas»):
- Un packing list abierto cuenta los chips de su quincena y, además, los de
  sus referencias y colores con cualquier otra quincena, si ningún packing
  list cerrado los tiene.
- Un chip de otra quincena es del packing list abierto de su propia quincena,
  si lo hay; si no, del abierto más antiguo con esa referencia y color. Nunca
  cuenta en dos.
- Cerrar se queda también con esos paquetes (se calculan antes de marcarlo
  cerrado).
- El detalle trae `otherFortnights` y la pantalla avisa «Incluye N paquetes
  con chip de otra quincena: …».
- Riesgo: cuentan también chips serializados viejos de esas referencias y
  colores que ningún packing list cerrado tenga.

**Archivos:** `packing-lists.service.ts`, `test/packing-lists.e2e-spec.ts`,
`web/src/views/PackingListView.tsx`, `docs/packing-list.md`.

**Pruebas:**
- **API:** `build` y `lint` (solo los 2 avisos previos);
- **e2e:** `packing-lists` 5/5, con el caso nuevo (3 quincenas de la misma
  referencia y color, otra referencia que no cuenta, un packing list abierto
  de la otra quincena que se queda con sus chips, cierre con 5 paquetes);
- **e2e completa:** 325/325;
- **Web:** `tsc`, `oxlint` y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Commit:** subido a main el 12/12/2026.

## Traslados con burro (14/12/2026)

Pedido del usuario: los traslados también llevan burro (se está haciendo
inventario y un burro equivocado es un problema); además el traslado no lo
dejaba hacer.

**Causa del bloqueo:** `BulkTransferPanel` (usado por la pestaña Traslado del
paquete y por Lectura masiva) daba por «ya está en el destino» todo paquete
del pasillo destino, sin mirar el burro: lo excluía y el botón quedaba
deshabilitado. Pasar un paquete del burro 5 al burro 7 del mismo pasillo era
imposible, y a otro pasillo siempre caía en el burro 1.

**Comportamiento** (detalle en `docs/pasillos-sin-burros.md`, «Traslados
con burro»):
- La pantalla pide pasillo y burro destino para una bodega (almacén igual
  que antes) y compara el burro para «ya está en el destino».
- API: en los dos endpoints de traslado, el pasillo sin burro se rechaza
  («Elige el burro del pasillo destino»); el burro debe ser de ese pasillo
  («El burro no es de ese pasillo»); `rackId` solo se sigue aceptando.
- `withAisleRack` (registro, lote, recepción) ahora también revisa que el
  burro enviado sea del pasillo enviado, cuando llegan los dos.
- Mensaje de mismo lugar: «El paquete ya está en ese pasillo y burro de esa
  ubicación».

**Archivos:** `locations/aisle-rack.ts` (`withTransferRack`),
`inventory/inventory.controller.ts`, `inventory-operations.service.ts`,
`web/src/components/BulkTransferPanel.tsx`, `LocationSelectors.tsx` y
`lib/forms.ts` (comentarios), `test/aisles-without-racks.e2e-spec.ts`,
`test/serialized-batch.e2e-spec.ts` (solo el tipo de una aserción, que `tsc`
marcaba), `docs/pasillos-sin-burros.md`.

**Pruebas:**
- **API:** `tsc` (solo el error previo de `test/load/inventory.load-spec.ts`),
  `lint` (solo los 2 avisos previos) y `build`;
- **e2e:** `aisles-without-racks` 3/3, con el caso nuevo (pasillo sin burro
  rechazado en los dos endpoints, burro de otro pasillo rechazado, traslado
  del burro 1 al 7 del mismo pasillo con su movimiento, repetirlo rechazado);
- **e2e completa:** 326/326;
- **Web:** `tsc`, `oxlint`, pruebas (7/7) y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Sin migración.** Una pantalla vieja guardada en el celular recibe «Elige el
burro del pasillo destino» hasta que se actualice.

**Commit:** subido a main el 14/12/2026.

## Pasillo «Por ubicar» (14/12/2026)

Pedido del usuario: un pasillo y un burro de ubicación tentativa o
desconocida en cada bodega, porque en el 3.er piso los paquetes están muy
altos para leerlos. Detalle en `docs/pasillo-por-ubicar.md`.

**Comportamiento:**
- Cada bodega `WAREHOUSE` tiene el pasillo 0 con su único burro 0, que se
  muestran como «Por ubicar». El número 0 queda reservado: los DTO ya
  exigían `@Min(1)`.
- El paquete ahí es inventario normal; luego se traslada a su pasillo y
  burro reales.
- En las pantallas «Por ubicar» sale al final de los pasillos; el burro se
  elige solo; el resumen lo ordena después de los pasillos.

**Migración nueva:** `20261214100000_unlocated_aisle`, solo de datos. Inserta
el pasillo 0 y el burro 0 en las bodegas que no los tienen (`ON CONFLICT DO
NOTHING`). No cambia el esquema.

**Archivos:**
- API: `locations/aisle-rack.ts` (`UNLOCATED`, `aisleLabel`),
  `locations.service.ts` (una bodega nueva nace con «Por ubicar»),
  `dispatch.service.ts` (texto de lugares), `inventory-queries.service.ts`
  (orden del resumen).
- Web: `lib/format.ts` (`aisleLabel`, `rackLabel`), `LocationSelectors.tsx`,
  `LooseProfilesNotice.tsx`, `DispatchView.tsx`, `MaterialRequestView.tsx`,
  `SummaryView.tsx`, `BundlesView.tsx`.
- Pruebas: `test/unlocated-aisle.e2e-spec.ts` (nueva);
  `test/aisles-without-racks.e2e-spec.ts` (los burros 1 a 12 se revisan en
  todos los pasillos menos el 0).
- Documentación: `docs/pasillo-por-ubicar.md`.

**Pruebas:**
- **API:** `tsc` (solo el error previo de `load-spec`) y `lint` (solo los 2
  avisos previos);
- **e2e:** `unlocated-aisle` 3/3 y `aisles-without-racks` 3/3;
- **e2e completa:** 329/329;
- **Web:** `tsc`, `oxlint` y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Commit:** subido a main el 14/12/2026. Migración aplicada en la BD de desarrollo (Bodega Siberia, Solualuminios y Test con su «Por ubicar»).

## Anular registro (14/12/2026)

Pedido del usuario: chips que alguien tenía en el bolsillo se leyeron y
registraron por error. Antes no había forma de quitarlos: un ajuste a 0 deja
el chip ocupado. Detalle en `docs/anular-registro.md`.

**Comportamiento:**
- `POST /inventory/bundles/annul` (solo `ADMIN`) con `{ bundleIds, reason }`,
  hasta 200 paquetes, todos o ninguno.
- Borra el paquete y su movimiento de registro, y deja el chip libre.
- Audita `BUNDLE_REGISTRATION_ANNULLED` con lo que era el paquete.
- Rechaza (409 con `problems`) si hay cualquier otro movimiento, reservas,
  despacho, solicitud, packing list cerrado, preregistro o canasta.
- Repetir la misma anulación responde `alreadyAnnulled`.
- Web:
  - pestaña «Anular registro» en el detalle del paquete; al anular muestra
    «Registro anulado»;
  - panel en Lectura masiva; los anulados salen de la lista.
- No borra el lote ni tiene pantalla de consulta de anulaciones.

**Archivos:**
- API: `inventory/bundle-annul.service.ts` (nuevo); `dto/bundle-operation.dto.ts`
  (`BundleAnnulDto`); `inventory.controller.ts`; `inventory.module.ts`;
  `inventory-operations.service.ts` (exporta `LOCK_TIMEOUT` e
  `isLockTimeout`).
- Web: `components/AnnulPanel.tsx` (nuevo), `OperationsPanel.tsx`,
  `views/BundleDetailView.tsx`, `views/BulkReadView.tsx`.
- Prueba: `test/bundle-annul.e2e-spec.ts` (nueva).
- Documentación: `docs/anular-registro.md`.

**Pruebas:**
- **API:** `tsc` (solo el error previo de `load-spec`) y `lint` (solo los 2 avisos previos);
- **e2e:** `bundle-annul` 3/3;
- **e2e completa:** 332/332;
- **Web:** `tsc`, `oxlint`, pruebas (7/7) y `build`.

**No verificado en el navegador:** sin cuenta de prueba para entrar.

**Sin migración.**

**Commit:** subido a main el 14/12/2026.

## Buscar chip: frío / caliente (14/12/2026)

Pedido del usuario: buscar un chip con la pistola Chafon tipo «frío /
caliente». Detalle en `docs/buscar-chip.md`.

**SDK:** no se encontró en el equipo (C:\dev, Descargas, Escritorio,
Documentos), así que no se pudo ver si trae una función propia de búsqueda.
No hace falta: cada lectura del protocolo ya trae el RSSI, que la app
decodificaba (`parseTag`) sin mostrarlo.

**Comportamiento (solo web, solo consulta):**
- Pantalla «Buscar chip» (`find`): tarjeta en Inicio, menú lateral, botón
  «Buscar un chip» en Consultar chip y «Buscar con la pistola» en el detalle
  del paquete (llega con el EPC escrito).
- Muestra el paquete y dónde lo espera el sistema (`GET bundles/epc/:epc`);
  un chip sin paquete también se puede buscar.
- La pistola lee de forma continua; la pantalla ignora los demás chips (solo
  los cuenta) y con el del EPC buscado calcula la señal:
  - la más fuerte de los últimos 700 ms;
  - «Sin señal» tras 1,5 s sin verlo;
  - de −75 a −35 dBm → barra de 0 a 100 %;
  - Frío / Tibio / Caliente / ¡Muy caliente!;
  - pitido del celular (Web Audio) más rápido y agudo al acercarse, que se
    puede apagar.
- Incluye «Distancia de lectura» (movida a `components/ReadRange.tsx`, la
  misma de Lectura masiva) para afinar con «Corta» al estar cerca.
- Con un chip elegido, la barra y el lector van arriba (en el celular deben
  quedar a la vista).
- No funciona en modo teclado (HID): ahí no llega el RSSI.
- La pistola sigue pitando con cada chip que lee; ese pitido es del equipo.

**Archivos:**
- Nuevos: `lib/proximity.ts`, `scripts/proximity.test.mts`,
  `views/FindChipView.tsx`, `components/ReadRange.tsx`.
- Cambiados:
  - `App.tsx`, `App.css`, `views/navigation.ts`, `pwa/launchView.ts`;
  - `views/HomeView.tsx`, `views/LookupView.tsx`,
    `views/BundleDetailView.tsx`, `views/BulkReadView.tsx` (usa `ReadRange`);
  - `package.json` (`pnpm test` incluye `proximity`).
- Documentación: `docs/buscar-chip.md`.
- Sin cambios en el API ni en la base de datos.

**Pruebas:**
- **Web:** `pnpm test` (proximity 5/5 y las anteriores), `tsc -b`, `oxlint`
  y `build`.
- **Navegador:** API de pruebas (`solaluminios_dev_e2e_test`, puerto 3101)
  y web en 5174, con la pistola Chafon **simulada**:
  - tramas reales del protocolo en notificaciones de 20 bytes;
  - solo otros chips → «Sin señal» y aviso de que lee otros chips;
  - −68 dBm → Frío; −50 dBm → Caliente (barra 68 %); −36 dBm → ¡Muy
    caliente! (100 %); sin el chip → «Sin señal» conservando la mejor señal;
  - comandos enviados: 0x70, 0x72, 0x01 (iniciar), 0x02 (detener);
  - desde Consultar chip → detalle → «Buscar con la pistola» con el EPC
    escrito; celular 375 px sin desborde; sin errores en consola.
- Usuario temporal WAREHOUSE en la base de pruebas, borrado por ID (0
  restantes). No se creó ni cambió ningún paquete.

**Pendiente con la pistola real:** confirmar el rango de RSSI (−75 a −35 dBm
es una estimación) y que el pitido del celular se oye en bodega.

**Sin migración.** Commit: subido a main el 15/12/2026.

## Compra desde Excel (15/12/2026)

Pedido del usuario: registrar compras y costos de muchas referencias (un
packing list) con una carga tipo Excel. Primero se descarga la plantilla y,
al subirla, se sugieren las correcciones para hacerlas de una vez. Detalle en
`docs/compras-excel.md`.

**Comportamiento:**
- Compras y costos → «Compra desde Excel» (solo ADMIN con acceso a costos):
  - **Descargar plantilla:** hojas Compra (con origen en lista),
    Instrucciones, Referencias y Colores (catálogo activo, sin accesorios).
  - **Revisar archivo:** el API lee el Excel sin guardar nada. Reconoce REF y
    COLOR como el packing list, números a la colombiana y porcentajes con
    formato `%`.
  - Devuelve cada fila con sus problemas (bloqueantes o avisos) y una
    corrección sugerida cuando la hay.
  - Las referencias y colores desconocidos se agrupan: una elección corrige
    todas las filas que los usan. Las opciones parecidas van primero, junto
    con todo el catálogo.
  - **Aplicar las N sugerencias** aplica de una vez las propuestas.
  - Cada fila se puede editar o quitar.
  - Origen e IVA generales para las filas que los dejan en blanco.
  - Costo por perfil y totales en vivo, con la misma regla del formulario
    (`lib/purchaseCost.ts`, extraída de `PurchasesAdmin`).
  - **Guardar borrador** usa el `POST /purchases` de siempre; la compra se
    revisa y confirma igual que una manual.
- El límite de renglones por compra sube de 100 a 300 (`SavePurchaseDto`).

**Archivos:**
- API:
  - nuevos: `supply/purchase-import.ts` (lectura, sugerencias, plantilla),
    `supply/purchase-import.service.ts`, `supply/purchase-import.spec.ts`;
  - cambiados: `supply.controller.ts` (`GET purchases/import/template`,
    `POST purchases/import`), `supply.module.ts`, `dto/supply.dto.ts`.
- Web:
  - nuevos: `components/admin/PurchaseImport.tsx`, `lib/purchaseCost.ts`;
  - cambiados: `components/admin/PurchasesAdmin.tsx`, `App.css`.
- Prueba: `test/purchase-import.e2e-spec.ts` (nueva).
- Documentación: `docs/compras-excel.md`.
- Sin migración.

**Pruebas:**
- **API:**
  - unitarias 109/109 (nuevas: purchase-import 7/7);
  - `purchase-import` e2e 4/4: plantilla, permisos (403 para el
    administrador sin costos y bodega, 401 sin sesión), lectura con
    sugerencias sin escribir en la base, archivo inválido o sin títulos,
    borrador de 150 renglones y 301 rechazado;
  - e2e completa: 335/336. Falló `sales-orders-concurrency` y
    `sales-returns-hardening` saltó 22 pruebas mientras corrían a la vez el
    lint y el `tsc`; repetidos solos, 34/34;
  - lint: solo los 2 avisos previos; `tsc`: solo el error previo de
    `load-spec`.
- **Web:** `tsc -b`, `oxlint`, pruebas y `build`.
- **Navegador** (API de pruebas en 3101, web en 5174), con un Excel de 4 filas:
  - 1 fila lista; «A-009» con «Usar A009» sugerido;
  - IVA 0,19 con «¿19 %?»; valor «mil» con «precio × perfiles = 24.000»;
  - color inventado sin parecidas, elegido de todo el catálogo;
  - «Aplicar las 3 sugerencias» corrigió todo lo sugerido;
  - con origen general Nacional, el borrador se guardó con los mismos
    totales de la vista previa (2.694.160 con IVA);
  - sin errores en consola; en 375 px la tabla se desplaza dentro de su
    recuadro.
- Datos temporales en la base de pruebas (usuario ADMIN, proveedor y la
  compra en borrador) borrados por ID: 0 restantes. Antes se creó por error
  un usuario sin proveedor (regla de código en mayúsculas); también se borró
  por ID.
- La descarga de la plantilla se probó en el e2e, no en el navegador.

**Commit:** subido a main el 15/12/2026.

## Revisión en producción: origen de compras y señal de «Buscar chip» (15/12/2026)

**Plantilla que «no descarga»:** en local responde 200 y Excel abre el
archivo sin errores. En producción se sospechó un API sin actualizar; se dio
el comando de diagnóstico (401 = ruta nueva, 404 = API sin desplegar). Sin
cambio de código.

**Compra manual y «no hay lotes pendientes».** Revisado en producción con la
sesión del usuario (pestaña nueva de Chrome, iniciada por él). Solo lectura,
sin guardar nada:
- único proveedor «Solualuminios», habilitado solo para China;
- 291 lotes con costo pendiente, todos de origen China;
- packing list #9 abierto, 160 filas;
- el formulario ponía «Nacional» fijo en cada renglón. Por eso:
  - el selector de lotes buscaba lotes nacionales y no había ninguno; con
    China aparecieron (176 NP: LOT-000284, 000269 y 000233);
  - al guardar, el API rechazaba el origen («…de origen NATIONAL»).
- Arreglo (`components/admin/PurchasesAdmin.tsx`):
  - al elegir el proveedor, los renglones toman su origen si vende uno solo
    (y sueltan los lotes elegidos del otro origen);
  - el selector de origen ofrece solo los orígenes del proveedor;
  - los renglones nuevos nacen con ese origen;
  - sin lotes en el origen elegido pero sí en el otro: «No hay lotes de
    origen Nacional…, pero hay N de origen China» con «Cambiar el renglón a
    China».
- API (`supply/purchases.service.ts`): el error dice «China» o «Nacional».
  `test/purchase-import.e2e-spec.ts` lo comprueba con un proveedor solo de
  China.

**«Buscar chip» nunca llegaba a caliente.** El usuario midió con la H103
real: −260 pegado a la antena («Corta»), −540 a 2 m («Media») y −690 a 3 m
(«Larga»).
- La pistola envía el RSSI en **décimas de dBm**; la app lo tomaba como dBm
  (−260 quedaba bajo la escala y siempre marcaba frío).
- `lib/chafon.ts` (`parseTag`): `rssi / 10`. También corrige el valor
  mostrado en Lectura masiva (redondeado).
- `lib/proximity.ts`: escala de −70 a −30 dBm según esas medidas (−26 =
  ¡Muy caliente!, −54 = Tibio, −69 = Frío).
- Pruebas: `chafon.test.mts` con tramas en décimas (y la lectura real
  −260 → −26); `proximity.test.mts` con las tres medidas.

**Pruebas:**
- **Web:** `tsc -b`, `oxlint`, pruebas (protocolo 7/7, proximidad 6/6) y
  `build`.
- **API:** unitarias 109/109; `purchase-import` e2e 4/4; lint (solo los 2
  avisos previos); `tsc` (solo el error previo de `load-spec`).
- **Navegador** (API de pruebas y web en 5174), con un lote chino pendiente
  de prueba:
  - sin proveedor y en Nacional sale el aviso de 1 lote de China;
  - al elegir un proveedor solo de China, el renglón pasa a China, solo
    ofrece China y lista el lote; el renglón nuevo también nace en China;
  - sin errores en consola.
- Datos temporales (usuario, proveedor y lote) borrados por ID: 0
  restantes.

**Pendiente:** probar «Buscar chip» con la pistola real tras desplegar.

**Sin migración. Commit: subido a main el 15/12/2026.**

## IVA incluido: compras China y precio manual del vendedor (15/12/2026)

Pedido del usuario. Compras China de contenedor: el valor siempre lleva el
IVA incluido, no separado, y no hay descuento. Precio manual del vendedor:
se escribe con el IVA incluido.

- **Compras de perfiles de origen China**:
  - `purchase-rows.ts` (`chinaTaxIncluded`): un renglón de perfiles CHINA se
    guarda con la regla de IVA incluido (`grossIncludesTax`), que ya existía
    en la base. Guarda `grossAmount` = valor con IVA, sin tarifa
    (`taxRatePercent` null), IVA 0 y costo por perfil = valor ÷ perfiles.
  - Un descuento mayor que 0 da 400 («la compra China (contenedor) no lleva
    descuento»).
  - Nacional y las compras de accesorios siguen igual: sin IVA → descuento →
    IVA.
  - Los precios de venta ya aceptaban renglones `grossIncludesTax`. No
    cambia el contrato del endpoint: para China el `taxRatePercent` enviado
    se ignora.
- **Pantalla «Compras y costos»**:
  - un renglón China pide un solo campo, «Valor de compra — IVA incluido»,
    sin descuento ni IVA;
  - al editar un borrador China, el valor vuelve con su IVA (`costAmountCop`);
  - el detalle rotula «con IVA». Una compra toda con IVA incluido muestra el
    costo total sin desglose; si es mixta, muestra el IVA separado aparte.
- **Compra desde Excel**:
  - columnas «VALOR BRUTO» y «PRECIO UNITARIO» (las plantillas viejas con
    «SIN IVA» se siguen leyendo);
  - instrucciones China/Nacional;
  - una fila China con descuento se bloquea y propone «Quitar el
    descuento»;
  - en la revisión, las filas China muestran el IVA «Incluido» y su costo se
    calcula con IVA incluido.
- **Precio manual del vendedor (cotización)**: el campo es «Precio manual con
  IVA incluido» y muestra debajo el valor sin IVA.
  - El navegador lo convierte con el IVA del renglón y envía al API el
    precio sin IVA, a 2 decimales. El API y la base no cambian.
  - Al reabrir la cotización se ve el precio con IVA que se escribió, y
    convertir ida y vuelta da el mismo precio sin IVA, así que la
    autorización se conserva. Probado con 48.024 combinaciones de precio y
    tarifa.
  - La tabla del administrador que autoriza y el historial muestran los
    precios con IVA (y sin IVA al lado). El precio aprobado se escribe con
    IVA.
- **Límite conocido**: la cotización guarda el precio unitario sin IVA con 2
  decimales (`quote_lines.unitPrice` Decimal(18,2)).
  - Cerca del 18 % de los precios enteros con IVA no tienen un equivalente
    exacto. Ejemplo: 10 perfiles a 12.001 con IVA dan un total de
    120.009,95, y no 120.010.
  - La diferencia es como máximo unos $0,006 por perfil.
  - Para que sea exacto, hay que guardar el precio con más decimales:
    migración de `quote_lines` / `order_lines`, más el API de ventas.
- **Pruebas**:
  - API unitarias: 113/113 (18 archivos), con `purchase-rows.spec.ts` nuevo y casos China
    en `purchase-import.spec`.
  - e2e de compras, ventas, autorizaciones y accesorios: 45/45.
  - Suite e2e completa: 307 pasan; fallaron 7 de `loose-profiles`,
    `sales-returns` y `sales-returns-hardening`. Corridos solos, esos tres
    archivos pasan 35/35: es la misma intermitencia por carga que ya
    estaba documentada.
  - Web: `tsc`, `oxlint`, 113 pruebas y build correctos.
  - API: `tsc` mantiene solo el error previo de `test/load`, y el lint solo
    los 2 avisos previos.
- **Navegador** (api-test + web-alt, base de pruebas, sufijo `f993990b`):
  - compra con un proveedor solo China: renglón «Valor de compra — IVA
    incluido» de 1.190.000 por 100 perfiles da 11.900 por perfil. Guardada
    como borrador con `grossIncludesTax`, la edición devuelve 1.190.000;
  - cotización del vendedor de prueba con precio manual 12.001 con IVA:
    muestra «Sin IVA: 10.084,87»; al reabrir sigue mostrando 12001;
  - el administrador ve «Propuesto (con IVA) $12.001 · sin IVA $10.084,87»,
    corrige a 11.900 con IVA y aprueba. El historial dice «$12.001 →
    $11.900 con IVA», el total queda en 119.000 exacto y el renglón sigue
    autorizado;
  - sin errores de consola, salvo el primer intento de entrada mientras el
    API arrancaba;
  - datos borrados por ID: 2 usuarios, el proveedor, la compra, la
    cotización con su solicitud y tarea, y sus eventos. Quedan 0.
  - No se probó en el navegador la revisión del Excel (subir archivo); la
    cubren las pruebas del API y `tsc` de la web.

**Sin migración. Commit: subido a main el 15/12/2026.**

## Compra de contenedor desde su Excel de costos (16/12/2026)

Pedido del usuario: subir la compra de un contenedor con el Excel de costos
que ya usan («Costo contenedor #9.xlsx»), que trae el costo por tira y el
precio al público. Detalle y decisiones en `docs/compra-contenedor.md`.

- **Análisis del Excel #9**:
  - 160 renglones (como el PACKING LIST #9), 62 referencias y 14.571 tiras;
  - costo del contenedor: $525.475.106, que da $18.746,88 por kilo;
  - costo por tira = kilos × precio por kilo, comprobado en los 160
    renglones;
  - precio público = costo + un % por renglón.
- **Decisiones del usuario (16/12/2026)**:
  - se toma el costo por tira del Excel tal cual;
  - se habilita el precio PUBLICO; los precios traen IVA y se redondean al
    peso; el DISTRIBUIDOR se ignora;
  - la lista de precios (sin inventario) no se toca;
  - entre contenedores se vende al más caro y el precio nunca baja solo;
  - el costo se asigna por packing list; los chips del #9 son de la 2.ª
    quincena de noviembre y la 1.ª de diciembre;
  - los paquetes que se registren después toman el costo solos.
- **Hallazgo** (contenedor 1 frente a contenedor 2):
  - los lotes se crean por grupo de registro, no por contenedor;
  - el selector de lotes de la compra no mostraba el contenedor;
  - hay un solo precio habilitado por referencia y color.
  - La compra de contenedor resuelve la asignación del costo: lote =
    contenedor.
- **Migración nueva** `20261216120000_container_purchases`, que solo agrega
  columnas:
  - `LotKind.CONTAINER`;
  - `stock_lots.packingListId`;
  - `purchases.packingListId` y `containerFortnights`;
  - `purchase_lines.publicPrice`;
  - CHECK de consistencia.
  - Aplicada en la base de pruebas. `prisma migrate diff` contra el esquema
    solo muestra una columna `packing_lists.extraChipDates` que la base de
    pruebas ya tenía y que ninguna migración crea; queda sin tocar.
- **API**:
  - `container-purchase.ts`: candidatos por quincena, referencia y color,
    paso al lote del contenedor con auditoría, asignación al registrar y
    precio con la regla del más caro;
  - `purchases.service.ts`: validaciones, resumen del contenedor en el
    detalle y confirmación;
  - lectura del Excel de costos en `purchase-import.ts`, y vista previa con
    los precios habilitados;
  - registro de paquetes y recepción China asignan el costo del contenedor;
  - lotes vacíos fuera de «costo pendiente»;
  - un packing list con compra no se quita.
- **Web**:
  - «Compra desde Excel» pasa a modo contenedor: packing list, quincenas,
    costo por tira, precio público, ACTUAL con diferencia, precio que queda
    habilitado y tiras del packing list;
  - el detalle de la compra muestra el contenedor, el precio público, el
    precio habilitado y los paquetes;
  - «Editar borrador» conserva el contenedor.
- **Pruebas**:
  - API unitarias: 117/117.
  - e2e nuevo `container-purchase`: 4/4.
  - Suite e2e completa en paralelo: 24 a 26 fallos, en archivos distintos
    en cada corrida.
    - La causa es `TooManyConnections` (P2037): el PostgreSQL local se queda
      sin conexiones con 47 archivos en paralelo. Los fallos vienen de
      errores 500 sin conexión.
    - Con `--maxWorkers=4`: 339/340, sin errores de conexión. El único fallo,
      en `epc-serial`, esperaba el código de origen `FF` desconocido y
      `serialized-batch` lo había creado al azar en ese momento.
    - Corrido solo, junto con `container-purchase`: 8/8.
    - Antes, corridos aparte: 43/43 (sales-dispatch y concurrency) y 67/67
      (ventas, pagos y devoluciones).
    - Para la suite completa en este equipo:
      `pnpm exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=4`.
  - El Excel real del #9 se leyó con el código nuevo: 160 renglones, sin
    problemas; la suma de costos es igual al total del contenedor.
  - Web: `tsc`, `oxlint`, sus pruebas y build correctos. API: `tsc` mantiene
    solo el error previo de `test/load`, y el lint solo sus 2 avisos previos.
- **Navegador** (base de pruebas, sufijo `13f540fe`), con un Excel de costos
  con el mismo formato que el #9, un packing list y 4 paquetes con chip de
  dos quincenas:
  - se reconoce como «Compra de contenedor»; el número sale de la hoja;
  - se ven la quincena del packing list y la 1.ª de diciembre con sus
    paquetes;
  - cada renglón muestra costo por tira, precio público, ACTUAL con −10 %,
    «Se habilita» y 20 tiras con chip;
  - el borrador anuncia 4 paquetes (40 perfiles);
  - al confirmar, los 4 paquetes pasan a lotes CONTAINER con su costo, y los
    precios quedan habilitados en 113.633,61 y 20.267,23 sin IVA;
  - sin errores de consola, salvo el primer intento de entrada mientras el
    API arrancaba;
  - datos borrados por ID: quedan 0.
- **Colores del Excel de costos** (usuario, mismo día): Negro = NP, Blanco =
  BP (Blanco pintura), Mate = BM (Blanco mate).
  - Se agregaron a los nombres de color que se reconocen solos
    (`packing-list-compare.ts`: NEGRO → C1, BLANCO → C3, MATE → C2), que
    también usa el packing list.
  - Prueba unitaria nueva en `packing-list.spec`.
  - Con el Excel real y el catálogo de desarrollo (solo lectura), los 5
    colores se reconocen (NP, BM, BP, CR, CH) y las 62 referencias existen.
- **Pendiente**:
  - desplegar la migración;
  - antes de subir el #9 en producción, comprobar que sus 62 referencias
    están en el catálogo.

**Migración nueva `20261216120000_container_purchases`. Commit: subido a main el 16/12/2026.**

## Inventario sin chip; se retira la venta sin inventario (16/12/2026)

Pedido del usuario (plan A): la venta sin inventario dio problemas. En su
lugar, lo que no tiene chip se carga como inventario contado y se vende con
inventario. Detalle en `docs/inventario-sin-chip.md`.

- **Decisiones del usuario**:
  - se retira la venta sin inventario;
  - primero se vende lo que tiene chip;
  - si no alcanza, queda pendiente de abastecimiento;
  - la carga es por bodega y pasillo;
  - el precio sale de la compra (sin lista de precios);
  - las órdenes «sin inventario» existentes eran de prueba y quedan como
    estaban;
  - se espera unos 8 días de transición.
- **Diseño**: el paquete sin chip reutiliza los perfiles sueltos.
  - Tiene un código interno `SC-000001` en vez de EPC y nace abierto
    (`bundles.chipless`).
  - Así reutiliza la reserva, el despacho por cantidad, los traslados y las
    devoluciones, sin volver opcional el EPC en las ~160 partes del código que
    lo usan.
- **Migración nueva** `20261216150000_chipless_stock`:
  - columna `bundles.chipless` y secuencia `chipless_code_seq`;
  - CHECK: código `SC-`, siempre abierto y nunca una canasta;
  - aplicada en la base de pruebas.
- **API**:
  - `chipless.ts`: lectura del Excel y plantilla;
  - `chipless.service.ts`: vista previa con correcciones y lo que ya hay sin
    chip; guardado idempotente con `INITIAL_STOCK` + `OPENING`, lote de
    procedencia y auditoría `CHIPLESS_STOCK_LOADED`;
  - `consumeChipless`: al registrar con `fromChipless`, los perfiles salen de
    lo sin chip libre, los más antiguos primero, con `ADJUSTMENT_OUT`;
  - rutas `/inventory/chipless` (plantilla, vista previa, guardado);
  - orden de uso (`USE_ORDER` y `rebalance` del despacho): sueltos con chip →
    paquetes con chip → sin chip;
  - ventas: `catalogPrice` y la conversión tratan todo como «con inventario»;
    una cotización con precio de lista se vuelve a guardar antes de
    convertir; la orden nueva siempre es `stockTracked`.
- **Web**:
  - Administración → «Inventario sin chip»: bodega, pasillo por defecto,
    plantilla, revisión con sugerencias, proveedor nacional y carga;
  - se quitaron la pestaña «Lista de precios (sin inventario)» y la columna
    «Inventario» de Referencias;
  - el registro masivo de chips tiene «Viene del inventario sin chip de esta
    bodega»;
  - el aviso del despacho dice «sueltos o sin chip».
- **Pruebas**:
  - API unitarias: 119/119, con `chipless.spec` nuevo.
  - e2e nuevo `chipless-stock`: 3/3. Cubre la carga y su repetición, que una
    referencia marcada «Sin inventario» toma el precio de compra y se
    reserva, el orden chip → sin chip, el despacho con lectura del chip y
    preparación por cantidad, y el paso de sin chip a chip sin pasarse de lo
    libre.
  - Se eliminó `untracked-sales.e2e-spec.ts`: sus 10 pruebas eran de la venta
    sin inventario retirada.
  - Suite e2e completa (`--maxWorkers=4`): 332/332 en 47 archivos.
  - Web: `tsc`, `oxlint`, sus pruebas y build correctos. API: `tsc` mantiene
    solo el error previo de `test/load`, y el lint solo los 2 avisos previos.
- **Navegador** (base de pruebas, sufijo `c38ae7f9`):
  - carga de un Excel de 2 filas: una reconocida en el pasillo 3 y otra con
    la referencia mal escrita, corregida con la sugerencia;
  - pidió el proveedor nacional; «Se cargaron 2 paquetes sin chip (42
    perfiles)»;
  - en la base quedaron `SC-000006` (30, pasillo 3) y `SC-000007` (12, «Por
    ubicar»), abiertos y con su proveedor;
  - el registro masivo muestra la casilla «Viene del inventario sin chip de
    esta bodega»;
  - datos borrados por ID: quedan 0.
- **Pendiente**:
  - desplegar las migraciones;
  - cargar el inventario sin chip real;
  - mientras no haya precio habilitado por compra, los vendedores usan precio
    manual;
  - la pantalla de carga está solo en Administración (bodega puede usar el
    API).

**Migración nueva `20261216150000_chipless_stock`. Commit: subido a main el 16/12/2026.**

## Carga de clientes desde el software contable (16/12/2026)

Pedido del usuario: preparar la subida al servidor de los clientes de «CLIENTES
SOLUALUMINIOS 2026.xlsx». Detalle en `docs/carga-clientes.md`.

- **Decisión técnica: se hizo un script y no una migración.**
  - Una migración guardaría en GitHub los datos personales de 492 clientes y
    se aplicaría también en desarrollo y pruebas, sin poder deshacerse.
  - `scripts/import-customers.mjs` (`pnpm customers:import`) lee el Excel en
    el servidor.
  - Por defecto solo revisa; guarda con `--by <admin> --apply`, en una
    transacción con auditoría `CUSTOMERS_IMPORTED`.
  - No duplica: identificación igual (regla de la app) o nombre igual sin
    identificación.
  - Imprime solo conteos y filas.
- **Lectura** (`src/modules/sales/customer-import.ts`):
  - nombre: razón social, o nombres y apellidos;
  - dirección con su ciudad;
  - teléfonos de relleno vacíos y correo válido;
  - deja fuera el consumidor final genérico, lo que no es cliente y las
    identificaciones repetidas.
- **El Excel**:
  - 492 filas: 402 NIT, 89 CC y 1 CE; todas «Cliente» y activas;
  - sin identificaciones repetidas;
  - no se agregó al repositorio, y la copia de trabajo se borró.
- **Prueba en la base de pruebas**:
  - revisión: 491 nuevos y 1 dejado fuera;
  - al guardar: 491 creados (377 con teléfono, 491 con correo y dirección);
  - repetirlo creó 0;
  - borrado por ID: quedan 0.
  - Unitarias: 121/121, con `customer-import.spec` (datos inventados). `tsc`
    y lint sin errores nuevos.
- **En el servidor**: ejecutado; el usuario confirmó el 16/12/2026 que los
  clientes ya están cargados.

**Sin migración. Commit: subido a main el 16/12/2026.**

## Despacho: guía clara de lo que falta por sacar (16/12/2026)

Pedido del usuario: en la pantalla del despacho, que el bodeguero vea mucho
más claro lo que le falta, incluidos los sueltos.

- **Antes**:
  - el aviso de sueltos iba arriba, separado de su renglón;
  - los paquetes por sacar eran una línea pequeña «Sugeridos: …», sin pasillo
    ni burro claros;
  - había 4 cifras (KPI) y lo leído aparecía con lote y proveedor.
- **Ahora** (`components/DispatchLineGuide.tsx`, `lib/dispatchGuide.ts`):
  - **resumen arriba** en una frase grande: «FALTAN N PERFILES», con lo que
    hay que hacer (leer N paquetes, abrir N, 🖐 retirar N sueltos, 🏷
    retirar N sin chip, ⚠️ sin material, ⛔ incidencias); al terminar dice
    «✓ TODO PREPARADO»;
  - **cada renglón es una lista de tareas** con barra de avance y «FALTAN N»
    o «✓ LISTO»;
  - cada tarea lleva su lugar resaltado («Pasillo 5 · Burro 1») y el código:
    - sueltos y sin chip, con «Ya los retiré (N perfiles)»;
    - paquete a leer con la pistola;
    - paquete a abrir («Abre el paquete de 30 y saca 27»), con su botón;
    - faltante sin material asignado;
  - «Ya preparado» en verde; las cantidades se corrigen solo con «Corregir
    cantidades».
  - Se retiró `LooseProfilesNotice.tsx`, que quedó dentro de la guía.
- **API**:
  - el detalle del despacho trae `loose.items` (cada paquete suelto o sin
    chip con lo que falta, pasillo y burro) y `chipless` en lo preparado;
  - no cambia ninguna regla de reserva ni de despacho.
- **Pruebas**:
  - e2e de despachos: 46/46 (loose-profiles, chipless-stock, sales-dispatch,
    retail-store-loose, sales-dispatch-concurrency); `chipless-stock` ahora
    revisa `loose.items`.
  - Web: `tsc`, `oxlint`, sus pruebas y build correctos.
- **Navegador** (base de pruebas, sufijo `906659cd`), con un despacho de 2
  renglones:
  - Negro: 8 sueltos con chip, un paquete de 10 por leer y uno de 30 por
    abrir; Blanco: 15 sin chip;
  - como bodeguero: el resumen pasó de «FALTAN 60» a «✓ TODO PREPARADO»
    paso a paso (retirar sueltos, leer el chip, abrir el paquete y retirar
    lo sin chip), y se habilitó «Revisar y confirmar salida»;
  - en celular (375 px): sin desbordamiento y con el estado alineado; sin
    errores de consola;
  - datos borrados por ID: quedan 0.
- **Ajuste (pedido del usuario)**: se quitaron los iconos de caja (📦) y
  tijeras (✂️) del resumen y de las tareas «leer» y «abrir paquete»; se
  conservan ✓, ⛔, ⚠️, 🖐 y 🏷. Web: `tsc`, `oxlint`, pruebas y build
  correctos; no se repitió la revisión en el navegador.

**Sin migración. Commit: subido a main el 16/12/2026.**

## Ventas sin origen: solo referencia y color, al precio más caro (16/12/2026)

Parte 1 de 3 del cambio pedido por el usuario («en ventas nadie escoge
bodega, solo sucursal; los de ventas no escogen nacional o China; se vende al
más caro; a los bodegueros no les importa sacar nacional o chino»). Partes 2
(solo sucursal al confirmar; reserva en todas las bodegas y almacenes de la
sucursal con un solo despacho) y 3 (revisión del lado del bodeguero) siguen
pendientes.

- **Decisiones del usuario**:
  - el origen queda para compras, lotes y EPC; ventas solo escoge referencia
    y color;
  - el precio que ve ventas es el **más caro** habilitado entre China y
    Nacional;
  - el bodeguero puede sacar nacional o chino;
  - «proveedor exigido» se mantiene opcional (hoy la pantalla no lo ofrece;
    la API lo sigue aceptando y lo conservan las cotizaciones guardadas);
  - los paquetes sin origen (sin lote) solo existen en localhost: siguen sin
    poder venderse.
- **Migración** `20261216180000_sales_any_origin`: `quote_lines.origin` y
  `sales_order_lines.origin` admiten null (null = cualquier origen). Solo
  quita el NOT NULL; no cambia datos. Las cotizaciones y órdenes anteriores
  conservan su origen.
- **API**:
  - `enabledPrice`: sin origen toma el precio habilitado más caro de la
    referencia y color; con proveedor exigido, el más caro de los orígenes
    que ese proveedor suministra; con origen, el de ese origen.
    `GET /sales/price` acepta `origin` opcional;
  - `QuoteLineDto.origin` y `UpdateOrderLineDto.origin` opcionales;
  - reserva (`eligibleWhere`): sin origen sirve cualquier paquete con lote;
    al confirmar, los renglones restringidos (proveedor, luego origen) se
    planean primero para que uno «cualquiera» no les quite el material;
  - despacho (`matchBundle`): un renglón sin origen acepta paquetes chinos o
    nacionales; si un paquete sirve a varios renglones, va primero al
    restringido;
  - etiquetas: `originLabel` (`sales/origin-label.ts`) muestra «Cualquiera»
    en exportaciones y devoluciones.
- **Web**:
  - cotización: se quitó «Origen requerido»; el precio y la disponibilidad
    son de cualquier origen (sin contar los de origen desconocido);
  - un renglón de una cotización anterior que exige origen lo dice («Esta
    cotización exige origen Nacional») con el botón «Vender de cualquier
    origen»;
  - cotización y orden: sin columna «Origen»; si el renglón exige origen o
    proveedor se ve como «Solo Nacional» bajo el material; la guía de
    despacho igual.
- **Pruebas**:
  - nueva `test/sales-any-origin.e2e-spec.ts` (2): precio más caro sin
    origen y con proveedor; cotización sin origen; orden con un renglón sin
    origen y otro Nacional que reserva y despacha paquetes chino y nacional
    en el renglón correcto; libro mayor sin problemas;
  - e2e completo (`--maxWorkers=4`): 48 archivos, 334/334;
  - API: unitarias 121/121, `tsc` (solo el error previo de `load-spec`),
    `oxlint` (solo las 2 advertencias previas de order-payments);
  - web: `tsc`, `oxlint`, build correctos.
- **Navegador** (base de pruebas, sufijo `e2cdae90`): como vendedor, una
  referencia con precio Nacional $13.000 y China $26.000 y paquetes de 10
  nacionales y 12 chinos: la cotización nueva no pide origen, muestra
  $26.000 y «Disponible: 22»; la cotización anterior Nacional muestra $13.000,
  «Disponible Nacional: 10» y, con «Vender de cualquier origen», $26.000 y 22
  (sin guardar). Datos borrados por ID (quedan 0); servidores detenidos.
- La migración también se aplicó a la base local de desarrollo y a la de
  pruebas. **En el servidor falta `prisma migrate deploy`** al desplegar.

**Con migración. Commit: subido a main el 16/12/2026.**

## Ventas por sucursal: se escoge la sucursal, no la bodega (16/12/2026)

Parte 2 de 3 (plan y estado en `docs/ventas-por-sucursal.md`). Pedido del
usuario: en ventas nadie escoge bodega o almacén, solo sucursal; el sistema
dice de dónde sacar cada paquete. En la sucursal principal la bodega y el
almacén están juntos y tienen los mismos responsables (salvo accesorios).

- **Sin migración.** La orden y el despacho guardan, como antes, una
  ubicación «principal» de la sucursal (`mainProfileLocation`: la primera
  bodega activa por código; si no hay, el primer almacén). Lo demás se
  calcula sobre el alcance de esa ubicación (`locations/branch-scope.ts`):
  todas las bodegas y almacenes activos de la sucursal, nunca la bodega de
  accesorios (que sigue siendo su propio alcance).
- **API**:
  - confirmar orden: `branchId` (o `inventoryLocationId`, que vale por su
    sucursal); reserva en todo el alcance (`eligibleWhere` recibe la lista de
    ubicaciones); una sucursal sin bodegas ni almacenes activos responde 400;
  - despacho: entrega parcial con `branchId`; responsables y quién lo ve o lo
    ejecuta = bodegueros de cualquier bodega o almacén de la sucursal
    (`sameScopeAs`, `assertExecutor` ahora asíncrono);
    `GET /dispatches/eligible-assignees?branchId=`;
  - lectura y confirmación: un paquete de otra sucursal abre incidencia
    («este despacho sale de la sucursal …»);
  - detalle del despacho: `location` (nombre de la bodega o almacén) en
    sueltos, sugeridos y preparados; la ubicación del despacho y de la orden
    traen `type` y `branch`;
  - disponibilidad de la cotización: cada ubicación trae su `branch`;
  - lectores fijos: sirven los de cualquier ubicación de la sucursal;
  - devoluciones: los bodegueros de la sucursal las ven y reciben; los
    perfiles vuelven al paquete del que salieron, esté en la bodega o en el
    almacén.
- **Web**:
  - orden: «Confirmar y reservar» y la entrega parcial piden solo
    **Sucursal**, con la del vendedor por defecto (`lib/myBranch.ts`);
    encabezado «sale de la sucursal …»;
  - guía de despacho: el lugar dice la bodega o el almacén («Almacén»,
    «Bodega · Pasillo 5 · Burro 1»);
  - cotización: disponible «en … (tu sucursal)» y «En otras sucursales».
- **Pruebas**:
  - nueva `test/sales-by-branch.e2e-spec.ts`: sucursal sin ubicaciones → 400;
    22 perfiles = 12 sueltos del almacén + paquete de 10 de la bodega, nada de
    otra sucursal; 23 → pendiente; responsables de bodega y almacén, no el de
    otra sucursal; el bodeguero no asignado ve y prepara; paquete de otra
    sucursal → incidencia; salidas desde la ubicación de cada paquete; libro
    mayor sin problemas;
  - `sales-dispatch` y `sales-returns-hardening` suponían dos bodegas de la
    misma sucursal con equipos distintos: ahora la segunda está en otra
    sucursal (`sales-returns-hardening` no limpia sus datos, como antes);
  - e2e completo (`--maxWorkers=4`): 49 archivos, 335/335; API unitarias
    121/121, `tsc` (solo el error previo de `load-spec`), `oxlint` (solo las
    2 advertencias previas); web `tsc`, `oxlint`, pruebas y build correctos.
- **Navegador** (base de pruebas, sufijo `c59f739b`): como vendedor, la orden
  de 22 perfiles mostró solo «Sucursal» con la suya puesta; confirmada: «sale
  de la sucursal …»; el despacho ofreció a los bodegueros de la bodega y del
  almacén; la guía: «Retira 12 perfiles SUELTOS · Almacén» y «Lee con la
  pistola el paquete de 10 perfiles · Bodega · Pasillo 5 · Burro 1»; en
  celular (375 px) sin desbordamiento. Datos borrados por ID (quedan 0);
  servidores detenidos.

**Sin migración. Commit: subido a main el 16/12/2026.**

## Ventas por sucursal: revisión del lado del bodeguero (16/12/2026)

Parte 3 de 3 (`docs/ventas-por-sucursal.md`).

- **Prueba e2e** nueva en `test/sales-by-branch.e2e-spec.ts`: sucursal con
  Bodega (10 nacionales), Bodega 2 (10 chinos) y Almacén (5 chinos sueltos);
  orden de 15 sin origen reserva los 5 sueltos y el nacional; el bodeguero
  lee el paquete chino de Bodega 2 (no el sugerido): se acepta, la reserva se
  mueve y el nacional queda libre; leer después el nacional responde
  `LOOSE_FIRST`; el bodeguero del almacén (no asignado) retira los sueltos y
  confirma; salidas desde cada ubicación; libro mayor sin problemas.
- **Textos**: API (`dispatch.service`) y web (`OperationsPanel`) ya no dicen
  «sueltos del almacén» para perfiles sueltos de cualquier ubicación.
- **Verificación**: e2e completo 49 archivos, 336/336; `sales-by-branch`
  2/2 tras corregir un tipo de la prueba; API `tsc` (solo el error previo de
  `load-spec`) y `oxlint` (solo las 2 advertencias previas); web `oxlint` y
  build correctos.
- **Navegador** (base de pruebas, sufijo `e839e021`), como bodeguero en
  celular: lista de despachos, guía («Retira 5 perfiles SUELTOS · Almacén»,
  paquete sugerido en Bodega), lectura por teclado del chip chino de Bodega 2
  («Preparado: paquete completo de 10 perfiles», «Bodega 2 · Pasillo 2 ·
  Burro 3»), el paquete sugerido desapareció de la guía, «Ya los retiré»,
  «✓ TODO PREPARADO» y «Confirmar salida física» (15 entregados). En la base:
  salidas desde Bodega 2 (10) y Almacén (5); el nacional con 10 y sin
  reservas. Datos borrados por ID (quedan 0); servidores detenidos.

**Sin migración. Commit: subido a main el 16/12/2026.**

## Traspaso: estado del proyecto y plan de ventas por medida (16/12/2026)

Pedido del usuario: documentar el estado de todo el proyecto, el plan con
detalles y la línea gráfica en un archivo para otra sesión de Claude; reglas
nuevas de la venta por metros.

- **Clientes en producción**: el usuario confirmó que ya están cargados
  (`docs/carga-clientes.md` actualizado).
- **Nuevo `docs/estado-proyecto.md`**: qué es, arquitectura, qué está hecho
  por área, último commit y verificación, pendientes (servidor y
  desarrollo), entornos y comandos, forma de trabajar con el usuario,
  detalles técnicos que muerden (fin de línea de `OrderView.tsx`, no usar
  `prisma format`, migraciones en la base local, e2e con
  `--maxWorkers=4`) y línea gráfica (colores, tipografía, componentes,
  iconos permitidos, tono).
- **`docs/ventas-por-medida.md`**: reglas confirmadas (6 m por defecto sin
  que el vendedor escriba nada; mínimo 3 m en Detal y 1 m en Ventanería;
  S369 y S351 no se venden por metros) y plan en 4 partes.
- **`docs/next-task.md`** reescrito: la siguiente tarea es la parte 1 de las
  ventas por medida. **`docs/project-context.md`**: aviso al inicio de que el
  estado vigente está en `estado-proyecto.md`.

**Sin migración. Commit: hecho el 16/12/2026 (sin push).**

## Ventas por medida, parte 1: medida y precio proporcional (16/12/2026)

Plan, reglas y estado en `docs/ventas-por-medida.md`. Pedido del usuario:
todos los perfiles miden 6 m (por defecto, sin que el vendedor escriba
nada); si vende una parte, pone la medida y se cobra el proporcional; mínimo
3 m en Detal y 1 m en Ventanería; S369 y S351 no se venden por metros.

- **Migración** `20261216200000_sale_by_length`: `lengthMeters` en
  `quote_lines` y `sales_order_lines` (null = perfil completo; CHECK
  0 < medida < 6); `references.soldByLength` (por defecto true; false para
  S369 y S351). Aplicada en la base local y en la de pruebas.
- **API**: precio por pieza (`pricing.piecePrice`: precio × medida ÷ 6 al
  centavo; `lineAmounts` con medida); validación de la medida
  (`pieceLength`: mínimos por modalidad, máximo 6 m, 2 decimales, solo
  perfiles de referencias que se venden por metros); la orden copia la
  medida; la clave de autorización del precio manual incluye la medida;
  `GET /sales/price` devuelve `soldByLength`; `PATCH /catalog/references`
  acepta `soldByLength`; PDF con precio de la pieza y «Piezas de N m»;
  Excel con «Cantidad (piezas)», «Medida (m)» y «Precio del perfil de 6 m».
- **Web**: cotización con «Medida por pieza (m)» (vacío = 6 m; oculto para
  accesorios y referencias solo completas), avisos de mínimo, precio de la
  pieza con y sin IVA, bloqueo de guardado con medida inválida; «2 × 3,50 m»
  en la cotización y la orden; «Unitario: por perfil de 6 m · pieza $…»;
  Referencias con columna y casilla «Se vende por metros».
- **Reserva**: igual que antes, una pieza reserva un perfil entero.
- **Pruebas**:
  - unitarias 123/123 (nuevas de `piecePrice` y `lineAmounts` con medida);
  - nueva `test/sales-by-length.e2e-spec.ts` (5/5): proporcional y 6 m =
    completo; mínimos 3 m/1 m, máximo 6, 2 decimales; referencia solo
    completa y su marca (SALES 403, ADMIN la cambia); precio manual
    proporcional; la orden conserva medida y montos y reserva 2 perfiles;
  - e2e completo: 341 pruebas en 50 archivos; la única falla fue
    `sales-dispatch` #8 (compara exacto la respuesta del precio, que ahora
    trae `soldByLength`): se actualizó y pasó 27/27;
  - API `tsc` (solo el error previo de `load-spec`) y `oxlint` (solo las 2
    advertencias previas); web `tsc`, `oxlint` y build correctos.
- **Navegador** (base de pruebas, sufijo `f3225a23`): como vendedor, el campo
  de medida aparece vacío; 2,5 m en Detal avisa el mínimo; 3,5 m muestra
  «Cada pieza de 3,50 m vale el 58,3 % del perfil: $15.166,67 sin IVA» y
  subtotal $30.333,34; el zócalo «solo completo» no muestra medida; guardada:
  «2 × 3,50 m» y total $36.096,67 igual a la vista previa. Como
  administrador: Referencias muestra «Solo perfil completo» y la casilla se
  guarda. Datos borrados por ID (quedan 0); servidores detenidos.
- **Falta**: abrir un PDF real con piezas; manual de ventas (parte 4).

**Con migración. Commit: hecho el 16/12/2026 (sin push).**

## Ventas por medida, parte 2: modalidad Retal (16/12/2026)

Plan y estado en `docs/ventas-por-medida.md`. Pedido del usuario: una
modalidad «Retal» para un pedazo encontrado por ahí, con precio
proporcional sobre el precio normal, que no descuenta inventario.

- **Decisiones aplicadas** (propuestas; el usuario dijo «sigue» sin
  cambiarlas): cualquier medida de más de 0 y menos de 6 m; se confirma por
  sucursal y la bodega de esa sucursal marca la entrega; solo perfiles; las
  referencias solo completas (S369, S351) tampoco; sin mano de obra.
- **Migración** `20261216210000_sale_type_offcut` (`SaleType.OFFCUT`),
  aplicada en la base local y en la de pruebas.
- **API**: medida obligatoria en Retal (`pieceLength`), mínimo 0,01 m,
  `SALE_TYPE_NAME` para mensajes y Excel; mano de obra solo en Ventanería;
  renglones de la orden Retal con `stockTracked: false`; tarea «Entregar
  retal · OV-…» («Pedazos de retal…», «pedazos de N m») a un bodeguero de la
  sucursal (`untracked-delivery.service.ts`, ahora por sucursal); al marcar
  entregado, la orden se completa; el despacho rechaza renglones de retal.
- **Web**: modalidad «Retal» en la cotización (sin accesorios, medida
  obligatoria, «Pedazos», sin disponibilidad, aviso de que no toca
  inventario); orden con insignia «Retal», texto de confirmación propio y
  «Confirmada (por entregar)»; insignia en la lista de ventas.
- **Pruebas**: `test/sales-by-length.e2e-spec.ts` 6/6 (caso Retal nuevo);
  e2e completo **342/342** en 50 archivos; API unitarias 123/123, `tsc`
  (solo el error previo de `load-spec`) y `oxlint` (solo las 2 advertencias
  previas); web `tsc` y `oxlint` correctos.
- **Navegador** (base de pruebas, sufijo `070f6d96`): como vendedor,
  cotización Retal de 1 pedazo de 1,5 m: $6.500 sin IVA, $7.735 con IVA;
  orden OV con «Modalidad: Retal» y «1 × 1,50 m»; confirmada por sucursal sin
  botones de despacho. Como bodeguero: tarea «Entregar retal · OV-…» con
  «pedazos de 1,50 m»; «Marcar entregado» la completó. En la base: orden
  COMPLETED, 0 reservas, stock igual (22). Datos borrados por ID (quedan 0);
  servidores detenidos.

**Con migración. Commit: hecho el 16/12/2026 (sin push).**

## Ventas por medida, parte 3: despacho de tira y retal (16/12/2026)

**Pedido.** En Detal y Ventanería, identificar por renglón de piezas cortas
el material realmente retirado. No confundir con la modalidad de venta Retal
(entrega por tarea sin reservas). Base GitHub d2b19d81, incluye 42364eea:
las notas anteriores de «sin push» de partes 1 y 2 eran históricas.

**Decisiones.** Sin valor por defecto. Bodega autorizada o administrador
escriben cuántas son de retal, incluso cero. La diferencia sale de tira
(paquete o suelto). Se puede corregir hasta confirmar. El operador quita
los preparados sobrantes primero; no se modifican silenciosamente. Sin
notificación adicional. Auditoría y desglose confirmado en la orden.
La cantidad entregada y el precio no cambian. No se rastrea el sobrante.

**Migración y API.** Prisma: 20261216220000_dispatch_offcut_pieces añade
DispatchLine.offcutPieces nullable con CHECK 0..quantity. Sin rellenar históricos.
En dispatch.controller.ts, dto/dispatch.dto.ts y dispatch.service.ts:
POST /dispatches/:id/lines/:lineId/pieces, cuerpo { "offcut": 1 }. Se comprueban
sesión, alcance, despacho abierto, pertenencia, medida y entero en rango.
Se bloquea el despacho y se redistribuyen reservas en la misma transacción.
Auditoría OFFCUT_PIECES con valor previo, nuevo y responsable. No se repite
al guardar el mismo valor. Lecturas, sueltos, ajustes, pendientes y confirmación
usan cantidad autorizada menos retal. Si se cancela y la orden confirmada
mantiene el compromiso, se recupera primero la reserva completa. Si no hay
stock se revierte la operación con 409. La salida registra solo perfiles de
tira y entrega el total. sales.service.ts suma retales de entregas confirmadas
sin inferir el reparto histórico.

**Web.** DispatchLineGuide.tsx, DispatchView.tsx, dispatchGuide.ts, commerce.ts,
App.css y OrderView.tsx. «FALTA DECIDIR», validación y cálculo en pantalla,
tareas después de decidir, confirmación con descuento físico y reparto en
la orden. Se conservó CRLF en OrderView.tsx.

**Pruebas y limpieza.** En una copia aislada de fuentes, con PostgreSQL 18.7,
pnpm install --frozen-lockfile, prisma generate, migrate deploy y status:
49 migraciones, desarrollo local al día. Vitest migró las bases de prueba.
- API: pnpm build y lint sin errores (dos avisos previos en order-payments).
  pnpm test 123/123 tras recuperar el logo original necesario para PDF.
- pnpm exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=4:
  345/346 en 50 archivos con locale C. Falló solo la búsqueda de «angulo»
  por «Ángulo» en catalog-import. En otra base con C.UTF-8 se repitieron
  catalog-import y sales-by-length: 16/16. No se modificó el catálogo.
  Sigue el aviso de pg por consultas simultáneas en un cliente.
- sales-by-length.e2e-spec.ts: cuatro casos añadidos (corrección/cancelación
  y completos, todo retal, mixto con permisos y límites, stock reasignado).
  Se comprueban reservas, entregas, movimientos y consistencia del inventario.
- Web: pnpm build, lint y test correctos (53 comprobaciones). Avisos del
  empaquetador por tamaño y configuración de PWA.
- Chromium 375 × 812 con API real de pruebas: sin desborde, confirmación
  bloqueada antes de decidir, 3 piezas de 3,50 m, 1 de retal, lectura de EPC
  por teclado, salida confirmada y EXIT de 2 verificado en BD. Sin lector físico.
  Datos ficticios con sufijo único: usuarios, sucursal, ubicación, catálogo,
  compra, cliente, paquete, cotizaciones, órdenes y despachos. Limpieza por
  IDs en afterAll; prueba de navegador temporal retirada y servicios detenidos.

**Pendiente.** Integrar el parche. Parte 4: devoluciones económicas sin
reingreso, PDF reales, Excel, Facturación y manuales. No se verificó equipo
RFID físico, servidor ni migraciones de producción. Con migración. Sin commit,
push ni despliegue.

## Ventas por medida, parte 4: devoluciones y revisión final (16/12/2026)

**Pedido.** Cerrar el flujo de piezas y Retal, revisar documentos reales y
actualizar manuales. Incluir en el commit el despacho de la parte 3, que
estaba en el parche anterior.

**Decisión.** Para una devolución importa qué se vendió, no de dónde salió
el corte. Si el renglón tiene medida, se cuenta lo recibido y se reconoce
su valor, pero no se reconstruye una tira de 6 m ni se crea stock de
sobrantes. Aplica también a piezas de Ventanería y a la modalidad Retal.
Una entrega mixta cuenta todas las piezas entregadas, no solo las tiras
descontadas. Los perfiles enteros mantienen su tratamiento habitual.

**API y web.** En returns.service.ts se expone lengthMeters al solicitar y
consultar la devolución, se omiten paquetes de origen para piezas, se
rechazan EPC cerrados para ellas y se evita el movimiento RETURN incluso
si el renglón controla stock. Se conservan cantidades buenas y dañadas,
saldo, crédito y reembolso según el flujo existente. En lib/returns.ts,
ReturnFormView y ReturnView se muestra la medida, se explica el efecto
económico y se evita pedir lectura para piezas.

**Pruebas.** sales-returns.e2e-spec.ts: devolver una de dos piezas con IVA
del 19 % reconoce $5.950 (Detal, 3 m) o $2.975 (Retal, 1,50 m), sin
reingreso. Se comprueba también el rechazo de paquete cerrado. Suite
completa de API en PostgreSQL aislado C.UTF-8: 348/348, 50 archivos
(incluye concurrencia y el caso de tildes de la parte 3). Unitarias:
API 123/123 y web 53/53. Build y lint de ambas aplicaciones correctos.
Avisos: dos de ordenamiento en pagos, tamaño del JS, opción obsoleta
de PWA y consultas concurrentes de pg.

**Navegador y documentos reales.** Chromium con datos ficticios: Ventas
descargó el PDF, Bodega recibió una devolución de Retal sin chip y
Administración exportó Excel. Se abrieron cuatro PDF de la API (cotización
y orden de cada modalidad probada, órdenes con rol Facturación) y se
contrastaron con Órdenes y Renglones del Excel. A $10.000 por tira sin IVA:

| Caso | Unitario | Subtotal | IVA | Total |
| --- | ---: | ---: | ---: | ---: |
| Detal, 3 × 3,50 m | 5.833,33 | 17.499,99 | 3.325 | 20.824,99 |
| Retal, 3 × 1,50 m | 2.500 | 7.500 | 1.425 | 8.925 |

Coincidieron los valores. Facturación usa el PDF de orden; no hizo falta
cambiar ese módulo ni los generadores de PDF o Excel.

**Manuales.** Ventas y Bodega en HTML y PDF, con cinco capturas nuevas.
Se corrigieron origen, precio, sucursal, mínimos, marca de referencia,
reparto, entrega por tarea y recepción de devoluciones. Se retiró el
entorno temporal de pruebas al terminar.

**Pendiente.** Validar en Android y con lector físico, confirmar reglas
de negocio abiertas en ventas-por-medida.md e integrar antes de desplegar.
Sin migración propia. Commit local conjunto con parte 3 (migración
20261216220000_dispatch_offcut_pieces). Sin push ni acceso a producción.

## Inventario sin chip: Excel operativo de tres hojas (16/12/2026)

**Pedido y decisiones.** BODEGA PRINCIPAL para bodega; ALMACEN IMPORTADO
y ALMACEN VITRAL juntas para almacén. Todo China. Negativos por fila = 0.
Solo REFERENCIA y STOCK; sin movimientos laterales. El archivo recibido
es una muestra, no existencias vigentes.

**API y web.** chipless.ts reconoce el formato además de la plantilla;
chipless.service.ts y chipless.dto.ts validan el burro activo del pasillo
y conservan la ubicación al guardar. ChiplessAdmin muestra hoja, código,
fila y burro, filtro de problemas y páginas de 25. Se mantienen las
cargas aditivas por destino. Reglas y límites en inventario-sin-chip.md.

**Validación.** Lectura en memoria con ExcelJS: bodega 478 filas / 26.692
perfiles; importado 29 / 1.859; Vitral 201 / 2.536. Se omitieron 14 y 2
negativos en bodega y Vitral. 13 filas de bodega y 17 de almacén requieren
revisión por formato antes de validar catálogo. Vitest 124/124, TypeScript
API y web, lint de los archivos y build web correctos. Sin datos creados
en BD ni migración. Pendiente probar guardado con catálogo y ubicaciones
de prueba y revisar el libro actualizado. Sin despliegue.

## Pagos mixtos en contado, abono y cartera (16/12/2026)

**Pedido.** Varios medios en un cobro, transferencias por cuenta y Redeban.
Guía operativa y ejemplo en docs/pagos-mixtos.md.

**Decisiones y API.** Migración 20261216230000_mixed_payments: cuatro
cuentas, Nequi se conserva, Banco Caja Social genérico solo histórico.
Redeban como medio independiente. Hasta diez renglones. Conversión con
abono inicial opcional; en contado el reparto cubre el total restante.
Al agregar un abono se bloquea la orden, se valida el conjunto y se guarda
todo o nada con auditoría e idempotencia. Saldo a favor validado en conjunto.
Se conserva la edición individual y la compatibilidad de los contratos.

**Web.** QuoteView y OrderPaymentsPanel comparten PaymentParts: selector
de cuenta por transferencia, completar valor, quitar/agregar medio, total
y saldo en centavos. Fecha y observación comunes al registrar desde la orden.

**Verificación.** PostgreSQL 18.7 aislado payments_test, migraciones aplicadas.
11/11 e2e de pagos (incluye dos transferencias, Redeban, rechazo de cuenta
inactiva, reintentos simultáneos y abono inicial), 61/61 e2e relacionados
(devoluciones, comisiones y ventas/despachos), 20/20 unitarias de pagos y
devoluciones. TypeScript API y web, lint de cambios y build Vite correctos.
Comprobados importes colombianos con centavos en la lógica web. Avisos de
pg, listeners de pruebas, tamaño JS y opción PWA obsoleta. Datos sintéticos
en clúster desechable. Pendientes: prueba visual con usuarios y actualización
del manual. Sin despliegue ni cambios en producción.

## Verificación de lo hecho por Codex: partes 3 y 4 y Excel operativo (17/12/2026)

Pedido del usuario: verificar las partes 3 y 4 de ventas por medida y la
carga de inventario por Excel («solo se toma inventario y las hojas de bodega
y almacén»), con el archivo «Inventario 07-08-26».

- **Estado del repositorio**: las partes 3 y 4 están en el commit `b6532539`
  (autor Codex) en la rama local `pruebas/solaluminios-local`, **no en
  main ni subido**. El Excel operativo y los pagos mixtos están preparados
  (staged) **sin commit** sobre esa rama. Migraciones nuevas:
  `20261216220000_dispatch_offcut_pieces` y `20261216230000_mixed_payments`
  (aplicadas en la base de pruebas; la local ya las tenía).
- **Pruebas** (con todo lo de Codex): e2e 50 archivos **350/350**; API
  unitarias 125/125; `tsc` API solo con el error previo de `load-spec`; web
  `tsc`, `oxlint` y pruebas correctos; lint API con una advertencia nueva
  menor de Codex en `order-payments.e2e-spec.ts:265`.
- **Parte 3 en el navegador** (bodeguero, celular, base de pruebas, sufijo
  `7a1e91e5`): despacho de 3 piezas de 3,5 m → «FALTA DECIDIR» → «1 de
  retal» → «2 de tira · 1 de retal», «Abre el paquete de 10 y saca 2» →
  lectura del chip → «✓ TODO PREPARADO» → «¿Entregaste las 3 unidades? 1 de
  retal. Se descontarán 2 perfiles» → confirmada. En la base: paquete 10 →
  8 (abierto), orden COMPLETED, `offcutPieces` 1, `dispatchedQuantity` 3,
  0 reservas activas. Datos borrados por ID (quedan 0).
- **Observación parte 3**: si después de marcar retal otra orden toma el
  material liberado, cancelar ese despacho responde 409 (no puede volver a
  reservar); hay que confirmarlo o cancelar la orden. Lo cubre la prueba de
  Codex; es una decisión aceptable, pero el usuario debe saberlo.
- **Excel operativo**: el lector toma solo REFERENCIA (B) y STOCK (G) de la
  tabla de inventario; en bodega solo «BODEGA PRINCIPAL», en almacén «ALMACEN
  IMPORTADO» + «ALMACEN VITRAL»; ignora la tabla de movimientos de la
  derecha.
  - Conteo independiente con ExcelJS idéntico: bodega 478 filas / 26.692
    perfiles; almacén 29 + 201 filas / 1.859 + 2.536 perfiles. Los 366 + 629
    + 114 «en cero» tienen `<v>0</v>` guardado en el archivo (son ceros
    reales, no fórmulas sin calcular); 14 + 2 negativos se omiten.
  - Contra el catálogo real de la base local (solo lectura): bodega 462 de
    478 filas listas (26.159 perfiles); por corregir 9 sin burro (TECHO o
    sin B), 4 medidas especiales (4,80/5,20) y 4 «CURVO» que no están en el
    catálogo (631, 704CURVO, 705CURVO; sugiere «631 CURVO»…). Almacén 199 de
    230 listas (3.967 perfiles); por corregir 17 medidas especiales, colores
    CHL, MADERA, NOGAL OSCURO y ROBLE TEXT (10 filas) y referencias 2996,
    2875 y 2536.
  - Codex no había probado el guardado: nueva
    `apps/api/test/chipless-workbook.e2e-spec.ts` (4/4) con un libro del
    mismo formato: ubicación P3B2 → pasillo 3 burro 2, ceros/negativos
    omitidos, TECHO y burro inexistente bloqueados, medida especial
    bloqueada, guardado en el burro correcto con lote China del proveedor
    configurado, almacén con las dos hojas sin pasillo, y rechazo si faltan
    las hojas del destino.
  - En el navegador (administrador): el archivo real se revisa en ~2 s, 478
    renglones / 26.692 perfiles, páginas de 25 y «Solo filas con
    problemas». No se guardó nada.
  - **Por confirmar con el usuario**: todo entra como **China** (también
    ALMACEN VITRAL); la carga **suma** (no reemplaza ni sincroniza): subir el
    mismo archivo dos veces duplica.

**Sin migración propia. Commit: hecho el 17/12/2026 junto con la integración (sin push).**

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

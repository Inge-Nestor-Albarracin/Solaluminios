# Próxima tarea (actualizado el 24/11/2026)

El contexto vigente está en `docs/project-context.md` y la bitácora detallada
en `docs/development-status.md`. Las tareas de octubre que estaban aquí
(familias, cotizador) ya están hechas.

## Antes de empezar, en cualquier equipo

1. Lee `AGENTS.md`, `docs/project-context.md` y el final de
   `docs/development-status.md`.
2. Revisa `git status`. El repositorio debe estar al día con `origin/main`.
3. Comprueba que existan los `.env` de `apps/api`. Si faltan, pídeselos al
   usuario; no los inventes ni muestres su contenido.
4. Verifica el estado:
   - en `apps/api`: `pnpm build`, `pnpm lint`, `pnpm test` y `pnpm test:e2e`
     (última vez: 52/52 y 225/225);
   - en `apps/web`: `pnpm build`, `pnpm lint` y `pnpm test`.

## Tareas en orden

### 1. Corte a base limpia en producción (semana del 25/11/2026, por confirmar)

Lo ejecuta el usuario en el servidor con `docs/deploy/base-limpia.md`. El papel
de Claude es acompañarlo:
- revisar las salidas que pegue;
- ajustar el CSV del catálogo si hay correcciones (por ejemplo, las 9
  referencias «por validar»);
- resolver dudas del paso A5: el dueño de la base y la configuración regional;
- si la salida del paso A3 muestra una ubicación o sucursal «116», preparar el
  `UPDATE` para renombrarla a «139» después del paso B8 (decisión del usuario
  del 24/11/2026: solo en producción).

Nunca se ejecuta nada contra producción desde aquí.

### 2. Manual de usuario de Administración

Con el mismo formato que `docs/manual/manual-ventas.html` y
`manual-bodega.html`:
- **Herramientas y pasos:** en `docs/manual/herramientas/README.md` (base de
  demostración, API contra esa base y capturas con Edge sin ventana).
- **Qué cubrir:**
  - usuarios y roles, con la ubicación predeterminada;
  - proveedores, el proveedor de China y el supervisor de despachos;
  - familias, referencias y accesorios;
  - compras y costos, lotes y procedencia, precios de venta;
  - aprobar o rechazar descuentos y precios manuales;
  - ajustes de inventario;
  - exportación a Excel;
  - lectores fijos;
  - tareas asignadas a otros;
  - lo que el administrador ve de ventas y despachos.
- **Excluir:** Recepción China, por decisión del usuario.

Al terminar, borrar la base de demostración `solaluminios_ensayo_manual` si ya
no se necesita.

### 3. Configuración real en producción (tras el corte, con el usuario)

- Usuario de Facturación.
- Ubicación predeterminada de cada usuario.
- Proveedores reales, proveedor de China y supervisor de despachos.
- Precios de venta.
- Carga del inventario real como «Inventario existente».

### 4. Rol Accesorios, fase 1 (diseño propuesto el 24/11/2026)

El diseño completo está en `docs/accesorios-fase-1.md`:
- cada canasta de la bodega de accesorios es un paquete con chip, único por
  referencia y color;
- la canasta se rellena con un ingreso (cantidad digitada y su soporte), y
  al administrador le llega una tarea informativa;
- el precio nace de la compra, como en los perfiles;
- Accesorios vende solo accesorios en mostrador (cliente genérico), con el
  despacho para ella misma, y registra salidas sin venta con motivo y tarea
  al administrador;
- Ventas también vende accesorios: una orden mixta genera dos despachos, los
  perfiles para Bodega y los accesorios para Accesorios;
- toda salida tiene un documento detrás y queda como movimiento auditable;
- se sugiere entregarla en tres partes: inventario, venta de mostrador y
  ventas mixtas.

**Hecho el 24/11/2026, en local:**
- el rol `ACCESSORIES`;
- la **entrega 1**: canastas, ingresos, salidas sin venta, aviso al
  administrador y protecciones de los flujos de perfiles.

Migraciones `20261124120000_accessories_role` y
`20261124130000_accessory_inventory`, todavía no desplegadas.

**Entregas 2 y 3: hechas en local el 02/12/2026** (ver arriba y
`docs/accesorios-venta.md`). La orden mixta sin existencias es todo o nada.
- El orden frente a las tareas 1 a 3 está por confirmar con el usuario.
- **En producción hace falta:** desplegar las dos migraciones y crear la
  «Bodega de accesorios» (tipo `ACCESSORY_WAREHOUSE`) en la sede de la 139,
  por el API (`POST /locations/inventory-locations`). Luego asignarla al
  usuario de Accesorios en Administración → Usuarios.

### Hecho en local el 24/11/2026: pagos mixtos y abonos

- **Qué hace:**
  - contado en efectivo, en transferencia o repartido entre ambos, que se
    registra al convertir;
  - abonos con fecha, valor y medio en la orden, con «Agregar abono» y
    «Editar».
- **Migración:** `20261124140000_order_payments`, todavía no desplegada.
- **Detalle y decisiones pendientes:** en la bitácora, «Pagos de contado
  mixtos y abonos en la orden».

### Hecho en local el 25/11/2026: devoluciones de clientes

- **Qué hace:** devolución formal (DV) desde la orden, autorizada por el
  administrador y recibida por bodega. Lo pagado de más queda como saldo a
  favor o reintegro, y la orden facturada genera la tarea de nota crédito.
- **Migración:** `20261125120000_sales_returns`, todavía no desplegada.
- **Detalle, decisiones por confirmar y límites:** `docs/devoluciones.md`.

### Hecho en local el 02/12/2026: sucursales nuevas y pasillos sin burros

- **Qué hace:**
  - la Sede 139 pasa a llamarse Solualuminios y tiene Bodega Solualuminios,
    con los pasillos 1 a 12, y Almacén Solualuminios;
  - nueva sucursal Siberia con Bodega Siberia;
  - en pantalla ya no se eligen ni se muestran burros, solo el pasillo.
- **Migración:** `20261202130000_main_branch_and_aisles` (solo datos), todavía
  no desplegada.
- **Detalle:** `docs/pasillos-sin-burros.md`.

### Hecho en local el 02/12/2026: compra y venta de accesorios, rol «Ventas y accesorios»

- **Qué hace:**
  - Accesorios registra la compra de accesorios con los valores de la
    factura, y las unidades entran a las canastas;
  - a Gabi le llega «Precio de venta pendiente» y fija el precio con margen
    sobre el costo;
  - Accesorios vende en mostrador (cliente «Mostrador») y despacha;
  - Ventas cotiza perfiles y accesorios juntos: la reserva es todo o nada y
    hay dos despachos, los perfiles a Bodega y los accesorios a Accesorios;
  - el rol «Ventas y accesorios» une los dos.
- **Migraciones:** `20261202100000_sales_accessory_access`,
  `20261202110000_accessory_purchases` y `20261202120000_accessory_sales`,
  todavía no desplegadas.
- **Pendiente:**
  - devoluciones de accesorios (hoy se rechazan; el administrador ajusta la
    canasta);
  - venta «por metro».
- **Detalle:** `docs/accesorios-venta.md`.

### Hecho en local el 01/12/2026: administrador limitado

- **Qué hace:** un administrador sin «acceso a costos» hace todo lo operativo,
  pero no ve compras, costos, precios de venta habilitados, lista de precios
  ni lotes. Tampoco autoriza precios manuales ni gestiona cuentas de
  administrador. Sí autoriza descuentos.
- **Migración:** `20261201150000_admin_cost_access`, todavía no desplegada.
  Deja con acceso a todos los administradores que existen hoy.
- **Pendiente:** después de desplegar, Gabi quita el acceso a costos a los
  demás administradores en Administración → Usuarios.
- **Siguiente, según lo hablado:** compra de accesorios con el precio de venta
  pendiente para Gabi, y el rol combinado Ventas + Accesorios.
- **Detalle:** `docs/administrador-limitado.md`.

### Hecho en local el 01/12/2026: chips serializados del packing list

- **Qué hace:** el sistema lee los chips que Solualuminios remarca con la
  impresora RFID: referencia, color, origen, perfiles por paquete, fecha y
  consecutivo. Al leer uno, el registro de paquetes se llena solo.
- **Migración:** `20261201120000_epc_serial_codes`, todavía no desplegada.
- **Pendiente:** después de desplegar, cargar los códigos en Administración
  → Códigos de chip:
  - colores: C1 = NP, C2 = BM (Silver), C3 = BP, C4 = CR y C5 = CH;
  - referencias: 3771 = F03771, S351 = 00E351, S369 = 00E369, S391 = 00E391
    y S463 = 00E463.
- **Detalle:** `docs/chips-serializados.md`.

### Hecho en local el 27/11/2026: venta sin inventario (piloto)

- **Rama:** `venta-sin-inventario`, que sale de `nuevo-login`.
- **Qué hace:** solo las referencias marcadas «Se inventaría» se reservan y
  despachan con chip. Las demás se venden con la lista de precios del
  administrador, y un usuario de bodega por turnos marca su entrega en una
  tarea.
- **Migración:** `20261128120000_untracked_sales`, todavía no desplegada.
- **Antes de usarlo en producción:**
  - revisar qué referencias quedan marcadas (las que tienen paquetes);
  - marcar 177, 1101 y 391;
  - cargar la lista de precios.
- **Detalle:** `docs/venta-sin-inventario.md`.

### Hecho en local el 27/11/2026: auditoría QA, autorización de descuentos (SEC-01)

- **Qué hace:** todo descuento de más de 3 % registra qué administrador lo
  autorizó, se conserva solo para lo que se autorizó, se revisa otra vez al
  convertir y la base de datos rechaza crear una orden sin autorización.
- **Migración:** `20261127140000_discount_authorization`, todavía no
  desplegada.
- **Antes de desplegar:** correr las dos consultas de solo lectura de
  `docs/auditoria-qa-2026-11-27.md`. Sirven para contar los borradores que
  necesitarán un administrador y para revisar si la falla se usó.
- **Pendientes del informe:**
  - edición simultánea;
  - vigencia con día inexistente;
  - doble sondeo de avisos.
- **Decisión del usuario:** no tocar los archivos grandes ni las observaciones
  de escalabilidad sin medir.

### Hecho en local el 27/11/2026: ingreso por usuario y cédula como clave inicial

- **Qué hace:**
  - ingreso con un usuario tipo `pedro.alvarez`;
  - la cédula es la clave inicial y se cambia obligatoriamente en el primer
    ingreso;
  - el administrador restablece claves y cambia usuarios;
  - registro de ingresos.
- **Usuarios existentes:** reciben como usuario lo que va antes de la @ de su
  correo, y el correo sigue sirviendo para ingresar durante la transición.
- **Migraciones:** `20261127120000_usernames_password_policy` y
  `20261127130000_login_events_outlive_users`, todavía no desplegadas.
- **Después de desplegar:**
  - avisar a cada persona su nombre de usuario;
  - actualizar los manuales de Ventas y Bodega, que dicen «correo».
- **Detalle y pendientes:** `docs/usuarios-y-contrasenas.md`.

## Pendientes sin fecha (no empezar sin decisión del usuario)

- Pruebas con la pistola Chafon real y con Android por HTTPS.
- Venta de accesorios: color y unidad.
- Equivalencia «Silver».
- Importación conciliada del Excel histórico.
- División de paquetes.
- Recurrencia de tareas.
- Actualizar Prisma, por el aviso de `pg`.

## No incluir sin pedido explícito

- Cambios de esquema que no pida la tarea (cada uno va en una migración nueva
  y revisada).
- Push, despliegues o acciones en el servidor.
- Recepción China en manuales.

# Accesorios: compra, precio y venta (entregas 2 y 3)

Estado al **02/12/2026**: hecho en desarrollo, en la rama
`accesorios-venta-y-roles`. Faltan desplegar tres migraciones nuevas:
- `20261202100000_sales_accessory_access`;
- `20261202110000_accessory_purchases`;
- `20261202120000_accessory_sales`.

Continúa `docs/accesorios-fase-1.md`, que cubre la entrega 1: canastas,
ingresos y salidas sin venta.

## Decisiones del usuario (02/12/2026)

- **Valores de la factura:** Accesorios digita los valores de la factura de
  accesorios. Ve el costo de lo que compra, pero no los márgenes ni la
  sección de precios de venta.
- **Precio de venta:** Gabi lo fija con un margen sobre el costo, como en los
  perfiles.
- **Alcance:** todo, también la entrega 3, es decir, las órdenes mixtas de
  Ventas.
- **Rol mixto:** se crea el rol «Ventas y accesorios», para la persona de
  «Ventas, Desp. accesorios» del Excel de roles.
- **Orden mixta sin existencias:** todo o nada. Si falta un perfil o un
  accesorio, la orden completa queda «Pendiente de abastecimiento».

## 1. Rol «Ventas y accesorios»

Es una marca sobre Ventas, no un rol nuevo: `users.accessoryAccess`. Un CHECK
la permite solo con el rol `SALES`. Así se usó también con «acceso a costos»
y no hay que revisar las reglas que dicen «si es Ventas».

- **Qué puede hacer:** todo lo de Ventas, más lo de Accesorios:
  - canastas;
  - compras y salidas sin venta;
  - despachos de accesorios.

  El guard admite a esta persona en las rutas que nombran `ACCESSORIES`
  (`auth/accessory-access.ts`).
- **Su bodega:** si tiene asignada una bodega de accesorios, esa. Si no, la
  única activa (`accessories/accessory-warehouse.ts`).
- **En Administración → Usuarios** aparece como la opción «Ventas y
  accesorios». La API la recibe como `role: SALES` con `accessoryAccess: true`.
  Al cambiarle el rol, pierde la marca.

## 2. Compra de accesorios y precio pendiente

**Quién la registra:** Accesorios (o Ventas y accesorios), en Canastas →
**Compra**. El flujo:
1. Elige el proveedor y escribe el número y la fecha de la factura.
2. Por cada canasta, lee el chip y escribe:
   - las unidades;
   - el valor bruto sin IVA;
   - el descuento %;
   - el IVA %.
3. La pantalla muestra el total y el costo por unidad con la misma regla del
   servidor: bruto → descuento → IVA sobre la base.

**Qué guarda** `POST /accessories/purchases`, todo en una transacción:
- **La compra** (`Purchase`), **confirmada de una vez**, con renglones
  `unitName = 'unidad'`. El cálculo se comparte con las compras del
  administrador (`supply/purchase-rows.ts`). Si hay que corregirla, se hace
  por administración.
- **El ingreso** `IA-…`, vinculado a la compra (`accessory_vouchers.purchaseId`).
  Lleva un `ENTRY` por canasta con su `purchaseLineId`.
  - Un trigger exige que el renglón sea del mismo accesorio, color y origen
    de la canasta y que tenga las mismas unidades.
  - El origen de la canasta debe estar entre los del proveedor.
- **Reintentos:** la misma clave de guardado devuelve el mismo ingreso. La
  misma factura del mismo proveedor con otra clave se rechaza: «ya está
  registrada».
- **La tarea `SALE_PRICE_PENDING`** va al administrador activo más antiguo
  con acceso a costos (Gabi), con aviso push.
  - No lleva valores, porque cualquier administrador puede leer las tareas.
  - El botón «Fijar precios de venta» abre Administración → Precios de venta
    con la compra ya elegida.
  - Se cierra sola cuando cada renglón tiene un precio habilitado creado
    desde esa compra.
  - Si los precios actuales siguen sirviendo, Gabi la cierra con «Mantener
    precios actuales».
- **Sin aviso de ingreso:** un ingreso que viene de una compra no genera el
  aviso de ingreso (`ACCESSORY_NOTICE`); la tarea de precio ya informa.

**Los valores de compra** solo los ven Accesorios (mientras los digita) y
quien tiene acceso a costos. La respuesta del ingreso no los incluye.

**Siempre con inventario:** los accesorios siempre se venden con inventario.
- La migración marca sus referencias como controladas en inventario.
- Registrar una canasta también lo hace.
- La venta los trata así aunque la marca falte, y nunca usan la lista de
  precios de la venta sin inventario.

## 3. Venta de accesorios

**Quién vende:** Accesorios vende en mostrador y Ventas vende perfiles y
accesorios en la misma cotización.
- Accesorios usa las mismas pantallas de Ventas: cotización, orden, despacho
  y pagos, solo sobre sus propios documentos.
- En el selector solo le aparecen accesorios, y la API rechaza los perfiles.
- Los accesorios se cotizan sin proveedor, porque las canastas no tienen.

**El cliente «Mostrador»:**
- Es un cliente genérico (`customers.counter`, uno solo).
- El botón «Cliente de mostrador» de la cotización lo crea la primera vez.
- Si piden factura, hay que elegir el cliente real, porque Facturación exige
  NIT y correo.

**Confirmar la orden:**
- Los accesorios se reservan en la bodega de accesorios
  (`sales_orders.accessoryLocationId`).
- Los perfiles y los renglones sin inventario se reservan en la ubicación
  elegida (`inventoryLocationId`). Esa ubicación no puede ser la bodega de
  accesorios.
- Una orden solo de accesorios no pide ubicación.
- Es todo o nada para la orden completa.
- Si hay más de una bodega de accesorios, se puede indicar
  `accessoryLocationId`.

**Despachos:**
- Cada despacho lleva **perfiles o accesorios**, no los dos.
- El de accesorios sale de la bodega de accesorios. Su responsable es
  Accesorios, o un usuario «Ventas y accesorios». Si no hay ninguno, el
  administrador activo más antiguo.
- En la orden aparecen «Crear despacho de perfiles» y «Crear despacho de
  accesorios».
- Accesorios lee el chip de la canasta y ajusta las unidades.
  - **La canasta nunca se abre:** da unidades y no hay movimiento
    `OPENING`.
- La orden se completa cuando sus dos despachos están confirmados.

**Devoluciones de accesorios:** todavía no se reciben. Hasta que se diseñen,
el administrador devuelve las unidades a la canasta con un ajuste.

## API

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `POST /accessories/purchases` | ADMIN, ACCESSORIES (y Ventas y accesorios) | Compra con valores + ingreso + tarea de precio |
| `GET /accessories/catalog` | igual | Ahora incluye los proveedores activos |
| `GET /sales/counter-customer` | ADMIN, SALES, ACCESSORIES | Cliente «Mostrador» |
| Cotizaciones, órdenes, pagos, despachos | + ACCESSORIES | Venta de mostrador (documentos propios) |
| `GET /catalog/*`, `/locations/*`, `/suppliers` | + ACCESSORIES | Lectura para cotizar |
| `PATCH /users/:id/role` | ADMIN | Acepta `accessoryAccess` (solo con `SALES`) |

## Pruebas

- **Compras y rol:** `test/accessories-purchases.e2e-spec.ts`:
  - rol mixto;
  - compra con valores e ingreso;
  - tarea de precio y su cierre;
  - origen del proveedor;
  - regla de la base.
- **Ventas:** `test/accessories-sales.e2e-spec.ts`:
  - venta de mostrador de punta a punta;
  - orden mixta todo o nada y dos despachos;
  - canasta sin abrir;
  - devolución rechazada.
- **Pruebas anteriores ajustadas a las decisiones nuevas:**
  - Accesorios ahora lee el catálogo y vende;
  - una cotización acepta accesorios con su precio.

## Pendiente

- **Producción:**
  - desplegar las migraciones;
  - asignar el rol «Ventas y accesorios» a la persona del Excel;
  - Gabi fija los precios de las primeras compras.
- **Devoluciones de accesorios.**
- **Referencias «por metro»:** las 47 referencias no tienen un trato
  especial. Si se les registra canasta y precio, se venden por unidad, como
  los demás accesorios. Falta definir cómo se venden por metro.

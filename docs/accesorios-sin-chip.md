# Accesorios sin chip: costo, precio y existencias desde Excel (temporal)

Estado al **17/12/2026**: hecho en desarrollo. **No necesita migración.**

## Para qué

Las canastas de accesorios, con un chip por canasta, todavía no están
montadas. Hasta entonces, los accesorios se venden con este módulo
temporal. Lo ve solo el dueño (administrador con acceso a costos), en
Administración → **Accesorios sin chip**.

## Decisiones del usuario (17/12/2026)

- **El Excel trae:**
  - REFERENCIA, que es la descripción del accesorio;
  - PROVEEDOR;
  - CANTIDAD;
  - COLOR, opcional;
  - VALOR BRUTO: el costo de compra por unidad, **sin IVA**;
  - VALOR NETO: el precio de venta al público por unidad, **con IVA del 19 %**.
- **Se cargan existencias:** las unidades quedan como inventario sin chip en
  la bodega de accesorios. Así se reservan y se descuentan al despachar.
- **Mismo precio en todos los colores:**
  - El costo y el precio de cada fila se aplican a todos los colores
    marcados en la pantalla, que por defecto son todos los activos.
  - Las unidades sí van a un color:
    - el de la columna COLOR;
    - si la columna va vacía, el «color para filas sin color» que se elige al
      subir.
- **Referencia por descripción:** se busca la descripción del catálogo sin
  importar mayúsculas, tildes ni espacios. También sirven el código interno
  (`ACC-061`) y el código del proveedor.
  - Si hay varias coincidencias o ninguna, la fila se bloquea y se escoge el
    accesorio en la vista previa. Se muestran los accesorios parecidos.
- **Proveedor que no existe:** se crea como proveedor **nacional** al guardar.
  La vista previa lo avisa.
- **Valores:**
  - costo = valor bruto, sin sumar IVA de compra;
  - precio de venta sin IVA = valor neto ÷ 1,19;
  - si ese precio no supera el costo, la fila se bloquea.

## Qué guarda

`POST /accessories/chipless` hace todo en una transacción. Si se envía otra
vez con el mismo `operationKey`, devuelve lo que ya guardó.

1. **Proveedores nuevos:** con `origins = [NATIONAL]` y la nota «Creado al
   cargar accesorios sin chip».
2. **Una compra confirmada por proveedor:**
   - número `SIN-CHIP-AAAAMMDD-xxxxxxxx`;
   - una línea por accesorio y color, de 1 unidad, con el valor bruto, IVA
     0 y `publicPrice` = valor neto.
   - **No es una factura:** solo documenta el costo, como lo pide el
     precio de venta.
3. **Precios de venta:** se crean con la misma regla de los contenedores
   (`createContainerSalePrice`, ahora con el origen del proveedor):
   - **queda habilitado el más caro**;
   - un precio más barato se guarda sin habilitar.
4. **Existencias:** por cada accesorio, color y proveedor con unidades se
   crean:
   - un lote con su costo ya confirmado y su línea de compra;
   - un paquete **sin chip** (`SC-…`, abierto) en la bodega de accesorios,
     sin burro;
   - los movimientos `INITIAL_STOCK` y `OPENING`.
5. **Auditoría:** `ChiplessAccessories / CHIPLESS_ACCESSORIES_LOADED`, con el
   resumen.

## Cómo se venden

Igual que cualquier accesorio:
- La cotización toma el precio habilitado más caro.
- La orden reserva en la bodega de accesorios.
- El despacho de accesorios muestra las unidades sin chip para **retirar
  contando**, sin leer chip, como los perfiles sin chip.
- Al confirmar se descuentan del paquete sin chip.

Las canastas con chip, cuando existan, se usan primero: el orden de uso pone
lo que no tiene chip al final.

## Límites

- **Nada impide subir dos veces el mismo archivo:**
  - las unidades se suman otra vez;
  - la vista previa avisa cuántas unidades sin chip ya hay en cada bodega.
- **Un precio más barato no reemplaza al habilitado.** Para bajarlo, se
  cambia en Administración → Precios de venta.
- **El costo no incluye el IVA de compra:** se toma el valor bruto tal cual.
  Las compras de accesorios por canasta sí suman el IVA al costo.
- **Al llegar las canastas:**
  - todavía no hay un paso que pase estas unidades a una canasta;
  - por ahora, se ajustan con salida e ingreso;
  - el módulo se puede quitar de Administración.
- La guía del despacho dice «perfiles sin chip» también para accesorios.

## Archivos

API (`apps/api/src/modules/accessories/`):
- `chipless-accessories.ts`: lectura del Excel y plantilla;
- `chipless-accessories.service.ts`: vista previa y guardado;
- `chipless-accessories.controller.ts`: rutas;
- `dto/chipless-accessories.dto.ts`.

Además:
- **`supply/container-purchase.ts`:** `createContainerSalePrice` acepta el
  origen y la fuente.
- **Web:** `components/admin/ChiplessAccessoriesAdmin.tsx` y la sección
  nueva en `views/AdminView.tsx`.
- **Prueba:** `test/chipless-accessories.e2e-spec.ts`, con 3 pruebas:
  - permisos y vista previa;
  - guardado, reintento y la regla del más caro;
  - venta, reserva y despacho por cantidad.

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `GET /accessories/chipless/template` | ADMIN con costos | Plantilla con accesorios, colores y proveedores |
| `POST /accessories/chipless/preview` | ADMIN con costos | Lee el Excel; no guarda |
| `POST /accessories/chipless` | ADMIN con costos | Guarda proveedores, compras, precios y existencias |

## Error 500 al guardar un costo muy bajo (19/12/2026)

**Síntoma:** al guardar 178 accesorios y 13.132 unidades salía «Internal
server error», y no se guardaba nada.

**Causa, reproducida en la base de pruebas:** el margen del precio de venta
(`sale_prices.markupPercent`, `DECIMAL(9,4)`) admite hasta 99.999,9999 %.
- Una fila con un valor bruto muy bajo para su precio desborda esa columna.
  Por ejemplo, costo 5 y precio 20.000 dan una ganancia de 336.034 %.
- Un costo que se redondea a 0, como 0,004, provoca una división por cero.
- En los dos casos fallaba toda la transacción con un 500.
- El tamaño no era la causa: 178 accesorios, 10 colores y 13.136 unidades se
  guardaron en 9 segundos.

**Corrección:**
- **`priceProblem`** (`supply/container-purchase.ts`) rechaza:
  - un costo de 0;
  - un precio sin IVA que no supera el costo;
  - una ganancia mayor que 99.999 %.
- **Vista previa:** marca esas filas como error del renglón: «El costo (5) es
  muy bajo para el precio (20000): la ganancia sería de 336034 %. Revisa el
  valor bruto».
  - Además avisa, sin bloquear, cuando la ganancia pasa de 1.000 %.
- **Lectura del Excel:** un valor que se redondea a 0 se marca como inválido.
- **Guardado:** responde 400 con el renglón y el motivo. Un desbordamiento
  numérico que quede (P2020) responde 400 con un mensaje claro en lugar de 500.

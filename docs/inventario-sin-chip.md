# Inventario sin chip

Estado al **16/12/2026**: construido, probado y subido a main. Falta desplegar la
migración `20261216150000_chipless_stock`.

Reemplaza la **venta sin inventario** (`docs/venta-sin-inventario.md`), que se
retiró por pedido del usuario: el material que todavía no tiene chip se carga
como inventario contado y se vende con inventario, igual que lo que tiene
chip.

## Decisiones del usuario (16/12/2026)

- Se retira la venta sin inventario: todo se vende con inventario.
- **Primero se vende lo que tiene chip.** Lo que no tiene chip cubre lo que
  falte.
- **Faltantes:** si no alcanza (con chip + sin chip), la orden queda pendiente
  de abastecimiento, como hoy. Nunca se descuenta más de lo que existe.
- **Ubicación:** se carga por bodega y pasillo (puede ser «Por ubicar»).
- **Precio:** el que sale de la compra (el habilitado). La lista de precios
  de la venta sin inventario ya no se usa; sin precio habilitado, el vendedor
  usa precio manual con autorización.
- Las órdenes «sin inventario» que existían eran de prueba: no se borran ni se
  migran; siguen como estaban.
- Se espera que el material sin chip dure unos 8 días, mientras se marcan los
  chips.

## Excel operativo de Solaluminios (16/12/2026)

En Administración → Inventario sin chip, usa el mismo libro dos veces,
**una vez por destino**, solo si el stock contado todavía no tiene chip:

1. Elige la bodega y revisa BODEGA PRINCIPAL. P10B1-173BM significa
   pasillo 10, burro 1, referencia 173, acabado BM. Comprueba el burro
   antes de guardar. No se crea un burro inexistente.
2. Elige el almacén: se leen juntas ALMACEN IMPORTADO y ALMACEN VITRAL.
   Sus filas se conservan por separado con nombre de hoja y número de
   fila. El almacén no usa pasillos ni burros.

Origen China para las tres hojas. Se usa REFERENCIA (B) y STOCK (G)
guardado por Excel; recalcular y guardar antes de subir. No sumar entradas
ni restar salidas otra vez. Cada negativo cuenta como cero, sin compensar
otros saldos. Ceros y negativos se omiten. La carga suma, no sincroniza
ni borra existencias anteriores. Máximo 500 filas por carga, contadas
después de omitir ceros, negativos, especiales y lo que no está en el
catálogo; si supera el límite, dividir sin repetir filas. La revisión no
guarda datos.

Reglas del usuario (17/12/2026):

- **Solo se cargan referencias y colores que ya existen en el catálogo y
  están activos.** Las filas de referencias o colores desconocidos o
  inactivos (por ejemplo 2996, 2875, MADERA, NOGAL OSCURO, ROBLE TEXT o CHL)
  se omiten y se listan en un aviso; no se ofrecen para corregir. Los
  códigos del catálogo con espacios («3604 LENNER») se reconocen escritos
  sin espacio en el Excel. Guardar una referencia o un color inactivo da 400.
- **TECHO es el burro 10** de su pasillo y solo existe en el tercer nivel,
  pasillos 9 a 12: P11TECHO-… = pasillo 11, burro 10. Un TECHO en otro
  pasillo queda bloqueado para escoger su ubicación en pantalla.
- **Las medidas especiales (4,80, 5,20…) y CURVO no importan aún**: se
  omiten y se cuentan en el aviso de cada hoja. CURVO se reconoce antes o
  después del color (704CURVONP o 704NPCURVO).
- Si la bodega ya tiene inventario sin chip, la revisión avisa que guardar
  otra vez el mismo archivo lo suma de nuevo (solo aviso, decisión del
  usuario del 17/12/2026).
- El archivo del 07/08/2026 es solo el formato de referencia; el inventario
  real todavía no se ha subido.
- Una fila sin pasillo ni burro en el código (por ejemplo «T237BP» en
  BODEGA PRINCIPAL) queda para escoger su ubicación en pantalla.

Se reconocen BM, BP, NP, CH, CR (crudo) y BR (brillo). Se busca el código
SLU completo antes de probar sin ese prefijo. Con el libro «Inventario
07-08-26» y el catálogo real: bodega 470 de 471 filas listas (26.508
perfiles; solo «T237BP» pide ubicación) y almacén 199 de 199 (3.967
perfiles).

## Cómo funciona con la plantilla anterior

1. **Administración → Inventario sin chip**:
   - se elige la bodega y, si se quiere, el pasillo para las filas sin
     pasillo;
   - se descarga la plantilla: REF, COLOR, ORIGEN, PERFILES, PASILLO, con las
     hojas «Referencias» y «Colores»;
   - **Revisar archivo**. No se guarda nada todavía. La revisión muestra lo
     que se reconoció, las correcciones sugeridas y cuánto hay ya sin chip de
     cada material en esa bodega (subir dos veces el mismo archivo lo suma);
   - el material nacional pide su proveedor; el de China toma el proveedor
     configurado;
   - **Cargar**: cada renglón queda como un paquete **sin chip**.
2. **Paquete sin chip**:
   - tiene un código interno `SC-000001` en vez de EPC, que ningún lector lee;
   - nace **abierto**, como los perfiles sueltos: sus perfiles se preparan por
     cantidad, sin leer chip;
   - se registra con movimientos `INITIAL_STOCK` y `OPENING` y un lote de
     procedencia (costo pendiente, como cualquier entrada);
   - la carga queda en la auditoría (`CHIPLESS_STOCK_LOADED`).
3. **Venta**:
   - la cotización toma el precio habilitado de la compra, aunque la
     referencia estuviera marcada «Sin inventario» (la marca ya no cambia cómo
     se vende);
   - al confirmar la orden se reserva en este orden: sueltos con chip,
     paquetes con chip y, al final, lo que no tiene chip;
   - si después se registra material con chip, la reserva se pasa a él;
   - en el despacho, lo que tiene chip se lee y lo que no tiene se prepara con
     el aviso de sueltos («Retirar N perfiles sueltos o sin chip»);
   - al confirmar la salida se descuenta, con su movimiento.
4. **Cuando le ponen chip**:
   - en el registro masivo de chips serializados se marca **«Viene del
     inventario sin chip de esta bodega»**. El registro individual del API
     acepta lo mismo (`fromChipless`);
   - los perfiles salen de los paquetes sin chip de ese material en esa bodega,
     los más antiguos primero, con un movimiento `ADJUSTMENT_OUT` («Pasó al
     paquete con chip …»). El total no cambia;
   - solo pasan los perfiles libres. Si no alcanzan (o están reservados para
     órdenes), no se registra nada y se avisa.

## Qué se retiró de la venta sin inventario

- La cotización ya no usa la lista de precios ni la marca «Sin inventario»:
  todo renglón se reserva y se despacha.
- Una cotización guardada con precio de lista no se convierte: se vuelve a
  guardar para tomar el precio de venta.
- En Administración se quitaron la columna «Inventario» de Referencias y la
  pestaña «Lista de precios (sin inventario)».
- El código de entrega de las órdenes antiguas sin inventario se conserva
  para esas órdenes, que eran de prueba.

## API

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `GET /inventory/chipless/template` | ADMIN, WAREHOUSE | Plantilla (.xlsx) |
| `POST /inventory/chipless/preview` | ADMIN, WAREHOUSE | Multipart `file` + `inventoryLocationId`: lectura con correcciones; no guarda |
| `POST /inventory/chipless` | ADMIN, WAREHOUSE | Guarda los renglones revisados (`operationKey`; repetido → 200 con lo guardado) |
| `POST /inventory/bundles` y `/inventory/bundles/serialized-batch` | ADMIN, WAREHOUSE | `fromChipless: true` pasa los perfiles del inventario sin chip |

## Base de datos (migración `20261216150000_chipless_stock`)

- `bundles.chipless` (falso por defecto) y la secuencia `chipless_code_seq`.
- CHECK: un paquete sin chip tiene código `SC-…`, está abierto y no es una
  canasta; ningún paquete con chip usa ese código.
- Solo agrega una columna: ningún dato existente cambia.

## Límites

- Un paquete sin chip no dice de qué contenedor vino: no toma el costo de la
  compra del contenedor y queda con costo pendiente.
- La carga suma: subir dos veces el mismo archivo duplica el inventario sin
  chip (la revisión lo avisa; no se bloquea).
- El origen China lo fija la lectura del Excel operativo y la pantalla; el
  API acepta el origen que se le envía (la plantilla genérica permite
  Nacional).
- La pantalla de carga está en Administración; un usuario de bodega puede usar
  el API, pero todavía no tiene la pantalla.

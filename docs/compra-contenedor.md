# Compra de contenedor desde su Excel de costos

Estado al **16/12/2026**: construido, probado y subido a main. Falta desplegar la
migración `20261216120000_container_purchases`.

Pedido del usuario: la compra de un contenedor China se sube desde el Excel
de costos que ya usan, por ejemplo «Costo contenedor #9.xlsx». Ese Excel trae
el costo de cada tira y el precio de venta al público. Es urgente, pero tiene
que quedar bien.

## El Excel (contenedor #9)

- Una hoja, «Invoice SLU-GY260425»: el nombre trae el número de la factura del
  proveedor.
- **Renglones 2 a 161**: 160 renglones, igual que el PACKING LIST #9.
  - Son 62 referencias, 5 colores (Negro, Mate, Blanco, Crudo, Champaña) y
    14.571 tiras, sin repetidos.
- **Columnas**:

  | Columna | Qué es | Uso |
  | --- | --- | --- |
  | REF | Referencia | Se usa |
  | COLOR | Color | Se usa |
  | PCS | Tiras (perfiles) | Se usa |
  | Length, Thickness, Weight | Largo, espesor, kilos | No se usan |
  | UNIT PRICE FOB, Total Amount | En dólares | No se usan |
  | PESO CHINA X TIRA | Kilos por tira | No se usa |
  | **PRECIO CHINA X TIRA** | Costo por tira en pesos, con todo | **Costo** |
  | SOLUALUMINIOS DISTRIBUIDOR | Costo + 40 % | Se ignora |
  | **SOLUALUMINIOS PUBLICO** | Costo + un % por renglón (40 % a 158 %) | **Precio de venta** |
  | ACTUAL | Precio que se usa hoy | Solo para comparar |
  | DIF | PUBLICO − ACTUAL | No se usa |

- **Debajo de los renglones viene un bloque de totales**, que no son
  renglones de compra:
  - toneladas (28.030 kg) y total del aluminio en USD;
  - flete y seguro;
  - los 4 abonos, cada uno con su tasa de cambio;
  - impuestos, nacionalización y demoras, transporte local, escolta y seguro;
  - total: $525.475.106;
  - **precio por kilo: $18.746,88**.
- **Cómo se calcula el costo de cada tira**: kilos por tira × precio por kilo.
  Comprobado en los 160 renglones: la fórmula da exactamente lo mismo.
- **Diferencia con el precio de hoy**: en 13 renglones el PUBLICO difiere del
  ACTUAL en más de 10 % (A009, A061, SLU147, SLU3189, SLU414, SLU839, U068).

## Decisiones (16/12/2026)

1. **Costo**: se toma el «PRECIO CHINA X TIRA» del Excel tal cual, sin
   recalcularlo ni comprobar los totales. Es el costo con IVA incluido (regla
   China: valor con IVA y sin descuento).
2. **Precio de venta que se habilita**: el «SOLUALUMINIOS PUBLICO».
3. **Los precios del Excel traen el IVA incluido.** El sistema guarda el
   precio sin IVA (PUBLICO redondeado ÷ 1,19) y la cotización vuelve a sumar
   el IVA.
4. **Redondeo**: el precio PUBLICO con IVA se redondea al peso.
5. **El precio DISTRIBUIDOR se ignora** por ahora.
6. **La lista de precios (venta sin inventario) no se toca.** El precio
   habilitado de la compra solo lo usan las referencias «Se inventaría»; las
   demás siguen con su lista, que se cambia a mano.
7. **Con varios contenedores, se vende al precio más caro**:
   - al subir un contenedor, si su precio es **más alto** que el habilitado
     para esa referencia y color (China), se habilita el nuevo;
   - si es **más bajo**, se mantiene el habilitado: el nuevo queda creado,
     pero sin habilitar;
   - el precio **nunca baja solo**, aunque se acabe el material del
     contenedor caro. Solo el administrador lo baja, en «Precios de venta».
8. **El costo se asigna por packing list**, no eligiendo lotes a mano:
   - la compra se liga al packing list del contenedor;
   - sus paquetes reciben el costo de su referencia y color;
   - para el #9, los chips traen la 2.ª quincena de noviembre o la 1.ª de
     diciembre, y **todos los de la 1.ª de diciembre de sus referencias y
     colores son del #9**. Esto es lo que ya cuenta el packing list
     («Quincenas mezcladas»).
9. **Colores del Excel de costos** (usuario, 16/12/2026): Negro = NP (Negro
   pintura), Blanco = BP (Blanco pintura), Mate = BM (Blanco mate). Crudo y
   Champaña ya se reconocían (CR y CH). Se reconocen solos, también en el
   packing list.
10. **Paquetes que se registran después**: un paquete del contenedor que se
   registre con chip después de subir la compra **recibe el costo solo**. Queda
   auditado.

## Cómo funciona

1. **Administración → Compras y costos → Compra desde Excel**: se sube el
   mismo Excel de costos. Si trae la columna de precio público, la pantalla
   pasa a **«Compra de contenedor»**:
   - lee REF, COLOR, PCS, PRECIO CHINA X TIRA (costo con IVA), SOLUALUMINIOS
     PUBLICO (redondeado al peso) y ACTUAL. Se detiene en el bloque de
     totales;
   - el total de cada renglón es costo por tira × PCS. Con el #9 suma
     $525.475.106,04, el total del Excel con 1 centavo de redondeo;
   - el origen es China. Si hay un solo proveedor de China, lo elige. El
     número de documento sale del nombre de la hoja («Invoice SLU-GY260425» →
     «SLU-GY260425»);
   - se elige el **packing list** del contenedor y las **quincenas de los
     chips**: la del packing list viene marcada y las demás que cuenta el
     packing list aparecen con su número de paquetes. Para el #9 se marcan la
     2.ª de noviembre y la 1.ª de diciembre;
   - **revisión por renglón**: correcciones de catálogo, como en «Compra desde
     Excel»; costo por tira; precio público editable; ACTUAL, con la
     diferencia marcada si pasa de 10 %; precio que quedará habilitado («Se
     habilita» o «Se mantiene $X (más caro)»); y tiras del packing list
     contra tiras con chip.
2. **Guardar borrador**: la compra queda ligada al packing list (una compra
   por packing list) con sus quincenas y el precio público de cada renglón.
   - El detalle dice cuántos paquetes con chip pasarán al lote del contenedor
     y cuáles no se tocan (costo ya confirmado por otra compra, u otro
     proveedor u origen).
   - «Editar borrador» conserva el packing list y pide el precio público en
     vez de los lotes.
3. **Confirmar**, en una sola transacción:
   - por cada renglón, los paquetes con chip de sus quincenas, de su
     referencia y color, que ningún otro packing list cerrado guardó, pasan
     a un **lote del contenedor** (`CONTAINER`, uno por packing list,
     referencia y color) con el costo del renglón;
   - cada paquete movido queda en la auditoría (`CONTAINER_COST_ASSIGNED`,
     con el lote de origen y el de destino);
   - no se tocan los paquetes cuyo lote ya tiene costo confirmado ni los de
     otro proveedor u origen;
   - se crea el precio de venta de cada renglón: precio público ÷ 1,19, a 2
     decimales. Se habilita solo si no hay uno habilitado o si es más caro;
     si es más barato, queda creado sin habilitar. Queda auditado con la
     fuente `CONTAINER_PURCHASE`.
4. **Registro posterior**: al registrar un paquete con chip (registro normal,
   masivo, serializado o recepción China), si exactamente una compra de
   contenedor confirmada tiene su referencia, color y quincena, el paquete
   entra a ese lote con su costo (`CONTAINER_COST_ON_REGISTRATION`).
   - Si ninguna coincide, o coinciden varias, el paquete queda como hoy, con
     el costo pendiente.
5. Los lotes de registro que quedan vacíos ya no aparecen como «costo
   pendiente».
6. Un packing list con compra de contenedor no se puede quitar.

## Base de datos (migración `20261216120000_container_purchases`)

- `LotKind` agrega `CONTAINER`.
- `stock_lots.packingListId` (único con referencia y color). CHECK: solo los
  lotes de contenedor lo tienen, y son de China y con proveedor.
- `purchases.packingListId` (único) y `containerFortnights` (texto[]). CHECK:
  quincenas con el formato del chip, y solo en compras con packing list.
- `purchase_lines.publicPrice`. CHECK: pesos enteros mayores que 0.
- Solo agrega columnas: ningún dato existente cambia.

## Pruebas

- Unitarias:
  - `container-purchase.spec.ts`: quincena del chip, precio sin IVA,
    ganancia y regla del más caro;
  - `purchase-import.spec.ts`: lectura del Excel de costos con su bloque de
    totales.
- e2e `container-purchase.e2e-spec.ts` (4 pruebas):
  - validaciones;
  - borrador con su resumen;
  - una compra por packing list, y el packing list no se quita;
  - confirmar: paquetes de las dos quincenas al lote del contenedor; no se
    tocan los de otra quincena, los guardados por otro packing list cerrado,
    los de lote con costo ni los de otro proveedor;
  - precio más barato sin habilitar y precio nuevo habilitado;
  - registro posterior con y sin quincena del contenedor.
- El Excel real del #9 se leyó con el mismo código: 160 renglones, 14.571
  tiras y ningún problema de formato.

## Límites que se mantienen

- Precio con IVA en la cotización: el precio sin IVA se guarda con 2
  decimales, así que algunos totales pueden diferir unos centavos (ver
  «Precio manual con IVA exacto»).
- Las referencias «Sin inventario» no usan este precio hasta que se marquen
  «Se inventaría» (decisión 6).
- Si dos compras de contenedor confirmadas comparten referencia, color y
  quincena, un paquete registrado después no se asigna solo: queda con el
  costo pendiente para revisarlo.
- Los paquetes que ya tenían costo confirmado por otra compra no se mueven al
  lote del contenedor; el detalle los cuenta aparte.
- Los paquetes sin chip serializado (EPC de fábrica) no dicen su quincena:
  no entran solos al lote del contenedor.

## Pendiente

- Desplegar la migración.
- Antes de subir el #9 en producción: comprobar que las 62 referencias existen
  en el catálogo. Contra el catálogo de desarrollo están las 62 y los 5
  colores se reconocen. Si falta algo, la revisión lo marca y propone
  correcciones.

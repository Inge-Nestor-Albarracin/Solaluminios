# Precios y costo del inventario sin chip (módulo temporal)

Pedido del usuario (17/12/2026): el inventario cargado sin chip desde el
Excel operativo no tiene precio de venta ni costo. Cerrar el packing list no
basta. Se usa **el mismo formato del Excel de costos del contenedor**, en un
módulo temporal, con la regla del precio más caro.

## Decisiones del usuario (17/12/2026)

1. **Precio y costo.** El PRECIO CHINA X TIRA se toma como costo del
   inventario sin chip; SOLUALUMINIOS PUBLICO es el precio de venta.
2. **Todos los renglones del Excel.** Se crean los precios de todas las
   referencias y colores, tengan o no inventario sin chip cargado.
3. **Temporal y ocultable.** Está en Administración, solo para el
   administrador. Cuando ya no se necesite se quita de la pantalla y lo
   cargado se conserva.

## Cómo se usa

1. Administración → Compras y costos → Compra desde Excel.
2. Se sube el Excel de costos (REF, COLOR, PCS, PRECIO CHINA X TIRA,
   SOLUALUMINIOS PUBLICO, ACTUAL).
3. En «¿Para qué es este Excel de costos?» se elige **«Precios y costo del
   inventario sin chip (temporal)»**. No pide packing list ni quincenas.
4. Revisión igual que en la compra de contenedor:
   - correcciones de catálogo;
   - costo por tira y precio público;
   - precio que quedará habilitado («Se habilita» o «Se mantiene $X, más
     caro»).
5. «Guardar borrador». El detalle dice, por renglón, cuánto inventario sin
   chip recibirá el costo.
6. «Confirmar compra y costos».
   - **Precio:** se crea el precio de venta de cada renglón (precio
     público ÷ 1,19, a 2 decimales). Se habilita solo si no hay uno o si es
     más caro; el precio nunca baja solo. Es la misma función de la compra
     de contenedor (`createContainerSalePrice`).
   - **Costo:** los lotes sin chip (China) de esa referencia y color que aún
     no tienen costo reciben el costo por tira del renglón. Queda auditado:
     `COST_CONFIRMED` con la fuente `CHIPLESS_PRICING`.
   - **No suma inventario.** Los PCS del Excel solo quedan como documento.
7. **El inventario sin chip que se cargue después** toma solo el costo de la
   última compra de precios confirmada de su referencia, color y proveedor.
   Queda auditado con la fuente `CHIPLESS_PRICING_ON_LOAD`.

El precio se busca por referencia y color, no por paquete: el inventario sin
chip se vende al precio habilitado aunque su costo siga pendiente.

## Reglas

- Origen China. Precio público obligatorio, por encima del costo. Un
  renglón por referencia y color. No se eligen lotes a mano.
- No lleva packing list ni quincenas: la base lo impide con un CHECK.
- Un lote que ya tiene costo nunca se sobrescribe.
- Los lotes de otro proveedor China se cuentan aparte y no se tocan.
- El número de documento sale del nombre de la hoja, como en el contenedor.
  Si ese Excel ya se subió como compra de contenedor del mismo proveedor,
  hay que cambiar el número (el par proveedor + documento es único).

## Base de datos (migración `20261217120000_chipless_pricing`)

- `purchases."chiplessPricing"` booleano, por defecto `false`.
- CHECK `purchases_chipless_pricing_no_packing_list`: una compra de precios
  sin chip no tiene packing list.
- Es aditiva: no cambia datos existentes.

## Código

- API:
  - `supply/chipless-pricing.ts`: lotes sin chip por renglón, asignación de
    costo y costo al cargar después;
  - `purchases.service.ts`: validación compartida con el contenedor
    (`checkPricedLines`), resumen `chipless` y confirmación;
  - `inventory/chipless.service.ts`: costo al guardar.
- Web:
  - `PurchaseImport.tsx`: selector «¿Para qué es este Excel de costos?»;
  - `PurchasesAdmin.tsx`: aviso y columna «Inventario sin chip» en el
    detalle; al editar el borrador se conserva la marca.

## Pruebas

`test/chipless-pricing.e2e-spec.ts` (4):

- **Rechazos:**
  - packing list o quincenas;
  - sin precio público;
  - renglón repetido;
  - lotes elegidos a mano;
  - precio que no supera el costo.
- **Borrador y confirmación:**
  - qué lote toma el costo y cuáles no (otro proveedor, ya con costo);
  - costo asignado y auditado;
  - precios habilitados;
  - el inventario no cambia.
- **Regla del más caro:**
  - un precio más barato queda sin habilitar y uno más caro lo reemplaza;
  - el costo no se sobrescribe;
  - la cotización toma el precio más caro.
- **Carga posterior:** el inventario sin chip cargado después toma el costo
  solo.

## Para quitar el módulo después

Basta con quitar la opción del selector en `PurchaseImport.tsx`. Las compras
de precios ya confirmadas, sus precios y costos se conservan. El costo
automático al cargar sin chip (`assignChiplessCostOnLoad`) se puede dejar o
quitar según se decida.

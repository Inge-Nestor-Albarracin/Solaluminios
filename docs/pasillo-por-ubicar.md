# Pasillo «Por ubicar»

> **Cambio de nombre (18/12/2026, pedido del usuario):** en pantallas, mensajes
> y plantillas el pasillo 0 y su burro 0 ahora se llaman **«Almacén»**. Solo
> cambió el texto: siguen siendo el pasillo y el burro 0, con las mismas
> reglas. No hubo migración. Donde este documento dice «Por ubicar», hoy se
> lee «Almacén».

Pedido del usuario (14/12/2026): un pasillo y un burro de ubicación tentativa
o desconocida en cada bodega. En el 3.er piso los paquetes están muy altos y
cuesta leer los chips para saber en qué pasillo y burro quedan.

## Qué es

- Cada **bodega** (tipo `WAREHOUSE`) tiene el pasillo **0**, que se muestra
  como **«Por ubicar»**, con un solo burro, el **0**, también «Por ubicar».
- Los almacenes y las bodegas de accesorios no lo tienen: no manejan
  pasillos.
- El número 0 está reservado. Administración crea pasillos y burros desde
  el 1 (`@Min(1)`), así que nadie puede crear otro pasillo 0.
- Migración `20261214100000_unlocated_aisle`, solo de datos: agrega el
  pasillo 0 y su burro 0 a las bodegas que no lo tienen. No cambia tablas
  ni paquetes.
- Una bodega nueva creada por el API ya nace con su «Por ubicar».

## Cómo se usa

1. **Registrar** (registro de paquetes, registro masivo o recepción): elige
   el pasillo «Por ubicar». Sale al final de la lista para no elegirlo por
   error. Donde se pide burro, el burro «Por ubicar» se elige solo.
2. **Ubicarlo después:** pestaña **Traslado** del paquete, o «Trasladar los
   paquetes leídos» en Lectura masiva, al pasillo y burro reales. Queda el
   movimiento TRANSFER de «Por ubicar» al burro real.
3. **Ver qué falta por ubicar:** en **Paquetes**, filtra por la bodega y el
   pasillo «Por ubicar».

## Qué pasa con un paquete en «Por ubicar»

- **Es inventario como cualquier otro:**
  - suma en el resumen, donde sale como «Por ubicar», después de los
    pasillos de la bodega;
  - se puede vender, reservar, despachar, sacar, abrir y ajustar;
  - el packing list lo cuenta, porque se guía por el chip y no por el lugar.
- **Dónde se ve:** en la consulta por chip, la lista de paquetes, los
  despachos, las solicitudes y los sugeridos de sueltos sale «Por ubicar» en
  lugar de «Pasillo 0».
- **Qué no hace:**
  - no crea tareas ni avisos para ubicarlo, y no tiene plazo;
  - no bloquea ventas ni despachos: si un despacho sugiere un paquete «Por
    ubicar», bodega tiene que buscarlo físicamente;
  - no guarda una ubicación aproximada («3.er piso, cerca del pasillo 5»):
    eso puede ir en las notas del registro uno a uno o en el motivo del
    traslado.

## Pruebas

- **`test/unlocated-aisle.e2e-spec.ts`:**
  - una bodega nueva nace con «Por ubicar» y un almacén no;
  - no se puede crear el pasillo 0;
  - registrar por pasillo lo deja en el burro 0;
  - se traslada al pasillo y burro reales con su movimiento, y se puede
    devolver;
  - la migración dejó «Por ubicar» en Bodega Solualuminios y Bodega Siberia.
- **`test/aisles-without-racks.e2e-spec.ts`:** los burros 1 a 12 se revisan
  en todos los pasillos menos el 0.

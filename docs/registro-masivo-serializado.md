# Registro masivo de chips serializados por pasillo (plan)

Estado al **03/12/2026**: **hecho en desarrollo**, sin migración. Entra con el
siguiente despliegue.

## Burro (11/12/2026)

Pedido del usuario: el registro masivo vuelve a pedir el **burro**, y cada
pasillo tiene **12 burros**.

- **Pantalla:** después del pasillo se elige el burro (1 a 12). Sin burro no
  se guarda.
- **API:** `rackId` (opcional) con `aisleId`. Debe ser un burro activo de ese
  pasillo: si no, «El burro no es de ese pasillo». Sin `rackId` (pantallas
  viejas en caché), el paquete va al burro 1, como antes.
- **Migración de datos `20261211100000_twelve_racks_per_aisle`:** agrega los
  burros 1 a 12 que falten en cada pasillo. No cambia ni borra nada. Un
  pasillo nuevo ya nace con sus 12 burros.
- **Las demás pantallas siguen eligiendo solo el pasillo:** registro a mano,
  traslados y recepción China. Lo que registran va al burro 1.
- **Se ve el burro** (pedido del usuario, 11/12/2026): en la lista y el
  detalle de paquetes, la lectura masiva y el historial de movimientos, como
  «Pasillo 3 · Burro 7». Lo registrado antes, o por las otras pantallas,
  aparece en el burro 1 aunque no se sepa en cuál está.

## Cómo quedó

- **Pantalla:** Lectura masiva → panel **«Registrar tanda en pasillo»**
  (`components/SerialBatchPanel.tsx`). Usa la misma pistola y la misma
  «Distancia de lectura» de la lectura masiva, que se ajusta antes de leer.
  - Muestra los listos agrupados por referencia y color, con su llegada,
    paquetes y perfiles.
  - Los que no se registran solos quedan aparte, con su motivo y el botón
    «Registrar a mano».
  - Al guardar, los chips pasan a «Registrados».
- **API:**
  - `POST /inventory/bundles/serialized-batch` (`serial-batch.service.ts`):
    vuelve a traducir cada chip y registra los completos con el registro por
    lote que ya existía, todo o nada entre ellos;
  - hasta 200 por guardado, y la pantalla parte las tandas grandes;
  - un reintento con la misma clave devuelve lo guardado.
- **Lector:** el campo de fecha se lee como `0` + mes + quincena + año
  (`arrival`). La pantalla muestra «llegada 2.ª quincena de nov 2026».
  Registrar paquete llena la llegada «mes y año» al leer el chip.
- **Rechazos del servidor:**
  - chip no serializado o con códigos que faltan;
  - prerregistro de China pendiente;
  - referencia o color inactivos;
  - accesorio;
  - origen nacional;
  - llegada en un mes futuro.
- **Pruebas:**
  - unitarias: el campo de fecha;
  - e2e `serialized-batch.e2e-spec.ts`: tanda mixta, ya registrados,
    rechazos con motivo, reintento y pasillo obligatorio.
- **Navegador:** se probó una tanda de 5 chips en desarrollo. 3 T094 Negro
  pintura quedaron en Solualuminios · Bodega · Pasillo 3, con 8 perfiles,
  llegada noviembre 2026 y origen China. El chip de fábrica y el de origen
  00 quedaron aparte. Los 3 paquetes de prueba y su lote se borraron
  después.

## Qué piden

Con los chips serializados, cada chip ya dice qué es el paquete. No quieren
registrar uno a uno, sino:
1. elegir el pasillo, y con eso la bodega y la sucursal;
2. leer en corto con la pistola, en lectura masiva;
3. guardar.

## Decisiones del usuario (03/12/2026)

| Tema | Decisión |
| --- | --- |
| Inventario inicial o entrada nueva | Se elige **una vez por tanda** |
| Fecha de llegada | La del chip. Esos 6 dígitos **no son la fecha de impresión**: son **0 + mes + quincena + año** |
| Cómo se guarda la llegada | **Solo mes y año** (precisión «mes»). La quincena no se guarda |
| Chips ya registrados que capta la pistola | **Solo se informan**: no se mueven ni suman stock |
| Chips con problema en la tanda | **Se guardan los buenos.** Los demás quedan en una lista aparte para registrarlos a mano |

### El campo de fecha del chip, corregido

```
00D094 | C1    | B1     | 008 | 0 11 2 26                   | 00001
REF    | COLOR | ORIGEN | QTY | 0 + MES + QUINCENA + AÑO    | CONSECUTIVO
```

- **Ejemplos:**
  - `011226` es noviembre, 2.ª quincena, 2026;
  - `012126` es diciembre, 1.ª quincena, 2026.
- **Hoy el sistema lo lee como día/mes/año** (`011226` = 01/12/2026). Con
  otros meses fallaría: `012126` se rechazaría como «no serializado» porque
  el mes 21 no existe. **Hay que corregirlo antes que todo lo demás.**
- **Chips ya impresos (`011226`):** pasan a leerse como noviembre de 2026,
  2.ª quincena.

## Flujo propuesto: «Registrar tanda en pasillo»

Se arma sobre la **Lectura masiva** que ya existe. Esa pantalla ya:
- lee con la pistola (Bluetooth o teclado), hasta 3.000 chips;
- quita repetidos;
- consulta cuáles están registrados;
- traduce los serializados.

Se le agrega un panel para guardar la tanda:

1. **Destino y tipo, una vez:**
   - sucursal → bodega → pasillo (en un almacén no hay pasillo);
   - inventario inicial o entrada nueva.
2. **Lectura en corto:** cada chip cae en un grupo, en vivo:
   - **Listos:** serializados y completos (referencia, color y origen
     conocidos, referencia activa). Ejemplo: «T094 · Negro pintura · China ·
     8 perfiles · llegada nov 2026».
   - **Ya registrados:** se muestra dónde están. No se tocan.
   - **Con problema:**
     - de fábrica o mal grabados;
     - con un código de color, referencia u origen que falta;
     - con prerregistro de China pendiente (va por Recepción China);
     - de origen nacional sin proveedor.

     Cada uno con su motivo y el botón «Registrar» a mano, que ya existe.
3. **Resumen antes de guardar:** paquetes y perfiles por referencia y color.
4. **Guardar:**
   - se registran todos los «listos» en el pasillo elegido;
   - lo que no se pudo guardar se muestra al final con su motivo.

## API

**Nueva ruta** `POST /inventory/bundles/serialized-batch` (ADMIN y
WAREHOUSE).

Recibe:
- `operationKey`;
- `inventoryLocationId`, `aisleId` y `rackId` (el burro);
- `registrationType`;
- `epcs[]`.

**El servidor vuelve a traducir cada chip.** No confía en lo que manda la
pantalla. Cada paquete sale del chip:

| Dato del paquete | Viene de |
| --- | --- |
| Referencia y color | Códigos de chip (con D→T y C→U) |
| Origen | Código de origen (B1 = China). Para China usa el proveedor chino configurado, como hoy |
| Perfiles | QTY del chip |
| Llegada | Precisión «mes», con el mes y el año del chip |
| Ubicación | El burro elegido del pasillo (sin burro, el burro 1) |
| Responsable | La sesión |

**Reglas que se conservan:**
- un chip ya registrado nunca vuelve a sumar;
- cada paquete deja su movimiento `INITIAL_STOCK` o `ENTRY`;
- se valida que el chip coincida con el material (`requireMatches`).

**Lote:**
- **Tamaño:** hasta 200 chips por guardado, en una transacción (todo o
  nada entre los listos). Hoy el lote de registro admite 50.
- **Tandas más grandes:** la pantalla las parte en bloques de 200, cada uno
  con su clave.
- **Reintento:** con la misma clave devuelve lo ya guardado. Así se cubre
  una señal que se cae en bodega.
- **Respuesta:** guardados y rechazados, cada uno con su motivo.

## Cambios

- **Lector** (`inventory/epc-serial.ts`): el campo de fecha se lee como
  `0` + mes + quincena + año. `printedOn` pasa a ser `arrival { month, half,
  year }`. Cambian las pruebas con lecturas reales.
- **Pantallas que muestran el chip:**
  - probador de Códigos de chip;
  - Lectura masiva;
  - Consultar chip;
  - Registrar paquete, que al leer un chip llena la llegada «mes y año».
- **Lectura masiva:** el panel «Registrar tanda en pasillo», con los tres
  grupos y el resumen.
- **API:** la ruta del lote serializado y sus pruebas e2e:
  - tanda mixta;
  - reintento;
  - chips ya registrados;
  - límite de 200.
- **Base de datos:** sin migración. No cambia el modelo, porque la quincena
  no se guarda.

## Por confirmar más adelante

- **Chips nacionales** (un código de origen que no sea B1): ¿se elige el
  proveedor una vez por tanda? Por ahora quedan en «con problema».
- **Quincena:** si más adelante se quiere guardar, se agrega la precisión
  «quincena» con una migración.

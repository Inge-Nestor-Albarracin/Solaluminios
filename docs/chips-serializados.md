# Chips serializados

Estado al **01/12/2026**: hecho en desarrollo, en la rama
`venta-sin-inventario`. Falta desplegar la migración
`20261201120000_epc_serial_codes`.

## Por qué

China no codifica los chips. Solualuminios los **remarca** con una impresora
RFID, siguiendo el packing list, para que el chip diga qué perfil es. El
software no escribe chips: los lee e interpreta.

## Formato (confirmado con las lecturas del 01/12/2026)

```
00E351 | C1    | B1     | 002 | 0 11 2 26                   | 00003
REF    | COLOR | ORIGEN | QTY | 0 + MES + QUINCENA + AÑO    | CONSECUTIVO
  6    |   2   |   2    |  3  |      6                      |      5        = 24 caracteres hexadecimales
```

Es un EPC estándar de 96 bits.

- **QTY:** perfiles por paquete, de la columna PAQ*UNID del packing list.
- **Fecha (corregido el 03/12/2026):** no es la fecha de impresión. Es la
  llegada del contenedor: `0` + mes + quincena (1 o 2) + año. `011226` es
  la 2.ª quincena de noviembre de 2026. Al registrar se guarda solo el mes y
  el año.
- **Consecutivo:** empieza en 1 por referencia y color de cada impresión.

Sigue igual en todas las páginas del packing list (dato del usuario).

### Cómo se escribe la referencia en el chip

Solo caben 0-9 y A-F, por eso hay dos casos:

| En el packing list | En el chip | ¿Necesita código propio? |
| --- | --- | --- |
| A009, A011, A015, A059, A061 | `00A009`… | No: se quitan los ceros a la izquierda |
| F06 | `000F06` | No |
| SLU1101, SLU1102… (son la 1101, 1102… del catálogo) | `001101`… | No |
| SLU82 (en el catálogo se llama SLU82, no 82) | `000082` | **Sí** (migración `20261204100000_epc_code_slu82`) |
| S351, S369, S391, S463 | `00E351`, `00E369`, `00E391`, `00E463` (la S pasa a E) | **Sí** |
| T094, T82, T101… (la T pasa a D) | `00D094`, `000D82`, `00D101` | No: el lector lee la D como T |
| U068, U074, U089… (la U pasa a C) | `00C068`, `00C074`, `00C089` | No: el lector lee la C como U |
| 3771 | `F03771` | **Sí** |

### Códigos de color y origen del packing list

| Chip | Packing list | Catálogo |
| --- | --- | --- |
| C1 | P.Black | NP Negro pintura |
| C2 | Silver | BM Blanco mate (decisión del usuario, 01/12/2026) |
| C3 | P.White | BP Blanco pintura |
| C4 | Crudo | CR Crudo |
| C5 | Champagne | CH Champaña |
| B1 | Origen | **China** (confirmado; lo carga la migración) |

## Cómo funciona

1. **Administración → Códigos de chip:**
   - **Probar chips:** se pegan las lecturas de una página nueva del packing
     list y muestra qué dice cada chip y qué códigos faltan.
   - **Colores:** el código de 2 caracteres de cada color
     (`finishes.epcCode`).
   - **Orígenes:** el código de 2 caracteres de cada origen
     (`epc_origin_codes`).
   - **Referencias con código propio:** solo las que no se leen quitando los
     ceros (`references.epcCode`).
2. **Registrar paquete:**
   - al leer el chip se llenan solos referencia (con su familia), color,
     origen y perfiles, y se muestra lo que dice el chip;
   - los perfiles se pueden cambiar, por ejemplo si el paquete viene
     abierto.
3. **El API exige que el registro coincida con el chip:** referencia, color y
   origen. Si el chip nombra su material completo, rechaza registrarlo como
   otro.
4. **Lectura masiva y Consultar chip:**
   - cada chip no registrado muestra lo que dice, por ejemplo «S351 · Negro
     pintura · China · 2 perfiles por paquete · impreso 01/12/2026 · n.º 3»;
   - «Registrar» abre el formulario ya lleno.
5. **Chips de fábrica y chips mal grabados** (largo distinto, letras donde van
   números o una fecha que no existe): no son serializados. Se registran a
   mano, como antes.
6. **Códigos que faltan en las tablas:** el chip se interpreta, se muestra
   qué falta y el paquete se registra a mano.

## API

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `GET /inventory/epc/:epc/serial` | Lectura | Lo que dice el chip (`decoded`, o `null` si no es serializado) |
| `POST /inventory/bundles/lookup` | Lectura | Ahora incluye `decoded` de los chips no registrados |
| `PATCH /catalog/finishes/:id` con `epcCode` | ADMIN | Código de chip del color |
| `PATCH /catalog/references/:id` con `epcCode` | ADMIN | Código propio de la referencia |
| `GET /catalog/epc-origin-codes` | Lectura | Códigos de origen |
| `PATCH /catalog/epc-origin-codes/:code` | ADMIN | Asignar un origen a un código |
| `POST /catalog/epc-origin-codes/:code/remove` | ADMIN | Quitar un código de origen |

El formato está en un solo archivo, `apps/api/src/modules/inventory/epc-serial.ts`,
con su prueba de las lecturas reales.

## Pendiente

- **Códigos cargados por migración** (`20261202140000_epc_codes_data`, solo
  datos):
  - colores: C1 = NP, C2 = BM, C3 = BP, C4 = CR y C5 = CH;
  - referencias: 3771 = `F03771`, S351 = `00E351`, S369 = `00E369`,
    S391 = `00E391` y S463 = `00E463`;
  - solo asigna un código si el color o la referencia existe, no tiene código
    y nadie más lo usa.
- **T y U (confirmado por el usuario, 02/12/2026):** el hexadecimal no
  llega a la T, así que el remarcado escribe la T como D y la U como C.
  - El lector lo aplica solo a cualquier referencia sin código propio:
    `00D094` es T094, salvo que exista una referencia D094 o que T094 tenga
    otro código.
  - La migración `20261202160000_epc_codes_t_u` carga además el código
    propio de las T y las U que ya existen. En desarrollo fueron 27.
- **Con cada página nueva:** probar sus chips y completar lo que falte.
- **Reimprimir** los chips mal grabados de la primera página:
  - `00E369C1B10020111D560006` y `001101C5B10080112260E5CA`: dañados;
  - `001102C20000401122600021`: origen `00` en vez de `B1`.
- **Verificar el chip justo después de imprimirlo:** en la primera lectura,
  alrededor del 4 % salió mal grabado.
- **Consecutivo:** si se imprime dos veces la misma referencia y color el
  mismo día, el consecutivo debe continuar y no volver a 1. Si no, los chips
  se repiten y el segundo no se puede registrar.

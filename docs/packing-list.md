# Packing list del contenedor (10/12/2026)

## Para qué

Pedido del usuario: subir el Excel del packing list cuando llega un
contenedor, leer los chips los días siguientes y comparar **lo que hay** con
**lo que debería haber**.

Subir el packing list **no suma inventario**. Es solo la lista de lo esperado.
El inventario sigue entrando por Lectura masiva o Registrar paquete.

## Cómo se usa

1. **Inventario → Packing list** (administrador y bodega).
2. **Elegir el Excel, el nombre y la llegada.**
   - La llegada es mes + quincena + año.
   - Debe ser la misma que se grabó en los chips: la pantalla muestra cómo se
     ve en el chip, por ejemplo `011226` = 2.ª quincena de noviembre de 2026.
3. **Leer los chips** con Lectura masiva, como siempre.
4. **Abrir el packing list y pulsar «Actualizar».** Se ve:
   - **Totales:** paquetes y perfiles esperados, registrados, que faltan y que
     sobran.
   - **Pestañas:** Faltan, Sobran, Completos y Todo.
   - **Por referencia y color:** lo del Excel (`16×6 + 1×5`), lo registrado, lo
     que falta y lo que sobra.
   - **N.º de chip que faltan:** si ya se leyó algo de esa referencia y color,
     dice qué consecutivos no han aparecido (`Chips n.º 21, 22, 23`).
   - **Filas que no se pueden comparar:** referencia o color que no está en el
     catálogo. Cuentan como faltantes.

## El Excel

Igual a `PACKING CONTENEDOR NOVIEMBRE 2.xlsx` (162 filas, 160 renglones):

| Columna | Qué es |
| --- | --- |
| REF | Referencia como la escribe China (SLU1101, S351, T094, 3771…) |
| DESCRIPCIÓN | Color (P.Black, Silver, P.White, Crudo, Champagne, P.Negra) |
| CANT TOTAL | Perfiles en total (solo para revisar) |
| PAQ*UNID (una o varias) | `paquetes*perfiles`: `16*6` = 16 paquetes de 6 perfiles |

- **Columnas:** se buscan por el título, no por la posición.
- **Filas que se saltan:** las vacías y la de «TOTAL».
- **Se rechaza el archivo**, con la fila y el motivo, si una celda PAQ*UNID no
  tiene la forma `n*m` o si falta la referencia o el color.
- **Aviso:** si CANT TOTAL no cuadra con los paquetes, se compara con los
  paquetes.

## Reglas de la comparación

- **Referencia:**
  - primero el código tal cual (S351, SLU82, 3771, T094);
  - si no existe, sin «SLU» (SLU1101 → 1101, SLU391 → 391 ENGANCHE 744).
- **Color:** P.Black/P.Negra/Negro = C1, Silver/Mate = C2, P.White/Blanco = C3, Crudo = C4,
  Champagne = C5. Se busca el color del catálogo con ese código de chip
  (`finishes.epcCode`). También se acepta el código o nombre del catálogo (NP,
  Negro pintura).
- **Se resuelve cada vez que se abre:** si se corrige el catálogo, no hay que
  volver a subir el Excel.
- **Qué cuenta como registrado:**
  - los paquetes cuyo chip serializado trae la quincena del packing list
    (caracteres 14 a 19 del chip);
  - **mientras está abierto**, también los de sus referencias y colores con
    cualquier otra quincena (ver «Quincenas mezcladas»);
  - se agrupan por la referencia y el color del paquete, y por los perfiles
    del chip (QTY).
  - Los chips de fábrica o mal grabados, registrados a mano, no dicen de qué
    contenedor son y **no aparecen**.
- **Tamaños:** `3×30 + 1×34` contra `3×30 + 1×33` falta 1×34 y sobra 1×33
  («Otros tamaños»).
- **Un packing list abierto por quincena.**
  - Subir otro para la misma quincena, con uno abierto, pregunta si se
    reemplaza.
  - Para otro contenedor de la misma quincena, primero se **cierra** el
    anterior.
- **Quitar:** solo el administrador. Borra la lista esperada; los paquetes no
  cambian. Si estaba cerrado, sus paquetes vuelven al abierto de la quincena.

## Quincenas mezcladas (12/12/2026)

Pedido del usuario: si un contenedor se remarcó con quincenas distintas (por
ejemplo, 3 paquetes de 177 negra, cada uno con otra quincena), cuentan igual
mientras su packing list esté abierto.

- **Un packing list abierto cuenta:**
  - todos los chips de su quincena, como antes;
  - los chips de **sus referencias y colores** con cualquier otra quincena.
  Siempre que ningún packing list cerrado se haya quedado con ellos.
- **De quién es un chip de otra quincena:**
  - si su quincena tiene su propio packing list abierto, es de ese;
  - si no, del packing list abierto más antiguo que tenga esa referencia y
    color.
  Así un chip nunca cuenta en dos packing lists abiertos.
- **Pantalla:** el detalle avisa «Incluye N paquetes con chip de otra
  quincena: …», con la quincena y los paquetes de cada una.
- **Al cerrar,** se queda también con esos paquetes.
- **Cuidado:** también cuentan chips serializados de esas referencias y
  colores registrados antes (inventario viejo), si ningún packing list
  cerrado los tiene. Revisa el aviso de otras quincenas antes de cerrar.
- API: el detalle trae `otherFortnights` (`chipDate`, `label`, `bundles`).
  Sin migración.

## Cerrar un packing list (10/12/2026)

Pedido del usuario: los chips ya impresos no dicen de qué contenedor son, así
que dos contenedores de la misma quincena se distinguen **cerrando** el
primero.

- **Cerrar** (administrador y bodega, botón «Cerrar packing list»):
  - el packing list se queda con los paquetes de su quincena registrados hasta
    ese momento (tabla `packing_list_bundles`);
  - desde entonces su comparación queda fija con esos paquetes;
  - pide confirmación y avisa cuántos paquetes faltan.
- **El siguiente contenedor de la quincena:** se sube otro packing list
  abierto. Cuenta solo los chips de la quincena que no son de un packing list
  cerrado, o sea, los registrados después del cierre.
- **Cierra cuando el contenedor esté terminado.** Un chip del primer
  contenedor registrado después del cierre cuenta para el segundo (en la
  prueba, los 1101 n.º 21 a 23 aparecieron en el contenedor 2).
- **Reabrir** (solo administrador): suelta sus paquetes y vuelve a contar por
  quincena. Solo si no hay otro abierto de la misma quincena.
- **Chips repetidos:** si el segundo contenedor trae la misma referencia,
  color, perfiles y llegada, su consecutivo debe seguir donde quedó el
  primero. Un EPC ya registrado no se puede registrar otra vez.

## API

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `GET /packing-lists` | ADMIN, WAREHOUSE | Lista con paquetes esperados y registrados |
| `POST /packing-lists` | ADMIN, WAREHOUSE | Multipart: `file` (.xlsx, máx. 5 MB), `arrivalYear`, `arrivalMonth`, `arrivalHalf`, `name` opcional, `replace=true` para reemplazar. 409 si la quincena ya tiene uno abierto |
| `GET /packing-lists/:id` | ADMIN, WAREHOUSE | Comparación: `totals`, `groups`, `unresolved` |
| `POST /packing-lists/:id/close` | ADMIN, WAREHOUSE | Cierra: se queda con los paquetes registrados (`{ closed, bundles }`) |
| `POST /packing-lists/:id/reopen` | ADMIN | Reabre (409 si hay otro abierto de la quincena) |
| `POST /packing-lists/:id/remove` | ADMIN | Quita el packing list |

## Datos

- **Migración `20261210100000_packing_lists`**, aditiva:
  - tablas `packing_lists` (única por año, mes y quincena) y
    `packing_list_lines` (texto de cada fila y `packs` en JSON);
  - CHECK de mes, quincena y año, y de que `packs` sea un arreglo.
- **Migración `20261210120000_packing_list_close`**, aditiva:
  - `closedAt` y `closedById` en `packing_lists`;
  - la llegada deja de ser única: índice único parcial
    `packing_lists_one_open_per_arrival` (uno abierto por quincena);
  - tabla `packing_list_bundles` (un paquete pertenece a lo sumo a un
    packing list cerrado).
- **Código:**
  - `apps/api/src/modules/packing-lists/` (lector del Excel, comparación,
    servicio y controlador);
  - `apps/web/src/views/PackingListView.tsx`.

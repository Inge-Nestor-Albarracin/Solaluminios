# Venta sin inventario

Estado al **27/11/2026**: hecho en desarrollo, en la rama
`venta-sin-inventario`. Falta desplegar la migración
`20261128120000_untracked_sales`.

## Por qué

El cliente quiere empezar a usar el sistema con un **piloto**: solo
inventariará unas pocas referencias (por ahora 177, 1101 y 391). Aun así,
quiere vender **todo** en el software, sin llevar una venta manual aparte.

Decisiones del usuario (27/11/2026):
- **Inventario por defecto:** todo se vende sin inventario. Solo las
  referencias marcadas «Se inventaría» siguen con reserva y despacho con
  chip.
- **Precio:** una lista de precios del administrador. Si un perfil no está en
  la lista, el vendedor usa precio manual con autorización.
- **Entrega:** un usuario de bodega, por turnos, recibe la tarea y la marca
  como entregada.

## Cómo funciona

1. **Catálogo (Administración → Referencias):**
   - la columna «Inventario» muestra «Se inventaría» o «Sin inventario»;
   - el administrador cambia la marca con «Inventariar» o «Vender sin
     inventario» (`references.stockTracked`);
   - la migración marca solas las referencias que ya tienen paquetes, para
     que lo que hoy funciona con chip siga igual.
2. **Lista de precios (Administración → Lista de precios (sin
   inventario)):**
   - un precio sin IVA por referencia, color y origen, sin compra detrás
     (tabla `list_prices`);
   - se cambia el precio o se desactiva;
   - cada cambio queda en la auditoría (`LIST_PRICE_CREATED` y
     `LIST_PRICE_UPDATED`);
   - la cotización copia el precio, así que cambiarlo después no altera
     cotizaciones guardadas.
3. **Cotización:**
   - un perfil sin inventario muestra «Precio de lista sin IVA» y la etiqueta
     «Sin inventario», en vez de la disponibilidad;
   - el renglón se guarda con el método `PRICE_LIST`;
   - sin precio de lista, solo se puede usar precio manual con autorización;
   - las reglas de descuento son las mismas: hasta 3 % solo, más con
     autorización.
4. **Conversión:** cada renglón de la orden guarda si se vendió con o sin
   inventario (`sales_order_lines.stockTracked`), según la marca de la
   referencia en ese momento.
5. **Confirmar y reservar:**
   - solo se reservan los renglones con inventario;
   - a un usuario de bodega de la ubicación elegida, **por turnos**, le llega
     la tarea «Entregar venta sin inventario» (`UNTRACKED_DELIVERY`), con un
     aviso;
   - la tarea lista los renglones. Si no hay bodega en esa ubicación, la
     recibe otro usuario de bodega y, si no hay ninguno, un administrador.
6. **Entrega:**
   - el usuario asignado (o un administrador) pulsa «Marcar entregado» en la
     tarea;
   - los renglones quedan entregados, con quién y cuándo
     (`deliveredAt`, `deliveredById`), y el vendedor recibe un aviso;
   - no se mueve inventario: ese material nunca estuvo en él.
7. **La orden queda «Entregada»** cuando lo que tiene chip se despachó y lo
   que no tiene inventario se marcó como entregado. El cierre está en un solo
   lugar: `sales/order-completion.ts`.
8. **Devoluciones:**
   - un renglón sin inventario ya entregado se puede devolver;
   - el valor vuelve como siempre (saldo a favor, reintegro o nota crédito);
   - lo recibido no entra a ningún paquete;
   - la devolución se recibe en la ubicación de la orden.
9. **Cancelar la orden** retira la tarea de entrega abierta.

## Protecciones

- **Nunca hay reserva ni despacho con chip** de un renglón vendido sin
  inventario: la API lo rechaza y la base de datos tiene disparadores en
  `stock_reservations` y `dispatch_lines`.
- **Renglones de la cotización (CHECK):** un renglón `PRICE_LIST` lleva su
  precio de lista y no tiene costo; el precio de lista solo puede estar en
  esos renglones.
- **Entrega (CHECK):** quién y cuándo van juntos, y nunca en un renglón con
  inventario.
- **Tarea de entrega (CHECK):** la tarea va ligada a la orden, y hay una sola
  por orden.
- **Solo el asignado o un administrador** marca la entrega. A cualquier otra
  persona el API le responde como si la orden no existiera.
- **Las tareas no se completan a mano:** solo con «Marcar entregado».
- **Marcar dos veces** no cambia nada.
- **Precios de lista:** solo el administrador los crea y cambia; ventas los
  recibe por `GET /sales/price`, sin ver la lista.

## API

| Ruta | Rol | Qué hace |
| --- | --- | --- |
| `PATCH /catalog/references/:id` con `stockTracked` | ADMIN | Marca si se inventaría |
| `GET /list-prices?search=` | ADMIN | Lista de precios |
| `POST /list-prices` | ADMIN | Nuevo precio (referencia, color, origen, precio) |
| `PATCH /list-prices/:id` | ADMIN | Cambiar precio o activar/desactivar |
| `GET /sales/price` | ADMIN, SALES | Ahora indica `stockTracked` y, sin inventario, da el precio de lista |
| `POST /sales-orders/:id/untracked-delivery` | ADMIN, WAREHOUSE | Marcar entregado |

## Pendiente

- Desplegar la migración. Antes, revisar en producción qué referencias
  quedan marcadas «Se inventaría»: las que tienen paquetes.
- Cargar la lista de precios: a mano o con una importación desde Excel, si
  el cliente la tiene.
- Cambiar el origen o el proveedor de una orden en borrador no cambia la
  marca de inventario del renglón.
- Exportación de ventas: todavía no separa lo vendido con y sin inventario.

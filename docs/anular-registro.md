# Anular registro

Pedido del usuario (14/12/2026): un miembro del equipo tenía chips en el
bolsillo y la pistola los leyó y registró como paquetes que no existen. Hay
que quitarlos del inventario.

## Qué hace

- **Solo el administrador** (`ADMIN`, con o sin acceso a costos), como los
  ajustes.
- **Borra el paquete y su movimiento de registro**, como si nunca se hubiera
  registrado. El chip queda **libre** para registrarlo bien después.
- **Todos o ninguno:** si un paquete de la lista no se puede anular, no se
  anula ninguno, y la respuesta dice cuál y por qué.
- **Motivo obligatorio.**
- **Deja constancia en la auditoría** (`audit_events`, entidad `Bundle`,
  acción `BUNDLE_REGISTRATION_ANNULLED`) con:
  - quién anuló y el motivo;
  - qué era: chip, cantidad, referencia, color, bodega, pasillo y burro,
    llegada y notas;
  - quién lo registró, cuándo, y su clave de operación.
- **Repetir la misma anulación** no hace nada: responde que ya estaba
  anulada.

## Cuándo no deja anular

Solo se anula un paquete al que no le ha pasado nada más desde su registro.
Se rechaza si:

- tiene otro movimiento: salida, traslado, ajuste, apertura o devolución.
  Lo único permitido es la apertura automática de un registro en un
  almacén. Esos se corrigen con un traslado o un ajuste;
- tiene reservas, está en un despacho o en una solicitud a bodega;
- lo guardó un **packing list cerrado**: hay que reabrirlo primero;
- llegó por la recepción de un preregistro;
- es una canasta de accesorios.

## Dónde está

- **Detalle del paquete**, pestaña **«Anular registro»**.
- **Lectura masiva:** con los paquetes leídos, el panel **«Anular registro de
  los paquetes leídos»**. Los paquetes anulados salen de la lista. Si leíste
  uno que sí está bien registrado, quítalo con «Quitar» antes de anular.

**API:** `POST /inventory/bundles/annul` con `{ bundleIds, reason }`, hasta
200 paquetes. Responde `{ annulled, alreadyAnnulled, bundles }`. Si alguno no
se puede anular responde 409 con `problems: [{ bundleId, epc, message }]`.

## Qué no hace

- **No deshace operaciones:** solo borra registros a los que no les pasó
  nada más.
- **No borra el lote** (`stock_lots`) que se creó con el registro, si lo
  hubo: puede ser compartido y sin paquetes no estorba.
- **No hay pantalla para ver las anulaciones:** se consultan en
  `audit_events`.
- **No se puede deshacer:** para volver a tener el paquete hay que
  registrarlo de nuevo.

## Pruebas

**`test/bundle-annul.e2e-spec.ts`:**
- anula dos paquetes, sin dejar paquete ni movimientos;
- la auditoría guarda lo que eran;
- repetir responde «ya anulado»;
- el chip se vuelve a registrar;
- un paquete trasladado se rechaza y no se anula ninguno;
- bodega recibe 403, sin motivo es 400 y un paquete inexistente es 404.

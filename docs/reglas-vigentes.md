# Reglas vigentes

**Al 22/12/2026.** Lee este archivo primero. Si otro documento dice algo
distinto, manda este; si el código dice algo distinto, manda el código y hay
que corregir este archivo.

**Cómo se mantiene:** cuando una regla cambia, se **reemplaza** aquí la línea,
en el mismo commit. No se agregan notas de «antes era así»: eso queda en la
bitácora. Si pasa de unas 150 líneas, hay que resumirlo.

## Paquetes y chips
- Un paquete tiene un chip (EPC), una referencia y un color. El EPC es único,
  se guarda como texto y no se recodifica.
- Se cuenta en **perfiles enteros** de 6 m.
- Un paquete **se abre una sola vez**. Lo que queda son perfiles sueltos.
- Leer un chip ya registrado no suma inventario.
- Todo cambio de cantidad o lugar deja movimiento, con el responsable de la
  sesión.

## Lugares
- Sucursal → bodega (pasillo y burro), almacén o bodega de accesorios (sin
  pasillos).
- **El almacén guarda paquetes cerrados** y también sueltos. Llegar al almacén
  **no** abre el paquete.
- El pasillo 0 de cada bodega se muestra como **«Almacén»** (antes «Por
  ubicar»); es para lo que no tiene lugar definido.
- Un paquete abierto se traslada desde su detalle; en la lectura masiva es
  solo de consulta. Lo reservado no se traslada.

## Ventas
- **Cotizar no reserva.** Confirmar la orden reserva todo en **una sucursal**,
  o nada.
- El vendedor escoge referencia y color, no el origen. Se vende al precio
  habilitado más caro entre China y Nacional.
- El precio más caro queda habilitado; no baja solo.
- Descuento por renglón: hasta 3 % sin permiso. Más, precio manual o descuento
  global mayor: autoriza un administrador.
- IVA de venta: 19 %.
- **Por medida:** mínimo 3 m en Detal y 1 m en Ventanería, precio
  proporcional. S369 y S351 solo enteros. La pieza «de tira» descuenta el
  perfil completo.
- **Retal** no reserva ni descuenta inventario.
- Los costos solo los ve el administrador con acceso a costos.

## Orden en que se toma el material
1. Sueltos con chip. 2. Paquetes cerrados. 3. Inventario sin chip.
- Dentro de cada grupo, un solo paquete si alcanza; si no, los más grandes de
  un mismo lugar.

## Despachos
- Uno por sucursal; lo prepara cualquier bodeguero de ella.
- Se puede leer otro paquete que corresponda al material: la reserva se
  reacomoda.
- Con almacén en la sucursal, primero se responde cuántos **sueltos sin
  inventariar** se tomaron (puede ser 0). No suman ni descuentan nunca.
- El inventario baja al **confirmar la salida física**.
- El sobrante de un paquete de bodega que se abre al despachar **pasa al
  almacén** de la sucursal, si tiene exactamente uno.

## Solicitudes a bodega
- Al crearla se asignan y **reservan paquetes cerrados completos**. Sin
  suficientes, no se crea.
- Solo se leen los paquetes asignados. Otro chip solo da alerta.
- La salida exige leerlos todos. Llegan como estaban.
- Un renglón se quita solo si no hay paquetes cerrados de ese material; avisa
  al revisor. Sin renglones, la solicitud se cancela.
- «Paquete incompleto» existe en el API y no se ofrece en pantalla.

## Accesorios
- Bodega aparte, por unidades, con canastas con chip. No tienen medida.
- «Accesorios sin chip» e «Inventario sin chip» son **temporales**: se retiran
  cuando todo tenga chip o canasta.

## Compras y precios
- Un costo de 0, o una ganancia mayor que 99.999 %, se rechaza con un mensaje.
- Una compra de contenedor va ligada a su packing list y asigna el costo sola.

## Tareas
- Solo las tareas generales vencen. Las que vienen de un proceso siguen
  pendientes hasta terminarlo.

## Oculto o apagado
- Recepción China (`CHINA_RECEPTION = false`) no se usa ni se documenta en los
  manuales.
- La venta sin inventario se retiró el 16/12/2026.

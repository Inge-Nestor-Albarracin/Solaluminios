# Solicitudes a bodega con paquetes asignados

Pedido del usuario (18/12/2026): «Preparar» de una solicitud a bodega debe
funcionar igual que el despacho, tanto en la pantalla como en la lógica. Una
solicitud traslada **paquetes completos**, como vienen en el packing list.

## Reglas

1. **Al crear la solicitud** el sistema asigna y **reserva** paquetes cerrados
   completos de la bodega que abastece a cada renglón:
   - solo entran paquetes **cerrados, con chip y sin ninguna reserva**, de la
     misma referencia, color, origen y proveedor (si el renglón lo pide);
   - si un solo paquete alcanza, usa el **más pequeño** que alcance;
   - si no alcanza uno, toma los **más grandes primero**, burro por burro
     (`chooseBundles`, con el burro como lugar);
   - lo asignado puede pasar de lo pedido, porque viajan paquetes completos.
2. **Sin suficientes paquetes cerrados no se crea.** El mensaje dice cuántos
   perfiles hay en paquetes cerrados: «solo hay N perfiles en paquetes
   cerrados disponibles; pide como máximo N». El formulario lo muestra antes
   de enviar (`GET /material-requests/closed-stock`).
3. **Los sueltos de un paquete abierto nunca viajan.** Se quitó «Tomar
   sueltos» y la lista de sugerencias.
4. **Preparar:** una tarjeta por renglón, como en el despacho:
   - muestra la referencia y el color, cuántas tiras se pidieron, cuántos
     paquetes se han leído y una barra de avance;
   - cada paquete asignado aparece como «Referencia · Color · Pasillo ·
     Burro», con su chip y su cantidad (en el pasillo 0 se ve «Almacén», sin
     burro);
   - cada tarjeta tiene su propio campo «Leer chip», para la pistola en modo
     teclado o para escribir el código y pulsar Enter.
5. **Leer un chip** (`POST /material-requests/:id/picks` con `epc` y `lineId`):
   - si es uno de los paquetes asignados a esa tarjeta, queda leído;
   - si no, **solo sale la alerta** y no cambia nada: «no coincide con los
     paquetes de la lista», o «es del renglón N» si es de otro renglón;
   - «Quitar lectura» deshace la lectura, pero el paquete sigue asignado.
6. **Si un paquete asignado no aparece:** solo sale la alerta. La pantalla no
   permite cambiar de paquete; la solicitud se cancela y se crea otra (decisión
   del usuario).
7. **Salida:** se confirma solo cuando están leídos **todos** los paquetes
   asignados. Se trasladan al almacén destino como estaban: los cerrados siguen
   cerrados.
8. **Solicitudes de antes del 18/12/2026:** no tenían paquetes asignados.
   Cuando el bodeguero (o un administrador) abre una que esté abierta, la
   pantalla pide la asignación (`POST /material-requests/:id/assign`) con las
   mismas reglas. Si no hay paquetes cerrados suficientes, la tarjeta avisa
   cuántas tiras quedaron sin paquete.

## Despacho: el sobrante de un paquete abierto pasa al almacén

Caso de la OV-000017: al despachar parte de un paquete cerrado de la bodega,
lo que sobraba quedaba en la bodega. La decisión del usuario fue «Pasar solos
al Almacén».

- **Al confirmar el despacho**, si un paquete cerrado de una **bodega** se abre
  porque sale solo una parte, el resto se traslada al **almacén de esa
  sucursal**, en la misma operación.
- Queda un movimiento `TRANSFER` con el motivo «Sobrante del paquete abierto
  en el despacho DES-…».
- Solo pasa si la sucursal tiene **exactamente un** almacén activo y el paquete
  no tiene reservas de una solicitud a bodega. Si no se cumple, se queda donde
  estaba, como antes.
- **No es retroactivo.** Los sobrantes que ya estaban en la bodega se
  trasladan a mano desde el detalle del chip: Operaciones → Traslado.

## Archivos

- **API**
  - `material-requests.service.ts`:
    - `closedBundles`, `assignLine`, `closedStock` y `assign`;
    - `pick` lee de forma estricta;
    - `unpick` mantiene la reserva;
    - `ship` exige que todos los paquetes estén leídos.
  - `material-requests.controller.ts`: rutas `closed-stock` y `:id/assign`.
  - `dto/material-request.dto.ts`: `ClosedStockQueryDto`; `PickDto` con `epc`
    y `lineId`, sin `bundleId`.
  - `dispatch/dispatch.service.ts`: `remainderToStore` dentro de `confirm`.
- **Web**
  - `components/RequestLineCard.tsx`: la tarjeta nueva.
  - `views/MaterialRequestView.tsx`: Preparar con tarjetas, asignación de las
    solicitudes viejas, salida y aviso de paquetes cerrados al crear.
  - `lib/materialRequests.ts`.
  - `App.css`.
- **Pruebas**
  - `test/material-requests.e2e-spec.ts`: reescrita, 8 casos.
  - `test/dispatch-remainder-store.e2e-spec.ts`: nueva, 2 casos.

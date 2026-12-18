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

> **Cambio del mismo día:** el usuario pidió quitar el botón «Paquete incompleto»
> de la tarjeta, para que no aparezca sobre los paquetes sugeridos. La
> pantalla ya no lo ofrece. El API (`POST …/bundles/:bundleId/incomplete`), la
> tabla y el bloqueo hasta revisar siguen, pero nadie los usa desde la
> aplicación. La única forma de sacar material de una solicitud es «Quitar
> renglón», cuando no hay paquetes cerrados.

## Paquete incompleto (18/12/2026)

Algunos paquetes asignados pueden estar incompletos, porque se vendió una
parte antes del sistema. Decisiones del usuario:
- destinatario: un ajuste en Administración;
- datos: cuántos tiene, más una nota;
- el renglón queda corto;
- el paquete se bloquea hasta que lo revisen.

Funcionamiento:
- **En la tarjeta,** el bodeguero de la solicitud o un administrador pulsa
  **«Paquete incompleto»** en un paquete asignado, esté leído o no:
  - escribe **cuántos perfiles tiene realmente**, que debe ser menos de lo que
    dice el sistema, y una nota opcional de hasta 300 caracteres;
  - pulsa «Quitar de la solicitud y avisar».
- **Qué pasa** (`POST /material-requests/:id/bundles/:bundleId/incomplete`):
  - se deshace la lectura, si la había, y se libera la reserva;
  - el renglón queda corto y no se le asigna otro paquete;
  - la tarjeta muestra «Quitado por incompleto: chip · el sistema tenía N,
    bodega contó C · nota · pendiente de revisión / revisado»;
  - queda registro en `incomplete_bundle_reports` y en la auditoría
    (`BUNDLE_INCOMPLETE`).
- **La tarea:** quien esté en **Administración → Proveedores → «Revisa paquetes
  incompletos»** recibe una tarea `INCOMPLETE_BUNDLE` y un aviso. La tarea
  dice el chip, la solicitud, el material, la ubicación, cuánto dice el
  sistema, cuánto contó bodega y la nota.
  - Si ese ajuste está vacío, la recibe quien creó la solicitud.
  - Puede ser un usuario de administración, bodega o ventas.
- **Solo informativo:** la solicitud no ajusta el inventario. Quien revisa lo
  ajusta a mano por su cuenta y después pulsa **«Marcar como revisado»** en
  Tareas.
- **Bloqueo:** mientras no esté revisado, el paquete **no se asigna a otras
  solicitudes**, aunque se sigue pudiendo vender y despachar. Al marcarlo
  revisado vuelve a poder asignarse.
- **Migración** `20261218190000_incomplete_bundle_reports`:
  - agrega el valor `INCOMPLETE_BUNDLE` a `TaskKind`;
  - crea la tabla `incomplete_bundle_reports`, con la regla de que lo contado
    sea al menos 0 y menos de lo que dice el sistema.

## Quitar un renglón sin paquetes (18/12/2026)

> **Ajuste del mismo día:**
> - el botón solo aparece cuando la tarjeta dice «No hay paquetes cerrados en
>   la bodega…» y el renglón no tiene ningún paquete;
> - el API también rechaza quitarlo si ya hay paquetes cerrados de ese
>   material: «vuelve a abrir la solicitud para que se asignen»;
> - la tarea dice «Renglón quitado en SM-…: paquetes sin chip» y que el
>   material está en paquetes sin chip; el aviso dice lo mismo.

Pasa en un renglón sin paquetes asignados: una solicitud vieja sin paquetes
cerrados, o un renglón al que se le quitaron todos sus paquetes por
incompletos. Decisiones del usuario: «Quitar el renglón y avisar» y «Se cancela
sola».

- **En la tarjeta** aparece el botón **«Quitar renglón»**, con una nota
  opcional, para quien prepara o un administrador
  (`POST /material-requests/:id/lines/:lineId/remove`).
  - Solo funciona si el renglón no tiene paquetes asignados ni leídos.
  - Si tiene paquetes, el sistema responde que se quiten los incompletos con
    «Paquete incompleto».
- **El renglón queda marcado como quitado** (`removedAt`, `removedById`,
  `removedNote`), con la tarjeta «QUITADO»:
  - no se vuelve a asignar;
  - no impide confirmar la salida del resto.
- **Quien revisa paquetes incompletos** recibe una tarea «Renglón quitado en
  SM-…», del mismo tipo `INCOMPLETE_BUNDLE`, que se marca como revisada.
  También recibe el aviso `material-request-line-removed`.
- **Si se quitan todos los renglones,** la solicitud se **cancela sola**:
  - motivo «Sin paquetes cerrados para ningún renglón»;
  - se liberan las reservas que quedaran y se cancelan sus tareas;
  - se avisa a quien la creó.
- **Migración** `20261218200000_material_request_line_removed`: tres columnas
  opcionales y la regla de que quién y cuándo van juntos.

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

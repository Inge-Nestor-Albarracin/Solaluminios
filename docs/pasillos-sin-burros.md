# Sucursales nuevas y pasillos sin burros

Estado al **02/12/2026**: hecho en desarrollo, en la rama
`accesorios-venta-y-roles`. Falta desplegar la migración
`20261202130000_main_branch_and_aisles`.

## Pedido y decisiones del usuario (02/12/2026)

- **Sucursal principal «Solualuminios»:** es la misma «Sede 139», donde está
  la bodega de accesorios. Cambia de nombre y se le agregan una bodega y un
  almacén.
- **Pasillos 1 a 12:** en la bodega de la sucursal principal.
- **Sucursal «Siberia»:** solo bodega.
- **Persistencia:** los datos deben quedar en el servidor de Dongee al
  desplegar.
- **Burros:** se quitan. Desde ahora se registra solo el pasillo. Opción
  elegida: **«solo pasillo en pantalla»**.

## Migración de datos `20261202130000_main_branch_and_aisles`

Solo carga datos. No cambia tablas ni borra nada. Se aplica en el servidor
con `prisma migrate deploy`, como las demás, y no duplica nada si algo ya
existe.

1. **Sucursal principal.** La busca en este orden:
   1. el código `SOLUALUMINIOS`;
   2. el código `139`;
   3. el código `116` (así pudo quedar creada en producción);
   4. la única sucursal con bodega de accesorios;
   5. si no encuentra ninguna, la crea.

   Le pone el nombre **Solualuminios** y conserva su código.
2. **Bodega y almacén de la principal:**
   - **Bodega Solualuminios** (`BODEGA-SOLU`);
   - **Almacén Solualuminios** (`ALMACEN-SOLU`).
3. **Pasillos 1 a 12** en Bodega Solualuminios, cada uno con su burro oculto
   número 1.
4. **Siberia:** la sucursal **Siberia** (`SIBERIA`) con **Bodega Siberia**
   (`BODEGA-SIBERIA`). No lleva pasillos. Se agregan en Administración (por
   el API, `POST /locations/aisles`) cuando se definan.

## Bodega de accesorios en la principal (`20261202150000_principal_accessory_warehouse`)

La bodega de accesorios queda en la sucursal Solualuminios (pedido del
usuario, 02/12/2026). La migración solo carga datos:
- si la principal ya tiene una bodega de accesorios, no cambia nada;
- si en la base hay exactamente una bodega de accesorios en otra sucursal,
  la pasa a Solualuminios; sus canastas, comprobantes y ventas siguen
  apuntando a ella;
- si no hay ninguna, crea «Bodega de accesorios» (`BODEGA-ACCESORIOS`).

Se probó el caso de mover una bodega de otra sucursal en una transacción
que se revirtió.

## 12 burros por pasillo (11/12/2026)

El registro masivo de chips serializados vuelve a elegir el burro
(`docs/registro-masivo-serializado.md`). La migración
`20261211100000_twelve_racks_per_aisle` deja los burros 1 a 12 en cada
pasillo, y un pasillo nuevo nace con sus 12 burros. Las demás pantallas
siguen eligiendo solo el pasillo y usan el burro 1.

## Traslados con burro (14/12/2026)

Pedido del usuario: los traslados también llevan burro, porque se está
haciendo inventario y un burro equivocado es un problema. Además el traslado
no dejaba mover un paquete a otro burro del mismo pasillo.

- **Causa del bloqueo:** la pantalla daba por «ya está en el destino» todo
  paquete que estuviera en el pasillo destino, sin mirar el burro. Lo sacaba
  de la lista y el botón quedaba bloqueado. Además solo enviaba el pasillo,
  así que el paquete habría ido al burro 1.
- **Pantalla** (Traslado de un paquete y «Trasladar los paquetes leídos» de
  Lectura masiva):
  - a una bodega se elige pasillo **y burro destino**, ambos obligatorios;
  - a un almacén se sigue eligiendo solo el almacén;
  - «ya está en el destino» compara el burro.
- **API** (`POST /inventory/bundles/:id/transfer` y
  `/inventory/bundles/transfer`):
  - el pasillo sin burro se rechaza con «Elige el burro del pasillo
    destino», en vez de ir al burro 1 en silencio (por ejemplo, desde una
    pantalla vieja guardada en el celular);
  - con pasillo y burro, el burro debe ser de ese pasillo: «El burro no es de
    ese pasillo»;
  - solo `rackId`, sin pasillo, se sigue aceptando (scripts);
  - el paquete que ya está en ese burro: «El paquete ya está en ese pasillo y
    burro de esa ubicación».
- **Registro y recepción:** siguen eligiendo solo el pasillo (burro 1). Si
  envían pasillo y burro, ahora también se revisa que el burro sea de ese
  pasillo.
- El movimiento TRANSFER guarda el burro de origen y de destino, como antes.

## Pasillos sin burros

En la base cada paquete sigue guardado en un burro. Así el historial, los
despachos y los paquetes que ya existen no cambian. Ahora:

- **Pantallas:** se elige y se muestra solo el **pasillo**:
  - registro de paquetes;
  - traslados;
  - recepción de China;
  - consulta de paquetes;
  - resumen;
  - despachos;
  - solicitudes a bodega.
- **API:** el registro, el registro por lote, los traslados y la recepción
  aceptan `aisleId`. El paquete va al burro oculto del pasillo: su primer
  burro activo, o el burro 1 si no tiene ninguno, que se crea en ese
  momento (`locations/aisle-rack.ts`). Lo que se envíe con `rackId` se
  respeta igual.
- **Pasillos nuevos:** un pasillo creado por el API ya trae su burro 1.
- **Mensajes:** hablan del pasillo, por ejemplo «Elige el pasillo de la
  bodega …».
- **Datos viejos:** los burros que ya existían se conservan en los datos. Si
  un pasillo tenía varios, sus paquetes siguen en el burro que tenían, pero
  en pantalla solo se ve el pasillo.

## Pruebas

- **`test/aisles-without-racks.e2e-spec.ts`:**
  - un pasillo nuevo trae su burro 1;
  - registrar por pasillo funciona, y sin pasillo se rechaza;
  - un registro en un pasillo sin burros le crea el burro 1;
  - un traslado a bodega necesita el burro del pasillo destino, y se puede
    trasladar a otro burro del mismo pasillo (14/12/2026);
  - la migración deja Solualuminios con bodega, pasillos 1 a 12 y almacén, y
    Siberia con su bodega.
- **Navegador:** en el registro de paquetes, la ubicación pide solo sucursal,
  bodega y pasillo. Bodega Solualuminios muestra los pasillos 1 a 12 y
  aparece Siberia.

## Después de desplegar

- **Revisar en Administración:**
  - que la sucursal principal se llame Solualuminios y tenga Bodega
    Solualuminios con sus 12 pasillos;
  - que exista Siberia con su bodega.
- **Asignar ubicaciones:** asignar a los usuarios de bodega su nueva
  ubicación (Administración → Usuarios).

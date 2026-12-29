# Bitácora de Solualuminios

**Al 22/12/2026.** Único documento del proyecto dentro de `docs/`: reglas,
estado, funcionamiento, servidor e historia.

**Cómo se usa**

- Si algo aquí contradice al código, manda el código y se corrige este archivo.
- Una regla que cambia se **reemplaza** en su sitio, en el mismo commit. No se
  escribe «antes era así»: eso va en la [cronología](#cronologia).
- Al terminar una tarea se agrega a la cronología una entrada de pocas líneas:
  pedido, cambio, pruebas y pendiente. El detalle técnico va en el commit.
- No se crean otros `.md` en `docs/`.

**Contenido:** [Reglas](#reglas-vigentes) · [Estado y pendientes](#estado-y-pendientes) ·
[Qué es](#que-es) · [Roles](#roles) · [Cómo funciona cada área](#como-funciona-cada-area) ·
[Arquitectura](#arquitectura) · [Entornos y comandos](#entornos-y-comandos) ·
[Servidor](#servidor) · [Detalles que muerden](#detalles-que-muerden) ·
[Seguridad y concurrencia](#seguridad-y-concurrencia) · [Línea gráfica](#linea-grafica) ·
[Manuales](#manuales) · [Forma de trabajar](#forma-de-trabajar) ·
[Cronología](#cronologia) · [Documentos anteriores](#documentos-anteriores)

---

## Reglas vigentes

### Paquetes y chips

- Un paquete tiene un chip (EPC), una referencia y un color. El EPC es único y
  se guarda como texto, con sus ceros iniciales. El software no graba chips.
- Se cuenta en **perfiles enteros** de 6 m.
- Un paquete **se abre una sola vez**. Lo que queda son perfiles sueltos.
- Leer un chip ya registrado no suma inventario.
- Inventario existente y entrada nueva son operaciones distintas. Del inventario
  viejo se carga lo que hay hoy, sin inventar salidas.
- La fecha de llegada (exacta, mes y año, o desconocida) y la de registro son
  distintas. Nunca se inventa un día.
- Todo cambio de cantidad o lugar deja movimiento, con el responsable de la
  sesión.

### Lugares

- Sucursal → bodega (pasillo y burro), almacén (sin pasillos) o bodega de
  accesorios (sin pasillos).
- **El almacén guarda paquetes cerrados** y también sueltos. Llegar al almacén
  **no** abre el paquete.
- El pasillo 0 de cada bodega se muestra como **«Almacén»**: es para lo que no
  tiene lugar definido. No es la ubicación de tipo almacén.
- Un paquete abierto se traslada desde su detalle; en la lectura masiva es solo
  de consulta. Lo reservado no se traslada.

### Ventas

- **Cotizar no reserva.** Confirmar la orden reserva todo en **una sucursal**, o
  nada: si falta algo queda «Pendiente de abastecimiento».
- La cotización tiene siempre un renglón libre al final; los vacíos se ignoran.
- «Mostrador» se busca como cualquier cliente: sin botón propio y nunca de
  primero. Un NIT sin registrar abre el cliente nuevo con ese NIT. Como lo
  comparten muchas personas, **no guarda ni usa saldo a favor**: sus devoluciones
  se reintegran.
- **Se aprueba y se vende lo que se ve.** Si otra persona cambió la cotización
  después de abrirla, aprobar su descuento o convertirla se rechaza y se muestra
  como quedó. Con cambios sin guardar tampoco se convierte.
- Un accesorio se muestra «nombre · código del proveedor · ACC-000», también en el
  PDF. Un perfil, por su referencia.
- Las advertencias van en rojo; información en azul y éxito en verde.
- En despachos y solicitudes la pistola arranca en alcance corto; ella guarda ese
  alcance, así que en Buscar chip o Lectura masiva puede haber que subirlo.
- La tarea y la pantalla de un despacho llevan de título al cliente.
- **Origen y proveedor** solo los ve el administrador, también por el API
  (`hideProvenance`). Una solicitud a bodega
  acepta cualquier origen; solo él puede exigir uno. Bodega lo indica al
  registrar paquetes.
- La cotización muestra por renglón solo valor unitario y total, **con IVA**; el
  desglose va en los totales. El PDF conserva el detalle sin IVA.
- El despacho tiene comentarios (vendedor, bodega y administrador), también
  después de salir; no se editan ni borran y avisan a los demás.
- Una tarea completada dice cuánto tardó desde que se asignó. Solo el
  administrador reanuda una tarea común vencida, con nueva fecha.
- El vendedor escoge referencia y color, no el origen. Se vende al precio
  habilitado más caro entre China y Nacional.
- El precio más caro queda habilitado y **no baja solo**.
- Descuento por renglón **o** global, nunca los dos en una cotización, tampoco el
  administrador (las viejas con ambos se convierten; al editarlas se quita uno).
- Descuento por renglón o global: hasta 3 % sin permiso. Más, o un precio
  manual, lo autoriza un administrador.
- IVA de venta: 19 % fijo. Ensamble e instalación van sin IVA ni descuento y no
  cuentan para la comisión.
- **Por medida:** mínimo 3 m en Detal y 1 m en Ventanería, precio proporcional.
  S369 y S351 solo enteros. La pieza «de tira» descuenta el perfil completo.
- **Retal** no reserva ni descuenta inventario.
- Los costos solo los ve el administrador con acceso a costos.
- **Forma de pago:** Pago total, Abono o Cartera; opcional al cotizar y obligatoria
  al convertir en orden. **Método de pago:** efectivo, cada cuenta (Nequi,
  Bancolombia…) o Redeban; una forma puede llevar varios. En Pago total suman el
  total; en Abono el primero es opcional; en Cartera no se registra nada al vender.
- Una orden no se cancela mientras el cliente tenga material despachado. Si lo
  entregado fueron accesorios y volvieron, la cancela un administrador: se suman a
  su canasta en ese momento o indica que ya los ajustó.
- El valor de un pago total no cambia; **su reparto entre métodos** se corrige con
  «Corregir reparto» y debe sumar lo mismo.

### Orden en que se toma el material

1. Sueltos con chip. 2. Paquetes cerrados. 3. Inventario sin chip.

Dentro de cada grupo: un solo paquete si alcanza (el más antiguo); si no, se
completa lugar por lugar, los más grandes primero.

### Despachos

- Uno por sucursal; lo prepara y confirma cualquier bodeguero de ella. Los
  accesorios salen en un despacho aparte.
- **El chip que muestra la guía es una sugerencia.** Sirve cualquier paquete del
  material con perfiles libres, en cualquier orden, y la reserva se reacomoda
  sola. Nunca se usa lo reservado para otra orden, otro despacho o una
  solicitud a bodega.
- Un paquete puede cubrir varios renglones iguales con una sola lectura.
- Con almacén en la sucursal, primero se responde cuántos **sueltos sin
  inventariar** se tomaron (puede ser 0). Nunca suman ni descuentan.
- El inventario baja al **confirmar la salida física**. Si otra persona cambió lo
  preparado mientras se confirmaba, se rechaza y se revisa de nuevo.
- **Sueltos que no aparecen:** bodega escribe cuántos encontró («No están todos»),
  el resto sale de otro material libre y le llega una tarea para contarlos a quien
  revisa paquetes incompletos, o al administrador más antiguo. El inventario no
  cambia hasta su ajuste.
- Lo que aún falta de un paquete ya leído la guía lo pide aparte («Ya saqué 2
  más»).
- El sobrante de un paquete de bodega que se abre al despachar **pasa al
  almacén** de la sucursal, si tiene exactamente uno.

### Solicitudes a bodega

- Al crearla se asignan y **reservan paquetes cerrados completos**. Sin
  suficientes, no se crea.
- Los paquetes asignados son una **sugerencia**: sirve cualquier paquete cerrado y
  libre de la misma referencia y color, y reemplaza a los asignados que cubra. Lo
  reservado para otra orden o solicitud, lo abierto u otro material solo da alerta.
- Tras cada lectura, y al quitar una, el renglón conserva solo los sugeridos que
  aún le hacen falta; el resto queda libre.
- La salida exige leer todos los renglones. Llegan como estaban.
- Un renglón se quita solo si no hay paquetes cerrados de ese material; avisa al
  revisor. Sin renglones, la solicitud se cancela.

### Accesorios

- Bodega aparte, por unidades enteras, en canastas con chip: una por referencia
  y color. No tienen medida.
- «Accesorios sin chip» e «Inventario sin chip» son **temporales**: se retiran
  cuando todo tenga chip o canasta.

### Compras y precios

- China: el valor va **con IVA incluido y sin descuento**. Nacional: valor sin
  IVA → descuento → IVA. El IVA de compra es parte del costo.
- Un costo de 0, o una ganancia mayor que 99.999 %, se rechaza con un mensaje.
- Una compra de contenedor va ligada a su packing list y asigna el costo sola.
- El packing list no suma inventario: es solo lo esperado.

### Tareas

- Solo las tareas generales vencen. Las que vienen de un proceso siguen
  pendientes («Atrasada») hasta terminarlo, y no se completan a mano.

### Apagado, retirado o fuera de alcance

- Recepción China, los precios de lista y «Paquete incompleto» se retiraron el
  22/12/2026. Sus tablas siguen en la base por la historia; China como origen y
  proveedor sigue igual. El rol «Operador China» ya no se asigna.
- La venta sin inventario se retiró el 16/12/2026.
- No existen `RfidTag`, `Product`, SKU ni código de longitud: agregarlos exige
  un cambio de alcance explícito.

---

## Estado y pendientes

**Etapa: estabilización desde el 22/12/2026.** Sin funciones nuevas hasta
terminarla. Todo está en `main`, último commit de código `8587d965`.

**Hecho:** respaldo diario instalado en el servidor; pruebas automáticas en
GitHub; librerías con correcciones de seguridad; error 500 de compras corregido;
75 pruebas de pantalla (cotización, orden, pagos, despacho, solicitudes y
devoluciones).

### Próximos pasos

1. **Aplazado por el usuario (22/12):** aviso si el sistema se cae o falla el
   respaldo, con UptimeRobot. Está programado y probado en un `git stash` del
   equipo local («Aviso de caidas»); no está en `main`. Para retomarlo, traer de
   ahí solo `database.controller.ts`, `health.e2e-spec.ts` y
   `respaldo-diario.sh`.
2. Siguen grandes y se dividen cuando un cambio los toque: el editor de
   `QuoteView.tsx` (900 líneas en un componente), `dispatch.service.ts` y
   `returns.service.ts`.

### En el servidor (lo hace el usuario)

- Antes de subir los accesorios, el cliente confirma si VALOR NETO lleva IVA (hoy
  es costo × 1,3). Los rollos no se cargan por ahora (usuario, 22/12): no se sabe
  cuánto hay.
- Deshacer el cargue de accesorios del 19/12 y subir el Excel corregido. Hasta
  entonces, no vender accesorios ni subir otro archivo.
- Producción quedó en `78c0524` el 22/12. El servidor no tiene llave de GitHub:
  se descargó con `git pull --ff-only https://github.com/Inge-Nestor-Albarracin/Solaluminios.git main`.
- **Desplegar la corrección de lectura en despachos** (rama
  `fix/despachos-reservas-rfid`): respaldo, código, `prisma migrate deploy` y
  reiniciar. La migración `20261223200000` solo cambia un índice. Los despachos
  abiertos siguen donde van, sin cancelarlos. **Para volver atrás** basta el código
  anterior, sin tocar la base; antes, confirmar los despachos en que un paquete
  cubra varios renglones, porque la versión vieja no los puede confirmar.
- **Desplegar las correcciones del 24 y el 28/12** junto con los puntos 1, 2 y 28 (API y pantallas a la vez).
  Migraciones: `20261224090000`, que solo cambia funciones; `20261228090000`, que
  agrega una tabla y una columna; y `20261228120000` y `20261228150000`, que solo
  ponen el código de chip de Brillo y de la SA326. Para volver atrás basta el
  código anterior. Al terminar, cerrar y abrir la aplicación en cada equipo: una
  página vieja no puede aprobar descuentos globales.
- Crear la llave de lectura de GitHub y después volver **privado** el
  repositorio. Hoy es público.
- Probar una restauración y llevar una copia del respaldo fuera del servidor.
- Elegir quién «Revisa paquetes incompletos» (Administración → Proveedores).
- Asignar «Almacén 7 de agosto» a quien reciba allá.
- Trasladar a mano los 49 sueltos que dejó la OV-000017 en la bodega.
- Borrar `/tmp/clientes.xlsx` si aún existe.

### Falta probar o definir

- **En campo:** pistola real en despacho y solicitudes, avisos en Android,
  teclados en celular real, lector fijo (no hay equipo). En pausa: lector Chafon
  W90H.
- **Manuales:** aún dicen «Resumen» (ahora «Inventario»); falta el de Administración y las capturas con celular o pistola.
  Los de Ventas y Bodega aún pueden decir que se ingresa con el correo.
- **Por confirmar con el cliente:** Retal de cualquier medida menor de 6 m;
  marca «Se vende por metros» editable; decisiones por defecto de
  [devoluciones](#devoluciones); nombres de las cuentas de transferencia; las 47
  referencias de accesorios «por metro»; las 9 referencias por validar (177,
  413, 1122, 1123, 840, 3709, T166, 315, T237); cuándo se deja de aceptar el
  correo para ingresar.
- **Sin construir:** pantalla para corregir un cliente (el API ya lo permite),
  devolución de accesorios, paso de accesorios sin chip a
  canasta, traslado parcial, tareas recurrentes, plazo para las reservas (hoy no
  vencen), comisión calculada, destino para material dañado, revocar un token
  sin cambiar la clave.

---

## Que es

**Solualuminios** distribuye perfiles de aluminio, nacionales e importados de
China, y accesorios. Antes llevaba todo en Excel. El sistema maneja el
**inventario por paquete con chip RFID** y encima compras, costos, precios,
cotizaciones, órdenes, despachos, devoluciones, facturación, tareas y avisos.

- En pantalla: «Solualuminios · Inventario». Software de **WeTracking ·
  Soluciones Integrales**.
- Producción: `https://solualuminios.wetracking.co` (API en `/api`).
- Repositorio: `github.com/Inge-Nestor-Albarracin/Solaluminios`, rama `main`.
  Carpeta local `C:\dev\Aduvidrios`.
- **Lugares:** sucursal principal **Solualuminios** (la 139; en manuales y
  pruebas aparece «116») con bodega de pasillos 1 a 12, almacén y bodega de
  accesorios; **Siberia**, solo bodega; **7 de agosto**, solo almacén. Cada
  pasillo tiene 12 burros.

**Colores:** BM blanco mate · BP blanco pintura · NP negro pintura · CR crudo ·
BR brillo · CH champaña. BP no es «plata» ni NP «negro perla». No renombrar ni
volver a cargar sus registros. **Solo para accesorios** (`accessoriesOnly`):
ANOLOK y N/A (no aplica); los perfiles no los ofrecen ni los aceptan, y no
llevan código de chip. El Excel de accesorios también lee «Analok» y «NA».

**Catálogo inicial:** 218 referencias de perfiles en 23 familias y 128
accesorios en 2 familias (Accesorios y Accesorios Yale), en
`apps/api/prisma/data/*.csv`. La descripción no es única: varias referencias
pueden llamarse «Jamba». Una referencia tiene una sola familia; si aparece en
otra, queda una pista de texto. El código del accesorio (`ACC-001`) es interno:
en pantalla va el del proveedor.

## Roles

| Rol | En pantalla | Qué hace |
| --- | --- | --- |
| `ADMIN` + `costAccess` | Administrador (dueña) | Todo, incluidos costos, compras, precios y cuentas de administrador |
| `ADMIN` | Administrador limitado | Todo lo operativo; sin costos (ver abajo) |
| `WAREHOUSE` | Bodega | Registrar, consultar, trasladar, despachar, preparar y recibir. Nunca ve valores en pesos |
| `SALES` | Ventas | Sus cotizaciones, órdenes, devoluciones y solicitudes; consulta inventario |
| `SALES` + `accessoryAccess` | Ventas y accesorios | Ventas más la bodega de accesorios |
| `ACCESSORIES` | Accesorios | Canastas, compras de accesorios, salidas sin venta, venta de mostrador y sus despachos |
| `BILLING` | Facturación | Inicio, Facturación y Tareas; solo órdenes que requieren factura |
| `READ_ONLY` | Solo lectura | Consultas y sus propias tareas |
| `CHINA_OPERATOR` | Operador China | Retirado: no entra a nada ni se asigna |

- `BILLING`, `ACCESSORIES` y `CHINA_OPERATOR` solo entran a rutas que los
  nombran. Los demás pueden leer toda ruta sin `@Roles`; una escritura sin
  `@Roles` es solo de administrador.
- La **ubicación asignada** define a quién le llegan las tareas y qué
  disponibilidad ve primero el vendedor. No limita lo que bodega puede operar.

### Administrador limitado

No ve ni toca compras, costos, precios de venta ni lotes. No
autoriza precios manuales (los suyos los pide, como un vendedor) y no gestiona
cuentas de administrador. Sí autoriza descuentos y hace lo demás.

- Lo cambia la dueña en Usuarios; aplica en la siguiente acción. Nadie cambia su
  propio acceso y siempre queda al menos un administrador activo con costos.
- Un administrador nuevo empieza sin acceso. En el código: `@CostAccess()`.

### Usuarios y contrasenas

- Se ingresa con usuario (`pedro.alvarez`); el correo aún se acepta. La
  **cédula es solo la clave inicial** y se cambia en el primer ingreso (el API
  responde 403 `PASSWORD_CHANGE_REQUIRED` a todo lo demás).
- Clave propia: 8 caracteres, una letra y un número, sin el usuario, distinta de
  la actual. «Restablecer clave» vuelve a la cédula.
- 5 fallos en 15 minutos bloquean la cuenta 15 minutos. Por IP: 30 ingresos y
  600 peticiones por minuto (una sucursal comparte IP).
- **La sesión no se cierra por tiempo:** token de 30 días que se renueva cada
  hora. Termina al cerrar la pestaña, «Salir», desactivar al usuario o cambiar
  su clave. Recargar no la cierra.
- `login_events` guarda ingresos, fallos y restablecimientos; nunca la clave.
- No hay registro público ni recuperación por correo.

---

## Como funciona cada area

Código del API en `apps/api/src/modules`, pantallas en `apps/web/src/views` y
`components`.

### Registro y consulta

- **Registrar paquete:** chip, referencia, color, perfiles, lugar, llegada y
  tipo. «Guardar y continuar» arma una lista; «Guardar definitivo» la guarda
  toda o nada (hasta 50). La lista sobrevive a recargar. Más de 1.000 perfiles
  pide confirmar; el tope es 1.000.000.
- **Origen:** China toma el proveedor configurado; Nacional pide proveedor. Un
  paquete sin procedencia no se vende hasta clasificarlo en Lotes.
- **Operaciones:** abrir, salida, traslado, ajuste (solo administrador, con
  motivo) y anular. Cada una lleva una clave: repetirla no duplica.
- **Traslado:** a bodega exige pasillo **y burro**; a almacén, solo el almacén.
  Se pueden trasladar hasta 200 paquetes juntos (1.000 el administrador), todo o
  nada.
- **Salida masiva** (Lectura masiva, solo administrador): paquetes cerrados que ya
  no están, p. ej. vendidos antes de usar el sistema. Motivo obligatorio, hasta
  1.000, todo o nada; no salen los abiertos ni los reservados. No es una venta.
- **Inventario** (antes «Resumen»; vista `summary`): `bundles` cuenta solo cerrados; los sueltos van aparte y el total
  se cuenta una vez. Se filtra por familia, referencia, color y lugar.
- **Buscar referencia:** en todas las pantallas se escribe código, nombre o marca
  y debajo quedan solo las que coinciden (primero el código exacto y los que
  empiezan así). Lo que vale es la opción elegida, no el texto a medias.
  Componente único: `SearchPicker`. En «Registrar paquete» la familia sigue
  yendo primero.
- Registro uno a uno y recepción eligen solo pasillo (van al burro 1).
- Sucursales, ubicaciones, pasillos, burros y acabados no tienen pantalla de
  creación: se crean por el API o por migración.

### Anular registro

Para paquetes registrados por error. Solo administrador, con motivo; todos o
ninguno, hasta 200. Borra el paquete y su movimiento, libera el chip y deja lo
borrado en auditoría (`BUNDLE_REGISTRATION_ANNULLED`). No se puede deshacer.
Si el chip venía del inventario sin chip, sus perfiles vuelven a él; si ese
paquete `SC-` ya está en otra bodega, no se anula.

Se rechaza si ya le pasó algo: otro movimiento, reserva, despacho, solicitud,
packing list cerrado, recepción de prerregistro, o si es canasta. Está en el
detalle del paquete y en la lectura masiva.

### Pasillos y almacen

- **Pasillo 0 y burro 0** («Almacén»): existen solo en las bodegas y sale al
  final de la lista. Es inventario normal: se vende, reserva y despacha. El
  número 0 está reservado. No crea tareas para ubicarlo.
- Los burros se quitaron de las pantallas el 02/12 y volvieron al registro
  masivo (11/12) y a los traslados (14/12). Lo registrado antes, o por otras
  pantallas, figura en el burro 1 aunque no se sepa.
- **Paquetes del almacén cerrados (17/12):** la migración cerró los que se
  habían abierto solos al llegar y no perdieron perfiles. El cierre está solo en
  auditoría (`STORE_OPENING_REVERTED`).

### Lectura con la pistola

- **Chafon H100/H102/H103** por Bluetooth en modo **transparente**, o en modo
  teclado (HID). Bluetooth exige Chrome en Android o computador, con HTTPS; no
  funciona en iPhone.
- Hay Bluetooth y **distancia de lectura** (Corta, Media, Larga y ajuste en dBm)
  en Lectura masiva, Buscar chip, Despacho y Solicitudes. La distancia es la
  potencia y queda guardada en la pistola. Se bloquea mientras lee. En modo
  teclado no se puede cambiar.
- **Lectura masiva** (hasta 3.000 chips): consulta, traslada, registra tandas y
  anula. Un paquete abierto sale como «Abierto · solo consulta», sin ubicación.
- **Buscar chip:** frío, tibio, caliente. La pistola manda la señal en décimas
  de dBm; escala de −70 (lejos) a −30 (al lado). Toma la más fuerte de los
  últimos 0,7 s. Indica cercanía, no posición: el aluminio refleja.
- Protocolo en `apps/web/src/lib/chafon.ts`: servicio `ffe0`, escritura `ffe3`,
  avisos `ffe4`, trama `CF … CRC16`.
- **Teclados en celular (revisión del 07/12, sin corregir):** iPhone amplía la
  página en campos de menos de 16 px; con el teclado abierto el formulario queda
  tapado; con pistola HID, Android oculta el teclado en pantalla (activar
  «Mostrar teclado virtual»); algunas pantallas abren el teclado solas; ningún
  campo tiene `enterKeyHint`; en Registrar, leer sin ubicación da un mensaje
  lejos del chip; hay campos de menos de 44 px.

### Chips serializados

China no codifica: Solualuminios remarca los chips con impresora siguiendo el
packing list. Son 24 caracteres hexadecimales:

```
00E351 | C1    | B1     | 002       | 0 11 2 26              | 00003
REF    | COLOR | ORIGEN | PERFILES  | 0 + MES + QUINCENA+AÑO | CONSECUTIVO
```

- **La fecha es la llegada del contenedor**, no la impresión: `011226` = 2.ª
  quincena de noviembre de 2026. Se guarda solo mes y año.
- **Color:** C1 NP · C2 BM · C3 BP · C4 CR · C5 CH · C6 BR (Brillo).
  **Origen:** B1 China.
- **Referencia:** se quitan los ceros de la izquierda. La T se escribe D y la U
  se escribe C, y se leen solas. Con código propio: S351 `00E351`, S369
  `00E369`, S391 `00E391`, S463 `00E463`, 3771 `F03771`, SLU82 `000082`,
  SA326 `0EA326`.
- El API exige que lo registrado coincida con el chip. Chips de fábrica o mal
  grabados se registran a mano.
- **Administración → Códigos de chip** prueba lecturas y completa códigos.
- **Registro masivo** (Lectura masiva → «Registrar tanda»): pasillo, burro y
  tipo una vez; hasta 200 por guardado. Guarda los buenos y deja aparte los
  otros con su motivo. Los ya registrados solo se informan.
- **Al imprimir:** verificar cada chip (cerca del 4 % salió mal en la primera
  lectura) y no reiniciar el consecutivo, o se repiten. Por reimprimir:
  `00E369C1B10020111D560006`, `001101C5B10080112260E5CA`,
  `001102C20000401122600021`.
- Formato en `inventory/epc-serial.ts`.

### Packing list

Excel de lo que debe traer un contenedor, comparado con los chips leídos.
Inventario → Packing list (administrador y bodega).

- **Columnas:** REF, DESCRIPCIÓN (color), CANT TOTAL y PAQ*UNID (`16*6` = 16
  paquetes de 6). Colores: P.Black, Silver, P.White, Crudo, Champagne.
- **Cuenta** los chips de su quincena y, mientras está abierto, los de sus
  referencias y colores con otra quincena que nadie más tenga («Quincenas
  mezcladas»). También puede contar inventario viejo: revisar el aviso.
- **Uno abierto por quincena.** Para otro contenedor de la misma, se cierra el
  primero: se queda con sus paquetes. Cerrar solo cuando esté terminado.
- Reabrir y quitar: solo administrador. No se quita si tiene compra de
  contenedor. Los chips de fábrica no aparecen.
- Muestra qué falta, qué sobra, otros tamaños y los consecutivos sin leer.

### Compras y precios de venta

- **Compra → renglón → precio.** Cada precio sale de un renglón de compra
  confirmada: costo + ganancia %. Hay un solo precio habilitado por referencia,
  color y origen. Los precios no se editan: se crea otro.
- **Nacional:** base = bruto − descuento; total = base + IVA; costo = total ÷
  perfiles. Ejemplo: 1.000.000, 3 % y 19 % en 100 perfiles = 11.543 por perfil.
- **China:** costo = valor con IVA ÷ perfiles.
- Costo con 6 decimales; dinero al centavo, medio hacia arriba.
- El proveedor define los orígenes que vende; el renglón solo ofrece esos.
- Las compras de octubre con reglas viejas se conservan como se guardaron.

**Compra desde Excel** (Compras y costos): plantilla con REF, COLOR, ORIGEN,
PERFILES, VALOR BRUTO, PRECIO UNITARIO, DESCUENTO % e IVA %. Hasta 300 renglones
y 5 MB. Revisa sin guardar, agrupa correcciones, propone valores y guarda como
borrador. No crea referencias, precios ni lotes. China con descuento se bloquea.

### Compra de contenedor

El mismo botón reconoce el Excel de costos del contenedor.

- **Usa** REF, COLOR, PCS, **PRECIO CHINA X TIRA** (costo con todo, tal cual),
  **SOLUALUMINIOS PUBLICO** (precio con IVA, al peso) y ACTUAL (para comparar).
  Ignora DISTRIBUIDOR, los dólares y el bloque de totales.
- Precio sin IVA = PUBLICO ÷ 1,19. Se habilita si no hay otro o si es más caro.
- Se liga a un packing list (una compra por cada uno) y a sus quincenas. **Al
  confirmar**, sus paquetes con chip pasan a un lote del contenedor con el
  costo. Lo que se registre después lo recibe solo, si una única compra
  coincide.
- No toca lotes con costo confirmado, de otro proveedor, ni chips de fábrica.
- Contenedor #9: 160 renglones, 62 referencias, 14.571 tiras, $525.475.106; sus
  chips traen la 2.ª de noviembre y la 1.ª de diciembre.
- Código: `supply/container-purchase.ts`.

### Inventario sin chip

**Temporal.** Material contado que aún no tiene chip. Administración →
Inventario sin chip.

- Cada renglón queda como paquete `SC-000001`, abierto, que se prepara contando.
  Se vende al final. **Cargar suma:** subir dos veces el mismo archivo duplica
  (solo avisa).
- **Plantilla:** REF, COLOR, ORIGEN, PERFILES, PASILLO.
- **Excel operativo:** se sube una vez por destino. BODEGA PRINCIPAL a la
  bodega; ALMACEN IMPORTADO y VITRAL juntas al almacén. `P10B1-173BM` = pasillo
  10, burro 1, referencia 173, BM. Usa la columna STOCK guardada por Excel; ceros
  y negativos se omiten. TECHO = burro 10, solo pasillos 9 a 12. Medidas
  especiales, CURVO y lo que no está activo en el catálogo se omiten con aviso.
  Hasta 500 filas útiles.
- **Al ponerle chip:** marcar «Viene del inventario sin chip de esta bodega» en
  el registro masivo; pasa los perfiles sin cambiar el total. Solo los libres.
- **Cuánto falta por marcar:** filtro «Chip» en Paquetes e Inventario, y columna
  «Sin chip» en Inventario. Cuenta como suelto. Un paquete con chip abierto sigue
  siendo «con chip».
- **Precio y costo:** Compra desde Excel → «Precios y costo del inventario sin
  chip (temporal)», con el Excel del contenedor. Crea precios de todos los
  renglones y pone costo solo a lotes China sin costo. No suma inventario. Lo
  cargado después toma el costo de la última. Para retirarlo, quitar la opción
  de `PurchaseImport.tsx`.

### Cotizaciones y descuentos

- **Modalidades:** Detal, Ventanería (con ensamble e instalación; desde
  $1.000.000 pide confirmar) y Retal.
- **Cálculo:** subtotal → descuento del renglón → descuento global → IVA →
  mano de obra. El global se reparte entre renglones sin perder centavos.
- **Autorización de más de 3 %:** queda quién y cuándo. El vendedor la conserva
  para el mismo material y porcentaje, sin más perfiles; la global, mientras no
  crezcan el porcentaje ni la base. Sin ella no se convierte. La base de datos
  también lo impide.
- **Precio manual:** se escribe **con IVA** y con justificación (mínimo 10
  letras). Lo autoriza el administrador elegido, que puede corregirlo. Cambiar
  el renglón pierde la autorización. Sin ella no hay PDF ni orden.
- Límite conocido: el precio sin IVA se guarda con 2 decimales y algunos totales
  difieren centavos.
- El PDF de cotización y orden se guarda como «Cliente - día-mes - número.pdf»
  (fecha del documento, hora de Bogotá).
- Las respuestas llegan al vendedor en Inicio, en Ventas y por aviso.
- La disponibilidad se muestra primero en su sucursal y aparte en las demás.
- El buscador de clientes ignora tildes y símbolos; no se repite un NIT.
- «Válida hasta» no se comprueba al convertir. Tope: 1 billón por cotización.
- El vendedor es el dueño de la cotización, aunque otro la convierta. Solo el
  administrador ve autores.

### Venta por medida

- El campo va vacío para un perfil entero. Para una parte: metros con hasta 2
  decimales, menos de 6. Precio de la pieza = precio × medida ÷ 6, al centavo.
- La marca «Se vende por metros» de la referencia controla las excepciones.
- **Detal y Ventanería:** cada pieza reserva un perfil entero. En el despacho,
  bodega escribe cuántas salieron **de retal** (sin valor por defecto; 0 = todas
  de tira) y se libera esa reserva. El sobrante no se rastrea.
- **Modalidad Retal:** solo perfiles, medida obligatoria, sin mano de obra.
  Bodega recibe una tarea y la marca entregada; eso completa la orden.
- Si se cancela el despacho y otra orden tomó lo liberado, la orden vuelve a
  «Pendiente de abastecimiento».

### Ordenes y reservas

- Una cotización da una sola orden. Al confirmar se escoge la **sucursal**: se
  reserva en todas sus bodegas y almacenes, nunca en otra ni en accesorios.
- La orden guarda una ubicación «principal» (primera bodega por código), pero el
  alcance es toda la sucursal: `locations/branch-scope.ts`.
- Renglón sin origen = cualquiera. Los antiguos conservan el suyo y se atienden
  primero.
- Las reservas no vencen y una orden pendiente no se reintenta sola.
- La elección de paquetes está en `chooseBundles`
  (`sales/reservations.service.ts`).
- **Venta sin inventario (retirada):** las órdenes viejas, de prueba, conservan
  cómo se vendieron. Su entrega (`UNTRACKED_DELIVERY`) la reutiliza Retal.

### Pagos

- **Forma** (`paymentMethod`) y **métodos** (sus pagos, `medium` + cuenta). «Pago
  total» se guarda como `MIXED`, con hasta 10 pagos que sumen el total; `CASH`,
  `TRANSFER` y `CASH_TRANSFER` son de antes y también se muestran «Pago total».
  Abono y cartera registran cada pago en la orden, con fecha y método. El PDF de la
  orden y el Excel de ventas dicen la forma y los métodos.
- La transferencia exige cuenta: Nequi, Caja Social (Solualuminos o Aduvidrios)
  o Bancolombia (Aduvidrios o Diana Muñoz). Se agregan por migración.
- Redeban solo anota el importe: no cobra ni concilia.
- El saldo se calcula solo y la orden queda pagada al llegar a 0. Los pagos no
  superan el total. Se corrigen con «Editar» y queda auditoría.
- Para informes, sumar cada pago; no el total de la orden por renglón.
- **Una orden queda pagada solo con sus pagos**, nunca a mano. Las que una versión
  anterior dejó «Pagada» sin pagos no reciben devoluciones hasta volverlas a
  «Pago pendiente» y registrar lo que pagó el cliente.
- Si se cancela una orden, vuelve el saldo a favor usado, sin pasar de lo que aún
  es del cliente (sus pagos menos lo que ya le devolvieron las devoluciones); el
  efectivo queda en la orden. La cuenta vive en la base:
  `customer_credit_available`, la misma para el API y el trigger.

### Facturacion

La factura se hace en otro programa. El vendedor marca «Requiere facturación»
(el cliente necesita NIT y correo), le llega la tarea a Facturación y registra el
número. Cancelar una orden facturada crea la tarea de anular; una devolución, la
de nota crédito. Sin usuario de Facturación, va al administrador más antiguo.

### Exportar ventas

Excel solo para el administrador: Órdenes, Renglones, Devoluciones y Resumen por
vendedor, con la base de comisión (sin IVA ni mano de obra) y canceladas en rojo.
Tope de 10.000 órdenes. El sistema no calcula la comisión.

### Guia del despacho

- Arriba dice «FALTAN N» o «✓ TODO PREPARADO». Cada renglón es una lista de
  tareas con su lugar: leer paquete, abrir y sacar, retirar sueltos, retirar sin
  chip. Las cantidades se corrigen en «Corregir cantidades».
- Leer algo que no corresponde abre una **incidencia** con aviso al responsable
  y al supervisor; se cierra con una nota.
- **A qué renglón va lo leído** (`shareBundle`, `dispatch/validation.ts`):
  primero los renglones que tienen reservado ese paquete; lo libre sigue con los
  demás que lo admiten, primero el que necesita justo esa cantidad. Un renglón
  no toma lo reservado para otro. Cada renglón libera lo que tenía en otros
  paquetes, en la misma transacción.
- Un paquete que cubre varios renglones tiene una preparación por renglón y una
  sola salida. Leer otra vez no suma, salvo que se haya quitado de un renglón.
- La incidencia «está reservado para…» dice quién lo tiene, y se cierra sola si
  el paquete después se acepta (queda en el historial).
- Leer un paquete abierto no prepara nada: sus perfiles son sueltos.
- Entrega parcial solo si Ventas la autoriza. Repetir la confirmación no
  descuenta dos veces.

### Sueltos sin inventariar

**Temporal.** Perfiles que ya estaban en el almacén antes del sistema.

- La guía pregunta primero cuántos se tomaron; hasta responder no pide nada.
  Resta esa cantidad y libera la reserva. El cliente recibe el total.
- En una devolución se cuentan primero y no entran al inventario.
- No se verifica: si escriben de más, el inventario queda inflado. Por eso hay
  reporte en Administración, y un interruptor para dejar de preguntar.
- La orden sigue exigiendo inventario registrado para confirmarse.

### Solicitud de materiales

De una bodega a un almacén (tabla `material_requests`, número `SM-`).

- **Asignación al crear:** paquetes cerrados, con chip y sin reserva; el más
  pequeño que alcance o los más grandes primero, burro por burro. Puede pasar de
  lo pedido. La pantalla muestra cuánto hay antes de enviar.
- Le llega a un bodeguero por turnos; se puede cambiar antes de la salida.
- **Preparar:** una tarjeta por renglón con Referencia · Color · Pasillo ·
  Burro. Se lee por tarjeta o con la pistola Bluetooth. «Quitar lectura»
  conserva la reserva.
- Si un paquete no aparece, se lee otro igual (`takeOther`): se reserva completo y
  se libera lo que ya no hace falta. Puede salir de más; el mensaje dice cuánto.
- El material queda disponible en el almacén al salir de bodega; allá lo marcan
  como recibido.
- Las anteriores al 18/12 asignan paquetes al abrirlas.
- **Quitar renglón:** avisa a quien «Revisa paquetes incompletos»; si nadie está
  elegido, a quien la creó.
- Las solicitudes del 18/12 pueden mostrar paquetes quitados por incompletos: esa
  opción ya no existe.

### Devoluciones

Documento `DV-`. Ventas la pide desde la orden → administrador autoriza → bodega
recibe y cuenta bueno y dañado → dinero.

- **Bueno:** vuelve al paquete de donde salió. Si vuelve cerrado, se lee su chip. Si
  ese paquete ya está en otra sucursal, los perfiles quedan donde salieron, como
  inventario sin chip (`SC-`) y con el mismo lote.
  Uno que cubrió varios renglones vuelve cerrado solo si regresa completo.
  **Dañado:** no entra al inventario. **Piezas cortadas y Retal:** solo dinero.
- **Dinero:** precio de la venta. Primero baja lo que el cliente debía; lo pagado
  de más queda como **saldo a favor** del cliente o se reintegra. Ejemplo: total
  1.000, abonado 800, devuelve 300 → se reintegran 100 y el saldo queda en 0.
- Se cancela solo antes de recibirla. Una por ubicación de salida.
- **Decidido por defecto, por confirmar:** siempre autoriza un administrador; sin
  plazo; lo dañado se reconoce igual; se recibe donde salió; la comisión resta
  por la fecha de la orden. El saldo no vence ni se reintegra después.
- No hay cambio directo: es una devolución más una orden nueva. Los accesorios no
  se devuelven aún: se corrige con un ajuste.

### Canastas de accesorios

- **La canasta es un `Bundle`** con chip fijo, una por referencia y color. Se
  rellena, en cero sigue activa, nunca se abre ni se traslada, y cuenta unidades.
  Un accesorio tiene un solo origen. Un rollo es una unidad.
- Leer el chip no suma: suma el ingreso con su soporte.
- **Ingreso `IA-`** y **salida sin venta `SS-`** (venta no registrada o consumo
  interno, con motivo) avisan al administrador. No se editan: se ajustan.
- No van en solicitudes a bodega ni en salidas directas.

### Venta de accesorios

- **Compra:** Accesorios digita la factura (bruto, descuento, IVA) y las unidades
  por canasta. Queda confirmada, con su ingreso, y le llega a la dueña la tarea
  «Fijar precios de venta». Nadie más ve esos valores.
- **Mostrador:** Accesorios vende con el cliente genérico «Mostrador»; si piden
  factura, se elige el real.
- **Orden mixta:** todo o nada; genera un despacho de perfiles y otro de
  accesorios, y se completa con los dos.

### Accesorios sin chip

**Temporal.** Administración → Accesorios sin chip, solo con acceso a costos.

- **Excel:** REFERENCIA (descripción o código), PROVEEDOR, CANTIDAD, COLOR
  (opcional), VALOR BRUTO (costo sin IVA) y VALOR NETO (precio con IVA).
- Costo y precio van a todos los colores marcados; las unidades, a uno. Un
  proveedor nuevo se crea como nacional.
- **Lado:** derecho e izquierdo (DER / IZQ) son accesorios distintos, cada uno con
  sus unidades. Lo que no está en el catálogo se puede crear al revisar el
  archivo: recibe código `ACC-…` y queda en la familia Accesorios.
- Guarda en una sola operación proveedores, una compra `SIN-CHIP-…` (no es
  factura), precios y existencias `SC-`, que se retiran contando.
- **Lectura del Excel:** el precio se redondea al peso; «COMPONENTES - 2009» es el
  proveedor COMPONENTES; un nombre repetido se distingue por su proveedor; nunca
  se sugiere otra medida (6MM por 4MM).
- **Deshacer un cargue:** subir otro archivo suma, no reemplaza. «Cargues hechos →
  Deshacer este cargue» quita, todo o nada, sus unidades, sus precios (vuelven
  los que había) y sus compras (quedan `VOIDED`, «Anulada»). Los proveedores y
  accesorios que creó y nadie más usa quedan inactivos; si el Excel corregido
  los nombra, se reactivan. Si algo está reservado, despachado o ajustado, no
  deshace nada y dice qué es.
- Subirlo dos veces suma. Avisa si la ganancia pasa de 1.000 %.

### Tareas y avisos

- Cada persona crea las suyas; el administrador asigna. Solo el asignado
  completa. Una tarea general vencida pasa a «Incompletas» y no se completa.
- La app se instala como PWA y envía avisos push. Se guardan en la misma
  operación del negocio (`NotificationOutbox`) y un fallo no deshace nada.
  Configuración en `README-PWA.md`.
- **«← Atrás»** en todas las pantallas menos Inicio, igual que el del navegador.
  Al volver, la pantalla queda como estaba: filtros, página, lo buscado y la
  solicitud a medio escribir (`useKept`, en el historial del navegador). Abrirla
  desde el menú empieza limpia. Las cotizaciones a medio escribir no se guardan.

### Lectores fijos

Para un portal o antena fija. **Preparado y apagado:** no hay equipo y solo se
ha probado con el simulador. Solo monitorea: nunca prepara, reserva ni
descuenta, y no deduce si algo entró o salió. La salida la confirma una persona.

**Activarlo:** `READER_CAPTURE_ENABLED=true` en el API; Administración →
Lectores fijos → registrar (el secreto se muestra una sola vez y se guarda
cifrado); en el despacho, bodega abre la sesión en «Lector fijo / portal
(monitoreo)». Cada lector tiene una sola sesión abierta, con un despacho de su
sucursal.

**Contrato:** falta escribir el programa que conecte el lector real. Corre en un
PC o gateway, no en el navegador, y envía a `POST /reader/observations`:

- Cabeceras `X-Reader-Id: <código>` y `Authorization: Reader <secreto>`.
- Hasta 500 eventos por envío. Se rechazan los de más de 5 minutos en el futuro.
- Un `eventId` repetido se ignora: reenviar es seguro.
- Sin `sessionId` usa la sesión abierta del lector. `antenna` (0 a 64) y `rssi`
  (−150 a 50) son enteros opcionales.
- Pasa por la misma validación que la pistola: una incidencia por chip y tipo,
  con contador.
- Errores: 503 apagado, 401 credencial, 409 sin sesión o despacho abierto.

```json
{ "sessionId": "<opcional>", "events": [ { "eventId": "<único por lector>", "epc": "E280…", "observedAt": "<ISO-8601>", "antenna": 1, "rssi": -55 } ] }
```

Responde:

```json
{ "mode": "MONITOR", "simulator": true, "sessionId": "…", "dispatch": "DES-…", "accepted": 0, "duplicates": 0, "rejected": 0, "results": [ { "epc": "…", "detections": 0, "result": "MATCH", "message": "…" } ] }
```

**Simulador**, desde `apps/api`. Prueba reglas y credenciales, no cobertura ni
interferencias:

```powershell
$env:READER_SECRET = '<secreto mostrado al registrar el lector>'
node scripts/reader-simulator.mjs --api http://localhost:3000 --reader SIM-01 --epcs E2801170...,E2801170... --repeat 20 --batch 25 --resend
Remove-Item Env:READER_SECRET
```

### Clientes

`pnpm customers:import` carga el Excel del software contable en el servidor. Es
un script y no una migración para que los datos personales no entren a GitHub.
Ya se ejecutó: 491 clientes. No duplica; omite «Consumidor final» y teléfonos de
relleno; solo imprime conteos.

---

## Arquitectura

React (PWA) → API NestJS → Prisma → PostgreSQL.

| Parte | Tecnología |
| --- | --- |
| Monorepo | pnpm 11.4.0, Node 24 |
| `apps/api` | NestJS 12 ESM, TypeScript 6, Prisma 7.8.0 con adapter-pg, ExcelJS, PDFKit, web-push, vitest, oxlint |
| `apps/web` | React 19, Vite 8, vite-plugin-pwa (`src/sw/sw.ts`), vitest con testing-library |
| Base | PostgreSQL 18; 55 modelos y 64 migraciones (última `20261228150000`) |

- **Módulos:** accessories, auth, catalog, dispatch, inventory, locations,
  material-requests, notifications, packing-lists, push, readers, returns, sales,
  supply, tasks, users.
- **Ventas** (`modules/sales`): `customers`, `prices`, `quotes`, `quote-requests`
  (autorizaciones), `quote-conversion`, `orders`, `orders-report` (Excel) y
  `sales-documents` (PDF). En la web, los cálculos de la cotización están en
  `lib/quoteDraft.ts`.
- Nombres heredados: `InventoryLocation` es la tabla `warehouses`;
  `Aisle.inventoryLocationId` es la columna `warehouseId`.
- **La base también protege:** CHECK, índices únicos parciales y triggers
  (reservas ≤ paquete, entregas ≤ pedido, pagos ≤ total, lote inmutable, un
  paquete se abre una vez).
- El API rechaza campos desconocidos. Un documento ajeno responde 404.

## Entornos y comandos

| Base local | Uso |
| --- | --- |
| `solaluminios_dev` | Desarrollo |
| `solaluminios_dev_e2e_test` | Pruebas automáticas y revisión en navegador |
| `solaluminios_dev_isolated_test` | Prueba del último administrador |
| `solaluminios_ensayo_manual` | Capturas de los manuales; se crea y se borra |

Los `.env` de `apps/api` no están en Git y nunca se muestran. Servidores en
`.claude/launch.json`: `api` 3000, `web` 5173, `api-test` 3101 y `web-alt` 5174.

| Variable | Para qué |
| --- | --- |
| `DATABASE_URL`, `JWT_SECRET` | Base de datos y firma de las sesiones. Obligatorias |
| `PORT`, `HOST` | Dónde escucha el API (3000 y `0.0.0.0`) |
| `CORS_ORIGIN` | Direcciones web permitidas, separadas por coma |
| `TRUST_PROXY` | Cuántos proxies hay delante (nginx = 1). Sin ella, los límites por IP cuentan a todos como uno |
| `DATABASE_POOL_MAX` | Conexiones a la base: 10, máximo 50 |
| `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Avisos push. Sin ellas no se envían y lo demás funciona |
| `OUTBOX_WORKER` | `off` apaga el envío de avisos en esa instancia |
| `READER_CAPTURE_ENABLED` | `true` enciende los lectores fijos |
| `VITE_API_URL` | Web, al compilar: dirección del API. Es pública |

```powershell
# apps/api
pnpm exec prisma generate          # obligatorio tras clonar
pnpm exec prisma migrate deploy    # también en la base local al traer cambios
pnpm build; pnpm lint; pnpm test
pnpm test:db:setup                 # crea la base de pruebas, una vez
pnpm exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=4
pnpm catalog:import [--file prisma/data/catalog-accessories.csv] [--apply]
# apps/web
pnpm lint; pnpm test; pnpm build
```

- **GitHub Actions** (`.github/workflows/ci.yml`): lint, build y pruebas en cada
  push. No despliega ni usa secretos.
- **Última corrida completa local (28/12):** 447 e2e, 157 unitarias, 131 de
  pantalla.
- **Equipo nuevo:** instalar Git, Node 24, pnpm 11.4.0 y PostgreSQL 18; clonar;
  copiar los `.env` por medio seguro; `pnpm install --frozen-lockfile`;
  `prisma generate`; restaurar un respaldo o migrar. Ver `START-HERE.md`.

---

## Servidor

Usuario `deploy` (pnpm solo existe en su sesión: `su - deploy`), código en
`/srv/solaluminios`, servicio `solaluminios-api`, base `solaluminios_prod`, nginx
delante (ejemplos en `docs/deploy/*.example`). **Solo lo toca el usuario.**

### Desplegar

Respaldar y luego, como `deploy`:

```bash
cd /srv/solaluminios
git pull
pnpm install --frozen-lockfile
cd apps/api
pnpm exec prisma generate
pnpm exec prisma migrate deploy
pnpm build
cd ../web
pnpm build
```

Reiniciar con `sudo systemctl restart solaluminios-api`. Debe responder 200 la
página y **401** `/api/tasks` sin sesión. Si `pnpm install` dice «Already up to
date» sin aplicar cambios: `--config.optimistic-repeat-install=false`.

### Respaldo diario

Cada noche a las 2:00, comprobado, y conserva 14. Script:
`docs/deploy/respaldo-diario.sh`. **Queda en el mismo servidor** y nadie recibe
aviso si falla. Si el script cambia, hay que volver a instalarlo.

```bash
# Instalar (una vez)
sudo install -d -o postgres -g postgres -m 700 /var/backups/solaluminios
sudo install -o root -g root -m 755 /srv/solaluminios/docs/deploy/respaldo-diario.sh /usr/local/bin/respaldo-solaluminios
echo '0 2 * * * postgres /usr/local/bin/respaldo-solaluminios >> /var/backups/solaluminios/respaldo.log 2>&1' | sudo tee /etc/cron.d/respaldo-solaluminios
# Hacer uno ahora (debe decir OK y un tamaño) y revisar
sudo -u postgres /usr/local/bin/respaldo-solaluminios
sudo tail -5 /var/backups/solaluminios/respaldo.log
```

Probar una restauración, **nunca sobre `solaluminios_prod`**:

```bash
sudo -u postgres createdb solaluminios_restauracion
sudo -u postgres bash -c 'pg_restore --no-owner -d solaluminios_restauracion "$(ls -1t /var/backups/solaluminios/*.dump | head -1)"'
sudo -u postgres psql solaluminios_restauracion -c 'select count(*) paquetes from bundles'
sudo -u postgres dropdb solaluminios_restauracion
```

### Cargar clientes

Copiar el Excel a `/tmp/clientes.xlsx`. En `apps/api`, sin `--apply` solo revisa:

```bash
pnpm customers:import --file /tmp/clientes.xlsx
pnpm customers:import --file /tmp/clientes.xlsx --by <usuario-admin> --apply
rm /tmp/clientes.xlsx
```

### Base limpia

Para arrancar sin datos de prueba. La base actual **no se borra**: se renombra.
Ensayado en local el 18/11/2026; aquí no consta si se hizo en producción. Pasan
catálogo y estructura; **no** pasan paquetes, compras, clientes, ventas, tareas
ni usuarios.

**Antes:** dejar las correcciones del catálogo en los CSV; anotar usuarios,
proveedores, supervisor y precios; que nadie tenga paquetes sin enviar; ver la
estructura con `pnpm structure:copy --from solaluminios_prod` (solo lee) y anotar
los códigos de prueba.

**1. Detener, respaldar y anotar cómo está creada.** Si el respaldo falla o pesa
0, parar aquí.

```bash
sudo systemctl stop solaluminios-api
mkdir -p ~/respaldos
sudo -u postgres pg_dump -Fc solaluminios_prod > ~/respaldos/antes_del_corte_$(date +%F_%H%M).dump
ls -lh ~/respaldos/
sudo -u postgres psql -c "SELECT pg_get_userbyid(datdba) AS dueno, pg_encoding_to_char(encoding) AS codificacion, datcollate, datctype, datlocprovider FROM pg_database WHERE datname = 'solaluminios_prod'"
sudo -u postgres psql -c "SELECT s.setconfig FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = 'solaluminios_prod'"
```

**2. Renombrar y crear la nueva** con los datos anotados. Si `datlocprovider` no
es `c`, o el usuario del API no es el dueño, este paso cambia. Si hubo
`setconfig`, repetirlo con `ALTER DATABASE … SET`.

```bash
sudo -u postgres psql -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'solaluminios_prod' AND pid <> pg_backend_pid()"
sudo -u postgres psql -c "ALTER DATABASE solaluminios_prod RENAME TO solaluminios_pruebas"
sudo -u postgres psql -c "CREATE DATABASE solaluminios_prod WITH OWNER = \"DUENO\" TEMPLATE = template0 ENCODING = 'CODIFICACION' LC_COLLATE = 'COLLATE' LC_CTYPE = 'CTYPE'"
```

**3. Llenar**, en `/srv/solaluminios/apps/api`. Correr `structure:copy` primero
sin `--apply` y revisar la lista. `--exclude-branch` y `--exclude-location` se
repiten por código.

```bash
pnpm exec prisma migrate deploy
pnpm catalog:import --apply
pnpm catalog:import --file prisma/data/catalog-accessories.csv --apply
pnpm structure:copy --from solaluminios_pruebas --exclude-branch CODIGO --apply
```

**4. Administrador** (la clave no se ve ni queda en el historial) e iniciar:

```bash
read -rp 'Nombre: ' BOOTSTRAP_ADMIN_NAME
read -rp 'Usuario: ' BOOTSTRAP_ADMIN_USERNAME
read -rp 'Correo (opcional): ' BOOTSTRAP_ADMIN_EMAIL
read -rsp 'Contraseña (12 a 128): ' BOOTSTRAP_ADMIN_PASSWORD; echo
export BOOTSTRAP_ADMIN_NAME BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
node dist/scripts/create-admin.js
unset BOOTSTRAP_ADMIN_NAME BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
sudo systemctl start solaluminios-api
```

**5. En la app:** proveedores y el de China, usuarios con su ubicación,
supervisor, precios y avisos en cada celular. Las migraciones ya crean las
sucursales y ubicaciones reales: revisar que `structure:copy` no las duplique (se
niega a aplicar si el destino ya tiene estructura; se ensayó antes de esas
migraciones).

**Volver atrás:** detener, cerrar conexiones, renombrar `solaluminios_prod` a
`solaluminios_corte_fallido` y `solaluminios_pruebas` a `solaluminios_prod`, e
iniciar. Conservar la base vieja y el respaldo al menos un mes.

---

## Detalles que muerden

- **No ejecutar `prisma format`:** reescribe todo el esquema. No usar `db push`.
- **Migraciones aplicadas:** no se tocan, ni sus comentarios (cambia su
  verificación). 24 todavía citan documentos viejos.
- Prisma ejecuta cada sentencia de una migración por separado: lo que deba ser
  todo o nada va en un bloque `DO`.
- Un valor nuevo de enum no se usa en la misma transacción: comparar
  `type::text`.
- **Fin de línea:** `OrderView.tsx` está en CRLF y el resto en LF. Revisar
  `git diff --cached --stat` antes de cada commit.
- **No iniciar `api` y `api-test` a la vez:** los dos recompilan `dist`.
- «Internal server error» en local suele ser una migración sin aplicar;
  «Cannot POST», un API viejo sin reiniciar.
- e2e sin `--maxWorkers=4` agota conexiones (P2037). Con carga puede salir un
  503 intermitente: repetir el archivo solo.
- **Pruebas e2e en paralelo:** comparten base. No borrar ni cambiar datos de todo
  el sistema: el administrador más antiguo lo crea `global-setup.ts`; quien
  cambie el «proveedor de China» usa `useChinaSupplierSetting`; los códigos de
  chip de dos letras se reparten (D_ y E_). La base local, con datos viejos,
  esconde estos choques: probar con una vacía.
- La base de pruebas tiene de más `packing_lists.extraChipDates` y datos viejos:
  no afectan.
- `pg` avisa «client.query() when the client is already executing»: viene de
  Prisma 7.8 y no afecta.
- `markupPercent` admite hasta 99.999,9999 %.
- `pnpm audit --prod` deja 4 avisos: `deepmerge-ts` y `@hono/node-server`
  (herramientas de Prisma), `unzipper` y `uuid` (ExcelJS).
- `npm view` falla aquí por `devEngines`: usar pnpm. En PowerShell puede hacer
  falta `pnpm.cmd`.

## Seguridad y concurrencia

**Roles e IDOR (16/10/2026).** No se logró acceso ajeno a tareas ni saltar
permisos. **Bodega puede operar cualquier ubicación:** no hay aislamiento por
sucursal en inventario; si se exige, hay que revisar cada consulta y operación.
Una ruta GET nueva sin `@Roles` la lee casi cualquiera: declararlo siempre.

**Concurrencia (20/10/2026).** Carreras de registro, salida, traslado, ajuste e
idempotencia, 20 rondas cada una, y carga de 5 a 25 usuarios: sin saldos
negativos ni descuadres. Quedó así:

- Cada operación bloquea la fila, relee el saldo y usa `operationKey`: misma
  clave y datos devuelve lo guardado; con otros datos, 409.
- Un bloqueo o falla pasajera responde **503 reintentable**, sin aplicar nada.
  La pantalla conserva la clave si el resultado es incierto.
- Editar catálogo compara `expectedUpdatedAt`. Una cotización todavía no: gana
  el último que guarda.
- Las pantallas no se actualizan solas (tareas y respuestas, cada minuto). Los
  límites por IP están en memoria: valen para una sola instancia.
- Las e2e se niegan a correr si la base no termina en `_test`.

**QA externo (27/11/2026).** SEC-01: un vendedor lograba más de 3 % sin permiso.
SEC-02: al crecer la base, el descuento global quedaba autorizado con un
porcentaje mayor. Ambos corregidos y con pruebas. Sin corregir: edición
simultánea de cotizaciones, fechas de vigencia inexistentes por el API y doble
consulta de avisos en Ventas.

**Pruebas adversarias (17/12/2026).** Corregidos: cancelar con material
entregado, montos absurdos, sucursal contradictoria, saldo a favor de orden
cancelada, retal con sueltos y auditoría del interruptor. Sugerido y no hecho
para sueltos sin inventariar: tope, aprobación y aviso.

**Secretos.** Nunca se subió un `.env` ni una clave. Contraseñas con scrypt, JWT
HS256. Un token copiado sirve hasta 30 días: se corta cambiando la clave o
desactivando al usuario.

## Linea grafica

Fuente: `apps/web/src/index.css` y `App.css`. Marca WeTracking.

- **Marca:** aqua `#00FFD7`, azul `#1184E6`, cian `#00A5D7`, marino `#0B194F`.
  Fondo degradado `#1650C5 → #0B3A96 → #012468`; pantallas `#F4F6FA`.
- **Texto:** `#0B194F`, `#283253`, `#5D6785`; enlaces `#0D6FC4`.
- **Estados** (fondo / borde): éxito `#E8FBF7` / `#00B8A0`, aviso `#FFF8E5` /
  `#E0A526`, error `#FFF1F1` / `#E5484D`, información `#EDF5FD` / `#1184E6`.
- **Letra:** Uni Neue (cae a Nunito Sans) y Nunito Sans 15 px; chips en Consolas.
  Radio 10 px.
- **Componentes** en `components/ui.tsx`; logo `BrandLogo`; guía `.guide-*`.
- **Bodega primero en celular (375 px):** textos grandes, una acción por tarea,
  sin desplazamiento lateral.
- **Símbolos permitidos:** ✓ ⛔ ⚠️ 🖐 🏷. No usar 📦 ni ✂️ ni agregar otros sin
  preguntar.
- **Tono:** español de Colombia, instrucciones directas. Se dice «chip», no EPC.

## Manuales

En `docs/manual/`: Ventas y Bodega (versión 2, 16/12) y Lectura masiva (03/12),
cada uno en HTML y PDF. Sin datos reales. Para regenerar un PDF, desde la raíz:

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --no-pdf-header-footer --user-data-dir="$env:TEMP\edge-manual" --virtual-time-budget=8000 --print-to-pdf="$PWD\docs\manual\Manual-Ventas.pdf" "file:///$($PWD.Path -replace '\\','/')/docs/manual/manual-ventas.html"
```

**Capturas** (Git Bash, con el API compilado). `demo-db.mjs` solo acepta bases
`solaluminios_ensayo*`:

```bash
H=docs/manual/herramientas
D=solaluminios_ensayo_manual
node $H/demo-db.mjs sql postgres "CREATE DATABASE $D TEMPLATE = template0 ENCODING = 'UTF8'"
node $H/demo-db.mjs run $D pnpm exec prisma migrate deploy
node $H/demo-db.mjs run $D pnpm catalog:import --apply
node $H/demo-db.mjs run $D pnpm catalog:import --file prisma/data/catalog-accessories.csv --apply
node $H/seed-manual.mjs base
# Iniciar «api-manual» (3101) y «web-alt» (5174) de .claude/launch.json
node $H/seed-manual.mjs http
node $H/driver.mjs &               # Edge sin ventana, 127.0.0.1:9444
bash $H/m.sh viewport '{"width":1280,"height":800,"scale":1.5,"mobile":false}'
bash $H/m.sh goto http://localhost:5174/
bash $H/m.sh shot nombre "main .card" 16   # sin selector: pantalla completa
bash $H/m.sh quit
# Al terminar
node $H/demo-db.mjs sql postgres "DROP DATABASE $D"
rm $H/seed-manual.json
```

`m.sh eval` ejecuta JavaScript con las ayudas de `window.__m` (`set`, `pick`,
`click`, `nav`, `byText`, `field`, `top`, `until`, `sleep`). Celular: 390×844,
escala 2, `mobile: true`. `demo-api.mjs` prepara estados por el API. Las claves
de demostración quedan en `seed-manual.json`, que no va a Git; las capturas, en
`out/`, y las elegidas se copian a `img/`.

## Forma de trabajar

- Siempre en español claro: el usuario no programa. Cambios grandes, por partes y
  con preguntas cerradas, la recomendada primero.
- Verificar con pruebas y en el navegador antes de decir que funciona, con la
  base de pruebas y datos con sufijo propio que se borran por ID exacto.
- **Commit, push y despliegue solo cuando el usuario lo pide.**
- Datos personales de clientes, nunca en el repositorio. Claves, nunca en el
  chat.
- Reglas para el código: `AGENTS.md`.

**Del Excel histórico y la fase 2**, aún vigente: los saldos viejos vienen por
ubicación, no por paquete, con negativos y códigos especiales; no se suman a un
conteo físico sin conciliar. Stock esperado no es disponible, ubicación planeada
no es confirmada y una lectura de antena no es un movimiento.

---

## Cronologia

### Octubre de 2026

- **13:** proyecto recibido con usuarios, catálogo y ubicaciones. Familias,
  registro de paquetes, salidas, traslados, ajustes, historial y primera web.
- **14:** ingreso y diseño adaptable a celular. «EPC» pasa a «chip» en pantalla.
- **15:** lista de registro con guardado definitivo; primera revisión de
  seguridad (bloqueo por cuenta, cabeceras, último administrador).
- **16:** tareas. Auditoría de roles.
- **20:** administración de catálogo y usuarios. Auditoría de concurrencia; las
  pruebas dejan de usar la base de desarrollo.
- **21–22:** marca WeTracking. Lectura masiva y distancia de lectura con Chafon.
- **26:** PWA y avisos push. Origen, proveedores, compras, lotes, cotizaciones,
  órdenes, reservas, despachos y lectores fijos.
- **27:** precio ligado a la línea de compra; PDF; contenido de lotes;
  concurrencia de reservas.
- **29:** compra en el orden de la factura; forma y estado de pago; ajustes al
  prerregistro China.
- **30:** paquetes abiertos y sueltos. Descuento global con autorización.

### Noviembre de 2026

- **04:** precio manual con autorización. Ventas por vendedor.
- **06:** buscador de clientes. Catálogo real de 218 referencias.
- **12:** almacenes sin pasillos y traslado múltiple. QA: doble clic, tope de
  descuento por renglón, separador de miles, NIT repetido.
- **13:** forma de pago al convertir. Aviso al vendedor cuando le responden.
- **17:** Detal y Ventanería, solicitudes a bodega, Excel de comisiones y
  catálogo de accesorios.
- **18:** rol Facturación, disponibilidad por ubicación, **primer despliegue
  documentado en producción** (20 migraciones), guía de base limpia, manuales de
  Ventas y Bodega.
- **20:** cambio de computador; proyecto en `C:\dev\Aduvidrios`.
- **24:** rol Accesorios y canastas; pagos mixtos, abonos y cuentas de
  transferencia; buscador de familia.
- **25:** devoluciones con saldo a favor. Decimales al escribir pesos.
- **27:** ingreso por usuario y cédula. SEC-01 y SEC-02. Venta sin inventario
  (piloto, luego retirada).

### Diciembre de 2026

- **01:** chips serializados. Administrador limitado.
- **02:** compra y venta de accesorios, «Ventas y accesorios». Sucursales
  Solualuminios y Siberia, pasillos sin burros. Códigos T→D y U→C.
- **03:** registro masivo por pasillo, nueva interfaz, Recepción China oculta y
  manual de Lectura masiva.
- **04:** chip de la SLU82.
- **07:** recargar no cierra la sesión. Revisión de teclados en celular.
- **10:** packing list contra chips, con cierre.
- **11:** 12 burros por pasillo, sesión sin cierre por tiempo, avisos de chips en
  la venta sin inventario.
- **12:** quincenas mezcladas en el packing list.
- **14:** traslados con burro, pasillo «Por ubicar», anular registro y buscar
  chip.
- **15:** compra desde Excel; señal en dBm reales; IVA incluido en China y en el
  precio manual.
- **16:** compra de contenedor; inventario sin chip y retiro de la venta sin
  inventario; 491 clientes en producción; guía clara de despacho; ventas sin
  origen y por sucursal; venta por medida (4 partes); pagos con Redeban.
- **17:** IVA fijo de 19 % y Ventas primero en Inicio. Pruebas adversarias.
  Precios sin chip y accesorios sin chip. Un solo paquete o lugar cuando alcanza
  (la OV-000007 pidió 3 + 3 habiendo uno de 6). Almacén con paquetes cerrados.
  Sueltos sin inventariar.
- **18:** 7 de agosto como destino. «Por ubicar» se llama «Almacén». Distancia de
  lectura en el despacho. Solicitudes con paquetes reservados y sobrante al
  almacén (por la OV-000017). Paquete incompleto (creado y quitado de pantalla) y
  quitar renglón.
- **19:** error 500 de accesorios sin chip por un costo muy bajo. Pistola
  Bluetooth en Solicitudes.
- **22:** botón «Atrás». Inicio de la estabilización: error 500 de compras,
  librerías de 28 a 4 avisos, pruebas en GitHub, respaldo diario instalado, 38
  pruebas de pantalla (14 reglas dañadas a propósito, 14 detectadas) y texto
  falso corregido en «Nueva solicitud». Toda la documentación de `docs/` queda en
  este archivo, con lo vigente de `README-VENTAS-DESPACHOS.md`. Corregidas tres causas
  de fallas intermitentes en las pruebas de GitHub. Retirados unos 2.700
  renglones sin uso (producción tenía 0 chips prerregistrados sin recibir). `sales.service.ts`
  (2.338 líneas) y `QuoteView.tsx` (1.755) divididos sin cambiar su código. Otras 34 pruebas de pantalla
  (orden y devoluciones; 29 reglas dañadas, 29 detectadas) y texto falso
  corregido al cancelar una orden. Cambios ligeros del cliente: accesorios con
  lado desde el Excel, 1.000 paquetes por traslado para el administrador y PDF con
  el nombre del cliente y la fecha (día y mes); filtros de referencia y color en
  Resumen, colores Anolok y N/A solo para accesorios, y referencia que se escribe
  para buscar en todas las pantallas. «Deshacer este cargue» de accesorios sin
  chip: el del 19/12 en producción (`SIN-CHIP-20261219-869B61E7`, 100 registros,
  13.132 unidades) quedó con proveedores, lados y colores mal escritos. El Excel
  corregido se ensayó completo (117 accesorios, 13.139 unidades): fallaba por
  precios con centavos y sugería 4MM por 6MM; corregido. Lote ligero terminado
  (21, 22, 34, 35, 37, 42, 44, 48): ver «Reglas vigentes»; filtros de color en
  Compras, de familia, referencia y color en Precios de venta, y de categoría en
  Referencias.
- **23:** siete cambios pequeños del cliente (7, 8, 13, 25, 27, 30, 41): ver «Reglas
  vigentes». Salida masiva. Evaluación: aguanta
  40.000 paquetes y 20.000 órdenes; pendiente que cada renglón de cotización no
  vuelva a cargar el catálogo (105 consultas con 20 renglones; límite 600/min por
  IP) y comprimir el JavaScript en nginx. **Lectura en despachos** (DES-000010,
  cinco renglones iguales de T101): solo aceptaba los paquetes en un orden y decía
  «reservado para otra orden». Causa: la lectura iba al primer renglón pendiente y
  lo reservado para otro renglón del mismo despacho contaba como ajeno. Al
  probarlo apareció otro bloqueo: un paquete para dos renglones solo cabía en uno
  (y abierto daba 409 siempre), por el índice único de `dispatch_picks`; de ahí la
  migración. Probadas las 120 combinaciones de cinco paquetes, dos pistolas a la
  vez, sustituciones, cancelar, confirmar y un despacho ya empezado.
  **Puntos 1, 2 y 28 del cliente:** otro paquete en solicitudes, «Atrás» sin perder
  lo buscado, y forma y método de pago separados. De los 50 van 26 hechos.
- **24:** tras una ronda de pruebas por roles, corregidos el estado «Pagada» a
  mano, el saldo a favor al cancelar una orden con devolución (además, el que
  volvía no se podía usar), la anulación de paquetes que venían del inventario
  sin chip y las solicitudes a bodega tras quitar una lectura equivocada.
- **28:** nueve correcciones más de esa ronda. Aprobar o convertir una cotización
  que cambió; repetir una clave con otros datos respondía «guardado» (ahora 409,
  con la huella en `operation_fingerprints`); saldo a favor de «Mostrador»;
  devoluciones de un paquete que ya está en otra sucursal y de órdenes con
  accesorios; y en despachos, sueltos que no aparecen, faltantes sin tarea en la
  guía, material sin chip que frenaba un paquete con chip y confirmar algo distinto
  de lo mostrado. Color de chip C6 = Brillo.
- **28 (b):** ocho correcciones más, sin migración: origen y proveedor fuera de las
  respuestas a quien no es administrador; el conteo corregido de un paquete asignado
  a una solicitud viaja completo; ese paquete no se abre; novedad después de
  «recibido»; cancelar una orden mixta con accesorios devueltos; paquete compartido
  que vuelve cerrado; «Corregir reparto»; y valores cortados en el celular.
- **28 (c):** chip de la SA326: `0EA326`.
- **29:** filtro «Chip» (con chip / sin chip) en Paquetes e Inventario, y columna
  «Sin chip» en Inventario. Sin migración.

---

## Documentos anteriores

Los originales completos siguen en Git, en el commit `8587d965`. Por ejemplo:

```powershell
git show 8587d965:docs/devoluciones.md
```

| Documento | Ahora en |
| --- | --- |
| `reglas-vigentes` | [Reglas vigentes](#reglas-vigentes) |
| `next-task`, `estado-proyecto` | [Estado y pendientes](#estado-y-pendientes) |
| `project-context` | [Qué es](#que-es), [Roles](#roles), [Arquitectura](#arquitectura), [Entornos](#entornos-y-comandos) |
| `development-status`, `archivo/bitacora-hasta-2026-12-16` | [Cronología](#cronologia) |
| `accesorios-fase-1` | [Canastas de accesorios](#canastas-de-accesorios) |
| `accesorios-venta` | [Venta de accesorios](#venta-de-accesorios) |
| `accesorios-sin-chip` | [Accesorios sin chip](#accesorios-sin-chip) |
| `administrador-limitado` | [Administrador limitado](#administrador-limitado) |
| `almacen-paquetes-cerrados`, `pasillo-por-ubicar`, `pasillos-sin-burros` | [Pasillos y almacén](#pasillos-y-almacen) |
| `anular-registro` | [Anular registro](#anular-registro) |
| `auditoria-qa-2026-11-27`, `concurrency-audit`, `roles-permissions-idor-audit` | [Seguridad y concurrencia](#seguridad-y-concurrencia) |
| `buscar-chip`, `teclados-celular` | [Lectura con la pistola](#lectura-con-la-pistola) |
| `carga-clientes` | [Clientes](#clientes), [Cargar clientes](#cargar-clientes) |
| `chips-serializados`, `registro-masivo-serializado` | [Chips serializados](#chips-serializados) |
| `compra-contenedor` | [Compra de contenedor](#compra-de-contenedor) |
| `compras-excel`, `refinamiento-registro-precios` | [Compras y precios de venta](#compras-y-precios-de-venta) |
| `devoluciones` | [Devoluciones](#devoluciones) |
| `inventario-sin-chip`, `precios-sin-chip` | [Inventario sin chip](#inventario-sin-chip) |
| `packing-list` | [Packing list](#packing-list) |
| `pagos-mixtos` | [Pagos](#pagos) |
| `solicitudes-a-bodega` | [Solicitud de materiales](#solicitud-de-materiales) |
| `sueltos-sin-inventariar` | [Sueltos sin inventariar](#sueltos-sin-inventariar) |
| `usuarios-y-contrasenas` | [Usuarios y contraseñas](#usuarios-y-contrasenas) |
| `venta-sin-inventario`, `ventas-por-sucursal` | [Órdenes y reservas](#ordenes-y-reservas) |
| `ventas-por-medida`, `ventas-por-medida-partes-3-4` | [Venta por medida](#venta-por-medida) |
| `deploy/base-limpia` | [Base limpia](#base-limpia) |
| `deploy/respaldo-diario` | [Respaldo diario](#respaldo-diario) |
| `manual/README`, `manual/herramientas/README` | [Manuales](#manuales) |
| `README-VENTAS-DESPACHOS` (en la raíz) | [Lectores fijos](#lectores-fijos), [Entornos](#entornos-y-comandos) |

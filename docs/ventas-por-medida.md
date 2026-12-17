# Ventas por medida (perfiles de 6 m) y modalidad Retal: plan y estado

Documento vivo. Se actualiza al terminar cada paso. Última actualización:
16/12/2026 (partes 1 y 2 en main; partes 3 y 4 completas en rama local).

## Lo que pidió el usuario

> Todos los perfiles miden 6 m. En detal lo mínimo es 3 m; en ventanería se
> pueden llevar desde 1 m. No se cobra todo el perfil si solo lleva una
> parte: el vendedor pone la medida y se cobra el proporcional. A estos
> perfiles se les pierde la trazabilidad: es como si se hubieran vendido
> completos. Además de ventanería y detal habrá «retal», que no descuenta
> inventario: es para un pedazo encontrado por ahí, con precio proporcional
> sobre el precio normal. En el despacho, si la orden tiene un perfil de
> menos de 6 m, el bodeguero dice si lo sacó de tira (paquete o suelto) o de
> retal.

Y después (16/12/2026):

> En detal no se puede vender menos de 3 metros, y en ventanería menos de 1
> no se puede. Esta regla de la venta por metros no aplica para las
> referencias S369 y S351. Todos los perfiles miden 6 m por defecto: los
> vendedores no tienen que poner esto.

## Reglas (decididas por el usuario)

| Tema | Regla |
| --- | --- |
| Largo de un perfil | Siempre 6 m. Es el valor por defecto: el vendedor **no** escribe nada si vende perfiles completos. |
| Medida | Solo si vende una parte: metros con decimales (hasta centímetros), máximo 6 m. |
| Mínimo en Detal | 3 m. Menos de 3 m no se puede vender en Detal. |
| Mínimo en Ventanería | 1 m. Menos de 1 m no se puede vender en Ventanería. |
| Excepciones | **S369** (Zócalo 9 cms) y **S351** (Zócalo 10 cms) no se venden por metros: solo perfiles completos de 6 m. |
| Precio | Proporcional: precio del perfil × medida ÷ 6 (luego descuentos e IVA como hoy). Vale también para el precio manual. |
| Pieza «de tira» | Se descuenta el perfil **completo** del inventario; el sobrante no se rastrea. |
| Retal | No descuenta inventario, ni en la venta ni cuando el bodeguero dice «de retal». |
| Reserva de una pieza (Detal/Ventanería) | Al confirmar se reserva un perfil entero por pieza; si el bodeguero dice «de retal», ese perfil se libera. |
| Accesorios | No cambian: se venden por unidades, sin medida. |

## Diseño propuesto

- **Renglón**: cantidad de piezas + medida por pieza (`lengthMeters`; vacío
  = perfil completo de 6 m). En pantalla el campo «Medida (m)» viene en 6 y
  solo se cambia para vender una parte. Ejemplo: «2 piezas de 3,5 m».
- **Excepciones por referencia**: una marca en la referencia, «Se vende por
  metros» (por defecto sí). La migración la apaga para S369 y S351;
  administración puede cambiarla en Referencias. Con la marca apagada el
  campo de medida no aparece y la API rechaza una medida distinta de 6 m.
  (Alternativa más simple, si el usuario lo prefiere: lista fija en el
  código. Se recomienda la marca para no tocar código si cambian.)
- **Precio de la pieza** = precio habilitado (o manual) del perfil × medida
  ÷ 6, redondeado al centavo; subtotal = precio de la pieza × piezas. El
  precio que guarda el renglón sigue siendo el del perfil completo, para
  poder mostrar ambos.
- **Retal** = tercera modalidad de la cotización (junto a Detal y
  Ventanería). Sus renglones son pedazos (menos de 6 m), sin reserva ni
  salida de inventario. Al confirmar la orden, la bodega de la sucursal
  recibe la tarea de entregarlos y los marca entregados (sin leer chips).
  Se reutiliza la entrega que usaba la antigua «venta sin inventario»
  (`apps/api/src/modules/sales/untracked-delivery.service.ts`, renglones
  `stockTracked: false`, tarea `UNTRACKED_DELIVERY`).
- **Despacho** (Detal/Ventanería con piezas de menos de 6 m): en la guía, el
  renglón pide decidir cuántas piezas salen «de tira» (se preparan como hoy:
  leer paquete o retirar sueltos, 1 perfil por pieza) y cuántas «de retal»
  (no se prepara nada; se libera su reserva). Sin esa decisión no se puede
  confirmar la salida.
- **Devoluciones** de piezas cortadas: devuelven el dinero, pero no vuelven
  al inventario (no tienen trazabilidad).
- **PDF y Excel**: muestran la medida («2 × 3,50 m») y el precio de la pieza.

## Plan por partes

### Parte 1 — Medida y precio proporcional en cotización y orden · HECHA (42364eea)

Qué se hizo:

- **Migración** `20261216200000_sale_by_length`: `lengthMeters`
  (Decimal 4,2; null = perfil completo) en `quote_lines` y
  `sales_order_lines`, con CHECK 0 < medida < 6; `soldByLength` (por
  defecto true) en `references`, apagada para **S369** y **S351**. Aplicada
  en la base local de desarrollo y en la de pruebas.
- **API**:
  - `pricing.ts`: `PROFILE_LENGTH_M` (6), `MIN_PIECE_LENGTH_M` (Detal 3,
    Ventanería 1), `piecePrice` (precio × medida ÷ 6, al centavo) y
    `lineAmounts` con la medida;
  - `QuoteLineDto.lengthMeters` (opcional); validación `pieceLength` en
    `sales.service.ts`: 6 o vacío = completo; solo perfiles; la referencia
    debe venderse por metros; mínimo por modalidad; máximo 6; 2 decimales.
    Mensajes: «Renglón N: en Detal la medida mínima es 3 m», «… se vende solo
    en perfiles completos de 6 m», «la medida máxima es 6 m», «máximo 2
    decimales»;
  - la orden copia la medida; el recálculo tras corregir precios manuales la
    usa; la autorización de un precio manual incluye la medida;
  - `GET /sales/price` devuelve `soldByLength`;
  - catálogo: `PATCH /catalog/references/:id` acepta `soldByLength`
    (solo administración);
  - PDF: precio de cada pieza y «Piezas de 3,50 m» en la descripción;
    Excel: columnas «Cantidad (piezas)», «Medida (m)» y «Precio del perfil
    de 6 m».
- **Web**:
  - cotización: campo «Medida por pieza (m)» vacío por defecto (= 6 m), solo
    para perfiles que se venden por metros; avisos de mínimo; la cantidad
    pasa a llamarse «Piezas»; «Cada pieza de 3,50 m vale el 58,3 % del
    perfil: $15.166,67 sin IVA» y el precio de la pieza con IVA; no deja
    guardar con una medida inválida; si la referencia es solo completa y
    había medida, botón «Vender perfiles completos»;
  - cotización guardada y orden: «2 × 3,50 m»; en la cotización, «Unitario»
    dice «por perfil de 6 m · pieza $…»; la solicitud de precio manual
    muestra la medida;
  - Administración → Referencias: columna «Venta por metros» («Sí» o «Solo
    perfil completo») y casilla «Se vende por metros» al editar.
- **Reserva**: sin cambios: cada pieza reserva un perfil entero (la cantidad
  del renglón).
- **Pruebas**: unitarias de `piecePrice`/`lineAmounts` (123/123 en total);
  nueva `test/sales-by-length.e2e-spec.ts` (5); suite e2e completa 341
  pruebas (la única falla fue `sales-dispatch` #8, que compara exacto la
  respuesta del precio y ahora incluye `soldByLength`; se actualizó y pasó
  27/27). Revisado en el navegador.

PDF real y manual revisados en la parte 4. Falta:

- Confirmar con el usuario que la marca editable (y no una lista fija) es lo
  que quiere para S369/S351 (se implementó la marca, que era la recomendada).

### Parte 2 — Modalidad Retal · HECHA (42364eea)

Decisiones (propuestas por Claude y aplicadas al decir el usuario «sigue»;
se pueden cambiar): el Retal acepta **cualquier medida de más de 0 y menos
de 6 m**; se confirma **escogiendo sucursal** y la **bodega de esa sucursal
marca la entrega**. Además: solo perfiles (no accesorios), las referencias
«solo perfil completo» (S369, S351) tampoco se venden como retal, y no lleva
mano de obra.

Qué se hizo:

- **Migración** `20261216210000_sale_type_offcut`: valor `OFFCUT` en el
  enum `SaleType`. Aplicada en la base local y en la de pruebas.
- **API**:
  - `pricing.ts`: mínimo del Retal 0,01 m; `SALE_TYPE_NAME` (Detal,
    Ventanería, Retal) para los mensajes;
  - `pieceLength`: en Retal la medida es obligatoria y menor de 6 m («en
    Retal escribe la medida del pedazo, menos de 6 m»);
  - `saleOf`: ensamble e instalación solo en Ventanería;
  - al convertir, los renglones de una cotización Retal quedan
    `stockTracked: false`: no se reservan ni se despachan;
  - al confirmar (con sucursal), `untracked-delivery.service.ts` crea la
    tarea «Entregar retal · OV-…» con «pedazos de N m» para un bodeguero de
    la sucursal (ahora por sucursal, no por bodega); al marcarla
    entregada la orden queda **completada**; el inventario no se mueve;
  - Excel: la modalidad sale como «Retal»; el despacho rechaza renglones de
    retal con un mensaje claro.
- **Web**:
  - cotización: tercera modalidad «Retal» («Pedazos encontrados sueltos:
    precio proporcional a la medida; no descuenta inventario»); sin
    accesorios en el selector; medida obligatoria (ejemplo «1,5»); la
    cantidad se llama «Pedazos»; sin disponibilidad; aviso «No se reserva ni
    descuenta inventario: bodega entrega el pedazo y lo marca como
    entregado»;
  - orden: insignia «Retal» en el renglón, texto de confirmación propio y
    estado «Confirmada (por entregar)» en vez de «Reservada»;
  - lista de ventas: insignia «Retal».
- **Pruebas**: caso nuevo en `test/sales-by-length.e2e-spec.ts` (6/6):
  medida obligatoria, 6 m rechazado, mano de obra rechazada, precio
  proporcional, orden sin reservas, tarea a bodega con el texto del retal,
  sin despacho, entrega que completa la orden y stock intacto. Suite e2e
  completa: **342/342** (50 archivos). Revisado en el navegador.

Qué falta de esta parte: nada propio; las devoluciones de retal se verificaron
en la parte 4.

### Parte 3 — Despacho: «de tira» o «de retal» · HECHA (en main, sin push)

Decisiones aprobadas el 16/12/2026. En Detal y Ventanería, por cada renglón
con medida, el bodeguero autorizado de la sucursal o el administrador
escribe cuántas piezas salen de retal. Sin valor predeterminado: 0 significa
todo de tira. Se calcula el resto sobre la cantidad de **este despacho**.
Los perfiles completos, accesorios y la entrega de la modalidad Retal no cambian.

- Ejemplo: 3 piezas de 3,50 m, 1 de retal. Al confirmar la orden se reservan
  3 perfiles; al guardar se libera 1 y se preparan 2. Al confirmar salen 2
  perfiles completos y se entregan 3 piezas. No se recalcula el precio ni
  se crea inventario de sobrantes. Si todo es retal se confirma sin lectura.
- Se puede cambiar antes de confirmar. Si sobran preparados, el operador
  los reduce o quita primero en «Corregir cantidades». No se deshace una
  apertura física. Si hacen falta perfiles se vuelven a reservar; si otra
  orden los ocupó se rechaza la operación entera. Al cancelar un despacho
  de una orden confirmada se intenta recuperar la reserva; si otra orden ya
  tomó ese material, el despacho se cancela igual y la orden vuelve a
  «pendiente de abastecimiento» sin nada reservado (corrección del
  17/12/2026; antes la cancelación quedaba bloqueada).
- Auditoría con responsable y distribución anterior/nueva, sin aviso extra.
  La orden suma únicamente distribuciones confirmadas. No se inventa la
  distribución de despachos históricos. Los abiertos deben decidir.
- Implementación y pruebas: entrada de la parte 3 en
  `docs/development-status.md`. Guía original y diferencias:
  `docs/ventas-por-medida-partes-3-4.md`.

### Parte 4 — Revisión completa · HECHA (en main, sin push)

- Las piezas cortadas, incluso en modalidad Retal, se reciben por cantidad
  y se reconocen económicamente sin devolver stock. No se permite EPC
  cerrado para esas piezas. Una tira entera sigue el flujo anterior.
- Se verificaron PDF reales de cotización y orden, Facturación, Excel y
  recepción de Retal en navegador. Ejemplos, cálculos y pruebas en la
  entrada de la parte 4 de `docs/development-status.md`.
- Manuales de Ventas y Bodega actualizados en HTML y PDF. La parte 4 no
  agrega migración. Para integrar ambas partes ver `docs/next-task.md`.

## Por confirmar con el usuario

- Retal: se aplicó «más de 0 y menos de 6 m» y confirmación por sucursal
  con entrega marcada por bodega (propuestas). Confirmar con el usuario.
- S369 y S351: se implementó la marca editable «Se vende por metros»
  (recomendada); confirmar que le sirve al usuario.

# Administrador limitado (acceso a costos)

Estado al **01/12/2026**: hecho en desarrollo. Falta desplegar la migración
`20261201150000_admin_cost_access`.

## Por qué

El Excel de roles pide un «administrador diferente a Gabi» que **no pueda
modificar valores ni tocar la sección de costos**. Gabi es la dueña. Los
demás administradores son familia o empleados.

Decisión del usuario (01/12/2026): «valores» son los **valores de compra** y
los **precios de venta habilitados**, porque ahí se ve cuánto se espera
ganar. Eso solo lo debe saber Gabi.

## Diseño

No es un rol nuevo. Es una marca en el usuario: `users.costAccess`.

- **`ADMIN` con `costAccess`:** la dueña. Ve y hace todo, como antes.
- **`ADMIN` sin `costAccess`:** administrador limitado. Hace todo lo
  operativo de un administrador, menos lo que aparece abajo.
- **Un CHECK** impide que un usuario que no es `ADMIN` tenga la marca. Al
  quitarle el rol de administrador a alguien, también pierde la marca.

Así siguen funcionando las más de 60 reglas del código que dicen «si es
`ADMIN`», sin revisarlas una por una.

**Migración:** `20261201150000_admin_cost_access`, aditiva.
- Agrega la columna con `false` por defecto.
- Marca con `true` a **todos los administradores que existen hoy**, para que
  nadie pierda acceso al desplegar.
- Agrega el CHECK `users_cost_access_admin_only`.

## Qué no puede hacer el administrador limitado

| Área | Restricción |
| --- | --- |
| Compras y costos | No ve compras ni sus valores. No las crea ni las confirma (`/purchases*`). |
| Precios de venta | No ve costo, margen ni precio habilitado. No los habilita (`/sale-prices*`). |
| Lista de precios (sin inventario) | No la ve ni la cambia (`/list-prices*`). |
| Lotes y procedencia | No los ve, porque muestran el costo del lote (`/lots*`). |
| Cotizaciones | Ve lo mismo que un vendedor: sin regla de precio, margen (`pricingPercent`) ni costo base (`costBasis`). |
| Precios manuales | Al guardarlos **no** quedan autorizados. Pide la autorización a un administrador con acceso a costos, como un vendedor. Tampoco puede responder esas solicitudes. |
| Usuarios | Gestiona todas las cuentas **menos las de administrador**. No crea administradores, no asciende a nadie a administrador y no da acceso a costos. |

**Lo que sí puede hacer** (decisiones del usuario, 01/12/2026):
- **Autorizar descuentos:** por renglón y global. La solicitud de descuento no
  muestra costos.
- **Todo lo demás de un administrador:** catálogo, proveedores, ubicaciones,
  ajustes, traslados, despachos, devoluciones, tareas, resumen y Excel de
  ventas. Ninguno de esos muestra costos.

**Lo que sigue viendo, igual que un vendedor:** el precio de venta de cada
renglón al cotizar. Sin precio no se puede vender, así que eso no cambia.

## La dueña

- **En Administración → Usuarios:**
  - ve en cada administrador si tiene acceso a costos o no;
  - con «Dar acceso a costos» o «Quitar acceso a costos» lo cambia;
  - el cambio aplica en la siguiente acción de esa persona, sin volver a
    iniciar sesión.
- **Protecciones:**
  - nadie cambia su propio acceso;
  - siempre debe quedar al menos un administrador activo con acceso a
    costos: el sistema no deja desactivar, quitar el rol ni quitar el acceso
    al último;
  - un administrador nuevo empieza **sin** acceso a costos.
- **Solicitudes de precio manual:** solo se le pueden enviar a un
  administrador con acceso a costos (`GET /sales/price-approvers`). Las
  solicitudes de descuento siguen yendo a cualquier administrador.

## API

| Cambio | Dónde |
| --- | --- |
| `@CostAccess()`: además del rol, exige `ADMIN` con `costAccess` | `auth/auth.metadata.ts`, `auth/roles.guard.ts`, `auth/cost-access.ts` |
| Compras, precios de venta, lista de precios y lotes | `supply/supply.controller.ts` |
| Aprobar y rechazar precio manual | `sales/sales.controller.ts` |
| `GET /sales/price-approvers` | `sales/sales.controller.ts` |
| Campos de costo de la cotización y autorización de precios manuales al guardar | `sales/sales.service.ts` (`hasCostAccess`) |
| Cuentas de administrador y `PATCH /users/:id/cost-access` | `users/users.service.ts`, `users/users.controller.ts` |
| `costAccess` en la sesión (`/auth/me` y login) | `auth/jwt-auth.guard.ts`, `auth/auth.service.ts` |

## Web

- **Administración:**
  - sin acceso a costos no aparecen Lotes y procedencia, Compras y costos,
    Precios de venta ni Lista de precios;
  - en Usuarios, las cuentas de administrador quedan de solo lectura;
  - el rol «Administrador» no aparece entre las opciones.
- **Cotización:**
  - el administrador limitado envía sus precios manuales a autorizar, como un
    vendedor;
  - la lista de quién autoriza muestra solo administradores con acceso a
    costos cuando hay precios manuales.

## Después de desplegar (producción)

1. Aplicar la migración con `prisma migrate deploy`.
2. Gabi entra a Administración → Usuarios y quita el acceso a costos a los
   demás administradores con «Quitar acceso a costos».

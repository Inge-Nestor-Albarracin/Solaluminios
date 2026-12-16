# Próxima tarea (actualizado el 16/12/2026)

Estado completo del proyecto, forma de trabajar con el usuario y línea
gráfica: `docs/estado-proyecto.md`. Plan en curso: `docs/ventas-por-medida.md`.
Bitácora: final de `docs/development-status.md`.

## Antes de empezar

1. Lee `AGENTS.md`, `docs/estado-proyecto.md` y `docs/ventas-por-medida.md`.
2. `git status` limpio y al día con `origin/main` (último commit conocido:
   `6d1e6cf6`; las partes 1 y 2 de ventas por medida están en un commit local
   posterior; si no las ves, pide al usuario que haga push). `docs/serializado/` es una carpeta local sin seguimiento: no
   la agregues.
3. Comprueba que existan los `.env` de `apps/api` (no los muestres).
4. Aplica las migraciones a la base local de desarrollo y a la de pruebas
   (`pnpm exec prisma migrate deploy` en `apps/api`; para la de pruebas,
   con `TEST_DATABASE_URL` como `DATABASE_URL`, o arrancando `api-test`, que
   lo hace solo).
5. Verifica: en `apps/api` `pnpm build`, `pnpm lint`, `pnpm test` y la e2e
   con `--maxWorkers=4` (última vez: 123/123 y 342/342 en 50 archivos); en `apps/web`
   `pnpm build`, `pnpm lint` y `pnpm test`.

## Estado: partes 1 y 2 hechas (commit local, sin push)

- **Parte 1** (medida por pieza, precio proporcional, mínimos 3 m Detal /
  1 m Ventanería, S369 y S351 solo completos con la marca «Se vende por
  metros»): migración `20261216200000_sale_by_length`.
- **Parte 2** (modalidad **Retal**: pedazos de menos de 6 m, precio
  proporcional, sin inventario, entrega marcada por bodega de la sucursal):
  migración `20261216210000_sale_type_offcut`.

Ambas probadas (e2e 342/342), revisadas en el navegador y con **commit local
(sin push)** el 16/12/2026. Detalle en `docs/ventas-por-medida.md` y en la
bitácora. Pendiente de la parte 1: abrir un PDF real con piezas.

## Tarea siguiente: Ventas por medida, parte 3 (despacho «de tira» o «de retal»)

**Guía detallada de las partes 3 y 4** (diseño, archivos, preguntas para el
usuario, pruebas y revisión): `docs/ventas-por-medida-partes-3-4.md`.

Regla del usuario: si la orden tiene un perfil vendido en pieza (menos de
6 m), el bodeguero dice si lo sacó **de tira** (paquete o suelto) o **de
retal**. Lo de retal no descuenta inventario.

Diseño propuesto (`docs/ventas-por-medida.md`):

- al confirmar la orden cada pieza reserva un perfil entero (ya funciona);
- en la guía del despacho (`apps/web/src/components/DispatchLineGuide.tsx`),
  un renglón con piezas pide cuántas salen de tira y cuántas de retal;
- en el API (`apps/api/src/modules/dispatch/dispatch.service.ts`), las
  piezas de retal liberan su reserva y no se preparan; las de tira se
  preparan como hoy (1 perfil por pieza); no se confirma la salida sin la
  decisión;
- decidir con el usuario si la decisión se puede corregir antes de
  confirmar.

## Después

- Parte 4: revisión completa (devoluciones de piezas y de retal, PDF, Excel,
  manual de ventas, e2e y navegador).
- Actualizar el manual de ventas y `docs/project-context.md`.

# Próxima tarea · 17/12/2026 · Validación en campo

Leer AGENTS.md, CLAUDE.md, docs/estado-proyecto.md y las entradas de
partes 3 y 4 antes de «Pendiente» en docs/development-status.md.
Reglas en docs/ventas-por-medida.md; el plan de partes 3 y 4 es histórico.

## Integración

Hecha el 17/12/2026: partes 3 y 4, Excel operativo y pagos mixtos están en
`main` (commit local; si no lo ves en `origin/main`, pide al usuario que haga
push). Además: IVA de venta fijo en 19 %, «Ventas» primero en el inicio y
reglas nuevas del Excel (solo referencias existentes, TECHO = burro 10,
medidas especiales omitidas). No subir docs/serializado/.

## Antes de entregar

1. Verificar el destino local de Prisma sin mostrar secretos. En apps/api
   ejecutar pnpm exec prisma generate, pnpm exec prisma migrate deploy
   y pnpm exec prisma migrate status. Hay 51 migraciones; la última es
   20261217120000_chipless_pricing. Revisar docs/pagos-mixtos.md y validar los nombres de las cuentas antes de desplegar.
   Usar una base independiente para TEST_DATABASE_URL.
2. En Android con lector, despachar 3 piezas de 3,50 m: declarar 1 de
   retal, preparar 2 tiras, confirmar y comprobar 3 entregas y 2 salidas
   de perfil. Devolver 1 pieza: reconocer su valor sin sumar stock.
   Probar también entrega de modalidad Retal desde Tareas sin lectura.
3. Confirmar con el cliente límites de Retal, entrega por sucursal y
   marca editable para S369/S351. Revisar manuales con Ventas y Bodega.
4. Producción queda a cargo del usuario. Verificar versión y destino,
   respaldar la base y comprobar el respaldo antes de migrar. Generar
   cliente y compilar la versión integrada; en ventana de mantenimiento
   aplicar migrate deploy y verificar migrate status antes de iniciar
   la API actualizada. Comprobar sesión, tareas, despacho y devoluciones.
   No se hizo push ni se modificó producción.

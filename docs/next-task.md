# Próxima tarea · Estabilización (desde el 22/12/2026)

Sin funciones nuevas hasta terminarla.

1. **En el servidor (usuario):** el respaldo diario ya quedó instalado. Falta probar una
   restauración: `docs/deploy/respaldo-diario.md`. Llevar una copia fuera del
   servidor.
2. **GitHub:** la primera corrida de «Pruebas» quedó en verde. Falta volver
   privado el repositorio, después de darle al servidor su llave de lectura.
3. **Pantallas:** cotización, despacho y solicitudes a bodega ya tienen
   pruebas (`apps/web/test`). Siguen orden de venta y devoluciones.
4. **Código sin uso:** proponer al usuario qué retirar (Recepción China,
   paquete incompleto). No borrar sin su visto bueno.
5. **Después:** dividir `sales.service.ts` y `QuoteView.tsx`, solo cuando un
   cambio los toque y con pruebas antes.

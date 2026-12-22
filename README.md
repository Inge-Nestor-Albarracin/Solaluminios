# Solaluminios · Inventario

Sistema de inventario por paquete con RFID, ventas, despachos y abastecimiento
para Solaluminios (perfiles de aluminio). Desarrollado por WeTracking.

- **Producción:** https://solualuminios.wetracking.co
- **Stack:** monorepo pnpm, con `apps/api` (NestJS + Prisma + PostgreSQL) y
  `apps/web` (React + Vite, instalable como PWA).

## Documentación

| Para | Leer |
| --- | --- |
| Todo sobre el proyecto: reglas, estado y pendientes, áreas, arquitectura, servidor e historia | [`docs/bitacora.md`](docs/bitacora.md) |
| Reglas para trabajar en el código | [`AGENTS.md`](AGENTS.md) |
| Abrir el proyecto con Claude Code en un equipo nuevo | [`START-HERE.md`](START-HERE.md) |
| Corte a base limpia en producción | [`docs/bitacora.md`](docs/bitacora.md#base-limpia) |
| Manuales de usuario (PDF) | [`docs/manual/`](docs/manual/) |

## Arranque rápido (desarrollo)

Los `.env` de `apps/api` no están en Git; copia los tuyos.
`apps/api/.env.example` muestra qué variables existen.

```powershell
pnpm install --frozen-lockfile
pnpm --dir apps/api exec prisma migrate deploy
pnpm --dir apps/api start:dev
pnpm --dir apps/web dev
```

Pruebas:
- `apps/api`: `pnpm test` y `pnpm test:e2e` (requiere `pnpm test:db:setup`
  la primera vez);
- `apps/web`: `pnpm test`.

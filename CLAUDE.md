@AGENTS.md

# Claude Code

Trabaja desde la raíz del monorepo (la carpeta que contiene `apps/api`,
`apps/web` y `pnpm-workspace.yaml`); no supongas una ruta fija de Windows.

Antes de implementar:
1. Lee en `docs/bitacora.md` las secciones «Reglas vigentes» (mandan) y
   «Estado y pendientes» (próxima tarea).
2. Del mismo archivo, consulta el área que vayas a tocar, «Detalles que
   muerden» y «Entornos y comandos».
3. Comprueba que lo que dicen corresponda con el repositorio local. Si no
   coincide, mandan el código y los resultados ejecutados: documenta la
   diferencia.

Responde al usuario siempre en español.

Mantén las decisiones del negocio, la autenticación y los permisos existentes.
Trabaja en la tarea que pida el usuario, o en la de «Estado y pendientes», sin
ampliar el alcance por tu cuenta. Al terminar, actualiza `docs/bitacora.md`:
una entrada corta en «Cronología», los pendientes y, si cambió una regla, esa
regla. No crees otros `.md` en `docs/`.

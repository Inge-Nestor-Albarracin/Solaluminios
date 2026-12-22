#!/bin/bash
# Daily backup of the production database, run by cron as «postgres»
# (docs/bitacora.md#respaldo-diario). The copy gets its final name only after
# pg_restore can read it, so a failed or cut dump never looks like a good one;
# old copies are deleted only after a new good one exists.
set -euo pipefail
umask 077

BASE="${BASE:-solaluminios_prod}"
CARPETA="${CARPETA:-/var/backups/solaluminios}"
CONSERVAR="${CONSERVAR:-14}"

archivo="$CARPETA/${BASE}_$(date +%F_%H%M).dump"
trap 'rm -f "$archivo.parcial"' EXIT

pg_dump -Fc "$BASE" > "$archivo.parcial"
pg_restore --list "$archivo.parcial" > /dev/null
mv "$archivo.parcial" "$archivo"

ls -1t "$CARPETA/${BASE}"_*.dump | tail -n +"$((CONSERVAR + 1))" | xargs -r -d '\n' rm --

echo "$(date '+%F %T') OK $(basename "$archivo") $(stat -c %s "$archivo") bytes"

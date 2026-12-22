# Respaldo diario de la base de producción

Guarda una copia comprobada cada noche a las 2:00 y conserva las últimas 14.

## Instalar (una vez, como root)

```bash
sudo install -d -o postgres -g postgres -m 700 /var/backups/solaluminios
```
```bash
sudo install -o root -g root -m 755 /srv/solaluminios/docs/deploy/respaldo-diario.sh /usr/local/bin/respaldo-solaluminios
```
```bash
echo '0 2 * * * postgres /usr/local/bin/respaldo-solaluminios >> /var/backups/solaluminios/respaldo.log 2>&1' | sudo tee /etc/cron.d/respaldo-solaluminios
```

## Probar ahora

```bash
sudo -u postgres /usr/local/bin/respaldo-solaluminios
```

Debe responder `OK`, el nombre y un tamaño mayor que cero.

## Revisar

```bash
sudo tail -5 /var/backups/solaluminios/respaldo.log
```

## Límites

- **La copia queda en el mismo servidor.** Si el servidor se pierde, se pierde
  también. Hay que llevar una copia afuera; no está hecho.
- Nadie recibe un aviso si falla: hay que mirar el registro.
- Un respaldo que nunca se ha restaurado no está probado. Restaurar en una
  base aparte (nunca sobre `solaluminios_prod`):

```bash
sudo -u postgres createdb solaluminios_restauracion
```
```bash
sudo -u postgres bash -c 'pg_restore --no-owner -d solaluminios_restauracion "$(ls -1t /var/backups/solaluminios/*.dump | head -1)"'
```
```bash
sudo -u postgres psql solaluminios_restauracion -c 'select count(*) paquetes from bundles'
```
```bash
sudo -u postgres dropdb solaluminios_restauracion
```

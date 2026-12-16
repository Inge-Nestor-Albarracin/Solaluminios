# Carga de clientes desde el software contable

Estado al **16/12/2026**: script listo y probado en la base de pruebas.
**Ejecutado en el servidor** (confirmado por el usuario el 16/12/2026). Recuerda borrar `/tmp/clientes.xlsx` del servidor si aún existe.

Pedido del usuario: subir al servidor los clientes del archivo «CLIENTES
SOLUALUMINIOS 2026.xlsx», exportado del software contable (hoja «Empresas y
personas»).

## Por qué un script y no una migración

- Una migración queda guardada en el repositorio (GitHub) y llevaría los
  datos personales de cada cliente: identificación, teléfono, correo y
  dirección.
- Además, una migración se aplica también en las bases de desarrollo y de
  pruebas, y no se puede deshacer.
- El script lee el Excel **en el servidor**. El archivo se copia allí y no
  entra al repositorio. Se ejecuta una vez, y repetirlo no duplica nada.

## Qué hace

- Lee las columnas del export:
  - Tipo Identificación e Identificación;
  - Primer Nombre ó Razón Social, Segundo Nombre, Primer y Segundo Apellido;
  - Tipo Tercero y Activo;
  - Dirección, Teléfonos, Email y Ciudad Dirección.
- **Nombre:** con NIT, la razón social; con CC o CE, nombres y apellidos
  juntos.
- **Dirección:** «dirección, ciudad», sin el departamento.
- **Teléfono:** los de relleno (1111111111, 0000000) quedan vacíos.
- **Correo:** el primero válido de la celda, en minúscula. Uno no válido queda
  vacío.
- **Deja fuera:**
  - el «Consumidor Final» genérico (222222222222);
  - las filas que no son de cliente;
  - una identificación repetida en el archivo.
- **No crea dos veces:** salta la identificación que ya existe en la
  aplicación, con la misma regla de la app (el número antes del dígito de
  verificación, solo letras y números), y el nombre que ya existe sin
  identificación.
- Guarda todo en una sola transacción, con una auditoría
  `CUSTOMERS_IMPORTED`, a nombre del administrador indicado.
- Solo imprime conteos y números de fila, nunca nombres, teléfonos ni
  correos.

## Pasos en el servidor

Después de desplegar (`git pull`, `pnpm install` y `pnpm build` en
`apps/api`):

1. Copiar el Excel al servidor, fuera del repositorio. Por ejemplo, a
   `/tmp/clientes.xlsx` con `scp`.
2. Revisar, sin guardar:

   ```bash
   cd /srv/solaluminios/apps/api
   pnpm customers:import --file /tmp/clientes.xlsx
   ```

3. Si los conteos están bien, guardar con un usuario administrador:

   ```bash
   pnpm customers:import --file /tmp/clientes.xlsx --by <usuario-admin> --apply
   ```

4. Borrar la copia: `rm /tmp/clientes.xlsx`.

## Prueba (base de pruebas, 16/12/2026)

- Revisión: 492 filas, 491 nuevas y 1 dejada fuera (consumidor final).
- Al guardar se crearon 491 clientes:
  - 491 con correo y con dirección;
  - 377 con teléfono (los demás tenían teléfonos de relleno);
  - todos activos;
  - nombre más largo: 73 caracteres (el límite es 150).
- Repetirlo no creó ninguno: «Ya existe un cliente con esa identificación».
- Los clientes, la auditoría y el usuario de prueba se borraron por ID: quedan
  0. La copia del Excel se borró.
- Pruebas unitarias de `customer-import.spec.ts`, con datos inventados.

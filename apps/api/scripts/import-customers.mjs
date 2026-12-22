// One-time load of the customers exported from the accounting software
// (docs/bitacora.md#clientes). Runs on the server, against the database of
// apps/api/.env (DATABASE_URL), with the compiled API (pnpm build first).
//
//   node scripts/import-customers.mjs --file "/ruta/CLIENTES.xlsx"               (revisa: no guarda)
//   node scripts/import-customers.mjs --file "/ruta/CLIENTES.xlsx" --by admin --apply
//
// - Only new customers are created: an identification already in the
//   application (same number without verification digit) is skipped, and
//   so is a name already there without identification. Running it again
//   creates nothing twice.
// - All in one transaction, audited (CUSTOMERS_IMPORTED) with the user given
//   in --by (an active administrator).
// - Prints counts and row numbers only, never names, phones or emails. The
//   Excel must not be added to the repository.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const file = option('--file');
const by = option('--by');
const apply = args.includes('--apply');
const stop = (message) => {
  console.error(`[clientes] ${message}`);
  process.exit(1);
};
if (!file) stop('Falta --file con la ruta del Excel de clientes');
if (apply && !by) stop('Para guardar indica --by con el usuario administrador que hace la carga');

// The server's configuration; an existing DATABASE_URL is never replaced.
dotenv.config({ quiet: true });
if (!process.env.DATABASE_URL) stop('Falta DATABASE_URL (ejecútalo desde apps/api, donde está el .env)');

const dist = (path) => new URL(`../dist/${path}`, import.meta.url).href;
let modules;
try {
  modules = await Promise.all([import(dist('modules/sales/customer-import.js')), import(dist('infrastructure/database/prisma.service.js'))]);
} catch {
  stop('No se encontró el API compilado: ejecuta primero «pnpm build» en apps/api');
}
const [{ readCustomersWorkbook, taxIdBase, nameKey }, { PrismaService }] = modules;

const parsed = await readCustomersWorkbook(readFileSync(resolve(file)));
if (parsed.errors.length > 0) stop(parsed.errors.join('. '));

const prisma = new PrismaService();
try {
  const existing = await prisma.customer.findMany({ select: { name: true, taxId: true } });
  const taxIds = new Set(existing.filter((c) => c.taxId).map((c) => taxIdBase(c.taxId)).filter(Boolean));
  const namesWithoutId = new Set(existing.filter((c) => !c.taxId).map((c) => nameKey(c.name)));
  const fresh = [];
  const already = [];
  for (const row of parsed.rows) {
    if (taxIds.has(taxIdBase(row.taxId))) already.push({ rowNumber: row.rowNumber, reason: 'Ya existe un cliente con esa identificación' });
    else if (namesWithoutId.has(nameKey(row.name))) already.push({ rowNumber: row.rowNumber, reason: 'Ya existe un cliente con ese nombre (sin identificación)' });
    else fresh.push(row);
  }

  console.log(`[clientes] Filas leídas: ${parsed.rows.length + parsed.skipped.length}`);
  console.log(`[clientes] Nuevos a crear: ${fresh.length}`);
  console.log(`[clientes] Ya estaban en la aplicación: ${already.length}`);
  console.log(`[clientes] Dejados fuera: ${parsed.skipped.length}`);
  for (const item of [...parsed.skipped, ...already].sort((a, b) => a.rowNumber - b.rowNumber)) {
    console.log(`[clientes]   fila ${item.rowNumber}: ${item.reason}`);
  }
  if (parsed.invalidEmails > 0) console.log(`[clientes] Correos no válidos (quedan vacíos): ${parsed.invalidEmails}`);
  if (parsed.shortened > 0) console.log(`[clientes] Valores recortados al largo que acepta la aplicación: ${parsed.shortened}`);

  if (!apply) {
    console.log('[clientes] Solo revisión: no se guardó nada. Para guardar agrega --by <usuario> --apply');
  } else if (fresh.length === 0) {
    console.log('[clientes] No hay clientes nuevos: no se guardó nada.');
  } else {
    const user = await prisma.user.findUnique({ where: { username: by }, select: { id: true, role: true, active: true } });
    if (!user || user.role !== 'ADMIN' || !user.active) stop(`«${by}» no es un administrador activo`);
    const created = await prisma.$transaction(async (tx) => {
      const result = await tx.customer.createMany({
        data: fresh.map((row) => ({
          name: row.name,
          taxId: row.taxId,
          phone: row.phone,
          email: row.email,
          address: row.address,
          active: row.active,
          createdById: user.id,
        })),
      });
      await tx.auditEvent.create({
        data: {
          entity: 'Customer',
          entityId: 'import',
          action: 'CUSTOMERS_IMPORTED',
          userId: user.id,
          data: { file: resolve(file).split(/[\\/]/).pop(), created: result.count, alreadyThere: already.length, skipped: parsed.skipped.length },
        },
      });
      return result.count;
    });
    console.log(`[clientes] Guardados: ${created} clientes nuevos.`);
  }
} finally {
  await prisma.$disconnect();
}

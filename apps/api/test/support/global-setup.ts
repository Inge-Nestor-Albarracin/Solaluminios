// Runs once per vitest run, before any worker: validates the test database,
// confirms it with current_database(), applies the migrations once and leaves
// the oldest administrator in place.
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { resolveTestDatabase } from './test-database.js';

export default async function setup() {
  const db = resolveTestDatabase();

  const client = new pg.Client({ connectionString: db.url });
  try {
    await client.connect();
  } catch {
    throw new Error(
      `[base de pruebas] No se pudo conectar a "${db.name}" en ${db.host}. Ejecuta "pnpm test:db:setup".`,
    );
  }
  const { rows } = await client.query<{ current_database: string }>('SELECT current_database()');
  await client.end();
  if (rows[0]?.current_database !== db.name) {
    throw new Error(`[base de pruebas] current_database() no coincide con "${db.name}". Se detiene.`);
  }

  // DATABASE_URL is overridden only for this child; prisma.config.ts loads
  // .env with dotenv, which never overrides an existing variable.
  const result = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(`[base de pruebas] prisma migrate deploy falló:\n${(result.stderr || result.stdout).replaceAll(db.url, '<TEST_DATABASE_URL>')}`);
  }
  await seedOldestAdmin(db.url);
  console.log(`[base de pruebas] ${db.name} en ${db.host}: migraciones al día.`);
}

// Several notices go to the oldest active administrator of the whole system.
// In an empty database that was the user of whichever suite started first,
// which deletes its users and tasks while others still need them. This one
// belongs to no suite and cannot log in (its hash matches no password).
async function seedOldestAdmin(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO "users" ("id", "name", "username", "passwordHash", "role", "costAccess", "createdAt", "updatedAt")
       VALUES ('e2e-oldest-admin', 'E2E administrador más antiguo', 'e2e.oldest.admin', 'sin-clave', 'ADMIN', true, '2000-01-01', now())
       ON CONFLICT ("id") DO NOTHING`,
    );
  } finally {
    await client.end();
  }
}

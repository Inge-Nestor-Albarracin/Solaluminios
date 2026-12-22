import pg from 'pg';

const LOCK_KEY = 7_202_612;

// «Proveedor de China» is one setting for the whole system. The suites that
// change it take turns: each holds a PostgreSQL lock from before its setup
// until after its cleanup. Call it first inside describe (afterAll hooks run in
// reverse order). If a worker dies, its connection closes and frees the lock.
export function useChinaSupplierSetting() {
  let client: pg.Client | undefined;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  }, 300_000);

  afterAll(async () => {
    await client?.end();
  });
}

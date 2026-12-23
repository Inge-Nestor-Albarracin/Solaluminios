import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// «Salida masiva»: whole closed bundles that are gone (e.g. sold before the
// system was in use) leave together with one reason, all or none.
describe('Bulk exit of bundles (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  let n = 0;
  const bundles = async (count: number, quantity = 6) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) ids.push((await fx.register({ epc: `BEX${S}${++n}`, quantity })).id);
    return ids;
  };
  const exit = (bundleIds: string[], profiles: number, extra: object = {}, role: 'ADMIN' | 'WAREHOUSE' | 'READ_ONLY' = 'ADMIN') =>
    request(app.getHttpServer()).post('/inventory/bundles/exit').set(fx.headers[role]).send({ operationKey: randomUUID(), bundleIds, profiles, reason: 'Vendido antes de usar el sistema', ...extra });
  const balance = async (ids: string[]) => (await fx.prisma.bundle.aggregate({ where: { id: { in: ids } }, _sum: { quantity: true } }))._sum.quantity;

  beforeAll(async () => {
    app = await createE2eApp();
    fx = await createInventoryFixtures(app, `BEX${S}`);
  });
  afterAll(async () => {
    await fx?.cleanup();
    await app?.close();
  });

  it('only ADMIN, with a reason; every bundle leaves whole and keeps its history; a retry takes nothing twice', async () => {
    const ids = await bundles(3);
    await exit(ids, 18, {}, 'WAREHOUSE').expect(403);
    await exit(ids, 18, {}, 'READ_ONLY').expect(403);
    await exit(ids, 18, { reason: '  ' }).expect(400);
    await exit([], 1).expect(400);
    expect(await balance(ids)).toBe(18);

    const operationKey = randomUUID();
    const done = (await exit(ids, 18, { operationKey }).expect(201)).body;
    expect(done).toMatchObject({ replayed: false, count: 3, profiles: 18 });
    expect(done.bundles.map((b: { quantity: number }) => b.quantity)).toEqual([0, 0, 0]);
    expect((await exit(ids, 18, { operationKey }).expect(200)).body).toMatchObject({ replayed: true, profiles: 18 });
    await exit(ids, 18, { operationKey, reason: 'Otro motivo' }).expect(409);
    const movements = await fx.prisma.inventoryMovement.findMany({ where: { bundleId: { in: ids }, type: 'EXIT' } });
    expect(movements.map((m) => [m.quantity, m.quantityAfter, m.reason, m.performedById])).toEqual(ids.map(() => [6, 0, 'Vendido antes de usar el sistema', fx.userIds.ADMIN]));
    expect(await ledgerProblems(fx.prisma, ids)).toEqual([]);
    // Gone already: another exit is refused.
    expect((await exit(ids, 18).expect(409)).body.message).toMatch(/Ya está agotado/);
  });

  it('one reserved, opened or changed bundle: none leaves, and it says which', async () => {
    const [good, opened] = await bundles(2);
    await request(app.getHttpServer()).post(`/inventory/bundles/${opened}/open`).set(fx.headers.ADMIN).send({ operationKey: randomUUID() }).expect(201);
    const refused = (await exit([good, opened], 12).expect(409)).body;
    expect(refused.problems).toEqual([expect.objectContaining({ bundleId: opened, message: expect.stringMatching(/abierto/) })]);
    expect(await balance([good, opened])).toBe(12);
    expect((await exit([good], 5).expect(409)).body.message).toMatch(/ahora suman 6 perfiles, no 5/);
    await exit([good, 'no-existe'], 6).expect(404);
    expect(await balance([good])).toBe(6);
  });

  it('two exits of the same bundles at once: only one takes them', async () => {
    for (let round = 0; round < 3; round++) {
      const ids = await bundles(3);
      const results = await Promise.all([exit(ids, 18), exit([...ids].reverse(), 18)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await fx.prisma.inventoryMovement.count({ where: { bundleId: { in: ids }, type: 'EXIT' } })).toBe(3);
      expect(await ledgerProblems(fx.prisma, ids)).toEqual([]);
    }
  });
});

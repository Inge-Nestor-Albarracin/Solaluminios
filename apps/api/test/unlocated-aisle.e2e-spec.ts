import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// «Por ubicar» (docs/bitacora.md#pasillos-y-almacen): aisle 0 with its rack 0 in every
// warehouse, for bundles whose place is not known yet; later they are
// transferred to their real aisle and rack.
describe('Aisle «Por ubicar» (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const locations: string[] = [];
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.86.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `PU${S}`, ['ADMIN', 'WAREHOUSE']);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (fx) {
      // This test's bundles, then the locations it created with their aisle 0.
      const bundles = await prisma.bundle.findMany({ where: { epc: { startsWith: `PU${S}` } }, select: { id: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bundles.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: bundles.map((b) => b.id) } } });
      await prisma.rack.deleteMany({ where: { aisle: { inventoryLocationId: { in: locations } } } });
      await prisma.aisle.deleteMany({ where: { inventoryLocationId: { in: locations } } });
      await prisma.inventoryLocation.deleteMany({ where: { id: { in: locations } } });
    }
    await fx?.cleanup();
    await app?.close();
  });

  it('a new warehouse is born with «Por ubicar»; a store is not; nobody creates aisle 0', async () => {
    const create = async (code: string, type: 'WAREHOUSE' | 'RETAIL_STORE') => {
      const body = (await http().post('/locations/inventory-locations').set(as('ADMIN')).send({ branchId: fx.ids.branch, code: `${code}${S}`, name: `${code} ${S}`, type }).expect(201)).body as { id: string };
      locations.push(body.id);
      return body.id;
    };
    const warehouse = await create('PUW', 'WAREHOUSE');
    const store = await create('PUS', 'RETAIL_STORE');

    const aisles = await prisma.aisle.findMany({ where: { inventoryLocationId: warehouse }, include: { racks: true } });
    expect(aisles).toEqual([expect.objectContaining({ number: 0, active: true, racks: [expect.objectContaining({ number: 0, active: true })] })]);
    expect(await prisma.aisle.count({ where: { inventoryLocationId: store } })).toBe(0);

    await http().post('/locations/aisles').set(as('ADMIN')).send({ inventoryLocationId: warehouse, number: 0 }).expect(400);
    const listed = (await http().get(`/locations/inventory-locations/${warehouse}/aisles`).set(as('WAREHOUSE')).expect(200)).body as { number: number }[];
    expect(listed.map((a) => a.number)).toEqual([0]);
  });

  it('registered in «Por ubicar» it is stock like any other; then it is transferred to its aisle and burro', async () => {
    const warehouse = locations[0];
    const aisle = await prisma.aisle.findFirstOrThrow({ where: { inventoryLocationId: warehouse, number: 0 }, include: { racks: true } });
    const rack0 = aisle.racks[0].id;

    // The screens that choose only the aisle: it goes to its rack 0.
    const registered = (
      await http()
        .post('/inventory/bundles')
        .set(as('WAREHOUSE'))
        .send({ epc: `PU${S}01`, referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, quantity: 9, inventoryLocationId: warehouse, aisleId: aisle.id, registrationType: 'INITIAL_STOCK', arrivalDatePrecision: 'UNKNOWN' })
        .expect(201)
    ).body as { id: string; rack: { id: string; number: number; aisle: { number: number } } };
    expect(registered.rack).toMatchObject({ id: rack0, number: 0, aisle: { number: 0 } });

    // Found later: a transfer to another warehouse's aisle and burro.
    await http()
      .post(`/inventory/bundles/${registered.id}/transfer`)
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, aisleId: fx.ids.aisle1, rackId: fx.ids.rack2 })
      .expect(201);
    expect(await prisma.bundle.findUniqueOrThrow({ where: { id: registered.id } })).toMatchObject({ inventoryLocationId: fx.ids.location1, rackId: fx.ids.rack2, quantity: 9 });
    const movement = await prisma.inventoryMovement.findFirstOrThrow({ where: { bundleId: registered.id, type: 'TRANSFER' } });
    expect(movement).toMatchObject({ sourceLocationId: warehouse, sourceRackId: rack0, destinationRackId: fx.ids.rack2, quantity: 9 });

    // And back to «Por ubicar», with its burro.
    await http()
      .post(`/inventory/bundles/${registered.id}/transfer`)
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: warehouse, aisleId: aisle.id, rackId: rack0 })
      .expect(201);
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: registered.id } })).rackId).toBe(rack0);
  });

  // Only the real warehouses: other tests create theirs directly in the
  // shared test database, after the migration.
  it('the migration gave the warehouses their «Por ubicar»', async () => {
    for (const code of ['BODEGA-SOLU', 'BODEGA-SIBERIA']) {
      const bodega = await prisma.inventoryLocation.findFirstOrThrow({ where: { code }, include: { aisles: { where: { number: 0 }, include: { racks: true } } } });
      expect(bodega.aisles).toEqual([expect.objectContaining({ active: true, racks: [expect.objectContaining({ number: 0, active: true })] })]);
    }
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { uniqueSuffix } from './support/e2e.js';
import { createE2eApp } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Racks are no longer chosen (docs/pasillos-sin-burros.md): the screens send
// the aisle and the bundle goes to the aisle's hidden rack; a new aisle gets
// its rack 1. Plus the branches and aisles loaded by the data migration.
describe('Aisles without racks (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.85.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `AWR${S}`, ['ADMIN', 'WAREHOUSE']);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (fx) {
      // This test's aisles (90, 91) and their racks; their bundle goes first.
      const bundles = await prisma.bundle.findMany({ where: { epc: { startsWith: `AWR${S}` } }, select: { id: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bundles.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: bundles.map((b) => b.id) } } });
      await prisma.rack.deleteMany({ where: { aisle: { inventoryLocationId: fx.ids.location1, number: { in: [90, 91] } } } });
      await prisma.aisle.deleteMany({ where: { inventoryLocationId: fx.ids.location1, number: { in: [90, 91] } } });
    }
    await fx?.cleanup();
    await app?.close();
  });

  it('a new aisle gets its racks 1 to 12, and a bundle registered by aisle goes to rack 1', async () => {
    const aisle = (await http().post('/locations/aisles').set(as('ADMIN')).send({ inventoryLocationId: fx.ids.location1, number: 90 }).expect(201)).body as { id: string };
    const racks = await prisma.rack.findMany({ where: { aisleId: aisle.id }, orderBy: { number: 'asc' } });
    expect(racks.map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(racks.every((r) => r.active)).toBe(true);

    const registered = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: `AWR${S}01`,
        referenceId: fx.ids.referenceA,
        finishId: fx.ids.finishA,
        quantity: 8,
        inventoryLocationId: fx.ids.location1,
        aisleId: aisle.id,
        registrationType: 'INITIAL_STOCK',
        arrivalDatePrecision: 'UNKNOWN',
      })
      .expect(201);
    expect(registered.body.rack).toMatchObject({ id: racks[0].id, aisle: { id: aisle.id, number: 90 } });

    // Without aisle nor rack, a warehouse asks for the aisle.
    const missing = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: `AWR${S}02`,
        referenceId: fx.ids.referenceA,
        finishId: fx.ids.finishA,
        quantity: 8,
        inventoryLocationId: fx.ids.location1,
        registrationType: 'INITIAL_STOCK',
        arrivalDatePrecision: 'UNKNOWN',
      })
      .expect(400);
    expect(missing.body.message).toMatch(/Elige el pasillo/);

    // A transfer by aisle: an aisle without racks (older data) gets its rack 1.
    const bare = await prisma.aisle.create({ data: { inventoryLocationId: fx.ids.location1, number: 91 } });
    const moved = await http()
      .post(`/inventory/bundles/${registered.body.id}/transfer`)
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, aisleId: bare.id })
      .expect(201);
    expect(moved.body.bundle?.rack?.aisle?.id ?? moved.body.rack?.aisle?.id).toBe(bare.id);
    expect(await prisma.rack.count({ where: { aisleId: bare.id, number: 1 } })).toBe(1);
  });

  it('the migration loaded Solualuminios (warehouse with aisles 1–12, store) and Siberia', async () => {
    const bodega = await prisma.inventoryLocation.findFirstOrThrow({
      where: { code: 'BODEGA-SOLU', branch: { name: 'Solualuminios' } },
      include: { aisles: { include: { racks: true }, orderBy: { number: 'asc' } }, branch: { include: { inventoryLocations: true } } },
    });
    expect(bodega.type).toBe('WAREHOUSE');
    expect(bodega.aisles.filter((a) => a.number >= 1 && a.number <= 12).map((a) => a.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Racks 1 to 12 in every aisle (migration 20261211100000_twelve_racks_per_aisle).
    for (const a of bodega.aisles) expect(a.racks.map((r) => r.number).sort((x, y) => x - y).slice(0, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(bodega.branch.inventoryLocations.some((l) => l.code === 'ALMACEN-SOLU' && l.type === 'RETAIL_STORE')).toBe(true);
    const siberia = await prisma.branch.findUniqueOrThrow({ where: { code: 'SIBERIA' }, include: { inventoryLocations: true } });
    expect(siberia.inventoryLocations).toEqual([expect.objectContaining({ code: 'BODEGA-SIBERIA', type: 'WAREHOUSE' })]);
  });
});

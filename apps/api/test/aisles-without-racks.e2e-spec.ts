import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { uniqueSuffix } from './support/e2e.js';
import { createE2eApp } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Racks are no longer chosen (docs/bitacora.md#pasillos-y-almacen): the screens send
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

    // A registration by aisle: an aisle without racks (older data) gets its rack 1.
    const bare = await prisma.aisle.create({ data: { inventoryLocationId: fx.ids.location1, number: 91 } });
    const onBare = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: `AWR${S}03`,
        referenceId: fx.ids.referenceA,
        finishId: fx.ids.finishA,
        quantity: 8,
        inventoryLocationId: fx.ids.location1,
        aisleId: bare.id,
        registrationType: 'INITIAL_STOCK',
        arrivalDatePrecision: 'UNKNOWN',
      })
      .expect(201);
    expect(onBare.body.rack?.aisle?.id).toBe(bare.id);
    expect(await prisma.rack.count({ where: { aisleId: bare.id, number: 1 } })).toBe(1);
  });

  // Transfers choose the burro (14/12/2026): the aisle alone is refused, the
  // burro must be of that aisle, and another burro of the same aisle is a
  // transfer (it was hidden as «already there»).
  it('a transfer to a warehouse needs the burro of the destination aisle', async () => {
    const aisle = await prisma.aisle.findFirstOrThrow({ where: { inventoryLocationId: fx.ids.location1, number: 90 }, include: { racks: { orderBy: { number: 'asc' } } } });
    const bundle = await prisma.bundle.findUniqueOrThrow({ where: { epc: `AWR${S}01` } });
    expect(bundle.rackId).toBe(aisle.racks[0].id);
    const transfer = (body: Record<string, unknown>) =>
      http().post(`/inventory/bundles/${bundle.id}/transfer`).set(as('WAREHOUSE')).send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, ...body });

    expect((await transfer({ aisleId: aisle.id }).expect(400)).body.message).toMatch(/Elige el burro/);
    expect((await transfer({ aisleId: aisle.id, rackId: fx.ids.rack1 }).expect(400)).body.message).toMatch(/El burro no es de ese pasillo/);
    const batch = await http()
      .post('/inventory/bundles/transfer')
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), bundleIds: [bundle.id], inventoryLocationId: fx.ids.location1, aisleId: aisle.id })
      .expect(400);
    expect(batch.body.message).toMatch(/Elige el burro/);

    const burro7 = aisle.racks.find((r) => r.number === 7)!;
    await transfer({ aisleId: aisle.id, rackId: burro7.id }).expect(201);
    const moved = await prisma.bundle.findUniqueOrThrow({ where: { id: bundle.id } });
    expect(moved).toMatchObject({ inventoryLocationId: fx.ids.location1, rackId: burro7.id, quantity: 8 });
    const movement = await prisma.inventoryMovement.findFirstOrThrow({ where: { bundleId: bundle.id, type: 'TRANSFER' } });
    expect(movement).toMatchObject({ sourceRackId: aisle.racks[0].id, destinationRackId: burro7.id, quantity: 8 });
    expect((await transfer({ aisleId: aisle.id, rackId: burro7.id }).expect(400)).body.message).toMatch(/ya está en ese pasillo y burro/);
  });

  it('the migration loaded Solualuminios (warehouse with aisles 1–12, store) and Siberia', async () => {
    const bodega = await prisma.inventoryLocation.findFirstOrThrow({
      where: { code: 'BODEGA-SOLU', branch: { name: 'Solualuminios' } },
      include: { aisles: { include: { racks: true }, orderBy: { number: 'asc' } }, branch: { include: { inventoryLocations: true } } },
    });
    expect(bodega.type).toBe('WAREHOUSE');
    expect(bodega.aisles.filter((a) => a.number >= 1 && a.number <= 12).map((a) => a.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Racks 1 to 12 in every aisle (migration 20261211100000_twelve_racks_per_aisle).
    for (const a of bodega.aisles.filter((x) => x.number !== 0)) expect(a.racks.map((r) => r.number).sort((x, y) => x - y).slice(0, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(bodega.branch.inventoryLocations.some((l) => l.code === 'ALMACEN-SOLU' && l.type === 'RETAIL_STORE')).toBe(true);
    const siberia = await prisma.branch.findUniqueOrThrow({ where: { code: 'SIBERIA' }, include: { inventoryLocations: true } });
    expect(siberia.inventoryLocations).toEqual([expect.objectContaining({ code: 'BODEGA-SIBERIA', type: 'WAREHOUSE' })]);
  });
});

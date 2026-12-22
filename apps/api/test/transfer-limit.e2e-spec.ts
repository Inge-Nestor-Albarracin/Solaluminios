import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// An administrator moves up to 1,000 bundles in one transfer; the others, 200.
describe('Bundles per transfer (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  let ids: string[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    fx = await createInventoryFixtures(app, `TRL${S}`, ['ADMIN', 'WAREHOUSE']);
    await fx.prisma.bundle.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        epc: `TRL${S}${String(i).padStart(5, '0')}`, referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, quantity: 6,
        inventoryLocationId: fx.ids.location1, rackId: fx.ids.rack1, arrivalDatePrecision: 'UNKNOWN' as const,
      })),
    });
    ids = (await fx.prisma.bundle.findMany({ where: { epc: { startsWith: `TRL${S}` } }, select: { id: true }, orderBy: { epc: 'asc' } })).map((b) => b.id);
  });

  afterAll(async () => {
    if (fx) {
      await fx.prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: ids } } });
      await fx.prisma.bundle.deleteMany({ where: { id: { in: ids } } });
      await fx.cleanup();
    }
    await app?.close();
  });

  const move = (role: 'ADMIN' | 'WAREHOUSE', count: number) =>
    request(app.getHttpServer())
      .post('/inventory/bundles/transfer')
      .set(fx.headers[role])
      .send({ operationKey: randomUUID(), bundleIds: ids.slice(0, count), inventoryLocationId: fx.ids.location2, rackId: fx.ids.rack4 });
  const moved = () => fx.prisma.bundle.count({ where: { id: { in: ids }, inventoryLocationId: fx.ids.location2 } });

  it('warehouse staff: 201 are refused and none moves', async () => {
    expect((await move('WAREHOUSE', 201).expect(400)).body.message).toMatch(/Máximo 200 paquetes por traslado; un administrador puede mover hasta 1000/);
    expect(await moved()).toBe(0);
  });

  it('administrator: 1,000 at once, all of them, well within the 30 s the screen waits; 1,001 are refused', async () => {
    expect(JSON.stringify((await move('ADMIN', 1001).expect(400)).body.message)).toMatch(/Máximo 1000/);
    const start = Date.now();
    expect((await move('ADMIN', 1000).expect(201)).body).toMatchObject({ count: 1000, profiles: 6000 });
    const seconds = (Date.now() - start) / 1000;
    console.info(`1,000 bundles moved in ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(25);
    expect(await moved()).toBe(1000);
    expect(await fx.prisma.inventoryMovement.count({ where: { bundleId: { in: ids }, type: 'TRANSFER' } })).toBe(1000);
  });
});

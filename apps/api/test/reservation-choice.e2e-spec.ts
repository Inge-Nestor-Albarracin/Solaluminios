import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ReservationsService } from '../src/modules/sales/reservations.service.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Which bundles an order takes (user, 17/12/2026, video of OV-000007): with 3
// loose profiles opened first in one place and 6 loose in another place of
// the same branch, an order of 6 takes the 6 of the second bundle, not 3 + 3.
describe('Reservation choice: one bundle or one place (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const ids = { supplier: '', three: '', six: '', closed: '' };

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `RCH${S}`, ['WAREHOUSE']);
    ids.supplier = (await prisma.supplier.create({ data: { code: `RCH-${S}`, name: `Proveedor RCH ${S}`, origins: ['NATIONAL'] } })).id;
    const bundle = (quantity: number, inventoryLocationId: string, rackId: string) =>
      fx.register({ quantity, inventoryLocationId, rackId, origin: 'NATIONAL', supplierId: ids.supplier });
    ids.three = (await bundle(3, fx.ids.location1, fx.ids.rack1)).id;
    ids.six = (await bundle(6, fx.ids.location2, fx.ids.rack4)).id;
    ids.closed = (await bundle(8, fx.ids.location1, fx.ids.rack1)).id;
    // The bundle of 3 was opened before the one of 6.
    await prisma.bundle.update({ where: { id: ids.three }, data: { openedAt: new Date('2026-12-14T16:21:00Z'), openedById: fx.userIds.WAREHOUSE } });
    await prisma.bundle.update({ where: { id: ids.six }, data: { openedAt: new Date('2026-12-16T17:21:00Z'), openedById: fx.userIds.WAREHOUSE } });
  });

  afterAll(async () => {
    if (fx) {
      const bundles = await prisma.bundle.findMany({ where: { referenceId: fx.ids.referenceA }, select: { id: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bundles.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: bundles.map((b) => b.id) } } });
      await prisma.stockLot.deleteMany({ where: { supplierId: ids.supplier } });
      await fx.cleanup();
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
    }
    await app?.close();
  });

  const plan = (quantity: number) =>
    prisma.$transaction((tx) =>
      app.get(ReservationsService).plan(tx, { referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, origin: null, supplierId: null }, [fx.ids.location1, fx.ids.location2], quantity),
    );

  it('6: the loose bundle of 6 alone, not 3 + 3 from two places', async () => {
    expect(await plan(6)).toEqual({ allocations: [{ bundleId: ids.six, quantity: 6 }], shortage: 0, available: 17 });
  });

  it('9: both loose bundles, the bigger place first, no closed bundle opened', async () => {
    expect((await plan(9)).allocations).toEqual([
      { bundleId: ids.six, quantity: 6 },
      { bundleId: ids.three, quantity: 3 },
    ]);
  });

  it('3: the oldest loose bundle that covers it', async () => {
    expect((await plan(3)).allocations).toEqual([{ bundleId: ids.three, quantity: 3 }]);
  });

  it('more than there is: what exists and the shortage', async () => {
    expect(await plan(20)).toMatchObject({ shortage: 3, available: 17 });
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// The rest of a bundle opened by a dispatch in a warehouse goes to the store
// of that branch (user, 18/12/2026: OV-000017, 49 loose profiles that should
// be at the Almacén). Without a store in the branch it stays where it was.
describe('Dispatch: remainder of an opened bundle to the store (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', lone: '', bodega: '', almacen: '', loneBodega: '', aisle: '', rack: '', loneAisle: '', loneRack: '', ref: '', finish: '', n1: '', customer: '' };
  let n = 0;
  let ip = 0;
  const epc = () => `DRS${S}${String(++n).padStart(5, '0')}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.42.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const register = async (quantity: number, place: { inventoryLocationId: string; rackId?: string }) => {
    const code = epc();
    const res = await http()
      .post('/inventory/bundles')
      .set(as('ADMIN'))
      .send({ epc: code, referenceId: ids.ref, finishId: ids.finish, quantity, ...place, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN', origin: 'NATIONAL', supplierId: ids.n1 })
      .expect(201);
    return { id: (res.body as { id: string }).id, epc: code };
  };
  // Order of `quantity`, confirmed in `branchId`, dispatched by `who`, the
  // bundle read and the exit confirmed.
  const sellPart = async (quantity: number, branchId: string, who: string, bundleEpc: string, asksUntracked: boolean) => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, quantity, discountPercent: '0', taxRatePercent: '19' }] })
      .expect(201);
    const order = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; number: string; lines: { id: string }[] };
    expect((await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId }).expect(200)).body).toMatchObject({ confirmed: true });
    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U[who], dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity }] })
        .expect(201)
    ).body as { id: string; number: string; lines: { id: string }[] };
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as(who)).send({ epc: bundleEpc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity });
    if (asksUntracked) await http().post(`/dispatches/${dispatch.id}/lines/${dispatch.lines[0].id}/untracked`).set(as(who)).send({ quantity: 0 }).expect(200);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as(who)).send({ operationKey: randomUUID() }).expect(200);
    return dispatch;
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role] of [
      ['ADMIN', 'ADMIN'],
      ['SALES', 'SALES'],
      ['WAREHOUSE', 'WAREHOUSE'],
      ['LONE', 'WAREHOUSE'],
    ] as const) {
      const user = await createTestUser(app, role, `DR${key.slice(0, 3)}${S}`);
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.branch = (await prisma.branch.create({ data: { code: `DR-${S}`, name: `Principal ${S}` } })).id;
    ids.lone = (await prisma.branch.create({ data: { code: `DRL-${S}`, name: `Sin almacén ${S}` } })).id;
    ids.bodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `DRB-${S}`, name: 'Bodega', type: 'WAREHOUSE' } })).id;
    ids.almacen = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `DRA-${S}`, name: 'Almacén', type: 'RETAIL_STORE' } })).id;
    ids.loneBodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.lone, code: `DRLB-${S}`, name: 'Bodega sola', type: 'WAREHOUSE' } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 4 } })).id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 2 } })).id;
    ids.loneAisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.loneBodega, number: 1 } })).id;
    ids.loneRack = (await prisma.rack.create({ data: { aisleId: ids.loneAisle, number: 1 } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.bodega } });
    await prisma.user.update({ where: { id: U.LONE }, data: { defaultInventoryLocationId: ids.loneBodega } });
    ids.ref = (await prisma.reference.create({ data: { code: `DR-REF-${S}` } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `DR-F-${S}`, description: `Negro sobrante ${S}` } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `DR-N1-${S}`, name: `Nacional sobrante ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente sobrante ${S}`, createdById: U.SALES } })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.n1, documentNumber: `DR-${S}`, documentDate: '2026-12-18', lines: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, grossAmount: '100000', discountPercent: '0', taxRatePercent: '0' }] })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const oIds = (await prisma.salesOrder.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((o) => o.id);
      const dIds = (await prisma.dispatch.findMany({ where: { salesOrderId: { in: oIds } }, select: { id: true } })).map((d) => d.id);
      const bIds = (await prisma.bundle.findMany({ where: { referenceId: ids.ref }, select: { id: true } })).map((b) => b.id);
      const steps: (() => Promise<unknown>)[] = [
        () => prisma.notificationOutbox.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.dispatchIncident.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.readerObservation.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.dispatchPick.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.stockReservation.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.task.deleteMany({ where: { OR: [{ assigneeId: { in: users } }, { createdById: { in: users } }] } }),
        () => prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.dispatchLine.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.dispatch.deleteMany({ where: { id: { in: dIds } } }),
        () => prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: oIds } } }),
        () => prisma.salesOrderPayment.deleteMany({ where: { salesOrderId: { in: oIds } } }),
        () => prisma.salesOrder.deleteMany({ where: { id: { in: oIds } } }),
        () => prisma.quote.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.customer.deleteMany({ where: { id: ids.customer } }),
        () => prisma.bundle.deleteMany({ where: { id: { in: bIds } } }),
        () => prisma.stockLot.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.salePrice.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.purchase.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.supplier.deleteMany({ where: { id: ids.n1 } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: ids.ref } }),
        () => prisma.finish.deleteMany({ where: { id: ids.finish } }),
        () => prisma.rack.deleteMany({ where: { id: { in: [ids.rack, ids.loneRack] } } }),
        () => prisma.aisle.deleteMany({ where: { id: { in: [ids.aisle, ids.loneAisle] } } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: { in: [ids.bodega, ids.almacen, ids.loneBodega] } } }),
        () => prisma.branch.deleteMany({ where: { id: { in: [ids.branch, ids.lone] } } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  it('a whole bundle that leaves complete, or a branch without a store, moves nothing', async () => {
    const whole = await register(5, { inventoryLocationId: ids.bodega, rackId: ids.rack });
    await sellPart(5, ids.branch, 'WAREHOUSE', whole.epc, true);
    expect(await prisma.bundle.findUniqueOrThrow({ where: { id: whole.id } })).toMatchObject({ quantity: 0, inventoryLocationId: ids.bodega, rackId: ids.rack, openedAt: null });

    const alone = await register(10, { inventoryLocationId: ids.loneBodega, rackId: ids.loneRack });
    await sellPart(3, ids.lone, 'LONE', alone.epc, false);
    const after = await prisma.bundle.findUniqueOrThrow({ where: { id: alone.id } });
    expect(after).toMatchObject({ quantity: 7, inventoryLocationId: ids.loneBodega, rackId: ids.loneRack });
    expect(after.openedAt).not.toBeNull();
    expect(await prisma.inventoryMovement.count({ where: { bundleId: alone.id, type: 'TRANSFER' } })).toBe(0);
    expect(await ledgerProblems(prisma, [whole.id, alone.id])).toEqual([]);
  });

  it('the rest of a bundle opened in the warehouse goes to the store of the branch, in the same confirmation', async () => {
    const bundle = await register(10, { inventoryLocationId: ids.bodega, rackId: ids.rack });
    const dispatch = await sellPart(4, ids.branch, 'WAREHOUSE', bundle.epc, true);
    const after = await prisma.bundle.findUniqueOrThrow({ where: { id: bundle.id } });
    expect(after).toMatchObject({ quantity: 6, inventoryLocationId: ids.almacen, rackId: null });
    expect(after.openedAt).not.toBeNull();
    const moves = await prisma.inventoryMovement.findMany({ where: { bundleId: bundle.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const last = moves.slice(-3);
    expect(last.map((m) => m.type).sort()).toEqual(['EXIT', 'OPENING', 'TRANSFER']);
    const transfer = last.find((m) => m.type === 'TRANSFER')!;
    expect(transfer).toMatchObject({ quantity: 6, sourceLocationId: ids.bodega, sourceRackId: ids.rack, destinationLocationId: ids.almacen, destinationRackId: null });
    expect(transfer.reason).toContain(dispatch.number);
    expect(await ledgerProblems(prisma, [bundle.id])).toEqual([]);
  });
});

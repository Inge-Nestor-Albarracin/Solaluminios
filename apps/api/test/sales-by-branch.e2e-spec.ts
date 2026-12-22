import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Sales choose only the BRANCH (user, 16/12/2026, docs/bitacora.md#ordenes-y-reservas):
// the order reserves in every warehouse and store of the branch (never its
// accessories warehouse nor another branch), one dispatch covers them all,
// its guide says where each bundle is, and the warehouse staff of any of
// them prepares it.
describe('Sales by branch (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', other: '', empty: '', bodega: '', bodega2: '', almacen: '', far: '', aisle: '', rack: '', aisle2: '', rack2: '', farAisle: '', farRack: '', ref: '', finish: '', n1: '', cn: '', customer: '' };
  let n = 0;
  let ip = 0;
  const epc = () => `BRSC${S}${String(++n).padStart(5, '0')}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.37.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const register = async (quantity: number, place: { inventoryLocationId: string; rackId?: string }, origin: 'NATIONAL' | 'CHINA' = 'NATIONAL') => {
    const code = epc();
    const res = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: code,
        referenceId: ids.ref,
        finishId: ids.finish,
        quantity,
        ...place,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        origin,
        supplierId: origin === 'CHINA' ? ids.cn : ids.n1,
      })
      .expect(201);
    return { id: (res.body as { id: string }).id, epc: code };
  };
  const reservedIn = async (locationId: string) =>
    (await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', bundle: { referenceId: ids.ref, inventoryLocationId: locationId } }, _sum: { quantity: true } }))._sum
      .quantity ?? 0;
  const byFirst = (a: (string | number | null)[], b: (string | number | null)[]) => String(a[0]).localeCompare(String(b[0]));
  const quoteAndConvert = async (quantity: number) => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, quantity, discountPercent: '0', taxRatePercent: '19' }] })
      .expect(201);
    return (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as {
      id: string;
      lines: { id: string }[];
    };
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SALES', 'WAREHOUSE', 'WAREHOUSE_STORE', 'WAREHOUSE_FAR'] as const) {
      const user = await createTestUser(app, role === 'ADMIN' || role === 'SALES' ? role : 'WAREHOUSE', `BR${role.slice(-3)}${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    // Branch: a warehouse and a store side by side, plus an accessories
    // warehouse; another branch with its own warehouse; a branch with none.
    ids.branch = (await prisma.branch.create({ data: { code: `BR-${S}`, name: `Principal ${S}` } })).id;
    ids.other = (await prisma.branch.create({ data: { code: `BR2-${S}`, name: `Otra ${S}` } })).id;
    ids.empty = (await prisma.branch.create({ data: { code: `BR3-${S}`, name: `Vacía ${S}` } })).id;
    ids.bodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `BRB-${S}`, name: 'Bodega', type: 'WAREHOUSE' } })).id;
    ids.almacen = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `BRA-${S}`, name: 'Almacén', type: 'RETAIL_STORE' } })).id;
    ids.far = (await prisma.inventoryLocation.create({ data: { branchId: ids.other, code: `BRF-${S}`, name: 'Bodega lejana', type: 'WAREHOUSE' } })).id;
    // A second warehouse of the same branch (other branches may have two).
    ids.bodega2 = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `BRC-${S}`, name: 'Bodega 2', type: 'WAREHOUSE' } })).id;
    ids.aisle2 = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega2, number: 2 } })).id;
    ids.rack2 = (await prisma.rack.create({ data: { aisleId: ids.aisle2, number: 3 } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 5 } })).id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 1 } })).id;
    ids.farAisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.far, number: 1 } })).id;
    ids.farRack = (await prisma.rack.create({ data: { aisleId: ids.farAisle, number: 1 } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.bodega } });
    await prisma.user.update({ where: { id: U.WAREHOUSE_STORE }, data: { defaultInventoryLocationId: ids.almacen } });
    await prisma.user.update({ where: { id: U.WAREHOUSE_FAR }, data: { defaultInventoryLocationId: ids.far } });
    ids.ref = (await prisma.reference.create({ data: { code: `BR-REF-${S}` } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `BR-F-${S}`, description: `Negro sucursal ${S}` } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `BR-N1-${S}`, name: `Nacional sucursal ${S}`, origins: ['NATIONAL'] } })).id;
    ids.cn = (await prisma.supplier.create({ data: { code: `BR-CN-${S}`, name: `China sucursal ${S}`, origins: ['CHINA'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente sucursal ${S}`, createdById: U.SALES } })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.n1, documentNumber: `BR-${S}`, documentDate: '2026-12-16', lines: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, grossAmount: '100000', discountPercent: '0', taxRatePercent: '0' }] })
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
      const locations = [ids.bodega, ids.bodega2, ids.almacen, ids.far];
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
        () => prisma.supplier.deleteMany({ where: { id: { in: [ids.n1, ids.cn] } } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: ids.ref } }),
        () => prisma.finish.deleteMany({ where: { id: ids.finish } }),
        () => prisma.rack.deleteMany({ where: { id: { in: [ids.rack, ids.rack2, ids.farRack] } } }),
        () => prisma.aisle.deleteMany({ where: { id: { in: [ids.aisle, ids.aisle2, ids.farAisle] } } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: { in: locations } } }),
        () => prisma.branch.deleteMany({ where: { id: { in: [ids.branch, ids.other, ids.empty] } } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  it('confirming by branch reserves in its warehouse and store, never in another branch; one dispatch prepares both', async () => {
    const closed = await register(10, { inventoryLocationId: ids.bodega, rackId: ids.rack });
    // Loose profiles in the store: its bundle was opened (since 17/12/2026 a
    // bundle arrives closed at a store and is opened only when needed).
    const loose = await register(12, { inventoryLocationId: ids.almacen });
    await http().post(`/inventory/bundles/${loose.id}/open`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(201);
    const far = await register(30, { inventoryLocationId: ids.far, rackId: ids.farRack });

    // A branch without warehouses or stores cannot dispatch profiles.
    const order0 = await quoteAndConvert(5);
    const refused = await http().post(`/sales-orders/${order0.id}/confirm`).set(as('SALES')).send({ branchId: ids.empty }).expect(400);
    expect(refused.body.message).toMatch(/no tiene bodegas ni almacenes activos/);

    // 22 = the 12 loose of the store + the closed bundle of the warehouse;
    // the 30 of the other branch are never used.
    const order = await quoteAndConvert(22);
    const confirmed = await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    expect(confirmed.body).toMatchObject({ confirmed: true, order: { status: 'CONFIRMED', inventoryLocation: { id: ids.bodega, branch: { id: ids.branch } } } });
    expect([await reservedIn(ids.almacen), await reservedIn(ids.bodega), await reservedIn(ids.far)]).toEqual([12, 10, 0]);

    // 23 would need the other branch: pending, nothing reserved.
    const big = await quoteAndConvert(23);
    const short = await http().post(`/sales-orders/${big.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    expect(short.body).toMatchObject({ confirmed: false, shortages: [expect.objectContaining({ required: 23, available: 0 })] });

    // Staff of the warehouse and of the store are eligible; the far one is not.
    const eligible = (await http().get(`/dispatches/eligible-assignees?branchId=${ids.branch}`).set(as('SALES')).expect(200)).body as { id: string }[];
    expect(eligible.map((person) => person.id).sort()).toEqual([U.WAREHOUSE, U.WAREHOUSE_STORE].sort());
    await http()
      .post(`/sales-orders/${order.id}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE_FAR, dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 22 }] })
      .expect(400);
    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE_STORE, dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 22 }] })
        .expect(201)
    ).body as { id: string };

    // The warehouse worker (not the assignee) sees and prepares it; the far
    // one does not see it.
    await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE_FAR')).expect(404);
    type Line = {
      id: string;
      pending: number;
      loose: { items: { location: string; toTake: number }[] };
      suggested: { epc: string; location: string; aisle: number | null; rack: number | null }[];
      picks: { epc: string; location: string }[];
    };
    const detail = (await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as {
      inventoryLocation: { branch: { name: string } };
      lines: Line[];
    };
    expect(detail.inventoryLocation.branch.name).toBe(`Principal ${S}`);
    const [line] = detail.lines;
    expect(line.loose.items).toEqual([expect.objectContaining({ location: 'Almacén', toTake: 12 })]);
    expect(line.suggested).toEqual([expect.objectContaining({ epc: closed.epc, location: 'Bodega', aisle: 5, rack: 1 })]);

    // A bundle of the other branch is refused with a clear message.
    const wrong = await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: far.epc }).expect(200);
    expect(wrong.body).toMatchObject({ result: 'INCIDENT' });
    expect(wrong.body.message).toMatch(new RegExp(`este despacho sale de la sucursal Principal ${S}`));
    const incident = await prisma.dispatchIncident.findFirstOrThrow({ where: { dispatchId: dispatch.id, status: 'OPEN' } });
    await http().post(`/dispatches/${dispatch.id}/incidents/${incident.id}/resolve`).set(as('ADMIN')).send({ resolution: 'Paquete de otra sucursal, devuelto a su lugar' }).expect(200);

    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: closed.epc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity: 10 });
    const prepared = (await http().post(`/dispatches/${dispatch.id}/loose/prepare`).set(as('WAREHOUSE_STORE')).send({ lines: [{ dispatchLineId: line.id, quantity: 12 }] }).expect(200))
      .body as { lines: Line[] };
    expect(prepared.lines[0].pending).toBe(0);
    expect(prepared.lines[0].picks.map((pick) => [pick.epc, pick.location]).sort(byFirst)).toEqual(
      [
        [closed.epc, 'Bodega'],
        [loose.epc, 'Almacén'],
      ].sort(byFirst),
    );
    // A branch with a store asks first for loose profiles without inventory (none here).
    await http().post(`/dispatches/${dispatch.id}/lines/${line.id}/untracked`).set(as('WAREHOUSE')).send({ quantity: 0 }).expect(200);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
    const exits = await prisma.inventoryMovement.findMany({ where: { dispatchId: dispatch.id }, select: { bundleId: true, sourceLocationId: true, quantity: true } });
    expect(exits.map((m) => [m.bundleId, m.sourceLocationId, m.quantity]).sort(byFirst)).toEqual(
      [
        [closed.id, ids.bodega, 10],
        [loose.id, ids.almacen, 12],
      ].sort(byFirst),
    );
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: far.id } })).quantity).toBe(30);
    expect(await ledgerProblems(prisma, [closed.id, loose.id, far.id])).toEqual([]);
  });
  // Part 3 (warehouse side): National and China mixed in two warehouses and
  // a store of the branch; the worker reads ANOTHER bundle than the
  // suggested one and the reservations follow what was read.
  it('the warehouse prepares National or China from any warehouse or store of the branch, even another bundle than the suggested one', async () => {
    const national = await register(10, { inventoryLocationId: ids.bodega, rackId: ids.rack }, 'NATIONAL');
    const china = await register(10, { inventoryLocationId: ids.bodega2, rackId: ids.rack2 }, 'CHINA');
    const chinaLoose = await register(5, { inventoryLocationId: ids.almacen }, 'CHINA');
    await http().post(`/inventory/bundles/${chinaLoose.id}/open`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(201);
    const order = await quoteAndConvert(15);
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    const active = async (bundleId: string) =>
      (await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', bundleId }, _sum: { quantity: true } }))._sum.quantity ?? 0;
    // Loose first (the store's 5 China), then the oldest closed bundle (National).
    expect([await active(chinaLoose.id), await active(national.id), await active(china.id)]).toEqual([5, 10, 0]);
    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 15 }] })
        .expect(201)
    ).body as { id: string };
    type Line = { id: string; pending: number; suggested: { epc: string; location: string }[]; loose: { items: { location: string; toTake: number }[] } };
    let [line] = ((await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as { lines: Line[] }).lines;
    expect(line.suggested).toEqual([expect.objectContaining({ epc: national.epc, location: 'Bodega' })]);
    expect(line.loose.items).toEqual([expect.objectContaining({ location: 'Almacén', toTake: 5 })]);

    // The worker reads the China bundle of «Bodega 2» instead: accepted, and
    // the National bundle is free again for other orders.
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: china.epc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity: 10 });
    expect([await active(china.id), await active(national.id)]).toEqual([10, 0]);
    // Reading the National one now: the rest is the loose profiles.
    const loosefirst = (await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: national.epc }).expect(200)).body as { result: string; message: string };
    expect(loosefirst.result).toBe('LOOSE_FIRST');
    expect(loosefirst.message).toMatch(/5 perfiles sueltos ya separados \(la guía dice dónde están\)/);

    // The store's worker takes the loose ones and confirms the exit
    // (neither assigned nor of the main warehouse).
    [line] = ((await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE_STORE')).expect(200)).body as { lines: Line[] }).lines;
    expect(line.pending).toBe(5);
    await http().post(`/dispatches/${dispatch.id}/loose/prepare`).set(as('WAREHOUSE_STORE')).send({ lines: [{ dispatchLineId: line.id, quantity: 5 }] }).expect(200);
    // A branch with a store asks first for loose profiles without inventory (none here).
    await http().post(`/dispatches/${dispatch.id}/lines/${line.id}/untracked`).set(as('WAREHOUSE_STORE')).send({ quantity: 0 }).expect(200);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE_STORE')).send({ operationKey: randomUUID() }).expect(200);
    const exits = await prisma.inventoryMovement.findMany({ where: { dispatchId: dispatch.id }, select: { bundleId: true, sourceLocationId: true, quantity: true } });
    expect(exits.map((m) => [m.bundleId, m.sourceLocationId, m.quantity]).sort(byFirst)).toEqual(
      [
        [china.id, ids.bodega2, 10],
        [chinaLoose.id, ids.almacen, 5],
      ].sort(byFirst),
    );
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: national.id } })).quantity).toBe(10);
    expect(await active(national.id)).toBe(0);
    expect(await ledgerProblems(prisma, [national.id, china.id, chinaLoose.id])).toEqual([]);
  });
});

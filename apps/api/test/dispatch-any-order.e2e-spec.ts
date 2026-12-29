import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// The suggested chip is a suggestion (user, 23/12/2026, DES-000010: five
// equal lines of T101 that could only be read in one order). Any compatible
// bundle with free profiles serves, in any order; what other orders,
// dispatches or requests hold is never touched.
interface Bundle {
  id: string;
  epc: string;
}
interface Material {
  ref: string;
  finish: string;
}
interface Line {
  id: string;
  lineNo: number;
  pending: number;
  prepared: number;
  suggested: { epc: string; quantity: number; needsOpening: boolean }[];
  picks: { bundleId: string; quantity: number }[];
}
interface DispatchBody {
  id: string;
  number: string;
  status: string;
  lines: Line[];
  progress: { prepared: number; openIncidents: number; readyToConfirm: boolean };
}
interface OrderBody {
  id: string;
  number: string;
  lines: { id: string; lineNo: number }[];
}

describe('Dispatch: bundles read in any order (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', other: '', bodega: '', far: '', store: '', aisle: '', rack: '', farAisle: '', farRack: '', n1: '', n2: '', customer: '' };
  const refs: string[] = [];
  const finishes: string[] = [];
  let ip = 0;
  let n = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.${101 + Math.floor(ip / 62500)}.${Math.floor(ip / 250) % 250}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  // A material of its own per test: its stock is exactly what the test registers.
  const material = async (): Promise<Material> => {
    const code = `DAO-${S}-${refs.length + 1}`;
    const ref = (await prisma.reference.create({ data: { code } })).id;
    const finish = (await prisma.finish.create({ data: { code: `F${code}`, description: `Negro ${code}` } })).id;
    refs.push(ref);
    finishes.push(finish);
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.n1, documentNumber: code, documentDate: '2026-12-18', lines: [{ referenceId: ref, finishId: finish, origin: 'NATIONAL', quantity: 10, grossAmount: '100000', discountPercent: '0', taxRatePercent: '0' }] })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
    return { ref, finish };
  };
  const register = async (m: Material, quantity: number, options: { supplier?: string; far?: boolean } = {}): Promise<Bundle> => {
    const epc = `DAO${S}${String(++n).padStart(5, '0')}`;
    const place = options.far ? { inventoryLocationId: ids.far, rackId: ids.farRack } : { inventoryLocationId: ids.bodega, rackId: ids.rack };
    const res = await http()
      .post('/inventory/bundles')
      .set(as('ADMIN'))
      .send({ epc, referenceId: m.ref, finishId: m.finish, quantity, ...place, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN', origin: 'NATIONAL', supplierId: options.supplier ?? ids.n1 })
      .expect(201);
    return { id: (res.body as { id: string }).id, epc };
  };
  const several = async (m: Material, count: number, quantity: number) => {
    const list: Bundle[] = [];
    for (let i = 0; i < count; i += 1) list.push(await register(m, quantity));
    return list;
  };
  // Confirmed order with one line per quantity, all of the same material.
  const order = async (m: Material, quantities: number[], suppliers: (string | null)[] = []): Promise<OrderBody> => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: quantities.map((quantity) => ({ referenceId: m.ref, finishId: m.finish, quantity, discountPercent: '0', taxRatePercent: '19' })) })
      .expect(201);
    const created = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as OrderBody;
    created.lines.sort((a, b) => a.lineNo - b.lineNo);
    // Lines that require a supplier: older orders still have them.
    for (const [i, supplierId] of suppliers.entries()) if (supplierId) await prisma.salesOrderLine.update({ where: { id: created.lines[i].id }, data: { supplierId } });
    expect((await http().post(`/sales-orders/${created.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200)).body).toMatchObject({ confirmed: true });
    return created;
  };
  const dispatchOf = async (o: OrderBody, lines: { index: number; quantity: number }[], who = 'WAREHOUSE') => {
    const res = await http()
      .post(`/sales-orders/${o.id}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U[who], dueAt: inHours(4), lines: lines.map((l) => ({ salesOrderLineId: o.lines[l.index].id, quantity: l.quantity })) })
      .expect(201);
    return res.body as DispatchBody;
  };
  const sell = async (m: Material, quantities: number[], suppliers: (string | null)[] = []) =>
    dispatchOf(await order(m, quantities, suppliers), quantities.map((quantity, index) => ({ index, quantity })));
  const scan = (d: DispatchBody, epc: string, who = 'WAREHOUSE') => http().post(`/dispatches/${d.id}/scan`).set(as(who)).send({ epc });
  const read = async (d: DispatchBody, epc: string) => (await scan(d, epc).expect(200)).body as { result: string; message: string; quantity?: number };
  const detail = async (d: DispatchBody) => (await http().get(`/dispatches/${d.id}`).set(as('WAREHOUSE')).expect(200)).body as DispatchBody;
  const confirm = (d: DispatchBody) => http().post(`/dispatches/${d.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() });
  const held = async (bundleId: string) =>
    (await prisma.stockReservation.aggregate({ where: { bundleId, status: 'ACTIVE' }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const left = async (bundleId: string) => (await prisma.bundle.findUniqueOrThrow({ where: { id: bundleId } })).quantity;
  // The bundle reserved for each line, in the order of the lines.
  const reservedByLine = async (d: DispatchBody, bundles: Bundle[]) =>
    (await detail(d)).lines.map((line) => bundles.find((b) => b.epc === line.suggested[0]?.epc)!);
  // Every line holds exactly what it was authorised, and no bundle is overcommitted.
  const expectConsistent = async (d: DispatchBody, bundles: Bundle[]) => {
    for (const line of await prisma.dispatchLine.findMany({ where: { dispatchId: d.id }, include: { reservations: { where: { status: 'ACTIVE' } }, picks: true } })) {
      expect(line.reservations.reduce((sum, r) => sum + r.quantity, 0)).toBe(line.quantity);
      for (const pick of line.picks) {
        expect(line.reservations.filter((r) => r.bundleId === pick.bundleId).reduce((sum, r) => sum + r.quantity, 0)).toBe(pick.quantity);
      }
    }
    for (const bundle of bundles) expect(await held(bundle.id)).toBeLessThanOrEqual(await left(bundle.id));
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role] of [
      ['ADMIN', 'ADMIN'],
      ['SALES', 'SALES'],
      ['WAREHOUSE', 'WAREHOUSE'],
      ['SECOND', 'WAREHOUSE'],
    ] as const) {
      const user = await createTestUser(app, role, `DA${key.slice(0, 3)}${S}`);
      H[key] = user.headers;
      U[key] = user.id;
    }
    // Without a store: these dispatches do not ask for uncounted loose profiles.
    ids.branch = (await prisma.branch.create({ data: { code: `DAO-${S}`, name: `Orden libre ${S}` } })).id;
    ids.other = (await prisma.branch.create({ data: { code: `DAX-${S}`, name: `Otra sede ${S}` } })).id;
    ids.bodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `DAB-${S}`, name: 'Bodega', type: 'WAREHOUSE' } })).id;
    ids.far = (await prisma.inventoryLocation.create({ data: { branchId: ids.other, code: `DAF-${S}`, name: 'Bodega lejana', type: 'WAREHOUSE' } })).id;
    ids.store = (await prisma.inventoryLocation.create({ data: { branchId: ids.other, code: `DAS-${S}`, name: 'Almacén lejano', type: 'RETAIL_STORE' } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 10 } })).id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 10 } })).id;
    ids.farAisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.far, number: 1 } })).id;
    ids.farRack = (await prisma.rack.create({ data: { aisleId: ids.farAisle, number: 1 } })).id;
    for (const who of ['WAREHOUSE', 'SECOND']) await prisma.user.update({ where: { id: U[who] }, data: { defaultInventoryLocationId: ids.bodega } });
    ids.n1 = (await prisma.supplier.create({ data: { code: `DA1-${S}`, name: `Proveedor uno ${S}`, origins: ['NATIONAL'] } })).id;
    ids.n2 = (await prisma.supplier.create({ data: { code: `DA2-${S}`, name: `Proveedor dos ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente orden libre ${S}`, createdById: U.SALES } })).id;
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const oIds = (await prisma.salesOrder.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((o) => o.id);
      const dIds = (await prisma.dispatch.findMany({ where: { salesOrderId: { in: oIds } }, select: { id: true } })).map((d) => d.id);
      const bIds = (await prisma.bundle.findMany({ where: { referenceId: { in: refs } }, select: { id: true } })).map((b) => b.id);
      const mIds = (await prisma.materialRequest.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((r) => r.id);
      const steps: (() => Promise<unknown>)[] = [
        () => prisma.notificationOutbox.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.dispatchIncident.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.readerObservation.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.dispatchPick.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.stockReservation.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.task.deleteMany({ where: { OR: [{ assigneeId: { in: users } }, { createdById: { in: users } }] } }),
        () => prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.materialRequestLine.deleteMany({ where: { requestId: { in: mIds } } }),
        () => prisma.materialRequest.deleteMany({ where: { id: { in: mIds } } }),
        () => prisma.dispatchLine.deleteMany({ where: { dispatchId: { in: dIds } } }),
        () => prisma.dispatch.deleteMany({ where: { id: { in: dIds } } }),
        () => prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: oIds } } }),
        () => prisma.salesOrderPayment.deleteMany({ where: { salesOrderId: { in: oIds } } }),
        () => prisma.salesOrder.deleteMany({ where: { id: { in: oIds } } }),
        () => prisma.quote.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.customer.deleteMany({ where: { id: ids.customer } }),
        () => prisma.bundle.deleteMany({ where: { id: { in: bIds } } }),
        () => prisma.stockLot.deleteMany({ where: { referenceId: { in: refs } } }),
        () => prisma.salePrice.deleteMany({ where: { referenceId: { in: refs } } }),
        () => prisma.purchase.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.supplier.deleteMany({ where: { id: { in: [ids.n1, ids.n2] } } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: { in: refs } } }),
        () => prisma.finish.deleteMany({ where: { id: { in: finishes } } }),
        () => prisma.rack.deleteMany({ where: { id: { in: [ids.rack, ids.farRack] } } }),
        () => prisma.aisle.deleteMany({ where: { id: { in: [ids.aisle, ids.farAisle] } } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: { in: [ids.bodega, ids.far, ids.store] } } }),
        () => prisma.branch.deleteMany({ where: { id: { in: [ids.branch, ids.other] } } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  it('accepts the five bundles of five equal lines in the 120 possible orders', async () => {
    const m = await material();
    const bundles = await several(m, 5, 4);
    const d = await sell(m, [4, 4, 4, 4, 4]);
    const orders: Bundle[][] = [];
    const permute = (done: Bundle[], rest: Bundle[]) => {
      if (rest.length === 0) orders.push(done);
      for (const b of rest) permute([...done, b], rest.filter((x) => x !== b));
    };
    permute([], bundles);
    expect(orders).toHaveLength(120);
    for (const sequence of orders) {
      for (const [i, bundle] of sequence.entries()) {
        const result = await read(d, bundle.epc);
        if (result.result !== 'PREPARED' || result.quantity !== 4) throw new Error(`Orden ${sequence.map((b) => b.epc.slice(-2)).join(',')}, lectura ${i + 1}: ${result.message}`);
      }
      expect(await prisma.dispatchPick.aggregate({ where: { dispatchId: d.id }, _sum: { quantity: true }, _count: true })).toMatchObject({ _sum: { quantity: 20 }, _count: 5 });
      // Back to nothing prepared: the reservations did not move.
      await prisma.dispatchPick.deleteMany({ where: { dispatchId: d.id } });
    }
    expect(await prisma.dispatchIncident.count({ where: { dispatchId: d.id } })).toBe(0);
    await expectConsistent(d, bundles);
  }, 180_000);

  it('the agreed example: C, E, A and two free bundles; B and D stay free and only what left is discounted', async () => {
    const m = await material();
    const reserved = await several(m, 5, 4);
    const d = await sell(m, [4, 4, 4, 4, 4]);
    const [a, b, c, dd, e] = await reservedByLine(d, reserved);
    const [f, g] = await several(m, 2, 4);
    for (const [i, bundle] of [c, e, a, f, g].entries()) {
      expect(await read(d, bundle.epc)).toMatchObject({ result: 'PREPARED', quantity: 4 });
      expect((await detail(d)).progress.prepared).toBe(4 * (i + 1));
      await expectConsistent(d, [...reserved, f, g]);
    }
    // The same chip again, and one more than needed: nothing is added.
    expect(await read(d, c.epc)).toMatchObject({ result: 'ALREADY_PREPARED' });
    expect(await read(d, b.epc)).toMatchObject({ result: 'LINE_COMPLETE' });
    expect(await detail(d)).toMatchObject({ progress: { prepared: 20, openIncidents: 0, readyToConfirm: true } });
    expect([await held(b.id), await held(dd.id)]).toEqual([0, 0]);
    await confirm(d).expect(200);
    for (const used of [c, e, a, f, g]) expect(await left(used.id)).toBe(0);
    for (const unused of [b, dd]) expect(await left(unused.id)).toBe(4);
    expect(await prisma.inventoryMovement.count({ where: { dispatchId: d.id, type: 'EXIT' } })).toBe(5);
    expect(await ledgerProblems(prisma, [...reserved, f, g].map((x) => x.id))).toEqual([]);
  });

  it('one bundle covers several equal lines with a single read and leaves once', async () => {
    const m = await material();
    const big = await register(m, 10);
    const d = await sell(m, [4, 4]);
    // The guide counts what the whole dispatch takes from it.
    expect((await detail(d)).lines.map((l) => l.suggested[0])).toMatchObject([
      { epc: big.epc, quantity: 4, needsOpening: true },
      { epc: big.epc, quantity: 4, needsOpening: true },
    ]);
    expect(await read(d, big.epc)).toMatchObject({ result: 'PREPARED', quantity: 8 });
    expect(await read(d, big.epc)).toMatchObject({ result: 'ALREADY_PREPARED', quantity: 8 });
    await expectConsistent(d, [big]);
    // One line taken out and read again.
    const [first, second] = (await detail(d)).lines;
    await http().patch(`/dispatches/${d.id}/picks/${big.id}`).set(as('WAREHOUSE')).send({ quantity: 0 }).expect(400);
    await http().patch(`/dispatches/${d.id}/picks/${big.id}`).set(as('WAREHOUSE')).send({ quantity: 0, dispatchLineId: second.id }).expect(200);
    expect((await detail(d)).lines.map((l) => l.prepared)).toEqual([4, 0]);
    expect(await read(d, big.epc)).toMatchObject({ result: 'PREPARED', quantity: 4 });
    expect((await detail(d)).lines.find((l) => l.id === first.id)?.prepared).toBe(4);
    await confirm(d).expect(200);
    expect(await prisma.bundle.findUniqueOrThrow({ where: { id: big.id } })).toMatchObject({ quantity: 2 });
    expect(await prisma.inventoryMovement.findMany({ where: { dispatchId: d.id, type: 'EXIT' }, select: { quantity: true, quantityAfter: true } })).toEqual([{ quantity: 8, quantityAfter: 2 }]);
    expect(await ledgerProblems(prisma, [big.id])).toEqual([]);
  });

  it('loose profiles of one opened bundle are taken for several lines', async () => {
    const m = await material();
    const big = await register(m, 10);
    const d = await sell(m, [4, 4]);
    await http().post(`/inventory/bundles/${big.id}/open`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(201);
    for (const line of d.lines) {
      await http().post(`/dispatches/${d.id}/loose/prepare`).set(as('WAREHOUSE')).send({ lines: [{ dispatchLineId: line.id, quantity: 4 }] }).expect(200);
    }
    expect((await detail(d)).progress).toMatchObject({ prepared: 8, readyToConfirm: true });
    await confirm(d).expect(200);
    expect(await left(big.id)).toBe(2);
    expect(await ledgerProblems(prisma, [big.id])).toEqual([]);
  });

  it('a bundle bigger than a line goes on with the next equal lines', async () => {
    const m = await material();
    const small = await several(m, 5, 4);
    const d = await sell(m, [4, 4, 4, 4, 4]);
    const ten = await register(m, 10);
    expect(await read(d, ten.epc)).toMatchObject({ result: 'PREPARED', quantity: 10 });
    expect((await detail(d)).progress.prepared).toBe(10);
    await expectConsistent(d, [...small, ten]);
  });

  it('never uses what another order, another dispatch or a material request holds', async () => {
    const m = await material();
    const [x] = await several(m, 1, 4);
    const foreign = await order(m, [4]);
    expect(await held(x.id)).toBe(4);
    const own = await several(m, 1, 4);
    const d = await sell(m, [4]);
    const refused = await read(d, x.epc);
    expect(refused).toMatchObject({ result: 'INCIDENT' });
    expect(refused.message).toContain(foreign.number);
    expect(await held(x.id)).toBe(4);
    expect((await detail(d)).progress).toMatchObject({ prepared: 0, openIncidents: 1 });

    // Partly committed: only the free profiles (6 of 10).
    const m2 = await material();
    const partly = await register(m2, 10);
    await order(m2, [4]);
    const spare = await register(m2, 8);
    const d2 = await sell(m2, [8]);
    expect(await read(d2, partly.epc)).toMatchObject({ result: 'PREPARED', quantity: 6 });
    expect(await held(partly.id)).toBe(10);
    await expectConsistent(d2, [partly, spare]);

    // A material request holds it.
    const m3 = await material();
    const asked = await register(m3, 4);
    const requestId = (await http()
      .post('/material-requests')
      .set(as('ADMIN'))
      .send({ operationKey: randomUUID(), sourceLocationId: ids.bodega, destinationLocationId: ids.store, lines: [{ referenceId: m3.ref, finishId: m3.finish, quantity: 4 }] })
      .expect(201)).body as { number: string };
    expect(await held(asked.id)).toBe(4);
    await register(m3, 4);
    const d3 = await sell(m3, [4]);
    const third = await read(d3, asked.epc);
    expect(third).toMatchObject({ result: 'INCIDENT' });
    expect(third.message).toContain(requestId.number);
    expect(await held(asked.id)).toBe(4);
    expect(own).toHaveLength(1);
  });

  it('an order with two open dispatches keeps each one with its own material', async () => {
    const m = await material();
    const bundles = await several(m, 4, 4);
    const o = await order(m, [4, 4]);
    const d1 = await dispatchOf(o, [{ index: 0, quantity: 4 }]);
    const d2 = await dispatchOf(o, [{ index: 1, quantity: 4 }], 'SECOND');
    const [b1] = await reservedByLine(d1, bundles);
    const [b2] = await reservedByLine(d2, bundles);
    const refused = await read(d1, b2.epc);
    expect(refused).toMatchObject({ result: 'INCIDENT' });
    expect(refused.message).toContain(d2.number);
    expect(await read(d1, b1.epc)).toMatchObject({ result: 'PREPARED' });
    expect(await read(d2, b2.epc)).toMatchObject({ result: 'PREPARED' });
    await expectConsistent(d1, bundles);
    await expectConsistent(d2, bundles);
  });

  it('refuses another colour, another reference and another branch', async () => {
    const m = await material();
    await several(m, 1, 4);
    const far = await register(m, 4, { far: true });
    const strange = await material();
    const [wrong] = await several(strange, 1, 4);
    const colour = await several({ ref: m.ref, finish: strange.finish }, 1, 4);
    const d = await sell(m, [4]);
    for (const [bundle, kind] of [[wrong, 'WRONG_MATERIAL'], [colour[0], 'WRONG_MATERIAL'], [far, 'WRONG_LOCATION']] as const) {
      expect((await scan(d, bundle.epc).expect(200)).body).toMatchObject({ result: 'INCIDENT', incident: { kind } });
    }
    expect((await detail(d)).progress.prepared).toBe(0);
  });

  it('equal lines with different supplier: each bundle to a line that admits it', async () => {
    const m = await material();
    const any = await register(m, 4, { supplier: ids.n2 });
    const one = await register(m, 4, { supplier: ids.n1 });
    const d = await sell(m, [4, 4], [null, ids.n1]);
    const lines = (await detail(d)).lines;
    expect(lines.map((l) => l.suggested[0].epc)).toEqual([any.epc, one.epc]);
    // Read in reverse: the restricted line keeps the only bundle it admits.
    expect(await read(d, one.epc)).toMatchObject({ result: 'PREPARED' });
    expect(await read(d, any.epc)).toMatchObject({ result: 'PREPARED' });
    expect((await detail(d)).lines.map((l) => l.picks[0].bundleId)).toEqual([any.id, one.id]);

    const strict = await sell(await (async () => { await register(m, 4); return m; })(), [4], [ids.n1]);
    const other = await register(m, 4, { supplier: ids.n2 });
    expect((await scan(strict, other.epc).expect(200)).body).toMatchObject({ result: 'INCIDENT', incident: { kind: 'WRONG_SUPPLIER' } });
  });

  it('cancelling after replacing bundles keeps the order reserved with no duplicates', async () => {
    const m = await material();
    const first = await several(m, 2, 4);
    const o = await order(m, [4, 4]);
    const d = await dispatchOf(o, [{ index: 0, quantity: 4 }, { index: 1, quantity: 4 }]);
    const [free] = await several(m, 1, 4);
    expect(await read(d, free.epc)).toMatchObject({ result: 'PREPARED' });
    await http().post(`/dispatches/${d.id}/cancel`).set(as('SALES')).send({ reason: 'Prueba de cancelación' }).expect(200);
    const rows = await prisma.stockReservation.findMany({ where: { salesOrderLine: { salesOrderId: o.id }, status: 'ACTIVE' } });
    expect(rows.reduce((sum, r) => sum + r.quantity, 0)).toBe(8);
    for (const bundle of [...first, free]) expect(await held(bundle.id)).toBeLessThanOrEqual(4);
    // And it can be dispatched again.
    const again = await dispatchOf(o, [{ index: 0, quantity: 4 }, { index: 1, quantity: 4 }]);
    for (const line of (await detail(again)).lines.reverse()) expect(await read(again, line.suggested[0].epc)).toMatchObject({ result: 'PREPARED' });
    await confirm(again).expect(200);
    expect(await ledgerProblems(prisma, [...first, free].map((x) => x.id))).toEqual([]);
  });

  it('two guns at once: the same chip counts once, and two dispatches never share it', async () => {
    const m = await material();
    const bundles = await several(m, 5, 4);
    const d1 = await sell(m, [4, 4]);
    const d2 = await sell(m, [4, 4]);
    const free = (await Promise.all(bundles.map(async (b) => ((await held(b.id)) === 0 ? b : null)))).find((b) => b !== null)!;
    const same = await Promise.all(Array.from({ length: 6 }, () => scan(d1, free.epc)));
    expect(same.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(same.filter((r) => (r.body as { result: string }).result === 'PREPARED')).toHaveLength(1);
    expect((await detail(d1)).progress.prepared).toBe(4);

    const [extra] = await several(m, 1, 4);
    // The bundles d1 let go are free again; this one is fought for.
    const race = await Promise.all([scan(d1, extra.epc), scan(d2, extra.epc, 'SECOND')]);
    expect(race.map((r) => r.status)).toEqual([200, 200]);
    expect(race.filter((r) => (r.body as { result: string }).result === 'PREPARED')).toHaveLength(1);
    expect(await held(extra.id)).toBe(4);

    // Different free bundles at the same time, crossed.
    const pair = await several(m, 2, 4);
    const crossed = await Promise.all([scan(d1, pair[0].epc), scan(d2, pair[1].epc, 'SECOND'), scan(d2, pair[0].epc, 'SECOND'), scan(d1, pair[1].epc)]);
    for (const r of crossed) expect([200, 503]).toContain(r.status);
    for (const d of [d1, d2]) await expectConsistent(d, [...bundles, extra, ...pair]);
  });

  it('a dispatch in progress with the false incidence goes on: reading it again closes it', async () => {
    const m = await material();
    const bundles = await several(m, 3, 4);
    const d = await sell(m, [4, 4, 4]);
    const byLine = await reservedByLine(d, bundles);
    // As the previous version left it: one bundle prepared and an open
    // incidence for a chip that was reserved for this same dispatch.
    expect(await read(d, byLine[0].epc)).toMatchObject({ result: 'PREPARED' });
    await prisma.dispatchIncident.create({
      data: { dispatchId: d.id, kind: 'NOT_AVAILABLE', epc: byLine[2].epc, bundleId: byLine[2].id, message: 'El paquete está reservado para otra orden; no se puede usar en este despacho.', source: 'HANDHELD', occurrences: 3, firstSeenAt: new Date(), lastSeenAt: new Date() },
    });
    expect(await read(d, byLine[2].epc)).toMatchObject({ result: 'PREPARED' });
    expect(await prisma.dispatchIncident.findMany({ where: { dispatchId: d.id }, select: { status: true, occurrences: true, resolvedById: true } })).toEqual([{ status: 'RESOLVED', occurrences: 3, resolvedById: U.WAREHOUSE }]);
    expect(await read(d, byLine[1].epc)).toMatchObject({ result: 'PREPARED' });
    await confirm(d).expect(200);
    expect(await ledgerProblems(prisma, bundles.map((x) => x.id))).toEqual([]);
  });

  // --- Loose profiles that are not there, more of a read bundle, stale screens ---

  const missing = (d: DispatchBody, body: { dispatchLineId: string; bundleId: string; expected: number; found: number }, who = 'WAREHOUSE') =>
    http().post(`/dispatches/${d.id}/loose/missing`).set(as(who)).send(body);
  type Guide = { lines: { id: string; pending: number; prepared: number; loose: { items: { bundleId: string; toTake: number }[] }; suggested: { epc: string; quantity: number }[]; more: { bundleId: string; epc: string; prepared: number; quantity: number }[] }[]; exitSignature: string; progress: { readyToConfirm: boolean } };
  const guide = async (d: DispatchBody) => (await detail(d)) as unknown as Guide;
  const openBundle = (b: Bundle) => http().post(`/inventory/bundles/${b.id}/open`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(201);
  const profiles = async (m: Material) => (await prisma.bundle.aggregate({ where: { referenceId: m.ref }, _sum: { quantity: true } }))._sum.quantity;

  it('loose profiles that are not there: other material covers them, the reviewer counts and the stock is untouched', async () => {
    const m = await material();
    const loose = await register(m, 6);
    await openBundle(loose);
    const d = await sell(m, [4, 2]);
    const closed = await register(m, 20);
    const [first, second] = (await guide(d)).lines;
    expect([first, second].map((l) => l.loose.items)).toMatchObject([[{ bundleId: loose.id, toTake: 4 }], [{ bundleId: loose.id, toTake: 2 }]]);
    const told = await read(d, closed.epc);
    expect(told.result).toBe('LOOSE_FIRST');
    expect(told.message).toMatch(/«No están todos»/);

    // Not what the screen showed, or all of them found: nothing changes.
    const report = { dispatchLineId: first.id, bundleId: loose.id, expected: 4, found: 1 };
    await missing(d, { ...report, expected: 3 }).expect(409);
    await missing(d, { ...report, found: 4 }).expect(400);
    await missing(d, report, 'SALES').expect(403);
    expect(await prisma.dispatch.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ missingBundleIds: [] });

    // Found 1 of 4: it is prepared; the other line leaves that bundle too.
    await missing(d, report).expect(200);
    await missing(d, report).expect(200);
    const after = await guide(d);
    expect(after.lines.map((l) => [l.prepared, l.pending, l.loose.items.reduce((sum, i) => sum + i.toTake, 0), l.suggested.map((s) => s.epc)])).toEqual([[1, 3, 0, [closed.epc]], [0, 2, 0, [closed.epc]]]);
    await expectConsistent(d, [loose, closed]);
    const tasks = await prisma.task.findMany({ where: { createdById: U.WAREHOUSE, title: { contains: d.number } } });
    expect(tasks).toMatchObject([{ kind: 'INCOMPLETE_BUNDLE', description: expect.stringContaining('necesitaba 4 y se encontró 1') }]);
    await prisma.notificationOutbox.deleteMany({ where: { dispatchId: d.id } });
    await prisma.task.deleteMany({ where: { id: tasks[0].id } }); // Its assignee may be from another suite.
    expect(await profiles(m)).toBe(26);

    // Opening the dispatch again does not ask for them; it is read and leaves.
    await http().post(`/dispatches/${d.id}/loose/refresh`).set(as('WAREHOUSE')).expect(200);
    expect(await read(d, closed.epc)).toMatchObject({ result: 'PREPARED', quantity: 5 });
    await confirm(d).expect(200);
    expect([await left(loose.id), await left(closed.id)]).toEqual([5, 15]);
    expect(await ledgerProblems(prisma, [loose.id, closed.id])).toEqual([]);
  });

  it('loose profiles missing with nothing to replace them: it says so and changes nothing', async () => {
    const m = await material();
    const loose = await register(m, 4);
    await openBundle(loose);
    const d = await sell(m, [4]);
    const report = { dispatchLineId: d.lines[0].id, bundleId: loose.id, expected: 4, found: 1 };
    expect((await missing(d, report).expect(409)).body.message).toMatch(/No hay más material libre/);
    expect(await held(loose.id)).toBe(4);
    expect((await guide(d)).lines[0]).toMatchObject({ prepared: 0, loose: { items: [{ toTake: 4 }] } });
    expect(await prisma.task.count({ where: { createdById: U.WAREHOUSE, title: { contains: d.number, startsWith: 'Contar' } } })).toBe(0);
    // Material arrives: now it goes on.
    const closed = await register(m, 4);
    await missing(d, { ...report, found: 0 }).expect(200);
    await prisma.task.deleteMany({ where: { createdById: U.WAREHOUSE, title: { contains: d.number, startsWith: 'Contar' } } });
    await prisma.notificationOutbox.deleteMany({ where: { dispatchId: d.id } });
    expect(await read(d, closed.epc)).toMatchObject({ result: 'PREPARED', quantity: 4 });
    await confirm(d).expect(200);
    expect(await left(loose.id)).toBe(4);
  });

  it('the guide says how many more to take from a bundle already read', async () => {
    const m = await material();
    const big = await register(m, 10);
    const d = await sell(m, [5]);
    expect(await read(d, big.epc)).toMatchObject({ result: 'PREPARED', quantity: 5 });
    const set = (quantity: number) => http().patch(`/dispatches/${d.id}/picks/${big.id}`).set(as('WAREHOUSE')).send({ quantity, dispatchLineId: d.lines[0].id }).expect(200);
    await set(3);
    const short = await guide(d);
    expect(short.lines[0]).toMatchObject({ prepared: 3, pending: 2, suggested: [], more: [{ bundleId: big.id, epc: big.epc, prepared: 3, quantity: 2 }] });
    expect(short.progress.readyToConfirm).toBe(false);
    await set(3 + short.lines[0].more[0].quantity);
    const full = await guide(d);
    expect(full.lines[0]).toMatchObject({ pending: 0, more: [] });
    expect(full.progress.readyToConfirm).toBe(true);
    await confirm(d).expect(200);
    expect(await left(big.id)).toBe(5);
  });

  it('every profile still pending is always in some task of the guide', async () => {
    // Random readings, corrections and openings; the seed is on the failure.
    const seed = Math.floor(Math.random() * 1e9);
    let state = seed;
    const random = (max: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * max);
    };
    const m = await material();
    const bundles = [await register(m, 10), await register(m, 3), await register(m, 2), await register(m, 7), await register(m, 4)];
    const d = await sell(m, [5, 6, 2]);
    for (let step = 0; step < 40; step += 1) {
      const target = bundles[random(bundles.length)];
      const line = d.lines[random(3)];
      const action = random(4);
      if (action <= 1) await scan(d, target.epc).expect(200);
      else if (action === 2) await http().patch(`/dispatches/${d.id}/picks/${target.id}`).set(as('WAREHOUSE')).send({ quantity: random(6), dispatchLineId: line.id });
      else if (random(4) === 0) await http().post(`/inventory/bundles/${target.id}/open`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() });
      const now = await guide(d);
      expect(now.lines.map((l) => l.pending), `semilla ${seed}, paso ${step}`).toEqual(
        now.lines.map((l) => l.suggested.reduce((s, x) => s + x.quantity, 0) + l.more.reduce((s, x) => s + x.quantity, 0) + l.loose.items.reduce((s, x) => s + x.toTake, 0)),
      );
    }
  }, 60_000);

  it('confirming what the screen no longer shows takes nothing out', async () => {
    const m = await material();
    const [x, y] = await several(m, 2, 5);
    const d = await sell(m, [5]);
    await read(d, x.epc);
    const shown = (await guide(d)).exitSignature;
    // Somebody else takes X out and reads Y.
    await http().patch(`/dispatches/${d.id}/picks/${x.id}`).set(as('SECOND')).send({ quantity: 0 }).expect(200);
    await scan(d, y.epc, 'SECOND').expect(200);
    const send = (exitSignature: string, operationKey: string) => http().post(`/dispatches/${d.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey, exitSignature });
    expect((await send(shown, randomUUID()).expect(409)).body.message).toMatch(/Lo preparado cambió/);
    expect([await left(x.id), await left(y.id)]).toEqual([5, 5]);
    // The same bundles again are the same exit, whatever happened between.
    const now = (await guide(d)).exitSignature;
    expect(now).not.toBe(shown);
    const key = randomUUID();
    await send(now, key).expect(200);
    await send(now, key).expect(200);
    expect([await left(x.id), await left(y.id)]).toEqual([5, 0]);
  });

  it('a dispatch created again with the same key and other quantities is refused', async () => {
    const m = await material();
    await register(m, 5);
    const o = await order(m, [5]);
    const body = { operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(4), lines: [{ salesOrderLineId: o.lines[0].id, quantity: 1 }] };
    const send = (data: object) => http().post(`/sales-orders/${o.id}/dispatches`).set(as('SALES')).send(data);
    const d = (await send(body).expect(201)).body as DispatchBody;
    expect((await send({ ...body, lines: [{ ...body.lines[0], quantity: 4 }] }).expect(409)).body.message).toContain(d.number);
    expect((await send(body).expect(201)).body.id).toBe(d.id);
    expect(await prisma.dispatch.count({ where: { salesOrderId: o.id } })).toBe(1);
  });
});

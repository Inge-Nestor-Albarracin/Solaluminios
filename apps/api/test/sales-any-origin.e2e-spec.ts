import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Sales choose only reference and colour (user, 16/12/2026): a line without
// origin is sold at the most expensive enabled price, reserves stock of any
// origin and the warehouse may prepare National or China material. Lines
// that still require an origin (older quotes) keep that restriction.
describe('Sales without origin (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', loc: '', aisle: '', rack: '', ref: '', finish: '', n1: '', cn: '', customer: '' };
  const prices = { national: '', china: '' };
  const bundles = { nat: { id: '', epc: '' }, cn: { id: '', epc: '' } };
  let n = 0;
  let ip = 0;
  const epc = () => `ANYOR${S}${String(++n).padStart(5, '0')}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.36.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const register = async (origin: 'NATIONAL' | 'CHINA', supplierId: string, quantity: number) => {
    const code = epc();
    const res = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: code,
        referenceId: ids.ref,
        finishId: ids.finish,
        quantity,
        inventoryLocationId: ids.loc,
        rackId: ids.rack,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        origin,
        supplierId,
      })
      .expect(201);
    return { id: (res.body as { id: string }).id, epc: code };
  };
  const buyAndEnable = async (supplierId: string, origin: 'NATIONAL' | 'CHINA', grossAmount: string) => {
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({
        supplierId,
        documentNumber: `ANY-${origin}-${S}`,
        documentDate: '2026-12-16',
        lines: [{ referenceId: ids.ref, finishId: ids.finish, origin, quantity: 10, grossAmount, discountPercent: '0', taxRatePercent: '0' }],
      })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    const price = await http()
      .post('/sale-prices')
      .set(as('ADMIN'))
      .send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true })
      .expect(201);
    return (price.body as { id: string }).id;
  };
  const reservedOn = async (bundleId: string, salesOrderLineId?: string) =>
    (
      await prisma.stockReservation.aggregate({
        where: { status: 'ACTIVE', bundleId, ...(salesOrderLineId ? { salesOrderLineId } : {}) },
        _sum: { quantity: true },
      })
    )._sum.quantity ?? 0;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SALES', 'WAREHOUSE'] as const) {
      const user = await createTestUser(app, role, `ANY${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    const branch = await prisma.branch.create({ data: { code: `ANY-${S}`, name: 'Cualquier origen' } });
    const loc = await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `ANY-${S}`, name: 'Bodega cualquier origen' } });
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: loc.id, number: 4 } });
    const rack = await prisma.rack.create({ data: { aisleId: aisle.id, number: 2 } });
    Object.assign(ids, { branch: branch.id, loc: loc.id, aisle: aisle.id, rack: rack.id });
    await prisma.user.updateMany({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: loc.id } });
    ids.ref = (await prisma.reference.create({ data: { code: `ANY-REF-${S}` } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `ANY-F-${S}`, description: `Mate cualquier origen ${S}` } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `ANY-N1-${S}`, name: `Nacional ${S}`, origins: ['NATIONAL'] } })).id;
    ids.cn = (await prisma.supplier.create({ data: { code: `ANY-CN-${S}`, name: `China ${S}`, origins: ['CHINA'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente cualquier origen ${S}`, createdById: U.SALES } })).id;
    // National: 10 000 → 13 000; China: 20 000 → 26 000 (30 % each).
    prices.national = await buyAndEnable(ids.n1, 'NATIONAL', '100000');
    prices.china = await buyAndEnable(ids.cn, 'CHINA', '200000');
    // The National bundle is older: FIFO would use it first.
    bundles.nat = await register('NATIONAL', ids.n1, 10);
    bundles.cn = await register('CHINA', ids.cn, 10);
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
        () => prisma.supplier.deleteMany({ where: { id: { in: [ids.n1, ids.cn] } } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: ids.ref } }),
        () => prisma.finish.deleteMany({ where: { id: ids.finish } }),
        () => prisma.rack.deleteMany({ where: { id: ids.rack } }),
        () => prisma.aisle.deleteMany({ where: { id: ids.aisle } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: ids.loc } }),
        () => prisma.branch.deleteMany({ where: { id: ids.branch } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  it('without origin, sales see and save the most expensive enabled price', async () => {
    const national = await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}&origin=NATIONAL`).set(as('SALES')).expect(200);
    const china = await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}&origin=CHINA`).set(as('SALES')).expect(200);
    expect(national.body).toMatchObject({ available: true, unitPrice: '13000.00' });
    expect(china.body).toMatchObject({ available: true, unitPrice: '26000.00' });
    const any = await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}`).set(as('SALES')).expect(200);
    expect(any.body).toMatchObject({ available: true, unitPrice: '26000.00' });
    // A required supplier: the most expensive of the origins it supplies.
    const n1 = await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}&supplierId=${ids.n1}`).set(as('SALES')).expect(200);
    expect(n1.body).toMatchObject({ available: true, unitPrice: '13000.00' });

    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, quantity: 5, discountPercent: '0', taxRatePercent: '19' }] })
      .expect(201);
    expect(quote.body.lines[0]).toMatchObject({ origin: null, unitPrice: '26000', salePriceId: prices.china });
  });

  it('an order without origin reserves any origin; an older line with origin keeps it; the warehouse prepares both', async () => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({
        customerId: ids.customer,
        paymentMethod: 'CASH',
        lines: [
          { referenceId: ids.ref, finishId: ids.finish, quantity: 10, discountPercent: '0', taxRatePercent: '19' },
          { referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, discountPercent: '0', taxRatePercent: '19' },
        ],
      })
      .expect(201);
    expect(quote.body.lines.map((line: { origin: string | null; unitPrice: string }) => [line.origin, line.unitPrice])).toEqual([
      [null, '26000'],
      ['NATIONAL', '13000'],
    ]);
    const order = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as {
      id: string;
      lines: { id: string; lineNo: number; origin: string | null }[];
    };
    const [anyLine, nationalLine] = [...order.lines].sort((a, b) => a.lineNo - b.lineNo);
    // Kept on the order, not shown to the seller.
    expect([anyLine.origin, nationalLine.origin]).toEqual([null, null]);
    expect((await prisma.salesOrderLine.findUniqueOrThrow({ where: { id: nationalLine.id } })).origin).toBe('NATIONAL');
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.loc }).expect(200);
    // The National line is planned first (restricted) and takes the National
    // bundle, although it is older; the line without origin takes China's.
    expect(await reservedOn(bundles.nat.id, nationalLine.id)).toBe(10);
    expect(await reservedOn(bundles.cn.id, anyLine.id)).toBe(10);

    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({
          operationKey: randomUUID(),
          assigneeId: U.WAREHOUSE,
          dueAt: inHours(4),
          lines: [
            { salesOrderLineId: anyLine.id, quantity: 10 },
            { salesOrderLineId: nationalLine.id, quantity: 10 },
          ],
        })
        .expect(201)
    ).body as { id: string };
    // China material is accepted for the line without origin…
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: bundles.cn.epc }).expect(200)).body).toMatchObject({
      result: 'PREPARED',
      quantity: 10,
    });
    // …and the National bundle goes to the National line.
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: bundles.nat.epc }).expect(200)).body).toMatchObject({
      result: 'PREPARED',
      quantity: 10,
    });
    const detail = (await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as {
      lines: { lineNo: number; origin: string | null; pending: number; picks: { epc: string }[] }[];
    };
    expect(detail.lines.map((line) => [line.lineNo, line.origin, line.pending, line.picks.map((pick) => pick.epc)])).toEqual([
      [1, null, 0, [bundles.cn.epc]],
      [2, 'NATIONAL', 0, [bundles.nat.epc]],
    ]);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: bundles.cn.id } })).quantity).toBe(0);
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: bundles.nat.id } })).quantity).toBe(0);
    expect(await ledgerProblems(prisma, [bundles.cn.id, bundles.nat.id])).toEqual([]);
  });
});

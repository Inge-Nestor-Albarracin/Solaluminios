import { ledgerProblems } from './support/concurrency.js';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Sales by length (docs/bitacora.md#venta-por-medida, part 1): every profile is 6 m;
// a line may sell shorter pieces, charged in proportion (price × length ÷ 6),
// at least 3 m in Detal and 1 m in Ventanería; some references (S369, S351)
// are sold whole only. Each piece still reserves a whole profile.
describe('Sales by length (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', loc: '', aisle: '', rack: '', ref: '', whole: '', finish: '', n1: '', customer: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.38.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  type Line = { lineNo: number; quantity: number; lengthMeters: string | null; unitPrice: string; lineSubtotal: string; lineTotal: string };
  const line = (referenceId: string, quantity: number, lengthMeters?: string, extra: Record<string, unknown> = {}) => ({
    referenceId,
    finishId: ids.finish,
    quantity,
    ...(lengthMeters === undefined ? {} : { lengthMeters }),
    discountPercent: '0',
    taxRatePercent: '19',
    ...extra,
  });
  const quote = (lines: Record<string, unknown>[], saleType: 'RETAIL' | 'WINDOWS' | 'OFFCUT' = 'RETAIL', extra: Record<string, unknown> = {}) =>
    http().post('/quotes').set(as('SALES')).send({ customerId: ids.customer, paymentMethod: 'CASH', saleType, lines, ...extra });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SALES', 'WAREHOUSE'] as const) {
      const user = await createTestUser(app, role, `LEN${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    ids.branch = (await prisma.branch.create({ data: { code: `LEN-${S}`, name: `Medidas ${S}` } })).id;
    ids.loc = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `LEN-${S}`, name: 'Bodega medidas' } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.loc, number: 1 } })).id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 1 } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.loc } });
    ids.ref = (await prisma.reference.create({ data: { code: `LEN-REF-${S}` } })).id;
    // Like S369 and S351: whole profiles only.
    ids.whole = (await prisma.reference.create({ data: { code: `LEN-ZOC-${S}`, soldByLength: false } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `LEN-F-${S}`, description: `Negro medidas ${S}` } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `LEN-N1-${S}`, name: `Nacional medidas ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente medidas ${S}`, createdById: U.SALES } })).id;
    // 20.000 per profile + 30 % = 26.000 for both references.
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({
        supplierId: ids.n1,
        documentNumber: `LEN-${S}`,
        documentDate: '2026-12-16',
        lines: [ids.ref, ids.whole].map((referenceId) => ({ referenceId, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, grossAmount: '200000', discountPercent: '0', taxRatePercent: '0' })),
      })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    for (const purchaseLine of confirmed.body.lines as { id: string }[]) {
      await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: purchaseLine.id, markupPercent: '30', enabled: true }).expect(201);
    }
  });

  beforeAll(async () => {
    await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: `LENCHIP${S}0001`,
        referenceId: ids.ref,
        finishId: ids.finish,
        quantity: 10,
        inventoryLocationId: ids.loc,
        rackId: ids.rack,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        origin: 'NATIONAL',
        supplierId: ids.n1,
      })
      .expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const refs = [ids.ref, ids.whole];
      const oIds = (await prisma.salesOrder.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((o) => o.id);
      const dIds = (await prisma.dispatch.findMany({ where: { salesOrderId: { in: oIds } }, select: { id: true } })).map((d) => d.id);
      const bIds = (await prisma.bundle.findMany({ where: { referenceId: { in: refs } }, select: { id: true } })).map((b) => b.id);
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
        () => prisma.stockLot.deleteMany({ where: { referenceId: { in: refs } } }),
        () => prisma.salePrice.deleteMany({ where: { referenceId: { in: refs } } }),
        () => prisma.purchase.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.supplier.deleteMany({ where: { id: ids.n1 } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: { in: refs } } }),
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

  it('pieces are charged in proportion; 6 m (or nothing) is a whole profile', async () => {
    const saved = await quote([line(ids.ref, 2, '3.5'), line(ids.ref, 1), line(ids.ref, 1, '6')]).expect(201);
    const lines = saved.body.lines as Line[];
    // 26.000 × 3,5 ÷ 6 = 15.166,67 per piece; 2 pieces = 30.333,34.
    expect(lines.map((l) => [l.quantity, l.lengthMeters, l.unitPrice, l.lineSubtotal])).toEqual([
      [2, '3.5', '26000', '30333.34'],
      [1, null, '26000', '26000'],
      [1, null, '26000', '26000'],
    ]);
    expect(saved.body.subtotal).toBe('82333.34');
    // The sale price endpoint tells whether the reference is sold by metres.
    expect((await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}`).set(as('SALES')).expect(200)).body).toMatchObject({ soldByLength: true });
    expect((await http().get(`/sales/price?referenceId=${ids.whole}&finishId=${ids.finish}`).set(as('SALES')).expect(200)).body).toMatchObject({ soldByLength: false });
  });

  it('minimum 3 m in Detal and 1 m in Ventanería; at most 6 m, to the centimetre', async () => {
    expect((await quote([line(ids.ref, 1, '2.99')]).expect(400)).body.message).toMatch(/Renglón 1: en Detal la medida mínima es 3 m/);
    await quote([line(ids.ref, 1, '3')]).expect(201);
    const windows = await quote([line(ids.ref, 1, '1')], 'WINDOWS').expect(201);
    expect((windows.body.lines as Line[])[0]).toMatchObject({ lengthMeters: '1', lineSubtotal: '4333.33' });
    expect((await quote([line(ids.ref, 1, '0.5')], 'WINDOWS').expect(400)).body.message).toMatch(/en Ventanería la medida mínima es 1 m/);
    expect((await quote([line(ids.ref, 1, '6.5')]).expect(400)).body.message).toMatch(/la medida máxima es 6 m/);
    expect((await quote([line(ids.ref, 1, '3.555')]).expect(400)).body.message).toMatch(/máximo 2 decimales/);
  });

  it('a reference sold whole only refuses pieces until administration allows it', async () => {
    expect((await quote([line(ids.whole, 1, '3')]).expect(400)).body.message).toMatch(new RegExp(`LEN-ZOC-${S} se vende solo en perfiles completos de 6 m`));
    await quote([line(ids.whole, 1, '6')]).expect(201);
    // SALES cannot change the mark; ADMIN can.
    const reference = await prisma.reference.findUniqueOrThrow({ where: { id: ids.whole } });
    await http().patch(`/catalog/references/${ids.whole}`).set(as('SALES')).send({ soldByLength: true }).expect(403);
    const changed = await http()
      .patch(`/catalog/references/${ids.whole}`)
      .set(as('ADMIN'))
      .send({ soldByLength: true, expectedUpdatedAt: reference.updatedAt.toISOString() })
      .expect(200);
    expect(changed.body).toMatchObject({ soldByLength: true });
    await quote([line(ids.whole, 1, '3')]).expect(201);
    await prisma.reference.update({ where: { id: ids.whole }, data: { soldByLength: false } });
  });

  it('a manual price is per 6 m profile and charged in proportion too', async () => {
    const saved = await quote([line(ids.ref, 3, '4', { manualUnitPrice: '30000', priceReason: 'Cliente frecuente con precio acordado' })]).expect(201);
    // 30.000 × 4 ÷ 6 = 20.000 per piece; 3 pieces = 60.000.
    expect((saved.body.lines as Line[])[0]).toMatchObject({ lengthMeters: '4', unitPrice: '30000', lineSubtotal: '60000' });
  });

  it('the order keeps the length and the amounts; each piece reserves a whole profile', async () => {
    const saved = await quote([line(ids.ref, 2, '3.5')]).expect(201);
    const order = (await http().post(`/quotes/${saved.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as {
      id: string;
      total: string;
      lines: (Line & { id: string })[];
    };
    expect(order.lines[0]).toMatchObject({ quantity: 2, lengthMeters: '3.5', unitPrice: '26000', lineSubtotal: '30333.34' });
    expect(order.total).toBe(saved.body.total);
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    const reserved = await prisma.stockReservation.aggregate({ where: { salesOrderLineId: order.lines[0].id, status: 'ACTIVE' }, _sum: { quantity: true } });
    expect(reserved._sum.quantity).toBe(2);
  });
  // Part 2: «Retal», pieces found loose; never reserved nor taken from the
  // stock: the warehouse of the branch marks their delivery.
  it('Retal: pieces only, any length below 6 m, no stock; the warehouse delivers it', async () => {
    expect((await quote([line(ids.ref, 1)], 'OFFCUT').expect(400)).body.message).toMatch(/Renglón 1: en Retal escribe la medida del pedazo, menos de 6 m/);
    expect((await quote([line(ids.ref, 1, '6')], 'OFFCUT').expect(400)).body.message).toMatch(/en Retal escribe la medida del pedazo/);
    expect((await quote([line(ids.ref, 1, '0.5')], 'OFFCUT', { assemblyAmount: '10000' }).expect(400)).body.message).toMatch(/En Retal no se cobran ensamble ni instalación/);
    const saved = await quote([line(ids.ref, 2, '0.5')], 'OFFCUT').expect(201);
    // 26.000 × 0,5 ÷ 6 = 2.166,67 per piece.
    expect(saved.body).toMatchObject({ saleType: 'OFFCUT' });
    expect((saved.body.lines as Line[])[0]).toMatchObject({ lengthMeters: '0.5', lineSubtotal: '4333.34' });
    const stockBefore = await prisma.bundle.aggregate({ where: { referenceId: ids.ref }, _sum: { quantity: true } });
    const order = (await http().post(`/quotes/${saved.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as {
      id: string;
      number: string;
      lines: { id: string; stockTracked: boolean; unauthorisedQuantity: number }[];
    };
    expect(order.lines[0]).toMatchObject({ stockTracked: false, unauthorisedQuantity: 0 });
    const confirmed = await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    expect(confirmed.body).toMatchObject({ confirmed: true, order: { status: 'CONFIRMED' } });
    expect(await prisma.stockReservation.count({ where: { salesOrderLineId: order.lines[0].id } })).toBe(0);
    // The warehouse of the branch gets the delivery task.
    const task = await prisma.task.findFirstOrThrow({ where: { salesOrderId: order.id, kind: 'UNTRACKED_DELIVERY' } });
    expect(task).toMatchObject({ assigneeId: U.WAREHOUSE, title: `Entregar retal · ${order.number}` });
    expect(task.description).toMatch(/Pedazos de retal/);
    expect(task.description).toMatch(/pedazos de 0,50 m/);
    // No dispatch for it.
    await http()
      .post(`/sales-orders/${order.id}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: new Date(Date.now() + 3_600_000).toISOString(), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 2 }] })
      .expect(400);
    const delivered = await http().post(`/sales-orders/${order.id}/untracked-delivery`).set(as('WAREHOUSE')).expect(200);
    expect(delivered.body).toMatchObject({ delivered: 1, orderCompleted: true });
    // The stock never moved.
    const stockAfter = await prisma.bundle.aggregate({ where: { referenceId: ids.ref }, _sum: { quantity: true } });
    expect(stockAfter._sum.quantity).toBe(stockBefore._sum.quantity);
  });
  // Part 3: the total delivered includes offcuts but the stock ledger does not.
  async function piecesDispatch(count: number, whole = false) {
    const saved = await quote([line(ids.ref, count, '3.5'), ...(whole ? [line(ids.ref, 1)] : [])]).expect(201);
    const order = (await http().post(`/quotes/${saved.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as {
      id: string; lines: { id: string; quantity: number }[];
    };
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    const create = async () => {
      const res = await http().post(`/sales-orders/${order.id}/dispatches`).set(as('SALES')).send({
        operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: new Date(Date.now() + 3600000).toISOString(),
        lines: order.lines.map((l) => ({ salesOrderLineId: l.id, quantity: l.quantity })),
      }).expect(201);
      const id = (res.body as { id: string }).id;
      const path = `/dispatches/${id}`;
      const lines = await prisma.dispatchLine.findMany({ where: { dispatchId: id }, orderBy: { salesOrderLine: { lineNo: 'asc' } } });
      const decide = (offcut: number, index = 0, who = 'WAREHOUSE') =>
        http().post(`${path}/lines/${lines[index].id}/pieces`).set(as(who)).send({ offcut });
      const confirm = () => http().post(`${path}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() });
      const held = async () => (await prisma.stockReservation.aggregate({ where: { dispatchLineId: lines[0].id, status: 'ACTIVE' }, _sum: { quantity: true } }))._sum.quantity ?? 0;
      return { id, path, decide, confirm, held, order, create };
    };
    return create();
  }

  it('restores reservations when correcting or cancelling; whole lines reject a split', async () => {
    const d = await piecesDispatch(2, true);
    await d.decide(1, 1).expect(400);
    await d.decide(1).expect(200);
    expect(await d.held()).toBe(1);
    await d.decide(0, 0, 'ADMIN').expect(200);
    expect(await d.held()).toBe(2);
    await d.decide(2).expect(200);
    await http().post(`${d.path}/cancel`).set(as('SALES')).send({ reason: 'Volver a preparar el despacho' }).expect(200);
    const again = await d.create();
    expect(await again.held()).toBe(2);
    await again.confirm().expect(409);
  });

  it('all offcuts: no preparation or inventory movements, but completes the order', async () => {
    const d = await piecesDispatch(1);
    const saved = await d.decide(1).expect(200);
    expect(saved.body).toMatchObject({ progress: { readyToConfirm: true, prepared: 0 } });
    expect(await d.held()).toBe(0);
    await d.confirm().expect(200);
    expect(await prisma.inventoryMovement.count({ where: { dispatchId: d.id } })).toBe(0);
    expect(await prisma.salesOrder.findUnique({ where: { id: d.order.id } })).toMatchObject({ status: 'COMPLETED' });
    await d.decide(0).expect(409);
  });

  it('requires a split, dispatches two profiles for three pieces and protects prepared quantities', async () => {
    const d = await piecesDispatch(3);
    expect(await d.held()).toBe(3);
    await d.confirm().expect(409);
    await d.decide(1, 0, 'SALES').expect(403);
    for (const invalid of [-1, 1.5, 4]) await d.decide(invalid).expect(400);
    const saved = await d.decide(1).expect(200);
    expect(saved.body).toMatchObject({ lines: [{ pending: 2, pieces: { offcut: 1, decided: true, total: 3 } }] });
    expect(await d.held()).toBe(2);
    const epc = `LENCHIP${S}0001`;
    const bundle = await prisma.bundle.findUniqueOrThrow({ where: { epc } });
    const scan = await http().post(`${d.path}/scan`).set(as('WAREHOUSE')).send({ epc }).expect(200);
    expect(scan.body).toMatchObject({ result: 'PREPARED', quantity: 2 });
    await d.decide(2).expect(409);
    await http().patch(`${d.path}/picks/${bundle.id}`).set(as('WAREHOUSE')).send({ quantity: 3 }).expect(400);
    await d.confirm().expect(200);
    const order = await http().get(`/sales-orders/${d.order.id}`).set(as('SALES')).expect(200);
    expect(order.body).toMatchObject({ status: 'COMPLETED', lines: [{ dispatchedQuantity: 3, deliveredOffcuts: 1 }] });
    expect(await prisma.inventoryMovement.findMany({ where: { dispatchId: d.id, type: 'EXIT' } })).toMatchObject([{ quantity: 2 }]);
    expect(await ledgerProblems(prisma, [bundle.id])).toEqual([]);
  });

  it('does not reclaim stock already assigned to another order on correction or cancellation', async () => {
    const d = await piecesDispatch(1);
    await d.decide(1).expect(200);
    const stock = await prisma.bundle.findMany({ where: { referenceId: ids.ref }, include: { reservations: { where: { status: 'ACTIVE' } } } });
    const free = stock.reduce((sum, b) => sum + b.quantity - b.reservations.reduce((n, r) => n + r.quantity, 0), 0);
    const other = await piecesDispatch(free);
    await d.decide(0).expect(409);
    // Cancelling is still possible: the order goes back to pending supply
    // with nothing reserved, and the other order keeps its material.
    await http().post(`${d.path}/cancel`).set(as('SALES')).send({ reason: 'Intento sin disponibilidad' }).expect(200);
    expect(await other.held()).toBe(free);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: d.order.id } })).status).toBe('PENDING_SUPPLY');
    expect(await prisma.stockReservation.count({ where: { salesOrderLine: { salesOrderId: d.order.id }, status: 'ACTIVE' } })).toBe(0);
  });
});

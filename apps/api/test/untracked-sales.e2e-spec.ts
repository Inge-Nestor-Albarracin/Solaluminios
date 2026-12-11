import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// «Venta sin inventario»: only the pilot references are counted in the
// inventory. The rest are sold at the administrator's list price, never
// reserved nor dispatched by RFID; a warehouse user (in turn) gets a task and
// marks them delivered, which completes the order when nothing else is
// pending. They can be returned (money only: they never were in stock).
interface OrderLine {
  id: string;
  lineNo: number;
  stockTracked: boolean;
  unitPrice: string;
  reservedQuantity: number;
  dispatchedQuantity: number;
  pendingQuantity: number;
  unauthorisedQuantity: number;
  deliveredBy: { id: string } | null;
}
interface OrderBody {
  id: string;
  number: string;
  status: string;
  total: string;
  lines: OrderLine[];
}

describe('Sales without inventory (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { tracked: '', free: '', finish: '', supplier: '', customer: '', loc: '', otherLoc: '', listPrice: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.96.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const line = (referenceId: string, extra: Record<string, unknown> = {}) => ({
    referenceId,
    finishId: ids.finish,
    origin: 'NATIONAL',
    quantity: 5,
    discountPercent: '0',
    taxRatePercent: '19',
    ...extra,
  });
  const quote = (lines: Record<string, unknown>[], who = 'SALES') => http().post('/quotes').set(as(who)).send({ customerId: ids.customer, paymentMethod: 'CASH', lines });
  const convert = async (quoteId: string) => (await http().post(`/quotes/${quoteId}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as OrderBody;
  const confirm = (orderId: string) => http().post(`/sales-orders/${orderId}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.loc });
  const deliver = (orderId: string, who: string) => http().post(`/sales-orders/${orderId}/untracked-delivery`).set(as(who)).send({});
  const getOrder = async (id: string) => (await http().get(`/sales-orders/${id}`).set(as('SALES')).expect(200)).body as OrderBody;
  const deliveryTask = (salesOrderId: string) => prisma.task.findUniqueOrThrow({ where: { salesOrderId_kind: { salesOrderId, kind: 'UNTRACKED_DELIVERY' } } });
  const whoIs = (userId: string) => Object.keys(U).find((key) => U[key] === userId)!;
  const freeOrder = async () => convert(((await quote([line(ids.free)]).expect(201)).body as { id: string }).id);

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role] of [
      ['ADMIN', 'ADMIN'],
      ['SALES', 'SALES'],
      ['W1', 'WAREHOUSE'],
      ['W2', 'WAREHOUSE'],
      ['WOTHER', 'WAREHOUSE'],
    ] as const) {
      const user = await createTestUser(app, role, `VSI${S}${key}`);
      H[key] = user.headers;
      U[key] = user.id;
    }
    const branch = await prisma.branch.create({ data: { code: `VSI-${S}`, name: `Sede sin inventario ${S}` } });
    ids.loc = (await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `VSIB-${S}`, name: 'Bodega piloto', type: 'WAREHOUSE' } })).id;
    ids.otherLoc = (await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `VSIO-${S}`, name: 'Otra bodega', type: 'WAREHOUSE' } })).id;
    await prisma.user.updateMany({ where: { id: { in: [U.W1, U.W2] } }, data: { defaultInventoryLocationId: ids.loc } });
    await prisma.user.update({ where: { id: U.WOTHER }, data: { defaultInventoryLocationId: ids.otherLoc } });
    ids.tracked = (await prisma.reference.create({ data: { code: `VSI-T-${S}`, stockTracked: true } })).id;
    ids.free = (await prisma.reference.create({ data: { code: `VSI-F-${S}`, description: 'Perfil sin inventario' } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `VSI-${S}`, description: 'Negro' } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `VSI-${S}`, name: 'Proveedor piloto', origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente sin inventario ${S}`, createdById: U.SALES } })).id;
    // The tracked reference keeps the purchase price (as today).
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({
        supplierId: ids.supplier,
        documentNumber: `VSI-${S}`,
        documentDate: '2026-10-20',
        lines: [{ referenceId: ids.tracked, finishId: ids.finish, origin: 'NATIONAL', quantity: 7, grossAmount: '70000', discountPercent: '0', taxRatePercent: '0' }],
      })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  it('references are sold without inventory unless an administrator marks them; only ADMIN marks', async () => {
    expect((await http().get(`/catalog/references/${ids.free}`).set(as('ADMIN')).expect(200)).body.stockTracked).toBe(false);
    await http().patch(`/catalog/references/${ids.free}`).set(as('SALES')).send({ stockTracked: true }).expect(403);
    const marked = (await http().patch(`/catalog/references/${ids.free}`).set(as('ADMIN')).send({ stockTracked: true }).expect(200)).body;
    expect(marked.stockTracked).toBe(true);
    await http().patch(`/catalog/references/${ids.free}`).set(as('ADMIN')).send({ stockTracked: false }).expect(200);
  });

  it('price list: ADMIN only, one price per reference, color and origin, audited', async () => {
    const body = { referenceId: ids.free, finishId: ids.finish, origin: 'NATIONAL', unitPrice: '12500' };
    await http().post('/list-prices').set(as('SALES')).send(body).expect(403);
    await http().post('/list-prices').set(as('ADMIN')).send({ ...body, unitPrice: '0' }).expect(400);
    await http().post('/list-prices').set(as('ADMIN')).send({ ...body, unitPrice: '1.234' }).expect(400);
    const created = (await http().post('/list-prices').set(as('ADMIN')).send(body).expect(201)).body;
    ids.listPrice = created.id;
    expect(created).toMatchObject({ unitPrice: '12500', active: true, reference: { stockTracked: false } });
    expect((await http().post('/list-prices').set(as('ADMIN')).send(body).expect(409)).body.message).toMatch(/Ya hay un precio de lista/);
    await http().get('/list-prices').set(as('SALES')).expect(403);
    expect(((await http().get(`/list-prices?search=VSI-F-${S}`).set(as('ADMIN')).expect(200)).body as unknown[]).length).toBe(1);
    // The seller receives it as the price of that profile.
    const price = (await http().get(`/sales/price?referenceId=${ids.free}&finishId=${ids.finish}&origin=NATIONAL`).set(as('SALES')).expect(200)).body;
    expect(price).toEqual({ available: true, stockTracked: false, accessory: false, chips: { bundles: 0, quantity: 0 }, unitPrice: '12500.00' });
    const china = (await http().get(`/sales/price?referenceId=${ids.free}&finishId=${ids.finish}&origin=CHINA`).set(as('SALES')).expect(200)).body;
    expect(china).toMatchObject({ available: false, stockTracked: false, message: expect.stringMatching(/sin inventario/) });
    // Edits are audited.
    await http().patch(`/list-prices/${ids.listPrice}`).set(as('ADMIN')).send({ unitPrice: '13000' }).expect(200);
    const events = await prisma.auditEvent.findMany({ where: { entityId: ids.listPrice }, select: { action: true } });
    expect(events.map((e) => e.action).sort()).toEqual(['LIST_PRICE_CREATED', 'LIST_PRICE_UPDATED']);
  });

  it('a quote prices a profile without inventory from the list; without a list price, only a manual price', async () => {
    const q = (await quote([line(ids.free)]).expect(201)).body;
    expect(q.lines[0]).toMatchObject({ unitPrice: '13000', listPriceId: ids.listPrice });
    const admin = (await http().get(`/quotes/${q.id}`).set(as('ADMIN')).expect(200)).body;
    expect(admin.lines[0]).toMatchObject({ pricingMethod: 'PRICE_LIST', costBasis: null });
    // The seller's discount limit applies the same.
    await quote([line(ids.free, { discountPercent: '10' })]).expect(400);
    // An inactive list price is not used; a manual price still is (with authorisation).
    await http().patch(`/list-prices/${ids.listPrice}`).set(as('ADMIN')).send({ active: false }).expect(200);
    expect((await quote([line(ids.free)]).expect(400)).body.message).toMatch(/se vende sin inventario y no tiene precio de lista/);
    await quote([line(ids.free, { manualUnitPrice: '15000', priceReason: 'Cliente frecuente con precio acordado' })]).expect(201);
    await http().patch(`/list-prices/${ids.listPrice}`).set(as('ADMIN')).send({ active: true }).expect(200);
  });

  it('confirming reserves nothing for it; a warehouse user of the location (in turn) gets the delivery task; dispatching it is refused', async () => {
    const first = await freeOrder();
    expect(first.lines[0]).toMatchObject({ stockTracked: false, unauthorisedQuantity: 0, pendingQuantity: 5 });
    expect((await confirm(first.id).expect(200)).body).toMatchObject({ confirmed: true, shortages: [] });
    expect((await getOrder(first.id)).status).toBe('CONFIRMED');
    expect(await prisma.stockReservation.count({ where: { salesOrderLine: { salesOrderId: first.id } } })).toBe(0);
    const task1 = await deliveryTask(first.id);
    expect([U.W1, U.W2]).toContain(task1.assigneeId);
    expect(task1.description).toMatch(/Renglón 1: 5 × VSI-F-/);
    expect(await prisma.notificationOutbox.count({ where: { userId: task1.assigneeId, kind: 'untracked-delivery' } })).toBeGreaterThan(0);
    // The next one goes to the other warehouse user of that location.
    const second = await freeOrder();
    await confirm(second.id).expect(200);
    expect((await deliveryTask(second.id)).assigneeId).not.toBe(task1.assigneeId);
    // Confirming again opens no second task.
    await confirm(first.id).expect(200);
    expect(await prisma.task.count({ where: { salesOrderId: first.id, kind: 'UNTRACKED_DELIVERY' } })).toBe(1);
    // Never dispatched by RFID (API and database).
    const dispatch = await http()
      .post(`/sales-orders/${first.id}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U.W1, dueAt: inHours(5), lines: [{ salesOrderLineId: first.lines[0].id, quantity: 5 }] });
    expect(dispatch.status).toBe(400);
    expect(dispatch.body.message).toMatch(/se vendió sin inventario/);
    const bundle = await prisma.bundle.findFirst({ select: { id: true } });
    if (bundle) {
      await expect(prisma.stockReservation.create({ data: { bundleId: bundle.id, salesOrderLineId: first.lines[0].id, quantity: 1, createdById: U.ADMIN } })).rejects.toThrow(
        /se vendió sin inventario/,
      );
    }
  });

  it('only its assignee (or ADMIN) marks it delivered; that completes the order; the task is not completed by hand', async () => {
    const o = await freeOrder();
    await confirm(o.id).expect(200);
    const task = await deliveryTask(o.id);
    const assignee = whoIs(task.assigneeId);
    const other = assignee === 'W1' ? 'W2' : 'W1';
    await http().patch(`/tasks/${task.id}/complete`).set(as(assignee)).send({}).expect(409);
    await deliver(o.id, other).expect(404);
    await deliver(o.id, 'WOTHER').expect(404);
    await deliver(o.id, 'SALES').expect(403);
    expect((await deliver(o.id, assignee).expect(200)).body).toEqual({ delivered: 1, orderCompleted: true });
    const order = await getOrder(o.id);
    expect(order.status).toBe('COMPLETED');
    expect(order.lines[0]).toMatchObject({ dispatchedQuantity: 5, pendingQuantity: 0, deliveredBy: { id: task.assigneeId } });
    expect(await deliveryTask(o.id)).toMatchObject({ completedAt: expect.any(Date) });
    expect(await prisma.notificationOutbox.count({ where: { userId: U.SALES, kind: 'untracked-delivered', dedupeKey: { contains: o.id } } })).toBe(1);
    // Repeating it changes nothing.
    expect((await deliver(o.id, assignee).expect(200)).body).toEqual({ delivered: 0, orderCompleted: true });
    expect(await prisma.auditEvent.count({ where: { entityId: o.id, action: 'UNTRACKED_DELIVERED' } })).toBe(1);
  });

  it('a mixed order: the counted line still waits for stock after the delivery without inventory', async () => {
    const q = (await quote([line(ids.tracked, { quantity: 3 }), line(ids.free)]).expect(201)).body;
    const o = await convert(q.id);
    expect(o.lines.map((l) => l.stockTracked)).toEqual([true, false]);
    const confirmed = (await confirm(o.id).expect(200)).body;
    expect(confirmed.confirmed).toBe(false);
    expect(confirmed.shortages.map((s: { lineNo: number }) => s.lineNo)).toEqual([1]);
    const task = await deliveryTask(o.id);
    expect((await deliver(o.id, whoIs(task.assigneeId)).expect(200)).body).toEqual({ delivered: 1, orderCompleted: false });
    expect((await getOrder(o.id)).status).toBe('PENDING_SUPPLY');
  });

  it('cancelling the order withdraws its delivery task', async () => {
    const o = await freeOrder();
    await confirm(o.id).expect(200);
    const task = await deliveryTask(o.id);
    await http().post(`/sales-orders/${o.id}/cancel`).set(as('SALES')).send({ reason: 'El cliente desistió de la compra' }).expect(200);
    expect(await deliveryTask(o.id)).toMatchObject({ cancelledAt: expect.any(Date), completedAt: null });
    expect((await deliver(o.id, whoIs(task.assigneeId)).expect(409)).body.message).toMatch(/cancelada/);
  });

  it('a delivered line without inventory is returned: its value goes back, nothing enters the stock', async () => {
    const o = await freeOrder();
    await confirm(o.id).expect(200);
    await deliver(o.id, whoIs((await deliveryTask(o.id)).assigneeId)).expect(200);
    const returnable = (await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200)).body;
    expect(returnable.location).toMatchObject({ id: ids.loc });
    expect(returnable.lines[0]).toMatchObject({ delivered: 5, returnable: 5 });
    const asked = (
      await http()
        .post(`/sales-orders/${o.id}/returns`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), reason: 'SELLER_ERROR', settlement: 'CREDIT', approverId: U.ADMIN, lines: [{ salesOrderLineId: o.lines[0].id, quantity: 2 }] })
        .expect(201)
    ).body;
    await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({}).expect(200);
    const receiver = (await prisma.task.findFirstOrThrow({ where: { salesReturnId: asked.id, kind: 'RETURN_RECEPTION' } })).assigneeId;
    const movementsBefore = await prisma.inventoryMovement.count({ where: { type: 'RETURN' } });
    const received = (
      await http()
        .post(`/sales-returns/${asked.id}/receive`)
        .set(as(whoIs(receiver)))
        .send({ operationKey: randomUUID(), lines: [{ lineId: asked.lines[0].id, good: 1, damaged: 1 }] })
        .expect(200)
    ).body;
    expect(received.status).toBe('RECEIVED');
    expect(await prisma.inventoryMovement.count({ where: { type: 'RETURN' } })).toBe(movementsBefore);
    // 2 of 5 profiles: two fifths of the order's value.
    const amount = (await prisma.salesReturnLine.findFirstOrThrow({ where: { salesReturnId: asked.id } })).amount;
    expect(Number(amount)).toBeCloseTo((Number(o.total) * 2) / 5, 2);
  });

  it('a reference «Sin inventario» with packages with chip: the seller and the administrator are told; changing the mark is audited', async () => {
    const chipped = (await prisma.reference.create({ data: { code: `VSI-C-${S}` } })).id;
    await prisma.bundle.create({ data: { epc: `E2EVSI${S}`.toUpperCase().slice(0, 24), referenceId: chipped, finishId: ids.finish, quantity: 8, inventoryLocationId: ids.loc } });
    const priceOf = async () => (await http().get(`/sales/price?referenceId=${chipped}&finishId=${ids.finish}&origin=NATIONAL`).set(as('SALES')).expect(200)).body;
    expect(await priceOf()).toMatchObject({ available: false, stockTracked: false, chips: { bundles: 1, quantity: 8 } });
    const listed = (await http().get(`/catalog/references?search=VSI-C-${S}`).set(as('ADMIN')).expect(200)).body as { id: string; liveBundles: number; openOrderLines: number }[];
    expect(listed.find((r) => r.id === chipped)).toMatchObject({ liveBundles: 1, openOrderLines: 0 });
    // Once counted, the price no longer carries the warning.
    await http().patch(`/catalog/references/${chipped}`).set(as('ADMIN')).send({ stockTracked: true }).expect(200);
    expect((await priceOf()).chips).toBeUndefined();
    const audited = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: chipped, action: 'REFERENCE_STOCK_TRACKED_CHANGED' } });
    expect(audited).toMatchObject({ userId: U.ADMIN, data: { before: false, after: true, liveBundles: 1, openOrderLines: 0 } });
    // Sending the same mark again changes nothing and audits nothing.
    await http().patch(`/catalog/references/${chipped}`).set(as('ADMIN')).send({ stockTracked: true }).expect(200);
    expect(await prisma.auditEvent.count({ where: { entityId: chipped, action: 'REFERENCE_STOCK_TRACKED_CHANGED' } })).toBe(1);
  });

  it('a quote priced «Sin inventario» is saved again before converting if administration changed the mark', async () => {
    const q = (await quote([line(ids.free)]).expect(201)).body as { id: string };
    await http().patch(`/catalog/references/${ids.free}`).set(as('ADMIN')).send({ stockTracked: true }).expect(200);
    try {
      const refused = await http().post(`/quotes/${q.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(409);
      expect(refused.body.message).toMatch(/El renglón 1 se cotizó con otra forma de venta.*Vuelve a guardar la cotización/);
    } finally {
      await http().patch(`/catalog/references/${ids.free}`).set(as('ADMIN')).send({ stockTracked: false }).expect(200);
    }
    const order = await convert(q.id);
    expect(order.lines[0].stockTracked).toBe(false);
    const listed = (await http().get(`/catalog/references?search=VSI-F-${S}`).set(as('ADMIN')).expect(200)).body as { id: string; openOrderLines: number }[];
    expect(listed.find((r) => r.id === ids.free)!.openOrderLines).toBeGreaterThan(0);
  });

  it('an order whose material without inventory was delivered is not cancelled until it is returned', async () => {
    const q = (await quote([line(ids.tracked, { quantity: 3 }), line(ids.free)]).expect(201)).body as { id: string };
    const o = await convert(q.id);
    expect((await confirm(o.id).expect(200)).body.confirmed).toBe(false);
    await deliver(o.id, whoIs((await deliveryTask(o.id)).assigneeId)).expect(200);
    const refused = await http().post(`/sales-orders/${o.id}/cancel`).set(as('SALES')).send({ reason: 'El cliente ya no espera' }).expect(409);
    expect(refused.body.message).toMatch(/Bodega ya entregó el renglón 2, vendido sin inventario/);
    expect((await getOrder(o.id)).status).toBe('PENDING_SUPPLY');
    // The customer returns all of it: then the order can be cancelled.
    const asked = (
      await http()
        .post(`/sales-orders/${o.id}/returns`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), reason: 'SELLER_ERROR', settlement: 'CREDIT', approverId: U.ADMIN, lines: [{ salesOrderLineId: o.lines[1].id, quantity: 5 }] })
        .expect(201)
    ).body;
    await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({}).expect(200);
    const receiver = (await prisma.task.findFirstOrThrow({ where: { salesReturnId: asked.id, kind: 'RETURN_RECEPTION' } })).assigneeId;
    await http()
      .post(`/sales-returns/${asked.id}/receive`)
      .set(as(whoIs(receiver)))
      .send({ operationKey: randomUUID(), lines: [{ lineId: asked.lines[0].id, good: 5, damaged: 0 }] })
      .expect(200);
    await http().post(`/sales-orders/${o.id}/cancel`).set(as('SALES')).send({ reason: 'El cliente ya no espera' }).expect(200);
    expect((await getOrder(o.id)).status).toBe('CANCELLED');
  });
});

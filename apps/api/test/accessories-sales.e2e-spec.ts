import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Accessories, deliveries 2 and 3 (docs/bitacora.md#venta-de-accesorios), second part:
// counter sales by Accesorios with the customer «Mostrador», and sales of
// profiles and accessories together, reserved all or nothing in two places
// and dispatched apart (profiles → warehouse, accessories → Accesorios).
interface QuoteBody {
  id: string;
  lines: { referenceId: string; accessory: boolean; unitPrice: string }[];
}
interface OrderBody {
  id: string;
  status: string;
  inventoryLocationId: string | null;
  accessoryLocationId: string | null;
  lines: { id: string; accessory: boolean; reservedQuantity: number }[];
}
interface DispatchBody {
  id: string;
  status: string;
  lines: { suggested: { needsOpening: boolean; basket: boolean }[] }[];
}

describe('Accessory sales (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { acc: '', accFamily: '', accRef: '', fin: '', supplier: '', basket: '', basketEpc: '', profile: '', profileEpc: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.83.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const due = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  const accessoryLine = (quantity: number) => ({ referenceId: ids.accRef, finishId: ids.fin, origin: 'NATIONAL', quantity, discountPercent: '0', taxRatePercent: '19' });
  const profileLine = (quantity: number) => ({ referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, origin: 'NATIONAL', quantity, discountPercent: '0', taxRatePercent: '19' });
  const order = async (who: string, customerId: string, lines: Record<string, unknown>[]) => {
    const quote = (await http().post('/quotes').set(as(who)).send({ customerId, paymentMethod: 'CASH', lines }).expect(201)).body as QuoteBody;
    const converted = await http().post(`/quotes/${quote.id}/convert`).set(as(who)).send({ operationKey: randomUUID() }).expect(200);
    return { quote, orderId: converted.body.id as string };
  };
  const confirmDispatch = async (who: string, dispatchId: string, epc: string) => {
    expect((await http().post(`/dispatches/${dispatchId}/scan`).set(as(who)).send({ epc }).expect(200)).body.result).toBe('PREPARED');
    return (await http().post(`/dispatches/${dispatchId}/confirm`).set(as(who)).send({ operationKey: randomUUID() }).expect(200)).body as DispatchBody;
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `ASL${S}`, ['WAREHOUSE']);
    H.WAREHOUSE = fx.headers.WAREHOUSE;
    U.WAREHOUSE = fx.userIds.WAREHOUSE;
    for (const [key, role, options] of [
      ['OWNER', 'ADMIN', {}],
      ['ACCESSORIES', 'ACCESSORIES', {}],
      ['SALES', 'SALES', {}],
    ] as const) {
      const user = await createTestUser(app, role, `ASL${S}${key}`, options);
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.acc = (await prisma.inventoryLocation.create({ data: { branchId: fx.ids.branch, code: `ASLACC-${S}`, name: 'Bodega de accesorios', type: 'ACCESSORY_WAREHOUSE' } })).id;
    await prisma.user.update({ where: { id: U.ACCESSORIES }, data: { defaultInventoryLocationId: ids.acc } });
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: fx.ids.location1 } });
    ids.accFamily = (await prisma.productFamily.create({ data: { code: `ASLF-${S}`, name: `Accesorios ${S}`, kind: 'ACCESSORY' } })).id;
    ids.accRef = (await prisma.reference.create({ data: { code: `ASL-A-${S}`, description: `RODACHIN ${S}`, familyId: ids.accFamily } })).id;
    ids.fin = fx.ids.finishA;
    await prisma.reference.update({ where: { id: fx.ids.referenceA }, data: { stockTracked: true } });
    ids.supplier = (await prisma.supplier.create({ data: { code: `ASL-${S}`, name: `Herrajes ${S}`, origins: ['NATIONAL'] } })).id;

    // Accessory basket with 6 units and its price (purchase by Accesorios, price by the owner).
    ids.basketEpc = `ASLB${S}`;
    ids.basket = (
      await http()
        .post('/accessories/baskets')
        .set(as('ACCESSORIES'))
        .send({ operationKey: randomUUID(), epc: ids.basketEpc, referenceId: ids.accRef, finishId: ids.fin, origin: 'NATIONAL', quantity: 0 })
        .expect(201)
    ).body.id;
    const bought = await http()
      .post('/accessories/purchases')
      .set(as('ACCESSORIES'))
      .send({
        operationKey: randomUUID(),
        supplierId: ids.supplier,
        documentNumber: `ASL-FA-${S}`,
        documentDate: '2026-12-01',
        lines: [{ basketId: ids.basket, quantity: 6, grossAmount: '60000', discountPercent: '0', taxRatePercent: '0' }],
      })
      .expect(201);
    const accLine = await prisma.purchaseLine.findFirstOrThrow({ where: { purchaseId: bought.body.purchaseId } });
    await http().post('/sale-prices').set(as('OWNER')).send({ purchaseId: bought.body.purchaseId, purchaseLineId: accLine.id, markupPercent: '50', enabled: true }).expect(201);

    // Profile bundle of 10 with its price.
    ids.profileEpc = `ASLP${S}`;
    ids.profile = (await fx.register({ epc: ids.profileEpc, quantity: 10, origin: 'NATIONAL', supplierId: ids.supplier })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('OWNER'))
      .send({
        supplierId: ids.supplier,
        documentNumber: `ASL-FP-${S}`,
        documentDate: '2026-12-01',
        lines: [{ referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, origin: 'NATIONAL', quantity: 10, grossAmount: '100000', discountPercent: '0', taxRatePercent: '0' }],
      })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('OWNER')).expect(200);
    await http().post('/sale-prices').set(as('OWNER')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  it('counter sale: Accesorios quotes accessories only, for «Mostrador», and dispatches them itself', async () => {
    const counter = (await http().get('/sales/counter-customer').set(as('ACCESSORIES')).expect(200)).body as { id: string; name: string; counter: boolean };
    expect(counter).toMatchObject({ name: 'Mostrador', counter: true });
    expect((await http().get('/sales/counter-customer').set(as('SALES')).expect(200)).body.id).toBe(counter.id);

    const profiles = await http().post('/quotes').set(as('ACCESSORIES')).send({ customerId: counter.id, paymentMethod: 'CASH', lines: [profileLine(1)] }).expect(400);
    expect(profiles.body.message).toMatch(/solo se venden accesorios/);
    const withSupplier = await http()
      .post('/quotes')
      .set(as('ACCESSORIES'))
      .send({ customerId: counter.id, paymentMethod: 'CASH', lines: [{ ...accessoryLine(1), supplierId: ids.supplier }] })
      .expect(400);
    expect(withSupplier.body.message).toMatch(/sin elegir proveedor/);

    const { quote, orderId } = await order('ACCESSORIES', counter.id, [accessoryLine(2)]);
    // 10.000 per unit + 50 %.
    expect(quote.lines[0]).toMatchObject({ accessory: true, unitPrice: '15000' });
    // Accessories only: no location to choose.
    const confirmed = (await http().post(`/sales-orders/${orderId}/confirm`).set(as('ACCESSORIES')).send({}).expect(200)).body as { confirmed: boolean; order: OrderBody };
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.order).toMatchObject({ status: 'CONFIRMED', inventoryLocationId: null, accessoryLocationId: ids.acc });
    expect(confirmed.order.lines[0]).toMatchObject({ accessory: true, reservedQuantity: 2 });

    const eligible = (await http().get(`/dispatches/eligible-assignees?inventoryLocationId=${ids.acc}`).set(as('ACCESSORIES')).expect(200)).body as { id: string }[];
    expect(eligible.map((u) => u.id)).toContain(U.ACCESSORIES);
    await http()
      .post(`/sales-orders/${orderId}/dispatches`)
      .set(as('ACCESSORIES'))
      .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: due(), lines: [{ salesOrderLineId: confirmed.order.lines[0].id, quantity: 2 }] })
      .expect(400);
    const dispatch = (
      await http()
        .post(`/sales-orders/${orderId}/dispatches`)
        .set(as('ACCESSORIES'))
        .send({ operationKey: randomUUID(), assigneeId: U.ACCESSORIES, dueAt: due(), lines: [{ salesOrderLineId: confirmed.order.lines[0].id, quantity: 2 }] })
        .expect(201)
    ).body as DispatchBody;
    expect(dispatch.lines[0].suggested[0]).toMatchObject({ basket: true, needsOpening: false });
    // Shown by its name and codes; its task says whose material it is.
    const { code, description, supplierCode } = await prisma.reference.findUniqueOrThrow({ where: { id: quote.lines[0].referenceId } });
    expect(dispatch.lines[0]).toMatchObject({ accessory: true, supplierCode, referenceDescription: description, referenceCode: code });
    const task = ((await http().get('/tasks').set(as('ACCESSORIES')).expect(200)).body as { items: { dispatchId: string; description: string; dispatch: object }[] }).items.find((t) => t.dispatchId === dispatch.id)!;
    expect(task.dispatch).toMatchObject({ salesOrder: { customerName: 'Mostrador' } });
    // Comments: whoever sees the dispatch; a retry does not repeat it.
    const comment = (who: string, text: string, operationKey = randomUUID()) => http().post(`/dispatches/${dispatch.id}/comments`).set(as(who)).send({ operationKey, text });
    const key = randomUUID();
    await comment('OWNER', '  Entregar en la obra  ', key).expect(201);
    const again = (await comment('OWNER', 'Entregar en la obra', key).expect(201)).body as { text: string; author: { id: string } }[];
    expect(again.map((c) => [c.text, c.author.id])).toEqual([['Entregar en la obra', U.OWNER]]);
    await comment('OWNER', '   ').expect(400);
    await comment('SALES', 'No es mío').expect(404);
    await comment('WAREHOUSE', 'Tampoco').expect(404);
    expect(await prisma.notificationOutbox.count({ where: { dispatchId: dispatch.id, kind: 'dispatch-comment' } })).toBe(1);
    expect(task.description).toContain(`2 unid. ${description ?? code}`);

    const done = await confirmDispatch('ACCESSORIES', dispatch.id, ids.basketEpc);
    expect(done.status).toBe('CONFIRMED');
    // Also after it leaves; the owner, who wrote before, is told.
    await http().post(`/dispatches/${dispatch.id}/comments`).set(as('ACCESSORIES')).send({ operationKey: randomUUID(), text: 'Entregado' }).expect(201);
    const talk = (await http().get(`/dispatches/${dispatch.id}`).set(as('ACCESSORIES')).expect(200)).body as { comments: { text: string }[] };
    expect(talk.comments.map((c) => c.text)).toEqual(['Entregar en la obra', 'Entregado']);
    expect(await prisma.notificationOutbox.count({ where: { dispatchId: dispatch.id, kind: 'dispatch-comment', userId: U.OWNER } })).toBe(1);
    const basket = await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basket }, include: { movements: true } });
    // A basket gives units and never opens.
    expect(basket).toMatchObject({ quantity: 4, openedAt: null });
    expect(basket.movements.some((mv) => mv.type === 'OPENING')).toBe(false);
    expect((await http().get(`/sales-orders/${orderId}`).set(as('ACCESSORIES')).expect(200)).body.status).toBe('COMPLETED');
  });

  it('prices and purchases are filtered by family, reference and colour', async () => {
    const accessory = (await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basket }, include: { reference: true } }));
    const profileFamily = (await prisma.reference.findUniqueOrThrow({ where: { id: fx.ids.referenceA } })).familyId!;
    const prices = async (query: string) => ((await http().get(`/sale-prices?${query}`).set(as('OWNER')).expect(200)).body as { referenceId: string }[]).map((p) => p.referenceId);
    expect(new Set(await prices(`familyId=${accessory.reference.familyId}`))).toEqual(new Set([accessory.referenceId]));
    expect(new Set(await prices(`familyId=${profileFamily}&finishId=${fx.ids.finishA}`))).toEqual(new Set([fx.ids.referenceA]));
    expect(await prices(`familyId=${profileFamily}&finishId=${fx.ids.finishB}`)).toEqual([]);
    const purchases = async (query: string) => ((await http().get(`/purchases?${query}`).set(as('OWNER')).expect(200)).body as { documentNumber: string }[]).map((p) => p.documentNumber);
    expect(await purchases(`referenceId=${fx.ids.referenceA}&finishId=${fx.ids.finishA}`)).toEqual([`ASL-FP-${S}`]);
    expect(await purchases(`referenceId=${fx.ids.referenceA}&finishId=${fx.ids.finishB}`)).toEqual([]);
  });

  it('«Mostrador» is found by its name like any customer, never among the first', async () => {
    const names = async (path: string) => ((await http().get(path).set(as('ACCESSORIES')).expect(200)).body as { name: string; counter: boolean }[]);
    expect((await names('/customers?search=mostrador')).some((c) => c.counter)).toBe(true);
    const later = (await prisma.customer.create({ data: { name: `Mostrador Zeta ${S}`, createdById: U.SALES } })).id;
    const found = await names('/customers?search=mostrador');
    expect(found.at(-1)!.counter).toBe(true);
    expect(found.length).toBeGreaterThan(1);
    await prisma.customer.delete({ where: { id: later } });
  });

  it('sales of profiles and accessories: all or nothing in two places, two dispatches', async () => {
    const customer = (await prisma.customer.create({ data: { name: `Cliente mixto ${S}`, createdById: U.SALES } })).id;

    // Not enough accessories (4 left): nothing is reserved, not even the profiles.
    const short = await order('SALES', customer, [profileLine(3), accessoryLine(5)]);
    const pending = (await http().post(`/sales-orders/${short.orderId}/confirm`).set(as('SALES')).send({ inventoryLocationId: fx.ids.location1, accessoryLocationId: ids.acc }).expect(200))
      .body as { confirmed: boolean; order: OrderBody };
    expect(pending.confirmed).toBe(false);
    expect(pending.order.status).toBe('PENDING_SUPPLY');
    expect(await prisma.stockReservation.count({ where: { salesOrderLine: { salesOrderId: short.orderId }, status: 'ACTIVE' } })).toBe(0);

    const { quote, orderId } = await order('SALES', customer, [profileLine(3), accessoryLine(2)]);
    expect(quote.lines.map((l) => l.accessory)).toEqual([false, true]);
    // The profiles never leave the accessories warehouse.
    await http().post(`/sales-orders/${orderId}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.acc, accessoryLocationId: ids.acc }).expect(400);
    const confirmed = (await http().post(`/sales-orders/${orderId}/confirm`).set(as('SALES')).send({ inventoryLocationId: fx.ids.location1, accessoryLocationId: ids.acc }).expect(200))
      .body as { confirmed: boolean; order: OrderBody };
    expect(confirmed.order).toMatchObject({ status: 'CONFIRMED', inventoryLocationId: fx.ids.location1, accessoryLocationId: ids.acc });
    const [profile, accessory] = confirmed.order.lines;

    const both = await http()
      .post(`/sales-orders/${orderId}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: due(), lines: [{ salesOrderLineId: profile.id, quantity: 3 }, { salesOrderLineId: accessory.id, quantity: 2 }] })
      .expect(400);
    expect(both.body.message).toMatch(/perfiles o accesorios/);
    const profilesDispatch = (
      await http()
        .post(`/sales-orders/${orderId}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: due(), lines: [{ salesOrderLineId: profile.id, quantity: 3 }] })
        .expect(201)
    ).body as DispatchBody;
    await http()
      .post(`/sales-orders/${orderId}/dispatches`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: due(), lines: [{ salesOrderLineId: accessory.id, quantity: 2 }] })
      .expect(400);
    const accessoriesDispatch = (
      await http()
        .post(`/sales-orders/${orderId}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.ACCESSORIES, dueAt: due(), lines: [{ salesOrderLineId: accessory.id, quantity: 2 }] })
        .expect(201)
    ).body as DispatchBody;

    // Each one executes its own: the warehouse cannot run the accessories one.
    await http().post(`/dispatches/${accessoriesDispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: ids.basketEpc }).expect(404);
    await confirmDispatch('ACCESSORIES', accessoriesDispatch.id, ids.basketEpc);
    expect((await http().get(`/sales-orders/${orderId}`).set(as('SALES')).expect(200)).body.status).toBe('CONFIRMED');
    await confirmDispatch('WAREHOUSE', profilesDispatch.id, ids.profileEpc);
    expect((await http().get(`/sales-orders/${orderId}`).set(as('SALES')).expect(200)).body.status).toBe('COMPLETED');
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basket } })).quantity).toBe(2);
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: ids.profile } })).quantity).toBe(7);
  });

  it.each(['RESTOCK', 'ADJUSTED'] as const)('a mixed order whose accessories were delivered and came back is cancelled by the administrator (%s)', async (accessories) => {
    const customer = (await prisma.customer.create({ data: { name: `Mixta ${accessories} ${S}`, createdById: U.SALES } })).id;
    const { orderId } = await order('SALES', customer, [profileLine(3), accessoryLine(2)]);
    const o = (await http().post(`/sales-orders/${orderId}/confirm`).set(as('SALES')).send({ inventoryLocationId: fx.ids.location1, accessoryLocationId: ids.acc }).expect(200)).body.order as OrderBody;
    const d = (await http().post(`/sales-orders/${orderId}/dispatches`).set(as('SALES')).send({ operationKey: randomUUID(), assigneeId: U.ACCESSORIES, dueAt: due(), lines: [{ salesOrderLineId: o.lines[1].id, quantity: 2 }] }).expect(201)).body as DispatchBody;
    await confirmDispatch('ACCESSORIES', d.id, ids.basketEpc);
    const basket = async () => (await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basket } })).quantity;
    const left = await basket();
    const cancel = (who: string, body: Record<string, unknown> = {}) => http().post(`/sales-orders/${orderId}/cancel`).set(as(who)).send({ reason: 'Desiste', ...body });

    expect((await cancel('SALES').expect(409)).body.message).toMatch(/accesorios.*administrador/i);
    expect((await cancel('OWNER').expect(409)).body.message).toMatch(/accesorios/i);
    await cancel('SALES', { deliveredAccessories: accessories }).expect(403);
    await cancel('OWNER', { deliveredAccessories: 'OTRO' }).expect(400);
    if (accessories === 'ADJUSTED') await http().post(`/inventory/bundles/${ids.basket}/adjustments`).set(as('OWNER')).send({ operationKey: randomUUID(), type: 'ADJUSTMENT_IN', quantity: 2, reason: 'Volvieron' }).expect(201);
    await Promise.all([cancel('OWNER', { deliveredAccessories: accessories }).expect(200), cancel('OWNER', { deliveredAccessories: accessories }).expect(200)]);
    expect((await http().get(`/sales-orders/${orderId}`).set(as('SALES')).expect(200)).body.status).toBe('CANCELLED');
    expect(await basket()).toBe(left + 2);
    expect(await prisma.stockReservation.count({ where: { salesOrderLine: { salesOrderId: orderId }, status: 'ACTIVE' } })).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { bundleId: ids.basket, operationKey: { startsWith: `order-cancel:${orderId}:` } } })).toBe(accessories === 'RESTOCK' ? 1 : 0);
  });

  it('accessory returns are not enabled yet', async () => {
    const delivered = await prisma.salesOrder.findFirstOrThrow({ where: { createdById: U.SALES, status: 'COMPLETED' }, include: { lines: true } });
    const accessory = delivered.lines.find((line) => line.referenceId === ids.accRef)!;
    const refused = await http()
      .post(`/sales-orders/${delivered.id}/returns`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), reason: 'DEFECTIVE', settlement: 'CREDIT', lines: [{ salesOrderLineId: accessory.id, quantity: 1 }] });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/devoluciones de accesorios/);
  });
});

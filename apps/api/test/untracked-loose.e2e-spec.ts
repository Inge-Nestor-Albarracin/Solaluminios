import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Loose profiles without inventory (docs/bitacora.md#sueltos-sin-inventariar, user,
// 17/12/2026): in a branch with a store, the warehouse first says how many
// loose profiles from before the system it took; only the rest is reserved
// and taken from stock. They NEVER add to or subtract from the inventory: not
// when they leave, not when they come back in a return.
interface Line {
  id: string;
  pending: number;
  untracked: { asked: boolean; quantity: number | null };
  suggested: { epc: string; quantity: number }[];
}
interface DispatchBody {
  id: string;
  status: string;
  lines: Line[];
  progress: { readyToConfirm: boolean };
}

describe('Loose profiles without inventory (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', lone: '', bodega: '', almacen: '', loneWarehouse: '', aisle: '', rack: '', loneAisle: '', loneRack: '', ref: '', finish: '', supplier: '', customer: '' };
  const bundles: { id: string; epc: string }[] = [];
  let ip = 0;
  let n = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.92.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3600 * 1000).toISOString();
  const register = async (quantity: number, inventoryLocationId: string, rackId: string, who = 'WAREHOUSE') => {
    const epc = `UNTR${S}${String(++n).padStart(3, '0')}`;
    const res = await http()
      .post('/inventory/bundles')
      .set(as(who))
      .send({ epc, referenceId: ids.ref, finishId: ids.finish, quantity, inventoryLocationId, rackId, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN', origin: 'NATIONAL', supplierId: ids.supplier })
      .expect(201);
    const bundle = { id: (res.body as { id: string }).id, epc };
    bundles.push(bundle);
    return bundle;
  };
  const stock = async () => (await prisma.bundle.aggregate({ where: { referenceId: ids.ref }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const order = async (quantity: number, branchId: string, assignee = 'WAREHOUSE') => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, quantity, discountPercent: '0' }] })
      .expect(201);
    const converted = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; lines: { id: string }[] };
    await http().post(`/sales-orders/${converted.id}/confirm`).set(as('SALES')).send({ branchId }).expect(200);
    const dispatch = (
      await http()
        .post(`/sales-orders/${converted.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U[assignee], dueAt: inHours(4), lines: [{ salesOrderLineId: converted.lines[0].id, quantity }] })
        .expect(201)
    ).body as { id: string };
    return { orderId: converted.id, lineId: converted.lines[0].id, dispatchId: dispatch.id };
  };
  const getDispatch = async (id: string, who = 'WAREHOUSE') => (await http().get(`/dispatches/${id}`).set(as(who)).expect(200)).body as DispatchBody;
  const untracked = (dispatchId: string, lineId: string, quantity: number, who = 'WAREHOUSE') =>
    http().post(`/dispatches/${dispatchId}/lines/${lineId}/untracked`).set(as(who)).send({ quantity });
  const active = async (orderLineId: string) =>
    (await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', salesOrderLineId: orderLineId }, _sum: { quantity: true } }))._sum.quantity ?? 0;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role] of [['ADMIN', 'ADMIN'], ['SALES', 'SALES'], ['WAREHOUSE', 'WAREHOUSE'], ['LONE', 'WAREHOUSE']] as const) {
      const user = await createTestUser(app, role, `UT${S}${key}`);
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.branch = (await prisma.branch.create({ data: { code: `UT-${S}`, name: `Con almacén ${S}` } })).id;
    ids.lone = (await prisma.branch.create({ data: { code: `UTL-${S}`, name: `Sin almacén ${S}` } })).id;
    ids.bodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `UTB-${S}`, name: 'Bodega', type: 'WAREHOUSE' } })).id;
    ids.almacen = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `UTA-${S}`, name: 'Almacén', type: 'RETAIL_STORE' } })).id;
    ids.loneWarehouse = (await prisma.inventoryLocation.create({ data: { branchId: ids.lone, code: `UTW-${S}`, name: 'Bodega sola', type: 'WAREHOUSE' } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 1 } })).id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 1 } })).id;
    ids.loneAisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.loneWarehouse, number: 1 } })).id;
    ids.loneRack = (await prisma.rack.create({ data: { aisleId: ids.loneAisle, number: 1 } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.bodega } });
    await prisma.user.update({ where: { id: U.LONE }, data: { defaultInventoryLocationId: ids.loneWarehouse } });
    ids.ref = (await prisma.reference.create({ data: { code: `UT-REF-${S}` } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `UT-F-${S}`, description: `Negro sueltos ${S}` } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `UT-${S}`, name: `Nacional sueltos ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente sueltos ${S}`, createdById: U.SALES } })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.supplier, documentNumber: `UT-${S}`, documentDate: '2026-12-17', lines: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 8, grossAmount: '80000', discountPercent: '0', taxRatePercent: '0' }] })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
    await register(8, ids.bodega, ids.rack);
    await register(8, ids.bodega, ids.rack);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  let first: { orderId: string; lineId: string; dispatchId: string };

  it('asks first how many were taken; only the rest is reserved and leaves the stock', async () => {
    const before = await stock();
    first = await order(9, ids.branch);
    let dispatch = await getDispatch(first.dispatchId);
    expect(dispatch.lines[0].untracked).toEqual({ asked: true, quantity: null });
    expect(dispatch.progress.readyToConfirm).toBe(false);
    expect(await active(first.lineId)).toBe(9);
    // Never more than the line; without an answer the exit is refused.
    await untracked(first.dispatchId, dispatch.lines[0].id, 10).expect(400);
    expect((await http().post(`/dispatches/${first.dispatchId}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(409)).body.message).toMatch(
      /sueltos sin inventariar/,
    );
    // 4 loose without inventory: 5 remain from stock, the other 4 are released.
    dispatch = (await untracked(first.dispatchId, dispatch.lines[0].id, 4).expect(200)).body as DispatchBody;
    expect(dispatch.lines[0]).toMatchObject({ untracked: { asked: true, quantity: 4 }, pending: 5 });
    expect(await active(first.lineId)).toBe(5);
    // One bundle of 8 covers the 5: read it, it is opened at the exit.
    const [suggestion] = dispatch.lines[0].suggested;
    expect(suggestion.quantity).toBe(5);
    expect((await http().post(`/dispatches/${first.dispatchId}/scan`).set(as('WAREHOUSE')).send({ epc: suggestion.epc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity: 5 });
    await http().post(`/dispatches/${first.dispatchId}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
    // Only the 5 left the stock; the customer received 9.
    expect(await stock()).toBe(before - 5);
    const delivered = await prisma.dispatchLine.findFirstOrThrow({ where: { dispatchId: first.dispatchId } });
    expect(delivered).toMatchObject({ dispatchedQuantity: 9, untrackedLoose: 4 });
    expect((await http().get(`/sales-orders/${first.orderId}`).set(as('SALES')).expect(200)).body.status).toBe('COMPLETED');
    expect(await ledgerProblems(prisma, bundles.map((b) => b.id))).toEqual([]);
  });

  it('the administrator audits what left without inventory', async () => {
    await http().get('/dispatches/untracked-loose').set(as('WAREHOUSE')).expect(403);
    const report = (await http().get('/dispatches/untracked-loose?from=2026-01-01').set(as('ADMIN')).expect(200)).body as {
      rows: { dispatchId: string; untracked: number; authorised: number; referenceCode: string }[];
    };
    expect(report.rows.filter((r) => r.dispatchId === first.dispatchId)).toEqual([
      expect.objectContaining({ untracked: 4, authorised: 9, referenceCode: `UT-REF-${S}` }),
    ]);
    await http().get('/dispatches/untracked-loose?from=17-12-2026').set(as('ADMIN')).expect(400);
    // Days that do not exist are refused (they gave 500 or moved to another day).
    await http().get('/dispatches/untracked-loose?from=2026-13-01').set(as('ADMIN')).expect(400);
    await http().get('/dispatches/untracked-loose?to=2026-02-31').set(as('ADMIN')).expect(400);
    const all = (await http().get('/dispatches/untracked-loose').set(as('ADMIN')).expect(200)).body as { total: number; lines: number; truncated: boolean; rows: unknown[] };
    expect(all.lines).toBeGreaterThanOrEqual(all.rows.length);
    expect(all.truncated).toBe(all.lines > all.rows.length);
  });

  it('the switch refuses an empty value (it would turn the question off for everybody)', async () => {
    await http().patch('/supply/settings').set(as('ADMIN')).send({ askUntrackedLoose: null }).expect(400);
    expect((await http().get('/supply/settings').set(as('ADMIN')).expect(200)).body.askUntrackedLoose).toBe(true);
  });

  it('pieces of an offcut and loose profiles without inventory never add up to more than the line', async () => {
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, quantity: 3, lengthMeters: '3.5', discountPercent: '0' }] })
      .expect(201);
    const converted = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; lines: { id: string }[] };
    await http().post(`/sales-orders/${converted.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
    const created = (
      await http()
        .post(`/sales-orders/${converted.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(4), lines: [{ salesOrderLineId: converted.lines[0].id, quantity: 3 }] })
        .expect(201)
    ).body as { id: string };
    const line = (await getDispatch(created.id)).lines[0];
    await untracked(created.id, line.id, 2).expect(200);
    const pieces = (offcut: number) => http().post(`/dispatches/${created.id}/lines/${line.id}/pieces`).set(as('WAREHOUSE')).send({ offcut });
    // 2 loose + 2 offcut > 3 pieces: a clear 400 (it was a 500).
    expect((await pieces(2).expect(400)).body.message).toMatch(/el retal puede ser hasta 1/);
    const decided = (await pieces(1).expect(200)).body as { lines: { pending: number }[] };
    expect(decided.lines[0].pending).toBe(0);
    await untracked(created.id, line.id, 3).expect(400);
  });

  it('what comes back counts first as loose without inventory: credited, never into the stock', async () => {
    const before = await stock();
    const asked = (
      await http()
        .post(`/sales-orders/${first.orderId}/returns`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), reason: 'SELLER_ERROR', settlement: 'CREDIT', approverId: U.ADMIN, lines: [{ salesOrderLineId: first.lineId, quantity: 6 }] })
        .expect(201)
    ).body as { id: string; lines: { id: string }[] };
    await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({}).expect(200);
    const received = await http()
      .post(`/sales-returns/${asked.id}/receive`)
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), lines: [{ lineId: asked.lines[0].id, good: 6, damaged: 0 }] })
      .expect(200);
    expect(received.body.status).toBe('RECEIVED');
    // 6 back: 4 were loose without inventory (nothing moves), 2 into the bundle they left.
    expect(await stock()).toBe(before + 2);
    const back = await prisma.inventoryMovement.findMany({ where: { type: 'RETURN', salesReturnLine: { salesReturnId: asked.id } } });
    expect(back.reduce((sum, m) => sum + m.quantity, 0)).toBe(2);
  });

  it('a branch without a store does not ask; cancelling the dispatch reserves everything again', async () => {
    await register(8, ids.loneWarehouse, ids.loneRack, 'LONE');
    const lone = await order(3, ids.lone, 'LONE');
    const dispatch = await getDispatch(lone.dispatchId, 'LONE');
    expect(dispatch.lines[0].untracked).toEqual({ asked: false, quantity: null });
    await untracked(lone.dispatchId, dispatch.lines[0].id, 1, 'LONE').expect(400);

    const again = await order(2, ids.branch);
    const line = (await getDispatch(again.dispatchId)).lines[0];
    await untracked(again.dispatchId, line.id, 2).expect(200);
    expect(await active(again.lineId)).toBe(0);
    await http().post(`/dispatches/${again.dispatchId}/cancel`).set(as('SALES')).send({ reason: 'Prueba de cancelación' }).expect(200);
    expect(await active(again.lineId)).toBe(2);
    expect((await prisma.dispatchLine.findFirstOrThrow({ where: { dispatchId: again.dispatchId } })).untrackedLoose).toBeNull();
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Two branches: A (stock) and B (no stock). From the adversarial QA of 17/12/2026.
async function hardeningFixture(tag: string, ipBlock: number, stockA = 10) {
  process.env.TRUST_PROXY = '1';
  const S = uniqueSuffix();
  const app: INestApplication<App> = await createE2eApp();
  const prisma = app.get(PrismaService);
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.${ipBlock}.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const roles: [string, 'ADMIN' | 'SALES' | 'WAREHOUSE' | 'BILLING'][] = [
    ['ADMIN', 'ADMIN'], ['SALES', 'SALES'], ['SALES2', 'SALES'], ['WAREHOUSE', 'WAREHOUSE'], ['WAREHOUSE_B', 'WAREHOUSE'], ['BILLING', 'BILLING'],
  ];
  for (const [key, role] of roles) {
    const user = await createTestUser(app, role, `${tag}${key.replace('_', '')}${S}`);
    H[key] = user.headers;
    U[key] = user.id;
  }
  const ids: Record<string, string> = {};
  for (const b of ['A', 'B']) {
    ids[`branch${b}`] = (await prisma.branch.create({ data: { code: `${tag}${b}-${S}`, name: `Probe ${tag} ${b} ${S}` } })).id;
    ids[`loc${b}`] = (await prisma.inventoryLocation.create({ data: { branchId: ids[`branch${b}`], code: `${tag}${b}-${S}`, name: `Bodega ${tag} ${b}` } })).id;
    ids[`aisle${b}`] = (await prisma.aisle.create({ data: { inventoryLocationId: ids[`loc${b}`], number: 1 } })).id;
    ids[`rack${b}`] = (await prisma.rack.create({ data: { aisleId: ids[`aisle${b}`], number: 1 } })).id;
  }
  await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.locA } });
  await prisma.user.update({ where: { id: U.WAREHOUSE_B }, data: { defaultInventoryLocationId: ids.locB } });
  ids.ref = (await prisma.reference.create({ data: { code: `${tag}-REF-${S}` } })).id;
  ids.whole = (await prisma.reference.create({ data: { code: `${tag}-ZOC-${S}`, soldByLength: false } })).id;
  ids.finish = (await prisma.finish.create({ data: { code: `${tag}-F-${S}`, description: `Negro ${tag} ${S}` } })).id;
  ids.n1 = (await prisma.supplier.create({ data: { code: `${tag}-N1-${S}`, name: `Nacional ${tag} ${S}`, origins: ['NATIONAL'] } })).id;
  ids.customer = (await prisma.customer.create({ data: { name: `Cliente ${tag} ${S}`, createdById: U.SALES } })).id;
  const purchase = await http()
    .post('/purchases')
    .set(as('ADMIN'))
    .send({
      supplierId: ids.n1,
      documentNumber: `${tag}-${S}`,
      documentDate: '2026-12-16',
      lines: [ids.ref, ids.whole].map((referenceId) => ({ referenceId, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, grossAmount: '200000', discountPercent: '0', taxRatePercent: '0' })),
    })
    .expect(201);
  const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
  for (const purchaseLine of confirmed.body.lines as { id: string }[]) {
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: purchaseLine.id, markupPercent: '30', enabled: true }).expect(201);
  }
  const epc = `${tag}CHIP${S}0001`;
  if (stockA > 0) {
    await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({ epc, referenceId: ids.ref, finishId: ids.finish, quantity: stockA, inventoryLocationId: ids.locA, rackId: ids.rackA, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN', origin: 'NATIONAL', supplierId: ids.n1 })
      .expect(201);
  }

  const line = (referenceId: string, quantity: unknown, lengthMeters?: unknown, extra: Record<string, unknown> = {}) => ({
    referenceId, finishId: ids.finish, quantity, ...(lengthMeters === undefined ? {} : { lengthMeters }), discountPercent: '0', taxRatePercent: '19', ...extra,
  });
  const quote = (lines: Record<string, unknown>[], saleType = 'RETAIL', extra: Record<string, unknown> = {}, who = 'SALES') =>
    http().post('/quotes').set(as(who)).send({ customerId: ids.customer, paymentMethod: 'CASH', saleType, lines, ...extra });
  type Order = { id: string; number: string; total: string; status: string; lines: { id: string; quantity: number }[] };
  const order = async (lines: Record<string, unknown>[], saleType = 'RETAIL', convertExtra: Record<string, unknown> = {}, who = 'SALES') => {
    const saved = await quote(lines, saleType, {}, who).expect(201);
    const res = await http().post(`/quotes/${saved.body.id}/convert`).set(as(who)).send({ operationKey: randomUUID(), ...convertExtra });
    if (res.status !== 200) throw new Error(`convert ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as Order;
  };
  const dispatchOf = async (o: Order, who = 'SALES', assignee = 'WAREHOUSE') => {
    const res = await http().post(`/sales-orders/${o.id}/dispatches`).set(as(who)).send({
      operationKey: randomUUID(), assigneeId: U[assignee], dueAt: new Date(Date.now() + 3600000).toISOString(),
      lines: o.lines.map((l) => ({ salesOrderLineId: l.id, quantity: l.quantity })),
    });
    return res;
  };
  const free = async () => {
    const stock = await prisma.bundle.findMany({ where: { referenceId: ids.ref }, include: { reservations: { where: { status: 'ACTIVE' } } } });
    return stock.reduce((s, b) => s + b.quantity - b.reservations.reduce((n, r) => n + r.quantity, 0), 0);
  };
  const close = async () => {
    delete process.env.TRUST_PROXY;
    await app.close();
  };
  // Reserve in branch A, dispatch everything, prepare (loose first, then chips) and confirm.
  const deliver = async (o: Order, offcut?: number) => {
    const c0 = await http().post(`/sales-orders/${o.id}/confirm`).set(as('SALES')).send({ branchId: ids.branchA });
    if (c0.status !== 200) throw new Error(`confirm order ${c0.status} ${JSON.stringify(c0.body)}`);
    const d = await dispatchOf(o);
    if (d.status !== 201) throw new Error(`dispatch ${d.status} ${JSON.stringify(d.body)}`);
    const id = d.body.id as string;
    if (offcut !== undefined) {
      const dl = await prisma.dispatchLine.findFirstOrThrow({ where: { dispatchId: id } });
      const r = await http().post(`/dispatches/${id}/lines/${dl.id}/pieces`).set(as('WAREHOUSE')).send({ offcut });
      if (r.status !== 200) throw new Error(`pieces ${r.status} ${JSON.stringify(r.body)}`);
    }
    type DL = { id: string; loose: { assigned: number; toTake: number }; suggested: { epc: string }[] };
    let detail = (await http().get(`/dispatches/${id}`).set(as('WAREHOUSE'))).body as { lines: DL[] };
    const loose = detail.lines.filter((l) => l.loose.toTake > 0).map((l) => ({ dispatchLineId: l.id, quantity: l.loose.assigned }));
    if (loose.length) {
      const r = await http().post(`/dispatches/${id}/loose/prepare`).set(as('WAREHOUSE')).send({ lines: loose });
      if (r.status !== 200) throw new Error(`loose ${r.status} ${JSON.stringify(r.body)}`);
      detail = r.body as { lines: DL[] };
    }
    for (const l of detail.lines) for (const s of l.suggested ?? []) await http().post(`/dispatches/${id}/scan`).set(as('WAREHOUSE')).send({ epc: s.epc });
    const c = await http().post(`/dispatches/${id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() });
    if (c.status !== 200) throw new Error(`confirm dispatch ${c.status} ${JSON.stringify(c.body)}`);
    return id;
  };
  return { S, app, prisma, H, U, ids, http, as, line, quote, order, dispatchOf, deliver, free, epc, close };
}
type Fixture = Awaited<ReturnType<typeof hardeningFixture>>;

// Findings of the adversarial QA of sales and dispatch (17/12/2026).
describe('Ventas: endurecimiento tras la prueba adversaria', () => {
  let p: Fixture;
  beforeAll(async () => {
    p = await hardeningFixture('HD', 91, 10);
  });
  afterAll(async () => {
    await p?.close();
  });

  it('el IVA de venta es fijo en 19 %: otro valor se rechaza y sin el campo se aplica 19', async () => {
    for (const tax of ['0', '16', '19.01']) {
      const res = await p.quote([p.line(p.ids.ref, 1, undefined, { taxRatePercent: tax })]).expect(400);
      expect(String(res.body.message)).toContain('19');
    }
    const { taxRatePercent: _omit, ...noTax } = p.line(p.ids.ref, 1) as Record<string, unknown>;
    const saved = await p.quote([noTax]).expect(201);
    const lines = await p.prisma.quoteLine.findMany({ where: { quoteId: saved.body.id } });
    expect(lines.map((l) => l.taxRatePercent.toString())).toEqual(['19']);
  });

  it('una medida vacía (null) no da error interno: perfil entero, y en Retal se pide la medida', async () => {
    for (const type of ['RETAIL', 'WINDOWS']) await p.quote([p.line(p.ids.ref, 1, null)], type).expect(201);
    const offcut = await p.quote([p.line(p.ids.ref, 1, null)], 'OFFCUT').expect(400);
    expect(String(offcut.body.message)).toContain('Retal');
  });

  it('un valor absurdo se rechaza con 400, no con un desbordamiento de la base', async () => {
    const res = await p
      .quote([p.line(p.ids.ref, 1000000, undefined, { manualUnitPrice: '999999999999', priceReason: 'Precio acordado con el cliente frecuente' })], 'RETAIL', {}, 'ADMIN')
      .expect(400);
    expect(String(res.body.message)).toContain('demasiado grande');
  });

  it('confirmar con una sucursal y una ubicación de otra sucursal se rechaza', async () => {
    const o = await p.order([p.line(p.ids.ref, 1)]);
    const res = await p.http().post(`/sales-orders/${o.id}/confirm`).set(p.as('SALES')).send({ branchId: p.ids.branchA, inventoryLocationId: p.ids.locB }).expect(400);
    expect(String(res.body.message)).toContain('no es de la sucursal elegida');
    expect((await p.prisma.salesOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('DRAFT');
    await p.http().post(`/sales-orders/${o.id}/cancel`).set(p.as('SALES')).send({ reason: 'Fin del escenario' }).expect(200);
  });

  it('no se cancela una orden con material despachado hasta recibir su devolución', async () => {
    const o = await p.order([p.line(p.ids.ref, 3)]);
    await p.http().post(`/sales-orders/${o.id}/confirm`).set(p.as('SALES')).send({ branchId: p.ids.branchA }).expect(200);
    const d = await p.http().post(`/sales-orders/${o.id}/dispatches`).set(p.as('SALES')).send({
      operationKey: randomUUID(), assigneeId: p.U.WAREHOUSE, dueAt: new Date(Date.now() + 3600000).toISOString(),
      lines: [{ salesOrderLineId: o.lines[0].id, quantity: 1 }],
    }).expect(201);
    await p.http().post(`/dispatches/${d.body.id}/scan`).set(p.as('WAREHOUSE')).send({ epc: p.epc }).expect(200);
    await p.http().post(`/dispatches/${d.body.id}/confirm`).set(p.as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);

    const refused = await p.http().post(`/sales-orders/${o.id}/cancel`).set(p.as('SALES')).send({ reason: 'El cliente ya no quiere el resto' }).expect(409);
    expect(String(refused.body.message)).toContain('Bodega ya entregó el renglón 1');
    const kept = await p.prisma.salesOrder.findUniqueOrThrow({ where: { id: o.id } });
    expect(kept.status).not.toBe('CANCELLED');
    const reserved = await p.prisma.stockReservation.aggregate({ where: { salesOrderLine: { salesOrderId: o.id }, status: 'ACTIVE' }, _sum: { quantity: true } });
    expect(reserved._sum.quantity).toBe(2);

    // The customer returns the profile: then the order can be cancelled.
    const r = await p.http().post(`/sales-orders/${o.id}/returns`).set(p.as('ADMIN')).send({ operationKey: randomUUID(), reason: 'CUSTOMER_ERROR', settlement: 'CREDIT', lines: [{ salesOrderLineId: o.lines[0].id, quantity: 1 }] }).expect(201);
    const full = (await p.http().get(`/sales-returns/${r.body.id}`).set(p.as('WAREHOUSE')).expect(200)).body as { lines: { id: string }[] };
    await p.http().post(`/sales-returns/${r.body.id}/receive`).set(p.as('WAREHOUSE')).send({ operationKey: randomUUID(), lines: [{ lineId: full.lines[0].id, good: 1, damaged: 0 }] }).expect(200);
    await p.http().post(`/sales-orders/${o.id}/cancel`).set(p.as('SALES')).send({ reason: 'El cliente ya no quiere el resto' }).expect(200);
    expect(await p.prisma.stockReservation.count({ where: { salesOrderLine: { salesOrderId: o.id }, status: 'ACTIVE' } })).toBe(0);
  });

  it('el saldo a favor usado en una orden cancelada vuelve al cliente', async () => {
    const credit = async () => Number((await p.http().get(`/customers/${p.ids.customer}/credit`).set(p.as('SALES')).expect(200)).body.available);
    const c0 = await credit();
    expect(c0).toBeGreaterThan(0); // from the return of the previous case
    const used = await p.order([p.line(p.ids.ref, 1)], 'RETAIL', { paymentMethod: 'CASH', creditAmount: c0.toFixed(2) });
    expect(await credit()).toBe(0);
    await p.http().post(`/sales-orders/${used.id}/cancel`).set(p.as('SALES')).send({ reason: 'El cliente desistió' }).expect(200);
    expect(await credit()).toBe(c0);
  });
});

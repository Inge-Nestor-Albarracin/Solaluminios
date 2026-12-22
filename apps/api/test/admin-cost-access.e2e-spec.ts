import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Limited administrator (docs/bitacora.md#administrador-limitado): an ADMIN without
// costAccess does everything operational but neither sees purchase values nor
// the enabled sale prices with their margins, does not authorise manual
// prices (it asks, like a seller) and does not manage administrator accounts.
// Only the owner (ADMIN with costAccess) gives or removes that access.

interface Line {
  lineNo: number;
  manualApprovedById: string | null;
  discountApprovedById: string | null;
  pricingMethod?: string;
  pricingPercent?: string | null;
  costBasis?: string | null;
}
interface QuoteBody {
  id: string;
  lines: Line[];
}

describe('Limited administrator without access to costs (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { ref: '', finishPriced: '', finishNew: '', supplier: '', customer: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.57.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };

  const REASON = 'Cliente fijo; el vecino lo deja a 9.000 y lo vendemos a 12.000';
  // Line 1: enabled price with a 10 % discount; line 2 (optional): manual price.
  const body = (manual = true) => ({
    customerId: ids.customer,
    paymentMethod: 'CASH',
    lines: [
      { referenceId: ids.ref, finishId: ids.finishPriced, origin: 'NATIONAL', quantity: 4, discountPercent: '10', taxRatePercent: '19' },
      ...(manual
        ? [
            {
              referenceId: ids.ref,
              finishId: ids.finishNew,
              origin: 'NATIONAL',
              quantity: 2,
              discountPercent: '0',
              taxRatePercent: '19',
              manualUnitPrice: '12000',
              priceReason: REASON,
              estimatedUnitCost: '9000',
            },
          ]
        : []),
    ],
  });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role, costAccess] of [
      ['OWNER', 'ADMIN', true],
      ['LIMITED', 'ADMIN', false],
      ['OTHER', 'ADMIN', false],
      ['SALES', 'SALES', false],
    ] as const) {
      const user = await createTestUser(app, role, `CA${S}${key}`, { costAccess });
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.ref = (await prisma.reference.create({ data: { stockTracked: true, code: `CACC-REF-${S}` } })).id;
    ids.finishPriced = (await prisma.finish.create({ data: { code: `CACC-A-${S}` } })).id;
    ids.finishNew = (await prisma.finish.create({ data: { code: `CACC-B-${S}` } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `CACC-${S}`, name: 'Proveedor acceso a costos', origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente acceso a costos ${S}`, createdById: U.SALES } })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('OWNER'))
      .send({
        supplierId: ids.supplier,
        documentNumber: `CACC-${S}`,
        documentDate: '2026-12-01',
        lines: [{ referenceId: ids.ref, finishId: ids.finishPriced, origin: 'NATIONAL', quantity: 7, grossAmount: '10000', discountPercent: '0', taxRatePercent: '0' }],
      })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('OWNER')).expect(200);
    await http().post('/sale-prices').set(as('OWNER')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const quotes = (await prisma.quote.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((q) => q.id);
      await prisma.notificationOutbox.deleteMany({ where: { userId: { in: users } } });
      await prisma.task.deleteMany({ where: { OR: [{ assigneeId: { in: users } }, { createdById: { in: users } }] } });
      await prisma.quoteDiscountRequest.updateMany({ where: { quoteId: { in: quotes } }, data: { replacedById: null } });
      await prisma.quoteDiscountRequest.deleteMany({ where: { quoteId: { in: quotes } } });
      await prisma.quote.deleteMany({ where: { id: { in: quotes } } });
      await prisma.customer.deleteMany({ where: { id: ids.customer } });
      await prisma.salePrice.deleteMany({ where: { referenceId: ids.ref } });
      await prisma.purchase.deleteMany({ where: { createdById: { in: users } } });
      await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.loginEvent.deleteMany({ where: { OR: [{ userId: { in: users } }, { actorId: { in: users } }] } });
      await prisma.user.deleteMany({ where: { OR: [{ id: { in: users } }, { username: { startsWith: `cacc${S.toLowerCase()}` } }] } });
      await prisma.reference.deleteMany({ where: { id: ids.ref } });
      await prisma.finish.deleteMany({ where: { id: { in: [ids.finishPriced, ids.finishNew] } } });
    }
    await app?.close();
  });

  it('the session says who has access to costs', async () => {
    expect((await http().get('/auth/me').set(as('OWNER')).expect(200)).body.costAccess).toBe(true);
    expect((await http().get('/auth/me').set(as('LIMITED')).expect(200)).body.costAccess).toBe(false);
  });

  it('purchases, sale prices, list prices and lots are for the owner only', async () => {
    for (const path of ['/purchases', '/sale-prices', '/list-prices', '/lots', '/lots/unclassified']) {
      await http().get(path).set(as('OWNER')).expect(200);
      const refused = await http().get(path).set(as('LIMITED')).expect(403);
      expect(refused.body.message).toMatch(/acceso a costos/);
    }
    await http().post('/purchases').set(as('LIMITED')).send({}).expect(403);
    await http().post('/sale-prices').set(as('LIMITED')).send({}).expect(403);
    await http().post('/list-prices').set(as('LIMITED')).send({}).expect(403);
    // Still an administrator for everything else.
    await http().get('/users').set(as('LIMITED')).expect(200);
    await http().get('/sales-orders/summary').set(as('LIMITED')).expect(200);
  });

  it('quotes: no cost nor markup; discounts authorised, manual prices only requested', async () => {
    const quote = (await http().post('/quotes').set(as('LIMITED')).send(body()).expect(201)).body as QuoteBody;
    const [priced, manual] = quote.lines;
    expect(priced).not.toHaveProperty('costBasis');
    expect(priced).not.toHaveProperty('pricingPercent');
    // The discount above the seller's limit is authorised by saving it.
    expect(priced.discountApprovedById).toBe(U.LIMITED);
    // The manual price is not: it is requested from the owner.
    expect(manual.manualApprovedById).toBeNull();
    const owners = (await http().get('/sales/price-approvers').set(as('SALES')).expect(200)).body as { id: string }[];
    expect(owners.map((u) => u.id)).toContain(U.OWNER);
    expect(owners.map((u) => u.id)).not.toContain(U.LIMITED);
    const discountApprovers = (await http().get('/sales/discount-approvers').set(as('SALES')).expect(200)).body as { id: string }[];
    expect(discountApprovers.map((u) => u.id)).toContain(U.LIMITED);
    const toLimited = await http().post(`/quotes/${quote.id}/price-requests`).set(as('LIMITED')).send({ approverId: U.OTHER }).expect(400);
    expect(toLimited.body.message).toMatch(/acceso a costos/);
    await http().post(`/quotes/${quote.id}/price-requests`).set(as('LIMITED')).send({ approverId: U.OWNER }).expect(200);
    const pending = await prisma.quoteDiscountRequest.findFirstOrThrow({ where: { quoteId: quote.id, kind: 'MANUAL_PRICE', status: 'PENDING' } });
    // A limited administrator cannot answer it.
    const refused = await http().post(`/quotes/${quote.id}/price-requests/${pending.id}/approve`).set(as('LIMITED')).send({}).expect(403);
    expect(refused.body.message).toMatch(/acceso a costos/);
    await http().post(`/quotes/${quote.id}/price-requests/${pending.id}/approve`).set(as('OWNER')).send({}).expect(200);
    // The owner sees the cost and markup of the same quote; the limited one does not.
    const full = (await http().get(`/quotes/${quote.id}`).set(as('OWNER')).expect(200)).body as QuoteBody;
    expect(full.lines[0].costBasis).toBeTruthy();
    expect(full.lines[0].pricingPercent).toBeTruthy();
    expect(full.lines[1].manualApprovedById).toBe(U.OWNER);
    const limited = (await http().get(`/quotes/${quote.id}`).set(as('LIMITED')).expect(200)).body as QuoteBody;
    expect(limited.lines[0]).not.toHaveProperty('costBasis');
    expect(limited.lines[1].manualApprovedById).toBe(U.OWNER);
  });

  it('the owner saving a manual price authorises it', async () => {
    const quote = (await http().post('/quotes').set(as('OWNER')).send(body()).expect(201)).body as QuoteBody;
    expect(quote.lines[1].manualApprovedById).toBe(U.OWNER);
    await http().post(`/quotes/${quote.id}/price-requests`).set(as('OWNER')).send({ approverId: U.OWNER }).expect(400);
  });

  it('users: a limited administrator manages everyone but the administrators', async () => {
    const username = `cacc${S.toLowerCase()}`;
    await http().post('/users').set(as('LIMITED')).send({ name: 'Nuevo admin', username: `${username}a`, idNumber: '10203040', role: 'ADMIN' }).expect(403);
    const seller = await http().post('/users').set(as('LIMITED')).send({ name: 'Nueva vendedora', username: `${username}v`, idNumber: '10203041', role: 'SALES' }).expect(201);
    await http().patch(`/users/${seller.body.id}/role`).set(as('LIMITED')).send({ role: 'ADMIN' }).expect(403);
    await http().patch(`/users/${seller.body.id}/role`).set(as('LIMITED')).send({ role: 'WAREHOUSE' }).expect(200);
    await http().patch(`/users/${seller.body.id}/active`).set(as('LIMITED')).send({ active: false }).expect(200);
    for (const target of ['OWNER', 'OTHER']) {
      await http().patch(`/users/${U[target]}/active`).set(as('LIMITED')).send({ active: false }).expect(403);
      await http().patch(`/users/${U[target]}/role`).set(as('LIMITED')).send({ role: 'SALES' }).expect(403);
      await http().post(`/users/${U[target]}/reset-password`).set(as('LIMITED')).send({ idNumber: '10203042' }).expect(403);
      await http().patch(`/users/${U[target]}/username`).set(as('LIMITED')).send({ username: `${username}x` }).expect(403);
    }
    await http().patch(`/users/${U.OTHER}/cost-access`).set(as('LIMITED')).send({ costAccess: true }).expect(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: U.OTHER } })).costAccess).toBe(false);
  });

  it('the owner gives and removes access to costs; it applies on the next request', async () => {
    await http().get('/purchases').set(as('OTHER')).expect(403);
    const given = await http().patch(`/users/${U.OTHER}/cost-access`).set(as('OWNER')).send({ costAccess: true }).expect(200);
    expect(given.body.costAccess).toBe(true);
    await http().get('/purchases').set(as('OTHER')).expect(200);
    await http().patch(`/users/${U.OTHER}/cost-access`).set(as('OWNER')).send({ costAccess: false }).expect(200);
    await http().get('/purchases').set(as('OTHER')).expect(403);
    await http().patch(`/users/${U.OWNER}/cost-access`).set(as('OWNER')).send({ costAccess: false }).expect(400);
    await http().patch(`/users/${U.SALES}/cost-access`).set(as('OWNER')).send({ costAccess: true }).expect(400);
    // Leaving the administrators loses the access too (CHECK).
    await http().patch(`/users/${U.OTHER}/cost-access`).set(as('OWNER')).send({ costAccess: true }).expect(200);
    const demoted = await http().patch(`/users/${U.OTHER}/role`).set(as('OWNER')).send({ role: 'READ_ONLY' }).expect(200);
    expect(demoted.body.costAccess).toBe(false);
    await expect(prisma.user.update({ where: { id: U.SALES }, data: { costAccess: true } })).rejects.toThrow();
  });
});

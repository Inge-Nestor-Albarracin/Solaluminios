import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Accessories, deliveries 2 and 3 (docs/bitacora.md#venta-de-accesorios), first part:
// the «Ventas y accesorios» seller and the accessory purchases registered
// with their values by Accesorios, whose units enter the baskets and whose
// sale prices the owner sets (SALE_PRICE_PENDING task).
interface Voucher {
  id: string;
  number: string;
  purchaseId: string | null;
  replayed?: boolean;
  movements: { quantity: number; quantityBefore: number; quantityAfter: number; bundle: { id: string } }[];
}

describe('Accessory purchases and «Ventas y accesorios» (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { acc: '', family: '', refA: '', refB: '', fin: '', national: '', china: '', basketA: '', basketB: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.81.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const chip = (tag: string) => `APU${tag}${S}`.toUpperCase();
  const purchase = (body: Record<string, unknown>, who = 'ACCESSORIES') =>
    http()
      .post('/accessories/purchases')
      .set(as(who))
      .send({ operationKey: randomUUID(), supplierId: ids.national, documentNumber: `FC-${S}`, documentDate: '2026-12-01', ...body });
  const lines = () => [
    { basketId: ids.basketA, quantity: 10, grossAmount: '100000', discountPercent: '10', taxRatePercent: '19' },
    { basketId: ids.basketB, quantity: 4, grossAmount: '20000', discountPercent: '0', taxRatePercent: '19' },
  ];
  const assigneeHeaders = async (userId: string) => {
    const token = await app.get(JwtService).signAsync({ sub: userId });
    ip += 1;
    return { Authorization: `Bearer ${token}`, 'X-Forwarded-For': `10.81.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role, options] of [
      ['OWNER', 'ADMIN', {}],
      ['LIMITED', 'ADMIN', { costAccess: false }],
      ['ACCESSORIES', 'ACCESSORIES', {}],
      ['COMBO', 'SALES', { accessoryAccess: true }],
      ['SALES', 'SALES', {}],
    ] as const) {
      const user = await createTestUser(app, role, `APU${S}${key}`, options);
      H[key] = user.headers;
      U[key] = user.id;
    }
    const branch = await prisma.branch.create({ data: { code: `APU-${S}`, name: `139 ${S}` } });
    ids.acc = (await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `APUACC-${S}`, name: 'Bodega de accesorios', type: 'ACCESSORY_WAREHOUSE' } })).id;
    ids.family = (await prisma.productFamily.create({ data: { code: `APUF-${S}`, name: `Accesorios ${S}`, kind: 'ACCESSORY' } })).id;
    // Not tracked on purpose: registering the basket marks them.
    ids.refA = (await prisma.reference.create({ data: { code: `APU-A-${S}`, description: `RODACHIN ${S}`, familyId: ids.family } })).id;
    ids.refB = (await prisma.reference.create({ data: { code: `APU-B-${S}`, description: `YALE ${S}`, familyId: ids.family } })).id;
    ids.fin = (await prisma.finish.create({ data: { code: `APUN-${S}` } })).id;
    ids.national = (await prisma.supplier.create({ data: { code: `APUN-${S}`, name: `Herrajes ${S}`, origins: ['NATIONAL'] } })).id;
    ids.china = (await prisma.supplier.create({ data: { code: `APUC-${S}`, name: `Shenzhen ${S}`, origins: ['CHINA'] } })).id;
    await prisma.user.updateMany({ where: { id: { in: [U.ACCESSORIES, U.COMBO] } }, data: { defaultInventoryLocationId: ids.acc } });
    for (const [key, ref, quantity] of [
      ['basketA', ids.refA, 2],
      ['basketB', ids.refB, 0],
    ] as const) {
      const basket = await http()
        .post('/accessories/baskets')
        .set(as('ACCESSORIES'))
        .send({ operationKey: randomUUID(), epc: chip(key), referenceId: ref, finishId: ids.fin, origin: 'NATIONAL', quantity })
        .expect(201);
      ids[key] = basket.body.id as string;
    }
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  it('«Ventas y accesorios» is a seller who also reaches the accessories screens', async () => {
    expect((await http().get('/auth/me').set(as('COMBO')).expect(200)).body.accessoryAccess).toBe(true);
    await http().get('/accessories/baskets').set(as('SALES')).expect(403);
    const listed = (await http().get('/accessories/baskets').set(as('COMBO')).expect(200)).body as { items: { id: string }[] };
    expect(listed.items.map((b) => b.id)).toEqual(expect.arrayContaining([ids.basketA, ids.basketB]));
    // Still a seller.
    await http().get('/quotes').set(as('COMBO')).expect(200);

    // Set and removed with the role; only sellers may have it.
    const target = await createTestUser(app, 'WAREHOUSE', `APU${S}T`);
    await http().patch(`/users/${target.id}/role`).set(as('LIMITED')).send({ role: 'WAREHOUSE', accessoryAccess: true }).expect(400);
    const combo = await http().patch(`/users/${target.id}/role`).set(as('LIMITED')).send({ role: 'SALES', accessoryAccess: true }).expect(200);
    expect(combo.body).toMatchObject({ role: 'SALES', accessoryAccess: true });
    const back = await http().patch(`/users/${target.id}/role`).set(as('LIMITED')).send({ role: 'WAREHOUSE' }).expect(200);
    expect(back.body).toMatchObject({ role: 'WAREHOUSE', accessoryAccess: false });
    await expect(prisma.user.update({ where: { id: target.id }, data: { accessoryAccess: true } })).rejects.toThrow();
  });

  it('registering a basket makes its accessory a tracked reference', async () => {
    const refs = await prisma.reference.findMany({ where: { id: { in: [ids.refA, ids.refB] } } });
    expect(refs.every((r) => r.stockTracked)).toBe(true);
  });

  it('Accesorios registers the purchase with its values: units into the baskets and a price task for the owner', async () => {
    const key = randomUUID();
    const body = { operationKey: key, lines: lines(), arrivalDate: '2026-12-01' };
    const saved = (await purchase(body).expect(201)).body as Voucher;
    expect(saved.number).toMatch(/^IA-/);
    expect(saved.purchaseId).toBeTruthy();
    const byBasket = new Map(saved.movements.map((m) => [m.bundle.id, m]));
    expect(byBasket.get(ids.basketA)).toMatchObject({ quantity: 10, quantityBefore: 2, quantityAfter: 12 });
    expect(byBasket.get(ids.basketB)).toMatchObject({ quantity: 4, quantityBefore: 0, quantityAfter: 4 });

    // The same request again: the same voucher, nothing added.
    const again = (await purchase(body).expect(201)).body as Voucher;
    expect(again).toMatchObject({ id: saved.id, replayed: true });
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basketA } })).quantity).toBe(12);
    // The same invoice of the same supplier with another key.
    expect((await purchase({ lines: lines() }).expect(409)).body.message).toMatch(/ya está registrada/);

    const bought = await prisma.purchase.findUniqueOrThrow({
      where: { id: saved.purchaseId! },
      include: { lines: { orderBy: { lineNo: 'asc' }, include: { movement: true } } },
    });
    expect(bought).toMatchObject({ status: 'CONFIRMED', confirmedById: U.ACCESSORIES, supplierId: ids.national });
    expect(bought.documentTotal.toString()).toBe('130900');
    expect(bought.lines[0]).toMatchObject({ unitName: 'unidad', profiles: 10, taxOnNet: true });
    // 100.000 − 10 % = 90.000 + 19 % VAT = 107.100 → 10.710 per unit.
    expect(bought.lines[0].costAmountCop.toString()).toBe('107100');
    expect(bought.lines[0].unitCostCop?.toString()).toBe('10710');
    expect(bought.lines[0].movement).toMatchObject({ bundleId: ids.basketA, quantity: 10, accessoryVoucherId: saved.id });

    // The owner's task, without values (any administrator can read tasks).
    const task = await prisma.task.findUniqueOrThrow({ where: { purchaseId: saved.purchaseId! }, include: { assignee: true } });
    expect(task).toMatchObject({ kind: 'SALE_PRICE_PENDING', completedAt: null, createdById: U.ACCESSORIES });
    expect(task.assignee).toMatchObject({ role: 'ADMIN', costAccess: true, active: true });
    expect(`${task.title}\n${task.description}`).not.toMatch(/107|130|10\.?710|\$/);
    // A purchase entry is announced by the price task, not by a notice.
    expect(await prisma.task.count({ where: { accessoryVoucherId: saved.id } })).toBe(0);

    // The values stay with the owner.
    await http().get(`/purchases/${saved.purchaseId}`).set(as('LIMITED')).expect(403);
    const detail = (await http().get(`/purchases/${saved.purchaseId}`).set(as('OWNER')).expect(200)).body as { lines: { id: string }[] };
    expect(detail.lines).toHaveLength(2);

    // Enabled prices for every line close the task.
    await http().post('/sale-prices').set(as('OWNER')).send({ purchaseId: saved.purchaseId, purchaseLineId: bought.lines[0].id, markupPercent: '40', enabled: true }).expect(201);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).completedAt).toBeNull();
    await http().post('/sale-prices').set(as('OWNER')).send({ purchaseId: saved.purchaseId, purchaseLineId: bought.lines[1].id, markupPercent: '40', enabled: true }).expect(201);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).completedAt).not.toBeNull();

    // The enabled price reaches sales: 10.710 + 40 % = 14.994 per unit.
    const price = await http().get(`/sales/price?referenceId=${ids.refA}&finishId=${ids.fin}&origin=NATIONAL`).set(as('SALES')).expect(200);
    expect(price.body.unitPrice).toBe('14994.00');
  });

  it('refuses a supplier of another origin, and the owner may keep the current prices', async () => {
    const wrong = await purchase({ supplierId: ids.china, documentNumber: `FC2-${S}`, lines: lines() }).expect(400);
    expect(wrong.body.message).toMatch(/no está habilitado para material de origen nacional/);
    expect((await prisma.bundle.findUniqueOrThrow({ where: { id: ids.basketB } })).quantity).toBe(4);

    // «Ventas y accesorios» registers purchases too.
    const saved = (await purchase({ documentNumber: `FC3-${S}`, lines: [lines()[1]] }, 'COMBO').expect(201)).body as Voucher;
    const task = await prisma.task.findUniqueOrThrow({ where: { purchaseId: saved.purchaseId! } });
    await http().patch(`/tasks/${task.id}/complete`).set(await assigneeHeaders(task.assigneeId)).expect(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).completedAt).not.toBeNull();
  });

  it('a purchase line documents only the entry of its own basket (database rule)', async () => {
    const line = await prisma.purchaseLine.findFirstOrThrow({ where: { purchase: { documentNumber: `FC-${S}` }, lineNo: 1 } });
    const voucher = await prisma.accessoryVoucher.findFirstOrThrow({ where: { documentNumber: `FC-${S}` } });
    await expect(
      prisma.inventoryMovement.create({
        data: {
          bundleId: ids.basketB,
          type: 'ENTRY',
          quantity: 10,
          quantityBefore: 4,
          quantityAfter: 14,
          occurredAt: new Date(),
          performedById: U.ACCESSORIES,
          operationKey: `apu-wrong-${S}`,
          accessoryVoucherId: voucher.id,
          purchaseLineId: line.id,
        },
      }),
    ).rejects.toThrow();
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { useChinaSupplierSetting } from './support/china-supplier.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Prices of the stock without chip (docs/bitacora.md#inventario-sin-chip): the container
// cost Excel loaded without a packing list. Confirming it gives its cost to
// the China lots without chip of its references and colours, creates the
// sale prices keeping the most expensive enabled, and stock without chip
// loaded later takes the cost by itself. It never adds stock.
interface Tally {
  bundles: number;
  profiles: number;
}
interface Detail {
  id: string;
  status: string;
  chiplessPricing: boolean;
  lines: { id: string; referenceId: string; unitCostCop: string; salePrices: { unitPrice: string; enabled: boolean }[] }[];
  chipless: { lines: { lineId: string; inContainer: Tally; toTake: Tally; otherCost: Tally; otherProvenance: Tally; enabledPrice: { unitPrice: string } | null }[] } | null;
}

describe('Prices of the stock without chip (e2e)', () => {
  useChinaSupplierSetting();
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const ids = { china: '', other: '', lotA: '', lotOther: '', lotCost: '', first: '', previousChina: null as string | null };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.84.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const line = (ref: 'A' | 'B', publicPrice: string, extra: Record<string, unknown> = {}) => ({
    referenceId: ref === 'A' ? fx.ids.referenceA : fx.ids.referenceB,
    finishId: fx.ids.finishA,
    origin: 'CHINA',
    quantity: 10,
    // 10.000 per profile with VAT («PRECIO CHINA X TIRA» × PCS).
    grossAmount: '100000',
    discountPercent: '0',
    taxRatePercent: '0',
    publicPrice,
    ...extra,
  });
  const body = (doc: string, lines: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
    supplierId: ids.china,
    documentNumber: `SINCHIP-${doc}-${S}`,
    documentDate: '2026-12-17',
    chiplessPricing: true,
    lines,
    ...extra,
  });
  // A lot as the stock-without-chip upload leaves it (chipless.service.ts).
  const chiplessLot = async (supplierId: string, profiles: number, unitCost?: string) => {
    const lot = await prisma.stockLot.create({
      data: {
        code: `LOT-SC-${S}-${randomUUID().slice(0, 6)}`,
        kind: 'MANUAL_ENTRY',
        referenceId: fx.ids.referenceA,
        finishId: fx.ids.finishA,
        origin: 'CHINA',
        supplierId,
        entryKey: `chipless:${randomUUID()}`,
        createdById: fx.userIds.ADMIN,
        ...(unitCost ? { unitCost, costConfirmedAt: new Date() } : {}),
      },
    });
    await prisma.bundle.create({
      data: { epc: `SC-${S}${randomUUID().slice(0, 8)}`.toUpperCase().replace(/[^A-Z0-9-]/g, ''), chipless: true, referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, quantity: profiles, inventoryLocationId: fx.ids.location1, rackId: fx.ids.rack1, lotId: lot.id, openedAt: new Date(), openedById: fx.userIds.ADMIN },
    });
    return lot.id;
  };
  const enabledPrice = async (referenceId: string) =>
    (await prisma.salePrice.findFirst({ where: { referenceId, finishId: fx.ids.finishA, enabled: true } }))?.unitPrice.toString() ?? null;
  const stock = () => prisma.bundle.aggregate({ where: { referenceId: { in: [fx.ids.referenceA, fx.ids.referenceB] } }, _sum: { quantity: true } });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `SCP${S}`, ['ADMIN', 'WAREHOUSE']);
    ids.china = (await prisma.supplier.create({ data: { code: `SCP-${S}`, name: `China sin chip ${S}`, origins: ['CHINA'] } })).id;
    ids.other = (await prisma.supplier.create({ data: { code: `SCPO-${S}`, name: `Otro China ${S}`, origins: ['CHINA'] } })).id;
    ids.lotA = await chiplessLot(ids.china, 12);
    ids.lotOther = await chiplessLot(ids.other, 5);
    ids.lotCost = await chiplessLot(ids.china, 3, '7000');
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (fx) {
      const references = [fx.ids.referenceA, fx.ids.referenceB];
      const users = Object.values(fx.userIds);
      if (ids.previousChina === null) await prisma.setting.deleteMany({ where: { key: 'china.supplierId', value: ids.china } });
      else await prisma.setting.updateMany({ where: { key: 'china.supplierId', value: ids.china }, data: { value: ids.previousChina } });
      const all = await prisma.bundle.findMany({ where: { referenceId: { in: references } }, select: { id: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: all.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: all.map((b) => b.id) } } });
      await prisma.stockLot.deleteMany({ where: { referenceId: { in: references } } });
      await prisma.salePrice.deleteMany({ where: { referenceId: { in: references } } });
      await prisma.purchase.deleteMany({ where: { createdById: { in: users } } });
      await prisma.supplier.deleteMany({ where: { id: { in: [ids.china, ids.other] } } });
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await fx.cleanup();
    }
    await app?.close();
  });

  it('refuses what the prices of the stock without chip cannot have', async () => {
    const post = (payload: Record<string, unknown>) => http().post('/purchases').set(as('ADMIN')).send(payload).expect(400);
    expect((await post(body('X', [line('A', '23800')], { packingListId: 'x', containerFortnights: ['011226'] }))).body.message).toBe(
      'Los precios del inventario sin chip no llevan packing list ni quincenas',
    );
    expect((await post(body('X', [line('A', '23800', { publicPrice: undefined })]))).body.message).toBe('Renglón 1: falta el precio público con IVA');
    expect((await post(body('X', [line('A', '23800'), line('A', '23800')]))).body.message).toMatch(/^Renglón 2: repite la referencia y el color del renglón 1/);
    expect((await post(body('X', [line('A', '23800', { lotIds: [ids.lotA] })]))).body.message).toMatch(/se asignan solos al confirmar/);
    // 11.900 with VAT = 10.000 without VAT: not above the cost of 10.000.
    expect((await post(body('X', [line('A', '11900')]))).body.message).toBe('Renglón 1: el precio público sin IVA (10000.00) no supera el costo por perfil (10000.00)');
  });

  it('the draft says which stock without chip takes the cost; confirming costs it and enables the prices', async () => {
    const before = await stock();
    // A: 23.800 with VAT = 20.000; B: 17.850 with VAT = 15.000.
    const draft = (await http().post('/purchases').set(as('ADMIN')).send(body('1', [line('A', '23800'), line('B', '17850')])).expect(201)).body as Detail;
    ids.first = draft.id;
    expect(draft).toMatchObject({ status: 'DRAFT', chiplessPricing: true });
    const [a, b] = draft.chipless!.lines;
    // The lot of the purchase supplier takes the cost; another supplier's and
    // a lot with cost are not touched.
    expect(a).toMatchObject({ toTake: { bundles: 1, profiles: 12 }, inContainer: { bundles: 0 }, otherCost: { bundles: 1, profiles: 3 }, otherProvenance: { bundles: 1, profiles: 5 }, enabledPrice: null });
    expect(b).toMatchObject({ toTake: { bundles: 0 }, enabledPrice: null });

    const confirmed = (await http().post(`/purchases/${ids.first}/confirm`).set(as('ADMIN')).expect(200)).body as Detail;
    expect(confirmed.chipless!.lines[0]).toMatchObject({ inContainer: { bundles: 1, profiles: 12 }, toTake: { bundles: 0 } });
    const lots = await prisma.stockLot.findMany({ where: { id: { in: [ids.lotA, ids.lotOther, ids.lotCost] } } });
    const cost = (id: string) => lots.find((l) => l.id === id)!.unitCost?.toString() ?? null;
    expect([cost(ids.lotA), cost(ids.lotOther), cost(ids.lotCost)]).toEqual(['10000', null, '7000']);
    expect(lots.find((l) => l.id === ids.lotA)!.purchaseLineId).toBe(confirmed.lines[0].id);
    expect(await enabledPrice(fx.ids.referenceA)).toBe('20000');
    expect(await enabledPrice(fx.ids.referenceB)).toBe('15000');
    // It never adds stock: the 10 profiles per line are only the document.
    expect((await stock())._sum.quantity).toBe(before._sum.quantity);
    expect(await prisma.auditEvent.count({ where: { entity: 'StockLot', entityId: ids.lotA, action: 'COST_CONFIRMED' } })).toBe(1);
  });

  it('the most expensive price stays enabled: a cheaper one is kept disabled, a dearer one replaces it', async () => {
    const cheaper = (await http().post('/purchases').set(as('ADMIN')).send(body('2', [line('A', '17850')])).expect(201)).body as Detail;
    await http().post(`/purchases/${cheaper.id}/confirm`).set(as('ADMIN')).expect(200);
    expect(await enabledPrice(fx.ids.referenceA)).toBe('20000');
    const dearer = (await http().post('/purchases').set(as('ADMIN')).send(body('3', [line('A', '29750')])).expect(201)).body as Detail;
    const done = (await http().post(`/purchases/${dearer.id}/confirm`).set(as('ADMIN')).expect(200)).body as Detail;
    expect(await enabledPrice(fx.ids.referenceA)).toBe('25000');
    expect(done.lines[0].salePrices).toEqual([expect.objectContaining({ unitPrice: '25000', enabled: true })]);
    // The cost already given is never overwritten.
    expect((await prisma.stockLot.findUniqueOrThrow({ where: { id: ids.lotA } })).unitCost?.toString()).toBe('10000');
    // A quote takes the enabled (most expensive) price.
    const quote = await http()
      .post('/quotes')
      .set(as('ADMIN'))
      .send({
        customerId: (await prisma.customer.create({ data: { name: `Cliente SCP ${S}`, createdById: fx.userIds.ADMIN } })).id,
        paymentMethod: 'CASH',
        saleType: 'RETAIL',
        lines: [{ referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, quantity: 1, discountPercent: '0' }],
      })
      .expect(201);
    expect(quote.body.lines[0].unitPrice).toBe('25000');
    await prisma.quoteLine.deleteMany({ where: { quoteId: quote.body.id } });
    await prisma.quote.delete({ where: { id: quote.body.id } });
    await prisma.customer.deleteMany({ where: { name: `Cliente SCP ${S}` } });
  });

  it('stock without chip loaded afterwards takes the cost of the latest confirmed line', async () => {
    ids.previousChina = (await prisma.setting.findUnique({ where: { key: 'china.supplierId' } }))?.value ?? null;
    await prisma.setting.upsert({ where: { key: 'china.supplierId' }, update: { value: ids.china }, create: { key: 'china.supplierId', value: ids.china } });
    const saved = await http()
      .post('/inventory/chipless')
      .set(as('WAREHOUSE'))
      .send({
        operationKey: randomUUID(),
        inventoryLocationId: fx.ids.location1,
        rows: [
          { referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, origin: 'CHINA', quantity: 4, aisleId: fx.ids.aisle1, rackNumber: 1 },
          { referenceId: fx.ids.referenceB, finishId: fx.ids.finishA, origin: 'CHINA', quantity: 6, aisleId: fx.ids.aisle1, rackNumber: 2 },
        ],
      })
      .expect(201);
    const created = await prisma.bundle.findMany({ where: { id: { in: (saved.body as { bundles: { id: string }[] }).bundles.map((b) => b.id) } }, include: { lot: true } });
    const costOf = (referenceId: string) => created.find((b) => b.referenceId === referenceId)!.lot!.unitCost?.toString();
    // A: the latest confirmed line (the dearer purchase) costs 10.000 too; B: its only line.
    expect(costOf(fx.ids.referenceA)).toBe('10000');
    expect(costOf(fx.ids.referenceB)).toBe('10000');
    expect(await prisma.auditEvent.count({ where: { entity: 'StockLot', entityId: created[0].lotId!, action: 'COST_CONFIRMED' } })).toBe(1);
  });
});

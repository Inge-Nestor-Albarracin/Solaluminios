import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Container purchase from its cost Excel (docs/bitacora.md#compra-de-contenedor): tied to
// the packing list and the chip fortnights of the container, it costs those
// bundles when confirmed (and the ones registered later), and creates its
// sale prices keeping the most expensive one enabled.
interface LineSummary {
  lineId: string;
  inContainer: { bundles: number; profiles: number };
  toTake: { bundles: number; profiles: number };
  otherCost: { bundles: number };
  otherProvenance: { bundles: number };
  enabledPrice: { unitPrice: string } | null;
}
interface Detail {
  id: string;
  status: string;
  packingListId: string | null;
  containerFortnights: string[];
  lines: { id: string; referenceId: string; publicPrice: string | null; unitCostCop: string; salePrices: { unitPrice: string; enabled: boolean }[] }[];
  container: { fortnights: { code: string; label: string }[]; lines: LineSummary[] } | null;
}

describe('Container purchase (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const ids = { china: '', other: '', list: '', closedList: '', lotA: '', lotCost: '', lotOther: '', lotB: '', previous: '', purchase: '' };
  const bundles: Record<string, string> = {};
  // Fortnights no real chip has: own, the next one (also of this container)
  // and another one (not of this container).
  const year = 2040 + randomInt(0, 50);
  const month = randomInt(1, 12);
  const date = (m: number, half: number) => `0${String(m).padStart(2, '0')}${half}${String(year % 100).padStart(2, '0')}`;
  const own = date(month, 2);
  const next = date(month + 1, 1);
  const outside = date(month + 1, 2);
  const refHex = { A: randomBytes(3).toString('hex').toUpperCase(), B: randomBytes(3).toString('hex').toUpperCase() };
  let consecutive = 0;
  const chip = (ref: 'A' | 'B', fortnight: string, pieces = 10) =>
    `${refHex[ref]}C1B1${String(pieces).padStart(3, '0')}${fortnight}${String(++consecutive).padStart(5, '0')}`;
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.89.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const line = (ref: 'A' | 'B', extra: Record<string, unknown> = {}) => ({
    referenceId: ref === 'A' ? fx.ids.referenceA : fx.ids.referenceB,
    finishId: fx.ids.finishA,
    origin: 'CHINA',
    quantity: 10,
    // 10.000 per profile with VAT (the «PRECIO CHINA X TIRA» × PCS).
    grossAmount: '100000',
    discountPercent: '0',
    taxRatePercent: '0',
    ...extra,
  });
  const body = (extra: Record<string, unknown> = {}) => ({
    supplierId: ids.china,
    documentNumber: `CTN-${S}`,
    documentDate: '2026-12-16',
    packingListId: ids.list,
    containerFortnights: [own, next],
    // A: 23.800 with VAT = 20.000 without VAT (lower than the enabled 30.000);
    // B: 17.850 with VAT = 15.000 (no enabled price yet).
    lines: [line('A', { publicPrice: '23800' }), line('B', { publicPrice: '17850' })],
    ...extra,
  });
  const lot = (data: { referenceId: string; supplierId: string; unitCost?: string }) =>
    prisma.stockLot.create({
      data: {
        code: `LOT-CTN-${S}-${randomBytes(3).toString('hex')}`,
        kind: 'MANUAL_ENTRY',
        referenceId: data.referenceId,
        finishId: fx.ids.finishA,
        origin: 'CHINA',
        supplierId: data.supplierId,
        entryKey: randomUUID(),
        createdById: fx.userIds.ADMIN,
        ...(data.unitCost ? { unitCost: data.unitCost, costConfirmedAt: new Date() } : {}),
      },
    });
  const bundle = async (key: string, epc: string, lotId: string, referenceId = fx.ids.referenceA) => {
    bundles[key] = (await prisma.bundle.create({ data: { epc, referenceId, finishId: fx.ids.finishA, quantity: 10, inventoryLocationId: fx.ids.location1, lotId } })).id;
  };
  const lotOf = async (key: string) => (await prisma.bundle.findUniqueOrThrow({ where: { id: bundles[key] }, select: { lot: true } })).lot;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `CTN${S}`, ['ADMIN', 'WAREHOUSE']);
    ids.china = (await prisma.supplier.create({ data: { code: `CTN-${S}`, name: `Contenedor ${S}`, origins: ['CHINA'] } })).id;
    ids.other = (await prisma.supplier.create({ data: { code: `CTNO-${S}`, name: `Otro ${S}`, origins: ['CHINA'] } })).id;
    ids.list = (await prisma.packingList.create({ data: { name: `PL ${S}`, arrivalYear: year, arrivalMonth: month, arrivalHalf: 2, uploadedById: fx.userIds.ADMIN } })).id;
    ids.closedList = (
      await prisma.packingList.create({ data: { name: `PL cerrado ${S}`, arrivalYear: year, arrivalMonth: month, arrivalHalf: 2, uploadedById: fx.userIds.ADMIN, closedAt: new Date(), closedById: fx.userIds.ADMIN } })
    ).id;
    ids.lotA = (await lot({ referenceId: fx.ids.referenceA, supplierId: ids.china })).id;
    ids.lotCost = (await lot({ referenceId: fx.ids.referenceA, supplierId: ids.china, unitCost: '5000' })).id;
    ids.lotOther = (await lot({ referenceId: fx.ids.referenceA, supplierId: ids.other })).id;
    ids.lotB = (await lot({ referenceId: fx.ids.referenceB, supplierId: ids.china })).id;
    await bundle('own', chip('A', own), ids.lotA);
    await bundle('next', chip('A', next), ids.lotA);
    await bundle('outside', chip('A', outside), ids.lotA);
    await bundle('otherCost', chip('A', own), ids.lotCost);
    await bundle('otherSupplier', chip('A', own), ids.lotOther);
    await bundle('kept', chip('A', own), ids.lotA);
    await prisma.packingListBundle.create({ data: { bundleId: bundles.kept, packingListId: ids.closedList } });
    await bundle('b', chip('B', next), ids.lotB, fx.ids.referenceB);

    // An earlier China purchase of A with an enabled price of 30.000 (10.000 + 200 %).
    const previous = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.china, documentNumber: `CTN-PREV-${S}`, documentDate: '2026-12-01', lines: [line('A')] })
      .expect(201);
    ids.previous = previous.body.id;
    const confirmed = await http().post(`/purchases/${ids.previous}/confirm`).set(as('ADMIN')).expect(200);
    await http()
      .post('/sale-prices')
      .set(as('ADMIN'))
      .send({ purchaseId: ids.previous, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '200', enabled: true })
      .expect(201);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (fx) {
      const references = [fx.ids.referenceA, fx.ids.referenceB];
      const users = Object.values(fx.userIds);
      const all = await prisma.bundle.findMany({ where: { referenceId: { in: references } }, select: { id: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: all.map((b) => b.id) } } });
      await prisma.packingListBundle.deleteMany({ where: { bundleId: { in: all.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: all.map((b) => b.id) } } });
      await prisma.stockLot.deleteMany({ where: { referenceId: { in: references } } });
      await prisma.salePrice.deleteMany({ where: { referenceId: { in: references } } });
      await prisma.purchase.deleteMany({ where: { createdById: { in: users } } });
      await prisma.packingList.deleteMany({ where: { id: { in: [ids.list, ids.closedList] } } });
      await prisma.supplier.deleteMany({ where: { id: { in: [ids.china, ids.other] } } });
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await fx.cleanup();
    }
    await app?.close();
  });

  it('refuses what a container purchase cannot have', async () => {
    const post = (payload: Record<string, unknown>) => http().post('/purchases').set(as('ADMIN')).send(payload).expect(400);
    expect((await post(body({ containerFortnights: [] }))).body.message).toBe('Elige las quincenas de los chips del contenedor');
    expect((await post(body({ lines: [line('A')] }))).body.message).toBe('Renglón 1: falta el precio público con IVA');
    expect((await post(body({ lines: [line('A', { publicPrice: '23800' }), line('A', { publicPrice: '23800' })] }))).body.message).toMatch(/^Renglón 2: repite la referencia y el color del renglón 1/);
    // 11.900 with VAT = 10.000 without VAT: not above the cost of 10.000.
    expect((await post(body({ lines: [line('A', { publicPrice: '11900' })] }))).body.message).toBe('Renglón 1: el precio público sin IVA (10000.00) no supera el costo por perfil (10000.00)');
    expect((await post(body({ lines: [line('A', { publicPrice: '23800', lotIds: [ids.lotA] })] }))).body.message).toMatch(/se asignan por el packing list/);
    expect((await post(body({ containerFortnights: ['011326'] }))).body.message).toEqual(expect.arrayContaining([expect.stringMatching(/containerFortnights/)]));
    expect((await post(body({ packingListId: undefined, containerFortnights: undefined }))).body.message).toBe('Renglón 1: el precio público solo aplica a una compra de contenedor');
  });

  it('a cost far too low for its price is refused, not a server error when confirming (22/12/2026)', async () => {
    const low = body({ lines: [line('A', { quantity: 100, grossAmount: '500', publicPrice: '20000' })] });
    const saved = await http().post('/purchases').set(as('ADMIN')).send(low);
    expect(saved.status).toBe(400);
    expect(saved.body.message).toMatch(/^Renglón 1: El costo \(.*\) es muy bajo para el precio \(20000\)/);
    // A draft saved before that check: confirming it says why and changes nothing.
    const draft = (await http().post('/purchases').set(as('ADMIN')).send(body({ lines: [line('A', { publicPrice: '23800' })] })).expect(201)).body as { id: string };
    await prisma.purchaseLine.updateMany({ where: { purchaseId: draft.id }, data: { unitCostCop: '5' } });
    const confirmed = await http().post(`/purchases/${draft.id}/confirm`).set(as('ADMIN'));
    expect(confirmed.status).toBe(400);
    expect(confirmed.body.message).toMatch(/^Renglón 1: El costo \(5\) es muy bajo/);
    expect((await prisma.purchase.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('DRAFT');
    await prisma.purchaseLine.deleteMany({ where: { purchaseId: draft.id } });
    await prisma.purchase.delete({ where: { id: draft.id } });
  });

  it('saves the draft and says what confirming will do with each line', async () => {
    const saved = (await http().post('/purchases').set(as('ADMIN')).send(body()).expect(201)).body as Detail;
    ids.purchase = saved.id;
    expect(saved).toMatchObject({ status: 'DRAFT', packingListId: ids.list, containerFortnights: [own, next].sort() });
    expect(saved.lines.map((l) => [l.publicPrice, l.unitCostCop])).toEqual([['23800', '10000'], ['17850', '10000']]);
    const [a, b] = saved.container!.lines;
    // A: own + next fortnight move; the other fortnight, the bundle kept by
    // another packing list, a cost already confirmed and another supplier do not.
    expect(a).toMatchObject({ toTake: { bundles: 2, profiles: 20 }, inContainer: { bundles: 0 }, otherCost: { bundles: 1 }, otherProvenance: { bundles: 1 }, enabledPrice: { unitPrice: '30000' } });
    expect(b).toMatchObject({ toTake: { bundles: 1, profiles: 10 }, enabledPrice: null });
    expect(saved.container!.fortnights.map((f) => f.code)).toEqual([own, next].sort());
    // One purchase per packing list, which can no longer be removed.
    expect((await http().post('/purchases').set(as('ADMIN')).send(body({ documentNumber: `CTN2-${S}` })).expect(409)).body.message).toMatch(/ya tiene su compra de contenedor/);
    expect((await http().post(`/packing-lists/${ids.list}/remove`).set(as('ADMIN')).expect(409)).body.message).toMatch(/tiene su compra de contenedor/);
    // Editing keeps it a container purchase.
    const edited = (await http().patch(`/purchases/${ids.purchase}`).set(as('ADMIN')).send(body()).expect(200)).body as Detail;
    expect(edited.packingListId).toBe(ids.list);
  });

  it('confirming costs the bundles of the container and keeps the most expensive price enabled', async () => {
    const confirmed = (await http().post(`/purchases/${ids.purchase}/confirm`).set(as('ADMIN')).expect(200)).body as Detail;
    const [lineA, lineB] = confirmed.lines;
    const containerA = await lotOf('own');
    expect(containerA).toMatchObject({ kind: 'CONTAINER', packingListId: ids.list, supplierId: ids.china, purchaseLineId: lineA.id });
    expect(containerA?.unitCost?.toString()).toBe('10000');
    expect((await lotOf('next'))?.id).toBe(containerA?.id);
    for (const key of ['outside', 'kept']) expect((await lotOf(key))?.id).toBe(ids.lotA);
    expect((await lotOf('otherCost'))?.id).toBe(ids.lotCost);
    expect((await lotOf('otherSupplier'))?.id).toBe(ids.lotOther);
    expect(await lotOf('b')).toMatchObject({ kind: 'CONTAINER', purchaseLineId: lineB.id });
    const moved = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: bundles.own, action: 'CONTAINER_COST_ASSIGNED' } });
    expect(moved.data).toMatchObject({ fromLotId: ids.lotA, toLotId: containerA?.id, purchaseId: ids.purchase, unitCost: '10000' });
    // A: 20.000 without VAT is cheaper than the enabled 30.000 → kept.
    // B: none enabled → 15.000 enabled.
    expect(lineA.salePrices).toEqual([expect.objectContaining({ unitPrice: '20000', enabled: false })]);
    expect(lineB.salePrices).toEqual([expect.objectContaining({ unitPrice: '15000', enabled: true })]);
    const enabledA = await prisma.salePrice.findFirstOrThrow({ where: { referenceId: fx.ids.referenceA, origin: 'CHINA', enabled: true } });
    expect(enabledA.unitPrice.toString()).toBe('30000');
    expect(confirmed.container!.lines[0]).toMatchObject({ inContainer: { bundles: 2 }, toTake: { bundles: 0 } });
    // The emptied lot of B is no longer «cost pending».
    const pending = await http().get(`/lots?costPending=true&referenceId=${fx.ids.referenceB}`).set(as('ADMIN')).expect(200);
    expect(pending.body.items.map((l: { id: string }) => l.id)).not.toContain(ids.lotB);
  });

  it('a chip of the container registered later takes its cost; one of another fortnight does not', async () => {
    const register = (epc: string) =>
      http()
        .post('/inventory/bundles')
        .set(as('WAREHOUSE'))
        .send({
          epc,
          referenceId: fx.ids.referenceA,
          finishId: fx.ids.finishA,
          quantity: 10,
          inventoryLocationId: fx.ids.location1,
          rackId: fx.ids.rack1,
          registrationType: 'ENTRY',
          arrivalDatePrecision: 'UNKNOWN',
          origin: 'CHINA',
          supplierId: ids.china,
        })
        .expect(201);
    const late = (await register(chip('A', next))).body as { id: string };
    bundles.late = late.id;
    const container = await lotOf('late');
    expect(container).toMatchObject({ kind: 'CONTAINER', packingListId: ids.list });
    expect(container?.unitCost?.toString()).toBe('10000');
    expect(await prisma.auditEvent.count({ where: { entityId: late.id, action: 'CONTAINER_COST_ON_REGISTRATION' } })).toBe(1);
    bundles.lateOutside = ((await register(chip('A', outside))).body as { id: string }).id;
    expect(await lotOf('lateOutside')).toMatchObject({ kind: 'MANUAL_ENTRY', unitCost: null });
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Stock without a chip (docs/bitacora.md#inventario-sin-chip), replacing «venta sin
// inventario»: loaded from Excel as opened bundles SC-…, sold with inventory
// AFTER the bundles with a chip, prepared by quantity, and passed to a chip
// bundle when it is registered «from the stock without chip».
interface LooseLine {
  id: string;
  pending: number;
  loose: { assigned: number; prepared: number; toTake: number; missing: number; items: { chipless: boolean; toTake: number; aisle: number | null; rack: number | null }[] };
}

describe('Stock without chip (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', loc: '', aisle: '', rack: '', ref: '', finish: '', n1: '', customer: '' };
  const codes = { ref: `SCH-REF-${S}`, finish: `SCH-F-${S}` };
  let n = 0;
  let ip = 0;
  const epc = () => `SCHIP${S}${String(++n).padStart(5, '0')}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.34.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const excel = async (rows: (string | number | null)[][]) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Inventario sin chip');
    sheet.addRow(['REF', 'COLOR', 'ORIGEN', 'PERFILES', 'PASILLO']);
    for (const row of rows) sheet.addRow(row);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  };
  const preview = async (file: Buffer) =>
    (
      await http()
        .post('/inventory/chipless/preview')
        .set(as('WAREHOUSE'))
        .field('inventoryLocationId', ids.loc)
        .attach('file', file, { filename: 'inventario.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        .expect(200)
    ).body as { rows: { reference: { id: string } | null; finish: { id: string } | null; origin: string; quantity: number; aisleId: string | null; issues: unknown[] }[]; existing: Record<string, number> };
  const register = (quantity: number, extra: Record<string, unknown> = {}) =>
    http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc: epc(),
        referenceId: ids.ref,
        finishId: ids.finish,
        quantity,
        inventoryLocationId: ids.loc,
        rackId: ids.rack,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        origin: 'NATIONAL',
        supplierId: ids.n1,
        ...extra,
      });
  const bundle = (id: string) => prisma.bundle.findUniqueOrThrow({ where: { id } });
  const active = async (where: object) => (await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', ...where }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const s = {} as Record<string, string>;
  // Paquetes and Inventario with the filter «Chip» (con chip / sin chip).
  const filtered = async (chipless?: boolean) => {
    const query = `referenceId=${ids.ref}${chipless === undefined ? '' : `&chipless=${chipless}`}`;
    const list = (await http().get(`/inventory/bundles?${query}`).set(as('SALES')).expect(200)).body as { items: { id: string }[] };
    const summary = (await http().get(`/inventory/summary?${query}`).set(as('SALES')).expect(200)).body as {
      items: { chiplessProfiles: number; locations: { profiles: number; chiplessProfiles: number }[] }[];
      totals: { profiles: number; bundles: number; looseProfiles: number };
    };
    return {
      ids: list.items.map((b) => b.id).sort(),
      totals: summary.totals,
      chipless: summary.items.map((g) => g.chiplessProfiles),
      places: summary.items.flatMap((g) => g.locations.map((l) => [l.profiles, l.chiplessProfiles])),
    };
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SALES', 'WAREHOUSE'] as const) {
      const user = await createTestUser(app, role, `SCH${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    const branch = await prisma.branch.create({ data: { code: `SCH-${S}`, name: 'Sin chip' } });
    const loc = await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `SCH-${S}`, name: 'Bodega sin chip' } });
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: loc.id, number: 3 } });
    const rack = await prisma.rack.create({ data: { aisleId: aisle.id, number: 1 } });
    Object.assign(ids, { branch: branch.id, loc: loc.id, aisle: aisle.id, rack: rack.id });
    await prisma.user.updateMany({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: loc.id } });
    // Marked «Sin inventario»: that mark no longer changes how it is sold.
    ids.ref = (await prisma.reference.create({ data: { stockTracked: false, code: codes.ref } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: codes.finish, description: `Negro sin chip ${S}` } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `SCH-N1-${S}`, name: `Nacional sin chip ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente sin chip ${S}`, createdById: U.SALES } })).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({ supplierId: ids.n1, documentNumber: `SCH-${S}`, documentDate: '2026-12-16', lines: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 10, grossAmount: '100000', discountPercent: '0', taxRatePercent: '0' }] })
      .expect(201);
    const confirmed = await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200);
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: confirmed.body.lines[0].id, markupPercent: '30', enabled: true }).expect(201);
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
        () => prisma.customer.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.bundle.deleteMany({ where: { id: { in: bIds } } }),
        () => prisma.stockLot.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.salePrice.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.purchase.deleteMany({ where: { createdById: { in: users } } }),
        () => prisma.supplier.deleteMany({ where: { id: ids.n1 } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: ids.ref } }),
        () => prisma.finish.deleteMany({ where: { OR: [{ id: ids.finish }, { code: `SCF2-${S}` }] } }),
        () => prisma.rack.deleteMany({ where: { id: ids.rack } }),
        () => prisma.aisle.deleteMany({ where: { id: ids.aisle } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: ids.loc } }),
        () => prisma.branch.deleteMany({ where: { id: ids.branch } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  it('loads 30 profiles without chip from Excel as an opened bundle SC-…, once', async () => {
    const file = await excel([[codes.ref, codes.finish, 'Nacional', 30, 3]]);
    const read = await preview(file);
    expect(read.rows).toEqual([expect.objectContaining({ reference: expect.objectContaining({ id: ids.ref }), finish: expect.objectContaining({ id: ids.finish }), origin: 'NATIONAL', quantity: 30, aisleId: ids.aisle, issues: [] })]);
    const key = randomUUID();
    const body = { operationKey: key, inventoryLocationId: ids.loc, nationalSupplierId: ids.n1, rows: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 30, aisleId: ids.aisle }] };
    const saved = (await http().post('/inventory/chipless').set(as('WAREHOUSE')).send(body).expect(201)).body as { count: number; bundles: { id: string; epc: string }[] };
    expect(saved.count).toBe(1);
    s.chipless = saved.bundles[0].id;
    const created = await bundle(s.chipless);
    expect(created).toMatchObject({ chipless: true, quantity: 30, rackId: ids.rack });
    expect(created.epc).toMatch(/^SC-\d{6}$/);
    expect(created.openedAt).not.toBeNull();
    expect(await prisma.inventoryMovement.findMany({ where: { bundleId: s.chipless }, select: { type: true }, orderBy: { occurredAt: 'asc' } })).toEqual(
      expect.arrayContaining([{ type: 'INITIAL_STOCK' }, { type: 'OPENING' }]),
    );
    // The same list again (lost answer): nothing new.
    expect((await http().post('/inventory/chipless').set(as('WAREHOUSE')).send(body).expect(200)).body).toMatchObject({ replayed: true, count: 1 });
    const other = { ...body, rows: [{ ...body.rows[0], quantity: 50 }] };
    expect((await http().post('/inventory/chipless').set(as('WAREHOUSE')).send(other).expect(409)).body.message).toMatch(/no se aplicó/);
    expect(await prisma.bundle.count({ where: { referenceId: ids.ref, chipless: true } })).toBe(1);
    // Reading the file again warns that the warehouse already has it.
    expect((await preview(file)).existing).toEqual({ [`${ids.ref}|${ids.finish}|NATIONAL`]: 30 });
    // National material needs its supplier; SALES cannot load stock.
    await http().post('/inventory/chipless').set(as('WAREHOUSE')).send({ ...body, operationKey: randomUUID(), nationalSupplierId: undefined }).expect(400);
    await http().post('/inventory/chipless').set(as('SALES')).send({ ...body, operationKey: randomUUID() }).expect(403);
  });

  it('a reference marked «sin inventario» is sold with inventory: chip first, then without chip, prepared by quantity', async () => {
    // The purchase price, never a list price.
    const price = await http().get(`/sales/price?referenceId=${ids.ref}&finishId=${ids.finish}&origin=NATIONAL`).set(as('SALES')).expect(200);
    expect(price.body).toMatchObject({ available: true, stockTracked: true, unitPrice: '13000.00' });
    s.chip = ((await register(10).expect(201)).body as { id: string; epc: string }).id;
    // Same rack: one place with both, and how much of it has no chip yet.
    expect(await filtered()).toEqual({ ids: [s.chip, s.chipless].sort(), totals: { profiles: 40, bundles: 1, looseProfiles: 30 }, chipless: [30], places: [[40, 30]] });
    expect(await filtered(true)).toEqual({ ids: [s.chipless], totals: { profiles: 30, bundles: 0, looseProfiles: 30 }, chipless: [30], places: [[30, 30]] });
    expect(await filtered(false)).toEqual({ ids: [s.chip], totals: { profiles: 10, bundles: 1, looseProfiles: 0 }, chipless: [0], places: [[10, 0]] });
    await http().get('/inventory/summary?chipless=quizas').set(as('SALES')).expect(400);
    const chipEpc = (await bundle(s.chip)).epc;
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity: 25, discountPercent: '0', taxRatePercent: '19' }] })
      .expect(201);
    expect(quote.body.lines[0]).toMatchObject({ unitPrice: '13000', listPriceId: null, salePriceId: expect.any(String) });
    const order = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; lines: { id: string; stockTracked: boolean }[] };
    expect(order.lines[0].stockTracked).toBe(true);
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.loc }).expect(200);
    // The 10 with chip first, the 15 missing from the stock without chip.
    expect(await active({ bundleId: s.chip })).toBe(10);
    expect(await active({ bundleId: s.chipless })).toBe(15);

    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 25 }] })
        .expect(201)
    ).body as { id: string };
    let [line] = ((await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as { lines: LooseLine[] }).lines;
    // «Missing» 10: the bundle with chip, still to be read.
    expect(line.loose).toMatchObject({ assigned: 15, toTake: 15, missing: 10 });
    // The guide shows where they are and that they have no chip.
    expect(line.loose.items).toEqual([expect.objectContaining({ chipless: true, toTake: 15, aisle: 3, rack: 1 })]);
    // The chip is read; the rest is taken by quantity.
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: chipEpc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity: 10 });
    [line] = ((await http().post(`/dispatches/${dispatch.id}/loose/prepare`).set(as('WAREHOUSE')).send({ lines: [{ dispatchLineId: line.id, quantity: 15 }] }).expect(200)).body as { lines: LooseLine[] }).lines;
    expect(line.pending).toBe(0);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
    expect((await bundle(s.chip)).quantity).toBe(0);
    expect((await bundle(s.chipless)).quantity).toBe(15);
    expect(await ledgerProblems(prisma, [s.chip, s.chipless])).toEqual([]);
  });

  it('registering a chip «from the stock without chip» moves its profiles; never more than the free ones', async () => {
    const moved = (await register(10, { fromChipless: true }).expect(201)).body as { id: string; epc: string };
    expect((await bundle(moved.id)).quantity).toBe(10);
    expect((await bundle(s.chipless)).quantity).toBe(5);
    const out = await prisma.inventoryMovement.findFirstOrThrow({ where: { bundleId: s.chipless, type: 'ADJUSTMENT_OUT' } });
    expect(out).toMatchObject({ quantity: 10, quantityBefore: 15, quantityAfter: 5, reason: `Pasó al paquete con chip ${moved.epc}` });
    // 20 more than the 5 without chip: nothing is registered.
    const before = await prisma.bundle.count({ where: { referenceId: ids.ref } });
    const refused = await register(20, { fromChipless: true }).expect(409);
    expect(refused.body.message).toMatch(/solo hay 5 libres sin chip/);
    expect(await prisma.bundle.count({ where: { referenceId: ids.ref } })).toBe(before);
    expect((await bundle(s.chipless)).quantity).toBe(5);
    expect(await ledgerProblems(prisma, [s.chipless, moved.id])).toEqual([]);
  });

  const total = async () => (await prisma.bundle.aggregate({ where: { referenceId: ids.ref }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const annul = (bundleIds: string[]) => http().post('/inventory/bundles/annul').set(as('ADMIN')).send({ bundleIds, reason: 'Chip leído por error' });
  const load = async (quantity: number) =>
    (
      await http()
        .post('/inventory/chipless')
        .set(as('WAREHOUSE'))
        .send({ operationKey: randomUUID(), inventoryLocationId: ids.loc, nationalSupplierId: ids.n1, rows: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'NATIONAL', quantity, aisleId: ids.aisle }] })
        .expect(201)
    ).body.bundles[0].id as string;

  it('annulling a chip that came «from the stock without chip» gives its profiles back to where they were', async () => {
    // Free without chip: 5 of the first load and 8 of another one.
    const second = await load(8);
    const before = await total();
    const wrong = (await register(9, { fromChipless: true }).expect(201)).body as { id: string; epc: string };
    expect([(await bundle(s.chipless)).quantity, (await bundle(second)).quantity]).toEqual([0, 4]);
    expect(await total()).toBe(before);

    const done = (await annul([wrong.id]).expect(201)).body;
    expect(done).toMatchObject({ annulled: 1, returnedToChipless: 9 });
    expect([(await bundle(s.chipless)).quantity, (await bundle(second)).quantity]).toEqual([5, 8]);
    expect(await total()).toBe(before);
    expect(await ledgerProblems(prisma, [s.chipless, second])).toEqual([]);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: wrong.id, action: 'BUNDLE_REGISTRATION_ANNULLED' } });
    expect((audit.data as { returnedToChipless: { quantity: number }[] }).returnedToChipless.map((r) => r.quantity).sort((x, y) => x - y)).toEqual([4, 5]);
    // A retry adds nothing; the chip is free and its material can pass again.
    expect((await annul([wrong.id]).expect(201)).body).toMatchObject({ annulled: 0, alreadyAnnulled: 1, returnedToChipless: 0 });
    expect(await total()).toBe(before);
    const again = (await register(9, { fromChipless: true, epc: wrong.epc }).expect(201)).body as { id: string };
    expect(await total()).toBe(before);
    await annul([again.id]).expect(201);
    expect(await total()).toBe(before);
    expect(await ledgerProblems(prisma, [s.chipless, second])).toEqual([]);
  });

  it('several chips of a mass reading, some from the stock without chip, are annulled together (also twice at once)', async () => {
    const before = await total();
    const free = await prisma.bundle.findMany({ where: { referenceId: ids.ref, chipless: true }, orderBy: { id: 'asc' }, select: { id: true, quantity: true } });
    const a = (await register(3, { fromChipless: true }).expect(201)).body as { id: string };
    const b = (await register(4, { fromChipless: true }).expect(201)).body as { id: string };
    const plain = (await register(6).expect(201)).body as { id: string };
    expect(await total()).toBe(before + 6);
    const results = await Promise.all([annul([a.id, b.id, plain.id]), annul([plain.id, b.id, a.id])]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect(results.map((r) => r.body.annulled as number).sort((x, y) => x - y)).toEqual([0, 3]);
    expect(await total()).toBe(before);
    expect(await prisma.bundle.findMany({ where: { referenceId: ids.ref, chipless: true }, orderBy: { id: 'asc' }, select: { id: true, quantity: true } })).toEqual(free);
    expect(await ledgerProblems(prisma, free.map((f) => f.id))).toEqual([]);
  });

  it('refused, changing nothing, when the stock without chip it came from is now in another warehouse', async () => {
    const source = await load(500);
    const chip = (await register(100, { fromChipless: true }).expect(201)).body as { id: string };
    const other = await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `SCH2-${S}`, name: 'Otra bodega' } });
    const before = await total();
    await prisma.bundle.update({ where: { id: source }, data: { inventoryLocationId: other.id, rackId: null } });
    const refused = await annul([chip.id]).expect(409);
    expect(refused.body.message).toMatch(/ya está en otra bodega/);
    expect(await total()).toBe(before);
    expect((await bundle(chip.id)).quantity).toBe(100);
    await prisma.bundle.update({ where: { id: source }, data: { inventoryLocationId: ids.loc, rackId: ids.rack } });
    await prisma.inventoryLocation.delete({ where: { id: other.id } });
    // Back in its place: annulled while others keep passing profiles.
    const racing = await Promise.all([annul([chip.id]), register(50, { fromChipless: true }), register(50, { fromChipless: true })]);
    expect(racing.map((r) => r.status), JSON.stringify(racing.map((r) => r.body.message))).toEqual([201, 201, 201]);
    expect(await total()).toBe(before);
    // A registration keeps the time it was asked, before waiting its turn, so
    // the race is checked by its balances: a single chain up to the quantity.
    const moves = await prisma.inventoryMovement.findMany({ where: { bundleId: source, type: { not: 'OPENING' } }, select: { quantityBefore: true, quantityAfter: true } });
    // The same balance can come up twice, so every way to go on is tried.
    const end = (await bundle(source)).quantity;
    const chains = (balance: number, left: typeof moves): boolean =>
      left.length === 0 ? balance === end : left.some((m, i) => m.quantityBefore === balance && chains(m.quantityAfter, left.filter((_, k) => k !== i)));
    expect(chains(0, moves), `${JSON.stringify(moves)} hasta ${end}`).toBe(true);
  });

  it('a chip of a saved list («bundles/batch») also gives its profiles back', async () => {
    const before = await total();
    const row = { epc: epc(), referenceId: ids.ref, finishId: ids.finish, quantity: 2, inventoryLocationId: ids.loc, rackId: ids.rack, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN', origin: 'NATIONAL', supplierId: ids.n1, fromChipless: true };
    const saved = (await http().post('/inventory/bundles/batch').set(as('WAREHOUSE')).send({ operationKey: randomUUID(), bundles: [row, { ...row, epc: epc(), quantity: 3 }] }).expect(201)).body as { bundles: { id: string }[] };
    expect(await total()).toBe(before);
    // One at a time: each gives back its own profiles.
    for (const { id } of saved.bundles) {
      await annul([id]).expect(201);
      expect(await total()).toBe(before);
    }
  });

  it('stock without chip never holds back a bundle with chip that arrives: what has a chip goes first', async () => {
    const finish = await prisma.finish.create({ data: { code: `SCF2-${S}` } });
    const loaded = await http().post('/inventory/chipless').set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: ids.loc, nationalSupplierId: ids.n1, rows: [{ referenceId: ids.ref, finishId: finish.id, origin: 'NATIONAL', quantity: 3, aisleId: ids.aisle }] })
      .expect(201);
    const without = loaded.body.bundles[0].id as string;
    const customer = await prisma.customer.create({ data: { name: `Sin chip primero ${S}`, createdById: U.SALES } });
    const line = { referenceId: ids.ref, finishId: finish.id, quantity: 3, discountPercent: '0', taxRatePercent: '19', manualUnitPrice: '1000', priceReason: 'Precio de la prueba sin compra' };
    const quote = (await http().post('/quotes').set(as('ADMIN')).send({ customerId: customer.id, paymentMethod: 'CREDIT', lines: [line] }).expect(201)).body as { id: string };
    const order = (await http().post(`/quotes/${quote.id}/convert`).set(as('ADMIN')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; lines: { id: string }[] };
    await http().post(`/sales-orders/${order.id}/confirm`).set(as('ADMIN')).send({ inventoryLocationId: ids.loc }).expect(200);
    const dispatch = (await http().post(`/sales-orders/${order.id}/dispatches`).set(as('ADMIN')).send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(4), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 3 }] }).expect(201)).body as { id: string };
    const chip = (await register(3, { finishId: finish.id }).expect(201)).body as { id: string; epc: string };
    expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: chip.epc }).expect(200)).body).toMatchObject({ result: 'PREPARED', quantity: 3 });
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
    expect([(await bundle(chip.id)).quantity, (await bundle(without)).quantity]).toEqual([0, 3]);
  });
});

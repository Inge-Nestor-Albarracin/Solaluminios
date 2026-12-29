import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Accessories without chip (docs/bitacora.md#accesorios-sin-chip): an Excel with
// REFERENCIA (description), PROVEEDOR, CANTIDAD, COLOR, VALOR BRUTO (cost
// without VAT) and VALOR NETO (public price with VAT) gives each accessory its
// cost and sale price in the chosen colours (the most expensive stays
// enabled), creates unknown suppliers as national and loads the units as stock
// without chip in the accessories warehouse, sold and dispatched by quantity.
// Like accessories-sales.e2e-spec.ts, the records stay in the test database
// (orders, dispatches and audit point to them); all carry the run suffix.
interface PreviewRow {
  rowNumber: number;
  reference: { id: string } | null;
  supplier: { id: string } | null;
  finish: { id: string } | null;
  issues: { field: string; message: string; blocking: boolean; suggestion?: string }[];
}

describe('Accessories without chip (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { acc: '', family: '', hinge: '', pile: '', dupA: '', dupB: '', supplier: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.91.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const newSupplier = `Nuevo Proveedor ${S}`;
  const workbook = async (rows: (string | number | null)[][]) => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Accesorios');
    sheet.addRow(['Referencia', 'Proveedor', 'Cantidad', 'Color', 'Valor bruto', 'Valor neto']);
    for (const row of rows) sheet.addRow(row);
    return Buffer.from(await book.xlsx.writeBuffer());
  };
  const save = (who: string, body: Record<string, unknown>) => http().post('/accessories/chipless').set(as(who)).send(body);
  const enabledPrice = async (referenceId: string, finishId: string) =>
    (await prisma.salePrice.findFirst({ where: { referenceId, finishId, enabled: true } }))?.unitPrice.toString() ?? null;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `CAC${S}`, []);
    for (const [key, role, options] of [
      ['OWNER', 'ADMIN', {}],
      ['ADMIN', 'ADMIN', { costAccess: false }],
      ['ACCESSORIES', 'ACCESSORIES', {}],
      ['SALES', 'SALES', {}],
    ] as const) {
      const user = await createTestUser(app, role, `CAC${S}${key}`, options);
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.acc = (await prisma.inventoryLocation.create({ data: { branchId: fx.ids.branch, code: `CACACC-${S}`, name: `Bodega accesorios ${S}`, type: 'ACCESSORY_WAREHOUSE' } })).id;
    await prisma.user.update({ where: { id: U.ACCESSORIES }, data: { defaultInventoryLocationId: ids.acc } });
    ids.family = (await prisma.productFamily.create({ data: { code: `CACF-${S}`, name: `Accesorios ${S}`, kind: 'ACCESSORY' } })).id;
    const accessory = async (code: string, description: string) => (await prisma.reference.create({ data: { code: `${code}-${S}`, description, familyId: ids.family } })).id;
    ids.hinge = await accessory('CAC-BIS', `BISAGRA ACERO ${S}`);
    ids.pile = await accessory('CAC-FEL', `FELPA 5 POR METROS ${S}`);
    ids.dupA = await accessory('CAC-DA', `TORNILLO ${S}`);
    ids.dupB = await accessory('CAC-DB', `TORNILLO ${S}`);
    ids.supplier = (await prisma.supplier.create({ data: { code: `CAC-${S}`, name: `Herrajes ${S}`, origins: ['NATIONAL'] } })).id;
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  it('only the owner loads it; the preview recognises descriptions, suppliers and colours', async () => {
    const file = await workbook([
      // Written in lower case and with accents: still the catalog description.
      [`Bisagra  acéro ${S}`, `herrajes ${S}`, 10, '', 1000, 2380],
      [`FELPA 5 POR METROS ${S}`, newSupplier, null, `e2e-fina-cac${S}`, 500, '1.190'],
      [`TORNILLO ${S}`, `Herrajes ${S}`, 0, '', 100, 238],
      [`NO EXISTE ${S}`, `Herrajes ${S}`, 0, '', 100, 238],
      // 2.380 with VAT = 2.000 without VAT: not above a cost of 2.000.
      [`BISAGRA ACERO ${S}`, `Herrajes ${S}`, 0, 'Púrpura', 2000, 2380],
    ]);
    await http().post('/accessories/chipless/preview').set(as('SALES')).attach('file', file, 'accesorios.xlsx').expect(403);
    await http().post('/accessories/chipless/preview').set(as('ADMIN')).attach('file', file, 'accesorios.xlsx').expect(403);
    const preview = (await http().post('/accessories/chipless/preview').set(as('OWNER')).attach('file', file, 'accesorios.xlsx').expect(200)).body as {
      rows: PreviewRow[];
      notices: string[];
      warehouses: { id: string }[];
    };
    const [hinge, pile, dup, unknown, cheap] = preview.rows;
    expect(hinge).toMatchObject({ reference: { id: ids.hinge }, supplier: { id: ids.supplier }, finish: null, issues: [] });
    expect(pile).toMatchObject({ reference: { id: ids.pile }, supplier: null, finish: { id: fx.ids.finishA } });
    expect(pile.issues.filter((i) => i.blocking)).toEqual([]);
    expect(dup.reference).toBeNull();
    expect(dup.issues[0].message).toMatch(/^Hay 2 accesorios con «TORNILLO/);
    expect(unknown.issues[0]).toMatchObject({ field: 'reference', blocking: true });
    expect(cheap.issues.map((i) => i.field).sort()).toEqual(['finish', 'price']);
    expect(preview.notices).toContain(`Se crearán como proveedores nacionales: ${newSupplier}.`);
    expect(preview.warehouses.map((w) => w.id)).toContain(ids.acc);
  });

  it('saving creates the supplier, the purchases, the prices for every chosen colour and the stock without chip', async () => {
    const operationKey = randomUUID();
    const body = {
      operationKey,
      inventoryLocationId: ids.acc,
      defaultFinishId: fx.ids.finishA,
      finishIds: [fx.ids.finishA, fx.ids.finishB],
      rows: [
        { referenceId: ids.hinge, supplierId: ids.supplier, quantity: 10, cost: '1000', publicPrice: '2380' },
        { referenceId: ids.pile, supplierName: newSupplier, quantity: 0, cost: '500', publicPrice: '1190' },
      ],
    };
    // Price not above the cost, units without a warehouse: nothing is saved.
    expect((await save('OWNER', { ...body, rows: [{ ...body.rows[0], publicPrice: '1190' }] }).expect(400)).body.message).toMatch(/no supera el costo/);
    // A cost far too low for its price, or 0, is refused with a message (it was a 500).
    expect((await save('OWNER', { ...body, rows: [{ ...body.rows[0], cost: '5', publicPrice: '20000' }] }).expect(400)).body.message).toMatch(/es muy bajo para el precio \(20000\).*Revisa el valor bruto/);
    expect((await save('OWNER', { ...body, rows: [{ ...body.rows[0], cost: '0' }] }).expect(400)).body.message).toMatch(/debe ser mayor que 0/);
    expect((await save('OWNER', { ...body, inventoryLocationId: undefined }).expect(400)).body.message).toMatch(/Elige la bodega de accesorios/);
    await save('ADMIN', body).expect(403);

    const saved = (await save('OWNER', body).expect(201)).body;
    expect(saved).toMatchObject({ replayed: false, accessories: 2, bundles: 1, units: 10, prices: { enabled: 4, kept: 0 }, suppliersCreated: [newSupplier] });
    expect(saved.purchases).toHaveLength(2);
    // The same list again: what was saved, nothing twice.
    expect((await save('OWNER', body).expect(200)).body).toMatchObject({ replayed: true, units: 10 });
    expect((await save('OWNER', { ...body, rows: body.rows.slice(1) }).expect(409)).body.message).toMatch(/no se aplicó/);
    expect(await prisma.supplier.count({ where: { name: newSupplier } })).toBe(1);

    // 2.380 with VAT = 2.000 per unit, in both colours.
    expect(await enabledPrice(ids.hinge, fx.ids.finishA)).toBe('2000');
    expect(await enabledPrice(ids.hinge, fx.ids.finishB)).toBe('2000');
    expect(await enabledPrice(ids.pile, fx.ids.finishB)).toBe('1000');
    const created = await prisma.supplier.findFirstOrThrow({ where: { name: newSupplier } });
    expect(created.origins).toEqual(['NATIONAL']);
    const bundle = await prisma.bundle.findFirstOrThrow({ where: { referenceId: ids.hinge }, include: { lot: { include: { purchaseLine: true } } } });
    expect(bundle).toMatchObject({ chipless: true, basket: false, quantity: 10, inventoryLocationId: ids.acc, finishId: fx.ids.finishA, rackId: null });
    expect(bundle.epc).toMatch(/^SC-/);
    expect(bundle.lot).toMatchObject({ origin: 'NATIONAL', supplierId: ids.supplier });
    expect(bundle.lot!.unitCost!.toString()).toBe('1000');
    expect(bundle.lot!.purchaseLine).toMatchObject({ referenceId: ids.hinge, finishId: fx.ids.finishA });
    expect(await ledgerProblems(prisma, [bundle.id])).toEqual([]);

    // A cheaper price later is kept disabled: the most expensive one stays.
    const cheaper = await save('OWNER', { ...body, operationKey: randomUUID(), inventoryLocationId: undefined, rows: [{ ...body.rows[0], quantity: 0, publicPrice: '1785' }] }).expect(201);
    expect(cheaper.body.prices).toEqual({ enabled: 0, kept: 2 });
    expect(await enabledPrice(ids.hinge, fx.ids.finishA)).toBe('2000');
  });

  it('right and left handles that are not in the catalog are created from the Excel, each with its own units', async () => {
    const base = `MANIJA PRUEBA ${S}`;
    await prisma.reference.create({ data: { code: `CAC-MAN-${S}`, description: `${base} GR`, familyId: ids.family } });
    const file = await workbook([
      [`Manija prueba ${S} der`, `Herrajes ${S}`, 7, '', 1000, 2380],
      [`${base} IZQ.`, `Herrajes ${S}`, 5, '', 1000, 2975],
      [`${base} DERECHA`, `Herrajes ${S}`, 2, `e2e-finb-cac${S}`, 1000, 2380],
    ]);
    const preview = async () => ((await http().post('/accessories/chipless/preview').set(as('OWNER')).attach('file', file, 'a.xlsx').expect(200)).body as { rows: (PreviewRow & { issues: { create?: string }[] })[] }).rows;
    // The one without side is never proposed for them: the units would mix.
    const before = await preview();
    expect(before.map((r) => [r.reference, r.issues[0].suggestion, r.issues[0].create])).toEqual([
      [null, undefined, `${base} DER`],
      [null, undefined, `${base} IZQ.`],
      [null, undefined, `${base} DERECHA`],
    ]);
    const row = { supplierId: ids.supplier, cost: '1000', publicPrice: '2380' };
    const body = {
      operationKey: randomUUID(), inventoryLocationId: ids.acc, defaultFinishId: fx.ids.finishA, finishIds: [fx.ids.finishA, fx.ids.finishB],
      rows: [
        { ...row, newReference: `${base} DER`, quantity: 7 },
        { ...row, newReference: `${base} IZQ.`, quantity: 5, publicPrice: '2975' },
        { ...row, newReference: `${base} DERECHA`, quantity: 2, finishId: fx.ids.finishB },
      ],
    };
    expect((await save('OWNER', { ...body, rows: [{ ...row, quantity: 0 }] }).expect(400)).body.message).toMatch(/elige el accesorio/);
    const saved = (await save('OWNER', body).expect(201)).body as { accessories: number; units: number; bundles: number; accessoriesCreated: { code: string; description: string }[] };
    expect(saved).toMatchObject({ accessories: 2, units: 14, bundles: 3 });
    expect(saved.accessoriesCreated.map((a) => a.description)).toEqual([`${base} DER`, `${base} IZQ.`]);
    expect(saved.accessoriesCreated.every((a) => /^ACC-\d{3,}$/.test(a.code))).toBe(true);
    expect((await save('OWNER', body).expect(200)).body).toMatchObject({ replayed: true, accessoriesCreated: saved.accessoriesCreated });
    const units = await prisma.bundle.groupBy({ by: ['referenceId', 'finishId'], where: { reference: { code: { in: saved.accessoriesCreated.map((a) => a.code) } } }, _sum: { quantity: true } });
    expect(units.map((u) => u._sum.quantity).sort()).toEqual([2, 5, 7]);
    // Uploaded again they are recognised, and saving creates none.
    const after = await preview();
    expect(after.every((r) => r.reference !== null && r.issues.length === 0)).toBe(true);
    expect(after[0].reference!.id).toBe(after[2].reference!.id);
    const again = await save('OWNER', { ...body, operationKey: randomUUID(), rows: [{ ...body.rows[0], quantity: 0 }] }).expect(201);
    expect(again.body.accessoriesCreated).toEqual([]);
  });

  it('another measure is never suggested, a name of two suppliers is told apart, and the code is not part of the supplier', async () => {
    const make = (code: string, description: string, brand: string) => prisma.reference.create({ data: { code: `${code}-${S}`, description, brand, familyId: ids.family } });
    await make('CAC-U4', `EMPAQUE DE U 4MM ${S} ROLLO 100 METROS`, 'JIMMY');
    const jimmy = await make('CAC-CJ', `CUÑA GRUESA ${S}`, `JIMMY ${S}`);
    const packline = await make('CAC-CP', `CUÑA GRUESA ${S}`, `PACKLINE ${S}`);
    const file = await workbook([
      [`EMPAQUE DE U 6MM ${S} ROLLO 100 METROS`, `JIMMY ${S}`, 7, '', 990, 1500],
      [`CUÑA GRUESA ${S}`, `JIMMY ${S}`, 0, '', 1000, 2380],
      [`CUÑA GRUESA ${S}`, `PACKLINE ${S} - C-86`, 0, '', 1000, 2380],
    ]);
    const body = (await http().post('/accessories/chipless/preview').set(as('OWNER')).attach('file', file, 'a.xlsx').expect(200)).body as { rows: (PreviewRow & { supplierText: string })[]; notices: string[] };
    expect(body.rows[0].issues).toEqual([expect.not.objectContaining({ suggestion: expect.anything() })]);
    expect(body.rows.slice(1).map((r) => [r.reference?.id, r.issues.length])).toEqual([[jimmy.id, 0], [packline.id, 0]]);
    expect(body.rows[2].supplierText).toBe(`PACKLINE ${S}`);
    expect(body.notices).toContain(`Se crearán como proveedores nacionales: JIMMY ${S}, PACKLINE ${S}.`);
  });

  it('a price with cents (7.229,5, a formula of the Excel) is saved in whole pesos, not refused', async () => {
    const arm = (await prisma.reference.create({ data: { code: `CAC-BRZ-${S}`, description: `BRAZO ${S}`, familyId: ids.family } })).id;
    const file = await workbook([[`BRAZO ${S}`, `Herrajes ${S}`, 3, '', 3805, 7229.5], [`BRAZO ${S}`, `Herrajes ${S}`, 3, '', 187.2, 299.52]]);
    const preview = (await http().post('/accessories/chipless/preview').set(as('OWNER')).attach('file', file, 'a.xlsx').expect(200)).body as { rows: { cost: string; publicPrice: string }[] };
    expect(preview.rows.map((r) => [r.cost, r.publicPrice])).toEqual([['3805', '7230'], ['187.2', '300']]);
    // Also when typed with cents in the review.
    await save('OWNER', { operationKey: randomUUID(), inventoryLocationId: ids.acc, defaultFinishId: fx.ids.finishA, finishIds: [fx.ids.finishA], rows: [{ referenceId: arm, supplierId: ids.supplier, quantity: 3, cost: '3805', publicPrice: '7229.5' }] }).expect(201);
    expect(await enabledPrice(arm, fx.ids.finishA)).toBe('6075.63');
  });

  it('is sold like any accessory: reserved in the accessories warehouse and prepared by quantity', async () => {
    const customer = (await prisma.customer.create({ data: { name: `Cliente CAC ${S}`, createdById: U.SALES } })).id;
    const quote = await http()
      .post('/quotes')
      .set(as('SALES'))
      .send({ customerId: customer, paymentMethod: 'CASH', lines: [{ referenceId: ids.hinge, finishId: fx.ids.finishA, quantity: 4, discountPercent: '0' }] })
      .expect(201);
    expect(quote.body.lines[0]).toMatchObject({ unitPrice: '2000' });
    const order = (await http().post(`/quotes/${quote.body.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as { id: string; lines: { id: string }[] };
    const confirmed = (await http().post(`/sales-orders/${order.id}/confirm`).set(as('SALES')).send({ accessoryLocationId: ids.acc }).expect(200)).body as { confirmed: boolean; order: { accessoryLocationId: string } };
    expect(confirmed).toMatchObject({ confirmed: true, order: { accessoryLocationId: ids.acc } });

    const dispatch = (
      await http()
        .post(`/sales-orders/${order.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.ACCESSORIES, dueAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(), lines: [{ salesOrderLineId: order.lines[0].id, quantity: 4 }] })
        .expect(201)
    ).body as { id: string };
    const detail = (await http().get(`/dispatches/${dispatch.id}`).set(as('ACCESSORIES')).expect(200)).body as { lines: { id: string; loose: { items: { chipless: boolean; toTake: number }[] } }[] };
    expect(detail.lines[0].loose.items).toEqual([expect.objectContaining({ chipless: true, toTake: 4 })]);
    await http().post(`/dispatches/${dispatch.id}/loose/prepare`).set(as('ACCESSORIES')).send({ lines: [{ dispatchLineId: detail.lines[0].id, quantity: 4 }] }).expect(200);
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('ACCESSORIES')).send({ operationKey: randomUUID() }).expect(200);
    const bundle = await prisma.bundle.findFirstOrThrow({ where: { referenceId: ids.hinge } });
    expect(bundle.quantity).toBe(6);
    expect(await ledgerProblems(prisma, [bundle.id])).toEqual([]);
    expect((await http().get(`/sales-orders/${order.id}`).set(as('SALES')).expect(200)).body.status).toBe('COMPLETED');
  });
});

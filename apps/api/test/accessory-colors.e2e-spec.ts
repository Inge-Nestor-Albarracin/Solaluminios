import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Anolok and N/A are colours of accessories only: the Excel of accessories,
// the baskets and the sales take them; no flow of profiles does.
// The accessory, its supplier and its stock stay in the test database (the
// audit points to them); all carry the run suffix.
describe('Colours of accessories only (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const ids = { anolok: '', na: '', accessory: '', store: '', supplier: '', customer: '' };
  const send = (path: string, body: object) => request(app.getHttpServer()).post(path).set(fx.headers.ADMIN).send(body);

  beforeAll(async () => {
    app = await createE2eApp();
    fx = await createInventoryFixtures(app, `ACO${S}`, ['ADMIN']);
    const { prisma } = fx;
    ids.anolok = (await prisma.finish.findUniqueOrThrow({ where: { code: 'ANOLOK' } })).id;
    ids.na = (await prisma.finish.findUniqueOrThrow({ where: { code: 'N/A' } })).id;
    const family = await prisma.productFamily.create({ data: { code: `ACOF-${S}`, name: `Accesorios ${S}`, kind: 'ACCESSORY' } });
    ids.accessory = (await prisma.reference.create({ data: { code: `ACO-${S}`, description: `PESTILLO ${S}`, familyId: family.id } })).id;
    ids.store = (await prisma.inventoryLocation.create({ data: { branchId: (await prisma.branch.create({ data: { code: `ACOB-${S}`, name: `Sucursal ${S}` } })).id, code: `ACOL-${S}`, name: `Accesorios ${S}`, type: 'ACCESSORY_WAREHOUSE' } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `ACOS-${S}`, name: `Herrajes ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente ${S}`, createdById: fx.userIds.ADMIN } })).id;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('the Excel of accessories reads them, also written «Analok» and «NA»', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Accesorios');
    sheet.addRow(['Referencia', 'Proveedor', 'Cantidad', 'Color', 'Valor bruto', 'Valor neto']);
    for (const color of ['Anolok', 'ANALOK', 'N/A', 'na', 'No aplica']) sheet.addRow([`PESTILLO ${S}`, `Herrajes ${S}`, 1, color, 1000, 2380]);
    const preview = await request(app.getHttpServer())
      .post('/accessories/chipless/preview')
      .set(fx.headers.ADMIN)
      .attach('file', Buffer.from(await book.xlsx.writeBuffer()), 'accesorios.xlsx')
      .expect(200);
    expect(preview.body.rows.map((row: { finish: { id: string } | null }) => row.finish?.id)).toEqual([ids.anolok, ids.anolok, ids.na, ids.na, ids.na]);
  });

  it('an accessory is loaded and quoted in Anolok; a profile is not', async () => {
    await send('/accessories/chipless', {
      operationKey: randomUUID(), inventoryLocationId: ids.store, finishIds: [ids.anolok, ids.na],
      rows: [{ referenceId: ids.accessory, supplierId: ids.supplier, finishId: ids.anolok, quantity: 4, cost: '1000', publicPrice: '2380' }],
    }).expect(201);
    const quote = (referenceId: string) =>
      send('/quotes', { customerId: ids.customer, saleType: 'RETAIL', lines: [{ referenceId, finishId: ids.anolok, quantity: 1, discountPercent: '0' }] });
    const sold = await quote(ids.accessory);
    expect(sold.body.message ?? 'ok').toBe('ok');
    expect(sold.status).toBe(201);
    expect((await quote(fx.ids.referenceA).expect(400)).body.message).toBe('Renglón 1: el color ANOLOK es solo para accesorios');
  });

  it('no flow of profiles accepts them', async () => {
    const material = { referenceId: fx.ids.referenceA, finishId: ids.na, origin: 'NATIONAL' };
    const refused = [
      await send('/inventory/bundles', { ...material, supplierId: ids.supplier, epc: `ACO${S}0001`, quantity: 6, inventoryLocationId: fx.ids.location1, rackId: fx.ids.rack1, registrationType: 'ENTRY', arrivalDatePrecision: 'UNKNOWN' }),
      await send('/lots/opening', { ...material, supplierId: ids.supplier, notes: 'Prueba' }),
      await send('/purchases', { supplierId: ids.supplier, documentNumber: `ACO-${S}`, documentDate: '2026-12-22', lines: [{ ...material, quantity: 6, grossAmount: '1000', discountPercent: '0', taxRatePercent: '19' }] }),
      await send('/inventory/chipless', { operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, nationalSupplierId: ids.supplier, rows: [{ ...material, quantity: 6, aisleId: fx.ids.aisle1, rackNumber: 1 }] }),
    ];
    expect(refused.map((r) => [r.status, String(r.body.message)])).toEqual(refused.map(() => [400, expect.stringMatching(/color N\/A es solo para accesorios/)]));
    const chip = await request(app.getHttpServer()).patch(`/catalog/finishes/${ids.na}`).set(fx.headers.ADMIN).send({ epcCode: 'F9' }).expect(400);
    expect(chip.body.message).toMatch(/solo para accesorios/);
  });
});

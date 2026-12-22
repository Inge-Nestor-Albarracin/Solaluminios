import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { useChinaSupplierSetting } from './support/china-supplier.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// The operative inventory workbook of Solaluminios (docs/bitacora.md#inventario-sin-chip,
// «Excel operativo»): a warehouse reads only BODEGA PRINCIPAL, a store reads
// ALMACEN IMPORTADO and ALMACEN VITRAL; only REFERENCIA (B) and the cached
// STOCK (G) of the inventory table count, never the movement table on the
// right. P3B2-173BM = aisle 3, rack 2, reference 173, colour BM; TECHO is
// rack 10, only in aisles 9 to 12. Zeros, negatives, special lengths (4,80, CURVO…) and references
// or colours not in the catalog (or inactive) are skipped (user, 17/12/2026); everything
// is China; saving adds stock without chip.
describe('Stock without chip from the operative workbook (e2e)', () => {
  useChinaSupplierSetting();
  const S = uniqueSuffix();
  const REF = `WB${S}`;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { branch: '', bodega: '', almacen: '', aisle: '', rack1: '', rack2: '', rack10: '', aisle11: '', rack11x10: '', inactive: '', ref: '', finish: '', cn: '' };
  let createdFinish = false;
  let previousChina: string | null = null;
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.39.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  type Row = [string, number | null, { stock: number } | null];
  // Rows from row 4 on: code in B, STOCK in G as a formula with its cached
  // result (as Excel saves it); a movement table on the right repeats
  // REFERENCIA and must be ignored.
  const sheet = (workbook: ExcelJS.Workbook, name: string, rows: Row[]) => {
    const ws = workbook.addWorksheet(name);
    ws.getRow(3).values = [null, 'REFERENCIA', 'DESCRIPCION', 'EXISTENCIA INICIAL', 'ENTRADAS', 'SALIDAS', 'STOCK', null, 'FECHA DE ENTREGA', 'REFERENCIA', 'DESCRIPCION', 'PROVEEDOR', 'CANTIDAD'];
    rows.forEach(([code, initial, stock], index) => {
      const r = 4 + index;
      ws.getCell(`B${r}`).value = code;
      ws.getCell(`C${r}`).value = 'PERFIL DE PRUEBA';
      ws.getCell(`D${r}`).value = initial;
      ws.getCell(`G${r}`).value = stock ? { formula: `D${r}+E${r}-F${r}`, result: stock.stock } : null;
      // Movement table: never read.
      ws.getCell(`J${r}`).value = `${REF}BM`;
      ws.getCell(`M${r}`).value = 500;
    });
    ws.getCell(`B${4 + rows.length}`).value = 'TOTAL';
    return ws;
  };
  const workbook = async (sheets: Record<string, Row[]>) => {
    const book = new ExcelJS.Workbook();
    for (const [name, rows] of Object.entries(sheets)) sheet(book, name, rows);
    return Buffer.from(await book.xlsx.writeBuffer());
  };
  type PreviewRow = {
    sheetName?: string;
    rowNumber: number;
    originalCode?: string;
    reference: { id: string } | null;
    finish: { id: string } | null;
    origin: string;
    quantity: number | null;
    aisleId: string | null;
    rackNumber?: number | null;
    issues: { field: string; blocking: boolean; message: string }[];
  };
  const preview = (locationId: string, file: Buffer) =>
    http()
      .post('/inventory/chipless/preview')
      .set(as('WAREHOUSE'))
      .field('inventoryLocationId', locationId)
      .attach('file', file, { filename: 'Inventario.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'WAREHOUSE'] as const) {
      const user = await createTestUser(app, role, `WB${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    ids.branch = (await prisma.branch.create({ data: { code: `WB-${S}`, name: `Excel operativo ${S}` } })).id;
    ids.bodega = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `WBB-${S}`, name: 'Bodega principal', type: 'WAREHOUSE' } })).id;
    ids.almacen = (await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `WBA-${S}`, name: 'Almacén', type: 'RETAIL_STORE' } })).id;
    ids.aisle = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 3 } })).id;
    ids.rack1 = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 1 } })).id;
    ids.rack2 = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 2 } })).id;
    ids.rack10 = (await prisma.rack.create({ data: { aisleId: ids.aisle, number: 10 } })).id;
    ids.aisle11 = (await prisma.aisle.create({ data: { inventoryLocationId: ids.bodega, number: 11 } })).id;
    ids.rack11x10 = (await prisma.rack.create({ data: { aisleId: ids.aisle11, number: 10 } })).id;
    ids.inactive = (await prisma.reference.create({ data: { code: `WI${S}`, description: 'Referencia inactiva', active: false } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.bodega } });
    ids.ref = (await prisma.reference.create({ data: { code: REF, description: 'Sillar de prueba' } })).id;
    const existing = await prisma.finish.findUnique({ where: { code: 'BM' } });
    if (existing) ids.finish = existing.id;
    else {
      ids.finish = (await prisma.finish.create({ data: { code: 'BM', description: 'Blanco mate' } })).id;
      createdFinish = true;
    }
    // Everything in this workbook is China: the configured China supplier
    // receives the lot (restored afterwards).
    ids.cn = (await prisma.supplier.create({ data: { code: `WB-CN-${S}`, name: `China Excel ${S}`, origins: ['CHINA'] } })).id;
    previousChina = (await prisma.setting.findUnique({ where: { key: 'china.supplierId' } }))?.value ?? null;
    await prisma.setting.upsert({ where: { key: 'china.supplierId' }, update: { value: ids.cn }, create: { key: 'china.supplierId', value: ids.cn } });
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const bIds = (await prisma.bundle.findMany({ where: { referenceId: ids.ref }, select: { id: true } })).map((b) => b.id);
      if (previousChina === null) await prisma.setting.deleteMany({ where: { key: 'china.supplierId', value: ids.cn } });
      else await prisma.setting.updateMany({ where: { key: 'china.supplierId', value: ids.cn }, data: { value: previousChina } });
      const steps: (() => Promise<unknown>)[] = [
        () => prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.bundle.deleteMany({ where: { id: { in: bIds } } }),
        () => prisma.stockLot.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.supplier.deleteMany({ where: { id: ids.cn } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: { in: [ids.ref, ids.inactive] } } }),
        () => (createdFinish ? prisma.finish.deleteMany({ where: { id: ids.finish } }) : Promise.resolve()),
        () => prisma.rack.deleteMany({ where: { id: { in: [ids.rack1, ids.rack2, ids.rack10, ids.rack11x10] } } }),
        () => prisma.aisle.deleteMany({ where: { id: { in: [ids.aisle, ids.aisle11] } } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: { in: [ids.bodega, ids.almacen] } } }),
        () => prisma.branch.deleteMany({ where: { id: ids.branch } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  const file = () =>
    workbook({
      'BODEGA PRINCIPAL': [
        [`P3B2-${REF}BM`, 10, { stock: 12 }],
        [`P3B1-${REF}BM`, 5, { stock: 0 }],
        [`P11TECHO-${REF}BM`, 4, { stock: 4 }],
        [`P3B1-${REF}BM`, 1, { stock: -2 }],
        [`P3B1-${REF}BM4,80`, 6, { stock: 6 }],
        [`P3B9-${REF}BM`, 5, { stock: 5 }],
        [`P3B1-ZZ${S}BM`, 8, { stock: 8 }],
        [`P3TECHO-${REF}BM`, 2, { stock: 2 }],
        [`P3B1-${REF}CURVOBM`, 6, { stock: 6 }],
        [`P3B1-WI${S}BM`, 3, { stock: 3 }],
      ],
      'ALMACEN IMPORTADO': [[`${REF}BM`, 7, { stock: 7 }]],
      'ALMACEN VITRAL': [
        [`${REF}BM`, 3, { stock: 3 }],
        [`${REF}BM`, 0, { stock: 0 }],
      ],
    });

  it('a warehouse reads only BODEGA PRINCIPAL: location from the code, TECHO = rack 10 in aisles 9-12, the rest skipped', async () => {
    const body = (await preview(ids.bodega, await file()).expect(200)).body as { rows: PreviewRow[]; notices: string[] };
    expect(body.notices).toEqual([
      expect.stringMatching(/BODEGA PRINCIPAL: 6 filas para revisar\. Se omitieron 1 en cero, 1 con saldo negativo \(se toman como cero\) y 2 de medidas especiales o curvas/),
      `Se omitieron 2 filas de referencias o colores que no están en el catálogo o están inactivos: P3B1-ZZ${S}BM, P3B1-WI${S}BM.`,
    ]);
    const byRow = new Map(body.rows.map((row) => [row.rowNumber, row]));
    expect([...byRow.keys()]).toEqual([4, 6, 9, 11]);
    expect(byRow.get(4)).toMatchObject({
      sheetName: 'BODEGA PRINCIPAL',
      originalCode: `P3B2-${REF}BM`,
      reference: expect.objectContaining({ id: ids.ref }),
      finish: expect.objectContaining({ id: ids.finish }),
      origin: 'CHINA',
      quantity: 12,
      aisleId: ids.aisle,
      rackNumber: 2,
      issues: [],
    });
    // TECHO: rack 10 of aisle 11; aisle 3 has no TECHO.
    expect(byRow.get(6)).toMatchObject({ aisleId: ids.aisle11, rackNumber: 10, quantity: 4, issues: [] });
    expect(byRow.get(11)!.issues).toEqual([expect.objectContaining({ field: 'rack', blocking: true, message: 'TECHO solo existe en los pasillos 9 a 12: elige la ubicación real.' })]);
    expect(byRow.get(9)!.issues).toEqual([expect.objectContaining({ field: 'rack', blocking: true, message: 'El burro 9 no está activo en el pasillo 3' })]);
  });

  it('saving the ready row creates China stock without chip in its aisle and rack', async () => {
    const saved = await http()
      .post('/inventory/chipless')
      .set(as('WAREHOUSE'))
      .send({
        operationKey: randomUUID(),
        inventoryLocationId: ids.bodega,
        rows: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'CHINA', quantity: 12, aisleId: ids.aisle, rackNumber: 2 }],
      })
      .expect(201);
    const [created] = (saved.body as { bundles: { id: string }[] }).bundles;
    const bundle = await prisma.bundle.findUniqueOrThrow({ where: { id: created.id }, include: { lot: true } });
    expect(bundle).toMatchObject({ chipless: true, quantity: 12, inventoryLocationId: ids.bodega, rackId: ids.rack2 });
    expect(bundle.lot).toMatchObject({ origin: 'CHINA', supplierId: ids.cn });
    // A rack that does not exist is refused when saving too.
    await http()
      .post('/inventory/chipless')
      .set(as('WAREHOUSE'))
      .send({
        operationKey: randomUUID(),
        inventoryLocationId: ids.bodega,
        rows: [{ referenceId: ids.ref, finishId: ids.finish, origin: 'CHINA', quantity: 5, aisleId: ids.aisle, rackNumber: 9 }],
      })
      .expect(400);
    // An inactive reference is refused when saving.
    const inactive = await http()
      .post('/inventory/chipless')
      .set(as('WAREHOUSE'))
      .send({
        operationKey: randomUUID(),
        inventoryLocationId: ids.bodega,
        rows: [{ referenceId: ids.inactive, finishId: ids.finish, origin: 'CHINA', quantity: 3, aisleId: ids.aisle, rackNumber: 1 }],
      })
      .expect(400);
    expect(inactive.body.message).toBe('Renglón 1: la referencia está inactiva');
    expect(await ledgerProblems(prisma, [created.id])).toEqual([]);
    // Previewing again warns that saving would add the stock again.
    const again = (await preview(ids.bodega, await file()).expect(200)).body as { notices: string[] };
    expect(again.notices).toContain('Bodega principal ya tiene 12 perfiles sin chip cargados. Si este archivo ya se subió, guardarlo otra vez los suma de nuevo.');
  });

  it('a store reads ALMACEN IMPORTADO and ALMACEN VITRAL together, without aisles; saved loose', async () => {
    const body = (await preview(ids.almacen, await file()).expect(200)).body as { rows: PreviewRow[]; notices: string[] };
    expect(body.rows.map((row) => [row.sheetName, row.rowNumber, row.quantity, row.aisleId, row.issues.length])).toEqual([
      ['ALMACEN IMPORTADO', 4, 7, null, 0],
      ['ALMACEN VITRAL', 4, 3, null, 0],
    ]);
    const saved = await http()
      .post('/inventory/chipless')
      .set(as('WAREHOUSE'))
      .send({
        operationKey: randomUUID(),
        inventoryLocationId: ids.almacen,
        rows: body.rows.map((row) => ({ referenceId: row.reference!.id, finishId: row.finish!.id, origin: 'CHINA', quantity: row.quantity })),
      })
      .expect(201);
    const bundles = await prisma.bundle.findMany({ where: { id: { in: (saved.body as { bundles: { id: string }[] }).bundles.map((b) => b.id) } } });
    expect(bundles.map((b) => [b.quantity, b.inventoryLocationId, b.rackId, b.chipless, b.openedAt !== null]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [3, ids.almacen, null, true, true],
      [7, ids.almacen, null, true, true],
    ]);
  });

  it('a workbook without the sheets of the chosen destination is refused', async () => {
    const onlyStore = await workbook({ 'ALMACEN VITRAL': [[`${REF}BM`, 3, { stock: 3 }]] });
    expect((await preview(ids.bodega, onlyStore).expect(400)).body.message).toMatch(/No hay hojas de inventario para la ubicación elegida/);
  });
});

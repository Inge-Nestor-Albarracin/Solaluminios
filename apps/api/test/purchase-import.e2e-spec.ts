import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Purchase from Excel (docs/bitacora.md#compras-y-precios-de-venta): the template, the reading of a
// filled file with suggested fixes (it saves nothing) and a draft of many
// lines saved through the usual endpoint. Owner only (ADMIN with costAccess).
interface Issue {
  field: string;
  message: string;
  blocking: boolean;
  suggestion?: string;
}
interface Row {
  rowNumber: number;
  reference: { id: string } | null;
  finish: { id: string } | null;
  origin: string | null;
  quantity: number | null;
  grossAmount: string | null;
  issues: Issue[];
}
interface Preview {
  rows: Row[];
  unknownReferences: { text: string; rows: number[]; reason: string; suggested: string | null }[];
  unknownColors: { text: string; rows: number[]; suggested: string | null }[];
  catalog: { references: { id: string }[]; finishes: { id: string }[] };
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Purchase from Excel (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { ref: '', accessoryRef: '', family: '', finish: '', supplier: '', chinaSupplier: '' };
  const codes = { ref: `PIMP-REF-${S}`, accessory: `PIMP-ACC-${S}`, finish: `PIMP-C-${S}` };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.61.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const excel = async (rows: (string | number | null)[][]) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Compra');
    sheet.addRow(['REF', 'COLOR', 'ORIGEN', 'PERFILES', 'VALOR BRUTO SIN IVA', 'PRECIO UNITARIO SIN IVA', 'DESCUENTO %', 'IVA %']);
    for (const row of rows) sheet.addRow(row);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  };
  const upload = (who: string, file: Buffer) => http().post('/purchases/import').set(as(who)).attach('file', file, { filename: 'compra.xlsx', contentType: XLSX });
  const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role, costAccess] of [
      ['OWNER', 'ADMIN', true],
      ['LIMITED', 'ADMIN', false],
      ['WAREHOUSE', 'WAREHOUSE', false],
    ] as const) {
      const user = await createTestUser(app, role, `PIMP${S}${key}`, { costAccess });
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.ref = (await prisma.reference.create({ data: { code: codes.ref, description: 'Perfil de prueba importación' } })).id;
    ids.family = (await prisma.productFamily.create({ data: { code: `PIMP-FAM-${S}`, name: 'Accesorios prueba importación', kind: 'ACCESSORY' } })).id;
    ids.accessoryRef = (await prisma.reference.create({ data: { code: codes.accessory, familyId: ids.family } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: codes.finish, description: `Tono importación ${S}` } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `PIMP-${S}`, name: 'Proveedor importación', origins: ['NATIONAL', 'CHINA'] } })).id;
    ids.chinaSupplier = (await prisma.supplier.create({ data: { code: `PIMP-CN-${S}`, name: 'Proveedor solo China', origins: ['CHINA'] } })).id;
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      await prisma.purchase.deleteMany({ where: { createdById: { in: users } } });
      await prisma.supplier.deleteMany({ where: { id: { in: [ids.supplier, ids.chinaSupplier] } } });
      await prisma.reference.deleteMany({ where: { id: { in: [ids.ref, ids.accessoryRef] } } });
      await prisma.productFamily.deleteMany({ where: { id: ids.family } });
      await prisma.finish.deleteMany({ where: { id: ids.finish } });
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.loginEvent.deleteMany({ where: { OR: [{ userId: { in: users } }, { actorId: { in: users } }] } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await app?.close();
  });

  it('gives the template to the owner only', async () => {
    const res = await http().get('/purchases/import/template').set(as('OWNER')).buffer(true).parse(binary).expect(200);
    expect(res.headers['content-type']).toContain(XLSX);
    expect(res.headers['content-disposition']).toContain('plantilla-compra.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(['Compra', 'Instrucciones', 'Referencias', 'Colores']);
    const listed = (name: string) => {
      const values: unknown[] = [];
      workbook.getWorksheet(name)!.getColumn(1).eachCell((cell) => values.push(cell.value));
      return values;
    };
    // Profiles only: the accessory is not offered.
    expect(listed('Referencias')).toContain(codes.ref);
    expect(listed('Referencias')).not.toContain(codes.accessory);
    expect(listed('Colores')).toContain(codes.finish);

    await http().get('/purchases/import/template').set(as('LIMITED')).expect(403);
    await http().get('/purchases/import/template').set(as('WAREHOUSE')).expect(403);
    await http().get('/purchases/import/template').expect(401);
  });

  it('reads the filled file, suggests fixes and saves nothing', async () => {
    const before = await prisma.purchase.count({ where: { createdById: U.OWNER } });
    const file = await excel([
      [codes.ref, codes.finish, 'Nacional', 10, '1.000.000', null, null, 19],
      // The color by its name, the unit price, VAT written as a fraction.
      [codes.ref, `Tono importación ${S}`, 'China', 4, null, '25.000', 5, 0.19],
      // A typo in the reference (no dashes) and an unknown color.
      [codes.ref.replace(/-/g, ''), `ZZQQ-${S}`, null, 3, 9000, null, 0, 19],
      [codes.accessory, codes.finish, null, 1, 500, null, 0, 19],
    ]);
    const preview = (await upload('OWNER', file).expect(200)).body as Preview;
    expect(preview.rows).toHaveLength(4);
    const [a, b, c, d] = preview.rows;
    expect(a).toMatchObject({ rowNumber: 2, reference: { id: ids.ref }, finish: { id: ids.finish }, origin: 'NATIONAL', quantity: 10, grossAmount: '1000000', issues: [] });
    expect(b).toMatchObject({ reference: { id: ids.ref }, finish: { id: ids.finish }, origin: 'CHINA', grossAmount: '100000' });
    // China (container): the value carries the VAT, so its 5 % discount blocks the row.
    expect(b.issues).toEqual([
      expect.objectContaining({ field: 'tax', blocking: false, suggestion: '19' }),
      expect.objectContaining({ field: 'discount', blocking: true, suggestion: '0' }),
    ]);
    expect(c.reference).toBeNull();
    expect(c.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'reference', blocking: true, suggestion: ids.ref }),
        expect.objectContaining({ field: 'finish', blocking: true }),
      ]),
    );
    expect(d.reference).toBeNull();
    expect(d.issues).toEqual([expect.objectContaining({ field: 'reference', blocking: true, message: expect.stringContaining('es un accesorio') })]);
    expect(preview.unknownReferences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: codes.ref.replace(/-/g, ''), rows: [4], reason: 'missing', suggested: ids.ref }),
        expect.objectContaining({ text: codes.accessory, rows: [5], reason: 'accessory', suggested: null }),
      ]),
    );
    expect(preview.unknownColors).toEqual([expect.objectContaining({ text: `ZZQQ-${S}`, rows: [4] })]);
    expect(preview.catalog.references.map((r) => r.id)).toContain(ids.ref);
    expect(preview.catalog.references.map((r) => r.id)).not.toContain(ids.accessoryRef);
    expect(await prisma.purchase.count({ where: { createdById: U.OWNER } })).toBe(before);
  });

  it('refuses what is not a purchase Excel, and other roles', async () => {
    const bad = await http().post('/purchases/import').set(as('OWNER')).attach('file', Buffer.from('hola'), { filename: 'compra.xlsx', contentType: XLSX }).expect(400);
    expect(bad.body.message).toBe('El archivo no es un Excel (.xlsx) válido');
    const noTitles = await upload('OWNER', await (async () => {
      const workbook = new ExcelJS.Workbook();
      workbook.addWorksheet('Hoja1').addRow(['A', 'B']);
      return Buffer.from(await workbook.xlsx.writeBuffer());
    })()).expect(400);
    expect(noTitles.body.message).toMatch(/No se encontró la fila de títulos/);
    await http().post('/purchases/import').set(as('OWNER')).expect(400);
    const file = await excel([[codes.ref, codes.finish, null, 1, 100, null, 0, 19]]);
    await upload('LIMITED', file).expect(403);
    await upload('WAREHOUSE', file).expect(403);
  });

  it('saves a draft of a whole container (up to 300 lines)', async () => {
    const line = (quantity: number) => ({ referenceId: ids.ref, finishId: ids.finish, origin: 'CHINA', quantity, grossAmount: '1000', discountPercent: '0', taxRatePercent: '19' });
    const body = (count: number, n: string) => ({
      supplierId: ids.supplier,
      documentNumber: `PIMP-${S}-${n}`,
      documentDate: '2026-12-15',
      lines: Array.from({ length: count }, (_, i) => line(i + 1)),
    });
    const saved = await http().post('/purchases').set(as('OWNER')).send(body(150, 'A')).expect(201);
    expect(saved.body).toMatchObject({ status: 'DRAFT' });
    expect(saved.body.lines).toHaveLength(150);
    // China: the value is saved with VAT included (no rate, no discount): 2.000 / 2 profiles.
    expect(saved.body.lines[1]).toMatchObject({ grossIncludesTax: true, taxOnNet: false, taxRatePercent: null, taxAmount: '0', costAmountCop: '1000', unitCostCop: '500' });
    const discounted = await http().post('/purchases').set(as('OWNER')).send({ ...body(1, 'D'), lines: [{ ...line(1), discountPercent: '5' }] }).expect(400);
    expect(discounted.body.message).toBe('Renglón 1: la compra China (contenedor) no lleva descuento');
    await http().post('/purchases').set(as('OWNER')).send(body(301, 'B')).expect(400);
    // A China-only supplier refuses a «Nacional» line, said in Spanish.
    const wrong = await http()
      .post('/purchases')
      .set(as('OWNER'))
      .send({ ...body(1, 'C'), supplierId: ids.chinaSupplier, lines: [{ ...line(1), origin: 'NATIONAL' }] })
      .expect(400);
    expect(wrong.body.message).toBe('El proveedor Proveedor solo China no está habilitado para material de origen Nacional');
  });
});

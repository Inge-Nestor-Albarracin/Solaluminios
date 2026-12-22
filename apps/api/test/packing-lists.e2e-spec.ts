import { randomBytes, randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Packing list of a container (docs/bitacora.md#packing-list): the Excel is uploaded
// with the arrival fortnight printed on its chips, and compared with the
// registered bundles whose chip carries that fortnight. It never moves stock.
interface Group {
  reference: { id: string };
  status: string;
  expected: { bundles: number; pieces: number };
  found: { bundles: number; pieces: number };
  missing: { bundles: number; sizes: { pieces: number; bundles: number }[] };
  missingConsecutives: number[] | null;
}
interface Detail {
  id: string;
  name: string;
  chipDate: string;
  lineCount: number;
  totals: { expected: { bundles: number }; found: { bundles: number }; missing: { bundles: number }; extra: { bundles: number } };
  groups: Group[];
  unresolved: { rowNumber: number; reason: string }[];
}

describe('Packing lists (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  let sales: Awaited<ReturnType<typeof createTestUser>>;
  // A fortnight no real chip has, so other data never counts here.
  const arrival = { year: 2040 + randomInt(0, 55), month: randomInt(1, 13), half: randomInt(1, 3) };
  const chipDate = `0${String(arrival.month).padStart(2, '0')}${arrival.half}${String(arrival.year % 100).padStart(2, '0')}`;
  const codes = { reference: '', finish: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (headers: Record<string, string>) => {
    ip += 1;
    return { ...headers, 'X-Forwarded-For': `10.88.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const excel = async (rows: (string | number | null)[][]) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Hoja1');
    sheet.addRow([]);
    sheet.addRow([null, null, 'REF', 'DESCRIPCIÓN', 'CANT TOTAL', 'PAQ*UNID', 'PAQ*UNID']);
    for (const row of rows) sheet.addRow([null, null, ...row]);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  };
  const upload = (headers: Record<string, string>, file: Buffer | null, fields: Record<string, string> = {}) => {
    let req = http()
      .post('/packing-lists')
      .set(as(headers))
      .field('arrivalYear', String(arrival.year))
      .field('arrivalMonth', String(arrival.month))
      .field('arrivalHalf', String(arrival.half));
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return file ? req.attach('file', file, { filename: 'PACKING CONTENEDOR PRUEBA.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) : req;
  };
  const chip = (pieces: number, consecutive: number) =>
    `${randomBytes(3).toString('hex').toUpperCase()}C1B1${String(pieces).padStart(3, '0')}${chipDate}${String(consecutive).padStart(5, '0')}`;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `PLT${S}`, ['ADMIN', 'WAREHOUSE']);
    sales = await createTestUser(app, 'SALES', `PLT${S}`);
    codes.reference = (await prisma.reference.findUniqueOrThrow({ where: { id: fx.ids.referenceA } })).code;
    codes.finish = (await prisma.finish.findUniqueOrThrow({ where: { id: fx.ids.finishA } })).code;
    // Two bundles of the container registered (chips of 8 profiles, n.º 1 and 3)
    // and one of another reference that is not in the packing list.
    for (const [referenceId, pieces, consecutive] of [[fx.ids.referenceA, 8, 1], [fx.ids.referenceA, 8, 3], [fx.ids.referenceB, 4, 1]] as const) {
      await prisma.bundle.create({ data: { epc: chip(pieces, consecutive), referenceId, finishId: fx.ids.finishA, quantity: pieces, inventoryLocationId: fx.ids.location1 } });
    }
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      await prisma.packingList.deleteMany({ where: { arrivalYear: arrival.year, arrivalMonth: arrival.month, arrivalHalf: arrival.half, name: { contains: 'PRUEBA' } } });
      if (fx) await prisma.bundle.deleteMany({ where: { referenceId: { in: [fx.ids.referenceA, fx.ids.referenceB] } } });
      if (sales) await prisma.user.deleteMany({ where: { id: sales.id } });
    }
    if (fx) await fx.cleanup();
    await app?.close();
  });

  it('uploads the Excel and compares it with the chips of its fortnight', async () => {
    const file = await excel([
      [codes.reference, codes.finish, 29, '3*8', '1*5'],
      ['NOEXISTE-' + S, codes.finish, 10, '1*10', null],
    ]);
    const saved = await upload(fx.headers.WAREHOUSE, file).expect(201);
    expect(saved.body).toMatchObject({ lines: 2, replaced: false, warnings: [] });

    const detail = (await http().get(`/packing-lists/${saved.body.id}`).set(as(fx.headers.WAREHOUSE)).expect(200)).body as Detail;
    expect(detail).toMatchObject({ name: 'PACKING CONTENEDOR PRUEBA', chipDate, lineCount: 2 });
    const mine = detail.groups.find((g) => g.reference.id === fx.ids.referenceA);
    expect(mine).toMatchObject({
      status: 'MISSING',
      expected: { bundles: 4, pieces: 29 },
      found: { bundles: 2, pieces: 16 },
      missing: { bundles: 2, sizes: [{ pieces: 8, bundles: 1 }, { pieces: 5, bundles: 1 }] },
      missingConsecutives: [2, 4],
    });
    expect(detail.groups.find((g) => g.reference.id === fx.ids.referenceB)).toMatchObject({ status: 'NOT_IN_LIST', found: { bundles: 1 } });
    expect(detail.unresolved).toEqual([expect.objectContaining({ rowNumber: 4, reason: expect.stringMatching(/no está en el catálogo/) })]);
    expect(detail.totals).toMatchObject({ expected: { bundles: 5 }, found: { bundles: 3 }, missing: { bundles: 3 }, extra: { bundles: 1 } });

    const list = (await http().get('/packing-lists').set(as(fx.headers.ADMIN)).expect(200)).body as { id: string; expected: { bundles: number }; found: { bundles: number } }[];
    expect(list.find((p) => p.id === saved.body.id)).toMatchObject({ expected: { bundles: 5 }, found: { bundles: 3 } });
    // Nothing was added to the inventory.
    expect(await prisma.bundle.count({ where: { referenceId: { in: [fx.ids.referenceA, fx.ids.referenceB] } } })).toBe(3);
  });

  it('one packing list per fortnight: replacing needs to be asked', async () => {
    const file = await excel([[codes.reference, codes.finish, 16, '2*8', null]]);
    const conflict = await upload(fx.headers.WAREHOUSE, file).expect(409);
    expect(conflict.body.message).toMatch(/Ya hay un packing list abierto para esa quincena/);
    const replaced = await upload(fx.headers.WAREHOUSE, file, { replace: 'true', name: 'Corregido PRUEBA' }).expect(201);
    expect(replaced.body).toMatchObject({ id: conflict.body.packingListId, replaced: true, lines: 1 });
    const detail = (await http().get(`/packing-lists/${replaced.body.id}`).set(as(fx.headers.WAREHOUSE)).expect(200)).body as Detail;
    expect(detail.name).toBe('Corregido PRUEBA');
    expect(detail.groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ status: 'COMPLETE', missingConsecutives: null });
  });

  it('refuses bad files, other roles, and removal by the warehouse', async () => {
    const bad = await upload(fx.headers.WAREHOUSE, Buffer.from('hola')).expect(400);
    expect(bad.body.message).toMatch(/no es un Excel/);
    const missing = await upload(fx.headers.WAREHOUSE, null).expect(400);
    expect(missing.body.message).toMatch(/Adjunta el Excel/);
    const unreadable = await upload(fx.headers.WAREHOUSE, await excel([[codes.reference, codes.finish, 8, 'ocho', null]]), { replace: 'true' }).expect(400);
    expect(unreadable.body.message).toMatch(/no tiene la forma paquetes\*perfiles/);
    await http().get('/packing-lists').set(as(sales.headers)).expect(403);
    await upload(sales.headers, await excel([[codes.reference, codes.finish, 8, '1*8', null]])).expect(403);

    const [list] = await prisma.packingList.findMany({ where: { arrivalYear: arrival.year, arrivalMonth: arrival.month, arrivalHalf: arrival.half } });
    await http().post(`/packing-lists/${list.id}/remove`).set(as(fx.headers.WAREHOUSE)).expect(403);
    await http().post(`/packing-lists/${list.id}/remove`).set(as(fx.headers.ADMIN)).expect(200);
    await http().get(`/packing-lists/${list.id}`).set(as(fx.headers.ADMIN)).expect(404);
    expect(await prisma.packingListLine.count({ where: { packingListId: list.id } })).toBe(0);
    expect(await prisma.bundle.count({ where: { referenceId: { in: [fx.ids.referenceA, fx.ids.referenceB] } } })).toBe(3);
  });

  it('closing keeps its bundles, so a second container of the same fortnight counts only the rest', async () => {
    const first = await upload(fx.headers.WAREHOUSE, await excel([[codes.reference, codes.finish, 16, '2*8', null]]), { name: 'Contenedor 1 PRUEBA' }).expect(201);
    const detail = (id: string) => http().get(`/packing-lists/${id}`).set(as(fx.headers.WAREHOUSE)).expect(200).then((r) => r.body as Detail & { closedAt: string | null; sameArrival: { id: string; closedAt: string | null }[] });
    expect((await detail(first.body.id)).totals.found.bundles).toBe(3);

    const closed = await http().post(`/packing-lists/${first.body.id}/close`).set(as(fx.headers.WAREHOUSE)).expect(200);
    expect(closed.body).toEqual({ closed: true, bundles: 3 });
    await http().post(`/packing-lists/${first.body.id}/close`).set(as(fx.headers.WAREHOUSE)).expect(409);

    // Second container, same fortnight: no conflict, and nothing counted yet.
    const second = await upload(fx.headers.WAREHOUSE, await excel([[codes.reference, codes.finish, 8, '1*8', null]]), { name: 'Contenedor 2 PRUEBA' }).expect(201);
    expect(second.body).toMatchObject({ replaced: false, closedSameArrival: 1 });
    let two = await detail(second.body.id);
    expect(two.totals.found.bundles).toBe(0);
    expect(two.sameArrival).toEqual([expect.objectContaining({ id: first.body.id, closedAt: expect.any(String) })]);

    // A chip of the fortnight read now goes to the open one only.
    await prisma.bundle.create({ data: { epc: chip(8, 5), referenceId: fx.ids.referenceA, finishId: fx.ids.finishA, quantity: 8, inventoryLocationId: fx.ids.location1 } });
    two = await detail(second.body.id);
    expect(two.groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ status: 'COMPLETE', found: { bundles: 1 } });
    const one = await detail(first.body.id);
    expect(one.closedAt).toEqual(expect.any(String));
    expect(one.totals.found.bundles).toBe(3);
    expect(one.groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ status: 'COMPLETE', found: { bundles: 2 } });

    // Reopening: administrator only, and not while another one is open.
    await http().post(`/packing-lists/${first.body.id}/reopen`).set(as(fx.headers.WAREHOUSE)).expect(403);
    const blocked = await http().post(`/packing-lists/${first.body.id}/reopen`).set(as(fx.headers.ADMIN)).expect(409);
    expect(blocked.body.message).toMatch(/Hay otro packing list abierto/);
    await http().post(`/packing-lists/${second.body.id}/remove`).set(as(fx.headers.ADMIN)).expect(200);
    await http().post(`/packing-lists/${first.body.id}/reopen`).set(as(fx.headers.ADMIN)).expect(200);
    const reopened = await detail(first.body.id);
    expect(reopened.closedAt).toBeNull();
    expect(reopened.totals.found.bundles).toBe(4);
    expect(await prisma.packingListBundle.count({ where: { packingListId: first.body.id } })).toBe(0);
  });

  it('an open list counts the chips of its references and colors whatever their fortnight; a fortnight with its own open list keeps its chips', async () => {
    const dateOf = (a: { year: number; month: number; half: number }) => `0${String(a.month).padStart(2, '0')}${a.half}${String(a.year % 100).padStart(2, '0')}`;
    const other = { ...arrival, half: arrival.half === 1 ? 2 : 1 };
    const later = { ...arrival, year: arrival.year + 1 };
    const withDate = (a: typeof arrival, pieces: number, consecutive: number) => chip(pieces, consecutive).replace(chipDate, dateOf(a));
    // The open list of the fortnight expects 5 bundles of 8; 3 have its own date.
    const list = await upload(fx.headers.WAREHOUSE, await excel([[codes.reference, codes.finish, 40, '5*8', null]]), { replace: 'true', name: 'Mezclado PRUEBA' }).expect(201);
    for (const [referenceId, a, pieces, consecutive] of [[fx.ids.referenceA, other, 8, 7], [fx.ids.referenceA, later, 8, 8], [fx.ids.referenceB, other, 4, 2]] as const) {
      await prisma.bundle.create({ data: { epc: withDate(a, pieces, consecutive), referenceId, finishId: fx.ids.finishA, quantity: pieces, inventoryLocationId: fx.ids.location1 } });
    }
    type Mixed = Detail & { otherFortnights: { chipDate: string; label: string; bundles: number }[] };
    const detail = (id: string) => http().get(`/packing-lists/${id}`).set(as(fx.headers.WAREHOUSE)).expect(200).then((r) => r.body as Mixed);
    let mixed = await detail(list.body.id);
    expect(mixed.groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ status: 'COMPLETE', found: { bundles: 5 } });
    // Reference B is not in its rows: only its chip of the list's own fortnight counts.
    expect(mixed.groups.find((g) => g.reference.id === fx.ids.referenceB)).toMatchObject({ found: { bundles: 1 } });
    expect(mixed.otherFortnights).toEqual(expect.arrayContaining([expect.objectContaining({ chipDate: dateOf(later), bundles: 1 }), expect.objectContaining({ chipDate: dateOf(other), bundles: 1 })]));
    expect(mixed.otherFortnights).toHaveLength(2);
    expect(mixed.otherFortnights[0].label).toMatch(/quincena de/);

    // An open list of the other fortnight keeps the chips of its date.
    const second = await http()
      .post('/packing-lists')
      .set(as(fx.headers.WAREHOUSE))
      .field('arrivalYear', String(other.year))
      .field('arrivalMonth', String(other.month))
      .field('arrivalHalf', String(other.half))
      .field('name', 'Otra quincena PRUEBA')
      .attach('file', await excel([[codes.reference, codes.finish, 8, '1*8', null]]), { filename: 'OTRA PRUEBA.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      .expect(201);
    expect((await detail(second.body.id)).groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ status: 'COMPLETE', found: { bundles: 1 } });
    mixed = await detail(list.body.id);
    expect(mixed.groups.find((g) => g.reference.id === fx.ids.referenceA)).toMatchObject({ found: { bundles: 4 }, missing: { bundles: 1 } });

    // Closing keeps what it counted, chips of other fortnights included.
    expect((await http().post(`/packing-lists/${list.body.id}/close`).set(as(fx.headers.WAREHOUSE)).expect(200)).body).toEqual({ closed: true, bundles: 5 });
    expect((await detail(list.body.id)).totals.found.bundles).toBe(5);
    await http().post(`/packing-lists/${second.body.id}/remove`).set(as(fx.headers.ADMIN)).expect(200);
  });
});

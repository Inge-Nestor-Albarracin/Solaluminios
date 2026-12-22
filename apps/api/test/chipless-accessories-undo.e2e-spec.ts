import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// «Deshacer este cargue» (docs/bitacora.md#accesorios-sin-chip): a wrong Excel of
// accessories leaves whole, so the right one does not double the units. The
// records stay in the test database (audit); all carry the run suffix.
describe('Undo a load of accessories without chip (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const H: Record<string, Record<string, string>> = {};
  const ids = { store: '', hinge: '', guide: '', lock: '', supplier: '', customer: '' };
  const call = (who: string, method: 'get' | 'post', path: string, body?: object) => request(app.getHttpServer())[method](path).set(H[who]).send(body);
  const row = (referenceId: string, quantity: number, publicPrice: string, extra: object = {}) => ({ referenceId, supplierId: ids.supplier, quantity, cost: '1000', publicPrice, ...extra });
  const load = async (rows: object[], operationKey = randomUUID()) => {
    const saved = await call('OWNER', 'post', '/accessories/chipless', { operationKey, inventoryLocationId: ids.store, defaultFinishId: fx.ids.finishA, finishIds: [fx.ids.finishA, fx.ids.finishB], rows });
    expect([saved.status, saved.body.message]).toEqual([201, undefined]);
    return { operationKey, saved: saved.body };
  };
  const undo = (key: string, who = 'OWNER') => call(who, 'post', `/accessories/chipless/loads/${key}/undo`, { reason: 'Archivo equivocado' });
  const units = async (referenceId: string) => (await prisma.bundle.aggregate({ where: { referenceId }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const price = async (referenceId: string) => (await prisma.salePrice.findFirst({ where: { referenceId, finishId: fx.ids.finishA, enabled: true } }))?.unitPrice.toString() ?? null;
  const order = async (referenceId: string) => {
    const quote = await call('SALES', 'post', '/quotes', { customerId: ids.customer, paymentMethod: 'CASH', lines: [{ referenceId, finishId: fx.ids.finishA, quantity: 4, discountPercent: '0' }] }).expect(201);
    const converted = await call('SALES', 'post', `/quotes/${quote.body.id}/convert`, { operationKey: randomUUID() }).expect(200);
    return { id: converted.body.id as string, number: converted.body.number as string };
  };
  const confirm = (id: string) => call('SALES', 'post', `/sales-orders/${id}/confirm`, { accessoryLocationId: ids.store });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `CAU${S}`, []);
    const users: Record<string, string> = {};
    for (const [key, role, options] of [['OWNER', 'ADMIN', {}], ['ADMIN', 'ADMIN', { costAccess: false }], ['SALES', 'SALES', {}]] as const) {
      const user = await createTestUser(app, role, `CAU${S}${key}`, options);
      H[key] = user.headers;
      users[key] = user.id;
    }
    ids.store = (await prisma.inventoryLocation.create({ data: { branchId: fx.ids.branch, code: `CAUACC-${S}`, name: `Accesorios ${S}`, type: 'ACCESSORY_WAREHOUSE' } })).id;
    const family = (await prisma.productFamily.create({ data: { code: `CAUF-${S}`, name: `Accesorios ${S}`, kind: 'ACCESSORY' } })).id;
    const accessory = async (name: string) => (await prisma.reference.create({ data: { code: `CAU-${name}-${S}`, description: `${name} ${S}`, familyId: family } })).id;
    ids.hinge = await accessory('BISAGRA');
    ids.guide = await accessory('GUIA');
    ids.lock = await accessory('CERRADURA');
    ids.supplier = (await prisma.supplier.create({ data: { code: `CAU-${S}`, name: `Herrajes ${S}`, origins: ['NATIONAL'] } })).id;
    ids.customer = (await prisma.customer.create({ data: { name: `Cliente ${S}`, createdById: users.SALES } })).id;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('a wrong load leaves whole: the units and the price from before stay, and the right file does not double', async () => {
    await load([row(ids.hinge, 10, '2380')]);
    const junk = `COMPONENTES - 0226 ${S}`;
    const odd = `MANIJA RARA ${S}`;
    const wrong = await load([
      row(ids.hinge, 99, '11900', { supplierId: undefined, supplierName: junk }),
      row(ids.guide, 50, '2380'),
      { ...row('', 7, '2380'), referenceId: undefined, newReference: odd },
    ]);
    expect([await units(ids.hinge), await price(ids.hinge)]).toEqual([109, '10000']);

    await call('ADMIN', 'get', '/accessories/chipless/loads').expect(403);
    await undo(wrong.operationKey, 'ADMIN').expect(403);
    await undo(wrong.operationKey, 'SALES').expect(403);
    await undo(randomUUID()).expect(404);
    const preview = (await call('OWNER', 'get', `/accessories/chipless/loads/${wrong.operationKey}`).expect(200)).body;
    expect(preview).toMatchObject({ bundles: 3, units: 156, purchases: 2, pricesDisabled: 6, pricesRestored: 2, suppliers: [junk], documents: [], problems: [] });
    expect(preview.accessories).toEqual([expect.stringMatching(new RegExp(`^${odd} \\(ACC-`))]);
    // Looking changes nothing; without a reason it is not undone.
    expect(await units(ids.hinge)).toBe(109);
    await call('OWNER', 'post', `/accessories/chipless/loads/${wrong.operationKey}/undo`, { reason: '  ' }).expect(400);

    expect((await undo(wrong.operationKey).expect(200)).body).toMatchObject({ replayed: false, bundles: 3, units: 156, pricesDisabled: 6, pricesRestored: 2, suppliers: 1, accessories: 1 });
    expect([await units(ids.hinge), await price(ids.hinge), await units(ids.guide), await price(ids.guide)]).toEqual([10, '2000', 0, null]);
    expect((await prisma.purchase.findMany({ where: { id: { in: wrong.saved.purchases.map((p: { id: string }) => p.id) } } })).map((p) => p.status)).toEqual(['VOIDED', 'VOIDED']);
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { name: junk } });
    expect(supplier.active).toBe(false);
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: ids.supplier } })).active).toBe(true);
    expect((await prisma.reference.findFirstOrThrow({ where: { description: odd } })).active).toBe(false);
    const listed = (await call('OWNER', 'get', '/accessories/chipless/loads').expect(200)).body.find((l: { key: string }) => l.key === wrong.operationKey);
    expect(listed).toMatchObject({ units: 156, undone: { reason: 'Archivo equivocado' } });

    // Again: the same answer, nothing twice. The old list cannot be sent back.
    expect((await undo(wrong.operationKey).expect(200)).body).toMatchObject({ replayed: true, units: 156 });
    expect((await call('OWNER', 'post', '/accessories/chipless', { operationKey: wrong.operationKey, inventoryLocationId: ids.store, finishIds: [fx.ids.finishA], defaultFinishId: fx.ids.finishA, rows: [row(ids.hinge, 1, '2380')] }).expect(409)).body.message).toMatch(/ya se deshizo/);
    // A price of a voided purchase is not offered nor enabled.
    const old = await prisma.salePrice.findFirstOrThrow({ where: { referenceId: ids.guide } });
    expect((await call('OWNER', 'post', `/sale-prices/${old.id}/enable`).expect(400)).body.message).toMatch(/anulada/);
    expect((await call('OWNER', 'get', `/sale-prices?referenceId=${ids.guide}`).expect(200)).body).toEqual([]);

    // The right file, that names again what was left inactive.
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Accesorios');
    sheet.addRow(['Referencia', 'Proveedor', 'Cantidad', 'Color', 'Valor bruto', 'Valor neto']);
    sheet.addRow([odd, junk, 3, '', 1000, 2380]);
    const read = await request(app.getHttpServer()).post('/accessories/chipless/preview').set(H.OWNER).attach('file', Buffer.from(await book.xlsx.writeBuffer()), 'a.xlsx').expect(200);
    expect(read.body.notices).toContain(`Se volverán a activar los proveedores: ${junk}.`);
    expect(read.body.rows[0].issues).toEqual([expect.objectContaining({ field: 'reference', create: odd })]);
    await load([{ newReference: odd, supplierName: junk, quantity: 3, cost: '1000', publicPrice: '2380' }, row(ids.guide, 5, '1785')]);
    expect(await prisma.supplier.findMany({ where: { name: junk }, select: { id: true, active: true } })).toEqual([{ id: supplier.id, active: true }]);
    expect(await prisma.reference.count({ where: { description: odd } })).toBe(1);
    // The wrong price was higher and did not stay.
    expect([await units(ids.guide), await price(ids.guide)]).toEqual([5, '1500']);
  });

  it('undoing two loads returns to the price before both', async () => {
    const first = await load([row(ids.lock, 1, '2380')]);
    const second = await load([row(ids.lock, 1, '3570')]);
    const third = await load([row(ids.lock, 1, '4760')]);
    await undo(second.operationKey).expect(200);
    expect(await price(ids.lock)).toBe('4000');
    await undo(third.operationKey).expect(200);
    expect(await price(ids.lock)).toBe('2000');
    await undo(first.operationKey).expect(200);
    expect([await price(ids.lock), await units(ids.lock)]).toEqual([null, 0]);
  });

  it('with units reserved nothing is undone; once that order is cancelled it can be', async () => {
    const wrong = await load([row(ids.lock, 20, '2380'), row(ids.guide, 8, '2380')]);
    const sale = await order(ids.lock);
    await confirm(sale.id).expect(200);
    const before = [await units(ids.lock), await units(ids.guide), await price(ids.lock)];
    const preview = (await call('OWNER', 'get', `/accessories/chipless/loads/${wrong.operationKey}`).expect(200)).body;
    expect(preview.problems).toEqual([expect.objectContaining({ message: 'Tiene reservas de una orden de venta' })]);
    expect(preview.documents).toEqual([sale.number]);
    const refused = await undo(wrong.operationKey).expect(409);
    expect(refused.body.message).toMatch(/^No se deshizo nada: 1 registro/);
    expect(refused.body.problems).toHaveLength(1);
    expect([await units(ids.lock), await units(ids.guide), await price(ids.lock)]).toEqual(before);

    await call('SALES', 'post', `/sales-orders/${sale.id}/cancel`, { reason: 'Prueba' }).expect(200);
    await undo(wrong.operationKey).expect(200);
    expect(await units(ids.lock)).toBe(0);
    // The cancelled order still points to its bundle: it stays, empty.
    const kept = await prisma.bundle.findMany({ where: { referenceId: ids.lock } });
    expect(kept.map((b) => b.quantity)).toEqual([0]);
    expect(await ledgerProblems(prisma, kept.map((b) => b.id))).toEqual([]);
  });

  it('a sale confirmed at the same moment: either it reserves or the load leaves, never both', async () => {
    for (let round = 0; round < 4; round++) {
      const wrong = await load([row(ids.lock, 4, '2380')]);
      const sale = await order(ids.lock);
      const [undone, confirmed] = await Promise.all([undo(wrong.operationKey), confirm(sale.id)]);
      const reserved = await prisma.stockReservation.count({ where: { status: 'ACTIVE', salesOrderLine: { salesOrderId: sale.id } } });
      expect([undone.status, confirmed.status].every((status) => status < 500)).toBe(true);
      expect([undone.status, reserved, await units(ids.lock)]).toEqual(undone.status === 200 ? [200, 0, 0] : [409, 1, 4]);
      if (undone.status !== 200) {
        await call('SALES', 'post', `/sales-orders/${sale.id}/cancel`, { reason: 'Prueba' }).expect(200);
        await undo(wrong.operationKey).expect(200);
      }
    }
  });
});

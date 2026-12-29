import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { useChinaSupplierSetting } from './support/china-supplier.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// Batch of serialized chips placed in one aisle (docs/bitacora.md#chips-serializados):
// read with the handheld, nothing typed. The complete chips are registered
// together from what each chip says (reference, colour, origin, profiles,
// arrival month); chips already registered are only reported; the rest come
// back with their reason. A retry with the same key replays the batch.
interface Saved {
  replayed: boolean;
  count: number;
  bundles: {
    epc: string;
    quantity: number;
    arrivalDatePrecision: string;
    arrivalYear: number | null;
    arrivalMonth: number | null;
    rack: { aisle: { id: string } } | null;
    lot: { origin: string } | null;
  }[];
  alreadyRegistered: { epc: string }[];
  rejected: { epc: string; reason: string }[];
}

describe('Serialized chips registered by aisle (e2e)', () => {
  useChinaSupplierSetting();
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const hex = (bytes: number) => randomBytes(bytes).toString('hex').toUpperCase();
  const refChip = `F${hex(3).slice(0, 5)}`;
  // E_ belongs to this suite (epc-serial uses D_): see the note there.
  const colorChip = `E${hex(1).slice(0, 1)}`;
  const originChip = `E${hex(1).slice(0, 1)}`;
  const ids = { supplier: '' };
  let createdSetting = false;
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.87.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  // 0 + month + fortnight + year: 011226 = November 2026, second fortnight.
  const chip = (consecutive: number, color = colorChip, date = '011226') => `${refChip}${color}${originChip}008${date}${String(consecutive).padStart(5, '0')}`;
  const batch = (epcs: string[], key = randomUUID(), extra: object = {}) =>
    http()
      .post('/inventory/bundles/serialized-batch')
      .set(as('WAREHOUSE'))
      .send({ operationKey: key, inventoryLocationId: fx.ids.location1, aisleId: fx.ids.aisle1, registrationType: 'INITIAL_STOCK', epcs, ...extra });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `SBT${S}`, ['ADMIN', 'WAREHOUSE']);
    // Codes of other runs could collide in the small 2-character space.
    await prisma.finish.updateMany({ where: { epcCode: colorChip }, data: { epcCode: null } });
    await prisma.epcOriginCode.deleteMany({ where: { code: originChip } });
    await prisma.reference.update({ where: { id: fx.ids.referenceA }, data: { epcCode: refChip } });
    await prisma.finish.update({ where: { id: fx.ids.finishA }, data: { epcCode: colorChip } });
    await prisma.epcOriginCode.create({ data: { code: originChip, origin: 'CHINA' } });
    // China material takes the configured Chinese supplier.
    const configured = await prisma.setting.findUnique({ where: { key: 'china.supplierId' } });
    if (!configured) {
      ids.supplier = (await prisma.supplier.create({ data: { code: `SBT-${S}`, name: `China ${S}`, origins: ['CHINA'] } })).id;
      await prisma.setting.create({ data: { key: 'china.supplierId', value: ids.supplier, updatedById: fx.userIds.ADMIN } });
      createdSetting = true;
    }
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (fx) {
      const bundles = await prisma.bundle.findMany({ where: { referenceId: fx.ids.referenceA }, select: { id: true, lotId: true } });
      await prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bundles.map((b) => b.id) } } });
      await prisma.bundle.deleteMany({ where: { id: { in: bundles.map((b) => b.id) } } });
      await prisma.stockLot.deleteMany({ where: { referenceId: fx.ids.referenceA } });
      await prisma.epcOriginCode.deleteMany({ where: { code: originChip } });
      if (createdSetting) await prisma.setting.deleteMany({ where: { key: 'china.supplierId', value: ids.supplier } });
      if (ids.supplier) await prisma.supplier.deleteMany({ where: { id: ids.supplier } });
      await fx.cleanup();
    }
    await app?.close();
  });

  it('registers the complete chips in the aisle, reports the registered ones and returns the rest with their reason', async () => {
    // One chip already registered by hand.
    const before = await http()
      .post('/inventory/bundles/serialized-batch')
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, aisleId: fx.ids.aisle1, registrationType: 'INITIAL_STOCK', epcs: [chip(9)] })
      .expect(201);
    expect((before.body as Saved).count).toBe(1);

    const key = randomUUID();
    const epcs = [chip(1), chip(2), chip(2), chip(3), chip(9), 'E2806894000050361D5659CA', chip(4, '00'), chip(5, colorChip, '012127')];
    const saved = (await batch(epcs, key).expect(201)).body as Saved;
    expect(saved.count).toBe(3);
    expect(saved.bundles.map((b) => b.epc)).toEqual([chip(1), chip(2), chip(3)]);
    for (const bundle of saved.bundles) {
      expect(bundle).toMatchObject({ quantity: 8, arrivalDatePrecision: 'MONTH', arrivalYear: 2026, arrivalMonth: 11, lot: { origin: null } });
      expect(bundle.rack?.aisle.id).toBe(fx.ids.aisle1);
    }
    expect(await prisma.bundle.count({ where: { epc: { in: saved.bundles.map((b) => b.epc) }, lot: { origin: 'CHINA' } } })).toBe(3);
    expect(saved.alreadyRegistered.map((r) => r.epc)).toEqual([chip(9)]);
    const reasons = new Map(saved.rejected.map((r) => [r.epc, r.reason]));
    expect(reasons.get('E2806894000050361D5659CA')).toMatch(/No es un chip serializado/);
    expect(reasons.get(chip(4, '00'))).toMatch(/color/);
    expect(reasons.get(chip(5, colorChip, '012127'))).toMatch(/futura/);
    // Each one with its first movement, by the session user.
    const movements = await prisma.inventoryMovement.findMany({ where: { bundle: { epc: { in: [chip(1), chip(2), chip(3)] } } } });
    expect(movements).toHaveLength(3);
    expect(movements.every((m) => m.type === 'INITIAL_STOCK' && m.quantity === 8 && m.performedById === fx.userIds.WAREHOUSE)).toBe(true);

    // The same request again (lost answer): the same batch, nothing added.
    const again = (await batch(epcs, key).expect(200)).body as Saved;
    expect(again).toMatchObject({ replayed: true, count: 3 });
    expect(again.alreadyRegistered.map((r) => r.epc)).toEqual([chip(9)]);
    expect(await prisma.bundle.count({ where: { referenceId: fx.ids.referenceA } })).toBe(4);
  });

  it('a warehouse needs the aisle; nothing to save is not an error', async () => {
    const missing = await http()
      .post('/inventory/bundles/serialized-batch')
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, registrationType: 'ENTRY', epcs: [chip(20)] })
      .expect(400);
    expect(JSON.stringify(missing.body)).toMatch(/Elige el pasillo/);
    const nothing = (await batch(['E2806894000050361D5659CA']).expect(201)).body as Saved;
    expect(nothing).toMatchObject({ count: 0, rejected: [{ epc: 'E2806894000050361D5659CA' }] });
    await http().post('/inventory/bundles/serialized-batch').set(as('WAREHOUSE')).send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, registrationType: 'ENTRY', epcs: [] }).expect(400);
  });

  it('the chosen rack (burro) of the aisle: the bundles go there; a rack of another aisle is refused', async () => {
    const saved = (await batch([chip(30), chip(31)], randomUUID(), { rackId: fx.ids.rack2 }).expect(201)).body as Omit<Saved, 'bundles'> & { bundles: { rack: { id: string } }[] };
    expect(saved.count).toBe(2);
    expect(saved.bundles.map((b) => b.rack.id)).toEqual([fx.ids.rack2, fx.ids.rack2]);
    // rack3 is in aisle 2.
    const other = await batch([chip(32)], randomUUID(), { rackId: fx.ids.rack3 }).expect(400);
    expect(other.body.message).toMatch(/El burro no es de ese pasillo/);
    const noAisle = await batch([chip(32)], randomUUID(), { aisleId: undefined, rackId: fx.ids.rack2 }).expect(400);
    expect(noAisle.body.message).toMatch(/Elige el pasillo del burro/);
    expect(await prisma.bundle.count({ where: { epc: chip(32) } })).toBe(0);
  });
});

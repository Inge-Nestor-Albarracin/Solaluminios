import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, uniqueSuffix } from './support/e2e.js';
import { createInventoryFixtures } from './support/inventory-fixtures.js';

// «Anular registro» (docs/bitacora.md#anular-registro): bundles registered by mistake
// are deleted with their registration, all or none, and audited.
describe('Annul a mistaken registration (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fx: Awaited<ReturnType<typeof createInventoryFixtures>>;
  const annulledIds: string[] = [];
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (role: 'ADMIN' | 'WAREHOUSE') => {
    ip += 1;
    return { ...fx.headers[role], 'X-Forwarded-For': `10.87.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const annul = (bundleIds: string[], reason: string | undefined = 'Leídos por error: estaban en el bolsillo', role: 'ADMIN' | 'WAREHOUSE' = 'ADMIN') =>
    http().post('/inventory/bundles/annul').set(as(role)).send({ bundleIds, reason });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    fx = await createInventoryFixtures(app, `ANU${S}`, ['ADMIN', 'WAREHOUSE']);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) await prisma.auditEvent.deleteMany({ where: { entity: 'Bundle', action: 'BUNDLE_REGISTRATION_ANNULLED', entityId: { in: annulledIds } } });
    await fx?.cleanup();
    await app?.close();
  });

  it('deletes the bundles and their registration, audits them and frees the chips', async () => {
    const a = await fx.register({ quantity: 7, notes: 'del bolsillo' });
    const b = await fx.register({ quantity: 5 });
    const saved = await annul([a.id, b.id]).expect(201);
    annulledIds.push(a.id, b.id);
    expect(saved.body).toMatchObject({ annulled: 2, alreadyAnnulled: 0, bundles: [{ id: a.id, epc: a.epc, quantity: 7 }, { id: b.id, epc: b.epc, quantity: 5 }] });

    expect(await prisma.bundle.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { bundleId: { in: [a.id, b.id] } } })).toBe(0);
    const event = await prisma.auditEvent.findFirstOrThrow({ where: { entity: 'Bundle', entityId: a.id, action: 'BUNDLE_REGISTRATION_ANNULLED' } });
    expect(event).toMatchObject({ userId: fx.userIds.ADMIN, reason: 'Leídos por error: estaban en el bolsillo' });
    expect(event.data).toMatchObject({
      epc: a.epc,
      quantity: 7,
      notes: 'del bolsillo',
      inventoryLocation: { id: fx.ids.location1 },
      rack: { id: fx.ids.rack1 },
      registration: { type: 'INITIAL_STOCK', performedBy: { id: fx.userIds.WAREHOUSE } },
    });

    // The same request again: already annulled, nothing else happens.
    expect((await annul([a.id, b.id]).expect(201)).body).toMatchObject({ annulled: 0, alreadyAnnulled: 2, bundles: [] });

    // The chip is free: it is registered again, properly.
    const again = await fx.register({ epc: a.epc, quantity: 9 });
    expect(again.epc).toBe(a.epc);
  });

  it('all or none: a bundle with other movements is refused and nothing is annulled', async () => {
    const clean = await fx.register();
    const moved = await fx.register();
    await http()
      .post(`/inventory/bundles/${moved.id}/transfer`)
      .set(as('WAREHOUSE'))
      .send({ operationKey: randomUUID(), inventoryLocationId: fx.ids.location1, aisleId: fx.ids.aisle1, rackId: fx.ids.rack2 })
      .expect(201);

    const refused = await annul([clean.id, moved.id]).expect(409);
    expect(refused.body.problems).toEqual([{ bundleId: moved.id, epc: moved.epc, message: expect.stringMatching(/otros movimientos \(traslado\)/) }]);
    expect(await prisma.bundle.count({ where: { id: { in: [clean.id, moved.id] } } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { entityId: clean.id, action: 'BUNDLE_REGISTRATION_ANNULLED' } })).toBe(0);
  });

  it('only the administrator, with a reason, and existing bundles', async () => {
    const bundle = await fx.register();
    await annul([bundle.id], undefined, 'WAREHOUSE').expect(403);
    expect((await annul([bundle.id], '  ').expect(400)).body.message).toEqual(expect.arrayContaining([expect.stringMatching(/motivo/)]));
    expect((await annul([bundle.id, `nope${S}`]).expect(404)).body.message).toMatch(/no existe; no se anuló ninguno/);
    expect(await prisma.bundle.count({ where: { id: bundle.id } })).toBe(1);
  });
});

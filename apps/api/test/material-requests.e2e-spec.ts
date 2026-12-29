import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { ledgerProblems } from './support/concurrency.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Material requests: Sales asks Bodega for profiles for the 7 de agosto store;
// sending assigns and reserves whole closed bundles (18/12/2026), the worker
// in turn reads exactly those chips, the shipment transfers them to the store
// as they are, and the store marks the request received.
interface RequestBody {
  id: string;
  number: string;
  status: string;
  assignee: { id: string };
  lines: {
    id: string;
    requested: number;
    prepared: number;
    shipped: number;
    pending: number;
    assigned: number;
    unassigned: number;
    bundles: { bundleId: string; epc: string; quantity: number; read: boolean }[];
  }[];
  picks: { id: string; quantity: number; bundle: { id: string; epc: string; loose: boolean } }[];
  totals: { requested: number; prepared: number; shipped: number; bundles: number };
  can: Record<string, boolean>;
}

describe('Material requests (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { b116: '', b7: '', bodega: '', store: '', aisle: '', rack: '', ref: '', finishA: '', finishB: '', finishC: '', finishD: '', n1: '', cn: '' };
  const finishes: string[] = [];
  let n = 0;
  let ip = 0;
  const epc = () => `MR${S}${String(++n).padStart(4, '0')}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.34.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const line = (quantity: number, extra: object = {}) => ({ referenceId: ids.ref, finishId: ids.finishA, origin: 'NATIONAL', quantity, ...extra });
  const send = (body: object, who = 'SALES') =>
    http()
      .post('/material-requests')
      .set(as(who))
      .send({ operationKey: randomUUID(), sourceLocationId: ids.bodega, destinationLocationId: ids.store, lines: [line(30)], ...body });
  const get = async (id: string, who = 'SALES') => (await http().get(`/material-requests/${id}`).set(as(who)).expect(200)).body as RequestBody;
  const pick = (id: string, body: object, who: string) => http().post(`/material-requests/${id}/picks`).set(as(who)).send(body);
  // A Chinese bundle with its own lot, created directly: registering one
  // through the API needs the global «China supplier» setting, which other
  // suites running in parallel check.
  const chineseBundle = async (quantity: number) => {
    const lot = await prisma.stockLot.create({
      data: { code: `MR-LOT-${S}-${n}`, kind: 'MANUAL_ENTRY', referenceId: ids.ref, finishId: ids.finishA, origin: 'CHINA', supplierId: ids.cn, createdById: U.ADMIN },
    });
    const bundle = await prisma.bundle.create({
      data: { epc: epc(), referenceId: ids.ref, finishId: ids.finishA, quantity, inventoryLocationId: ids.bodega, rackId: ids.rack, lotId: lot.id, arrivalDatePrecision: 'UNKNOWN' },
    });
    await prisma.inventoryMovement.create({
      data: { bundleId: bundle.id, type: 'INITIAL_STOCK', quantity, quantityBefore: 0, quantityAfter: quantity, destinationLocationId: ids.bodega, destinationRackId: ids.rack, occurredAt: new Date(), performedById: U.ADMIN, operationKey: `mr-test:${bundle.epc}` },
    });
    return bundle;
  };
  const register = async (quantity: number, origin: 'NATIONAL' | 'CHINA' = 'NATIONAL', finishId = ids.finishA) => {
    const res = await http()
      .post('/inventory/bundles')
      .set(as('ADMIN'))
      .send({
        epc: epc(),
        referenceId: ids.ref,
        finishId,
        quantity,
        inventoryLocationId: ids.bodega,
        rackId: ids.rack,
        registrationType: 'INITIAL_STOCK',
        arrivalDatePrecision: 'UNKNOWN',
        origin,
        ...(origin === 'NATIONAL' ? { supplierId: ids.n1 } : {}),
      })
      .expect(201);
    return res.body as { id: string; epc: string };
  };
  const active = async (where: object) => (await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', ...where }, _sum: { quantity: true } }))._sum.quantity ?? 0;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role, suffix] of [
      ['ADMIN', 'ADMIN', `MRA${S}`],
      ['SALES', 'SALES', `MRS${S}`],
      ['SALES2', 'SALES', `MRT${S}`],
      ['W1', 'WAREHOUSE', `MR1${S}`],
      ['W2', 'WAREHOUSE', `MR2${S}`],
      ['STORE', 'WAREHOUSE', `MR7${S}`],
    ] as const) {
      const user = await createTestUser(app, role, suffix);
      H[key] = user.headers;
      U[key] = user.id;
    }
    const b116 = await prisma.branch.create({ data: { code: `MR116-${S}`, name: `116 ${S}` } });
    const b7 = await prisma.branch.create({ data: { code: `MR7A-${S}`, name: `7 de agosto ${S}` } });
    const bodega = await prisma.inventoryLocation.create({ data: { branchId: b116.id, code: `MRB-${S}`, name: 'Bodega 116', type: 'WAREHOUSE' } });
    const store = await prisma.inventoryLocation.create({ data: { branchId: b7.id, code: `MRS-${S}`, name: 'Almacén 7 de agosto', type: 'RETAIL_STORE' } });
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: bodega.id, number: 1 } });
    const rack = await prisma.rack.create({ data: { aisleId: aisle.id, number: 1 } });
    Object.assign(ids, { b116: b116.id, b7: b7.id, bodega: bodega.id, store: store.id, aisle: aisle.id, rack: rack.id });
    await prisma.user.updateMany({ where: { id: { in: [U.W1, U.W2] } }, data: { defaultInventoryLocationId: bodega.id } });
    await prisma.user.update({ where: { id: U.STORE }, data: { defaultInventoryLocationId: store.id } });
    ids.ref = (await prisma.reference.create({ data: { stockTracked: true, code: `MR-REF-${S}` } })).id;
    ids.finishA = (await prisma.finish.create({ data: { code: `MR-A-${S}`, description: 'Natural' } })).id;
    ids.finishB = (await prisma.finish.create({ data: { code: `MR-B-${S}`, description: 'Negro' } })).id;
    ids.n1 = (await prisma.supplier.create({ data: { code: `MR-N1-${S}`, name: 'Nacional solicitudes', origins: ['NATIONAL'] } })).id;
    ids.cn = (await prisma.supplier.create({ data: { code: `MR-CN-${S}`, name: 'China solicitudes', origins: ['CHINA'] } })).id;
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      const users = Object.values(U);
      const rIds = (await prisma.materialRequest.findMany({ where: { createdById: { in: users } }, select: { id: true } })).map((r) => r.id);
      const bIds = (await prisma.bundle.findMany({ where: { referenceId: ids.ref }, select: { id: true } })).map((b) => b.id);
      const steps: (() => Promise<unknown>)[] = [
        () => prisma.notificationOutbox.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.stockReservation.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.incompleteBundleReport.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.materialRequestPick.deleteMany({ where: { requestId: { in: rIds } } }),
        () => prisma.task.deleteMany({ where: { OR: [{ assigneeId: { in: users } }, { createdById: { in: users } }] } }),
        () => prisma.inventoryMovement.deleteMany({ where: { bundleId: { in: bIds } } }),
        () => prisma.materialRequestLine.deleteMany({ where: { requestId: { in: rIds } } }),
        () => prisma.materialRequest.deleteMany({ where: { id: { in: rIds } } }),
        () => prisma.bundle.deleteMany({ where: { id: { in: bIds } } }),
        () => prisma.stockLot.deleteMany({ where: { referenceId: ids.ref } }),
        () => prisma.supplier.deleteMany({ where: { id: { in: [ids.n1, ids.cn] } } }),
        () => prisma.auditEvent.deleteMany({ where: { userId: { in: users } } }),
        () => prisma.user.deleteMany({ where: { id: { in: users } } }),
        () => prisma.reference.deleteMany({ where: { id: ids.ref } }),
        () => prisma.finish.deleteMany({ where: { id: { in: [ids.finishA, ids.finishB, ids.finishC, ids.finishD, ids.finishE, ...finishes].filter(Boolean) } } }),
        () => prisma.rack.deleteMany({ where: { id: ids.rack } }),
        () => prisma.aisle.deleteMany({ where: { id: ids.aisle } }),
        () => prisma.inventoryLocation.deleteMany({ where: { id: { in: [ids.bodega, ids.store] } } }),
        () => prisma.branch.deleteMany({ where: { id: { in: [ids.b116, ids.b7] } } }),
      ];
      for (const step of steps) await step();
    }
    await app?.close();
  });

  const s = {} as Record<string, string>;

  it('sending assigns and reserves whole closed bundles (biggest first); without enough closed bundles it is refused; workers take turns', async () => {
    const workers = (await http().get(`/material-requests/workers?sourceLocationId=${ids.bodega}`).set(as('SALES')).expect(200)).body as { workers: { id: string }[]; next: { id: string } };
    expect(workers.workers.map((w) => w.id)).toEqual([U.W1, U.W2]);
    expect(workers.next.id).toBe(U.W1);
    const a1 = await register(20);
    const a2 = await register(20);
    const b1 = await register(15, 'NATIONAL', ids.finishB);
    // Loose profiles never travel: an opened bundle is not counted.
    const opened = await register(9);
    await http().post(`/inventory/bundles/${opened.id}/open`).set(as('ADMIN')).send({ operationKey: randomUUID() }).expect(201);
    const closedA = (await http().get(`/material-requests/closed-stock?sourceLocationId=${ids.bodega}&referenceId=${ids.ref}&finishId=${ids.finishA}&origin=NATIONAL`).set(as('SALES')).expect(200)).body;
    expect(closedA).toEqual({ bundles: 2, profiles: 40 });
    await http().get(`/material-requests/closed-stock?sourceLocationId=${ids.bodega}&referenceId=${ids.ref}&finishId=${ids.finishA}&origin=NATIONAL`).set(as('W1')).expect(403);

    const key = randomUUID();
    const first = (await send({ operationKey: key, notes: 'Para la vitrina' }).expect(201)).body as RequestBody;
    expect(first).toMatchObject({ status: 'SENT', assignee: { id: U.W1 }, totals: { requested: 30, prepared: 0, shipped: 0, bundles: 0 } });
    expect(first.number).toMatch(/^SM-\d{6}$/);
    // 30 needs both bundles of 20 (no single one covers it): 40 travel.
    expect(first.lines[0]).toMatchObject({ requested: 30, assigned: 40, unassigned: 0 });
    const byId = (x: (string | number | boolean)[], y: (string | number | boolean)[]) => String(x[0]).localeCompare(String(y[0]));
    expect(first.lines[0].bundles.map((b) => [b.bundleId, b.quantity, b.read]).sort(byId)).toEqual([[a1.id, 20, false], [a2.id, 20, false]].sort(byId));
    expect(first.can.ship).toBe(false);
    expect(await active({ materialRequestLine: { requestId: first.id } })).toBe(40);
    expect((await send({ operationKey: key, notes: 'Para la vitrina' }).expect(201)).body.id).toBe(first.id);
    // The same key with another quantity is not answered as saved.
    expect((await send({ operationKey: key, notes: 'Para la vitrina', lines: [line(29)] }).expect(409)).body.message).toMatch(/con otros datos: la solicitud SM-/);

    // Nothing closed left of that material: refused, nothing created.
    const before = await prisma.materialRequest.count({ where: { createdById: U.SALES } });
    expect((await send({}).expect(409)).body.message).toMatch(/no hay paquetes cerrados disponibles/);
    const a3 = await register(30);
    const a4 = await register(50);
    expect((await send({ lines: [line(90)] }).expect(409)).body.message).toMatch(/solo hay 80 perfiles en paquetes cerrados disponibles; pide como máximo 80/);
    expect(await prisma.materialRequest.count({ where: { createdById: U.SALES } })).toBe(before);
    // One bundle covers 25: the smallest one that does (30, not 50).
    const second = (await send({ lines: [line(25)] }).expect(201)).body as RequestBody;
    expect(second.lines[0].bundles.map((b) => b.bundleId)).toEqual([a3.id]);
    const third = (await send({ lines: [line(5, { finishId: ids.finishB })] }).expect(201)).body as RequestBody;
    expect(third.lines[0].bundles.map((b) => b.bundleId)).toEqual([b1.id]);
    expect([second.assignee.id, third.assignee.id]).toEqual([U.W2, U.W1]);
    Object.assign(s, { a: first.id, b: second.id, c: third.id, a1: a1.id, a2: a2.id, epc1: a1.epc, epc2: a2.epc, epc3: a3.epc, a4: a4.id, epc4: a4.epc, opened: opened.id });
    // No movement yet; each worker has its task and notice.
    expect(await prisma.inventoryMovement.count({ where: { materialRequestId: { in: [first.id, second.id, third.id] } } })).toBe(0);
    expect(await prisma.task.findFirstOrThrow({ where: { materialRequestId: first.id } })).toMatchObject({ kind: 'MATERIAL_REQUEST', assigneeId: U.W1, completedAt: null });
    expect(await prisma.notificationOutbox.count({ where: { userId: U.W1, kind: 'material-request-assigned' } })).toBe(2);
  });

  it('refuses a wrong source or destination, repeated lines, a worker of another place and other roles', async () => {
    expect((await send({ destinationLocationId: ids.bodega, sourceLocationId: ids.store }).expect(400)).body.message).toMatch(/bodega activa/);
    expect((await send({ destinationLocationId: ids.bodega }).expect(400)).body.message).toMatch(/almacén activo/);
    expect((await send({ lines: [line(5), line(6)] }).expect(400)).body.message).toMatch(/repite el material/);
    expect((await send({ assigneeId: U.STORE }).expect(400)).body.message).toMatch(/bodeguero activo/);
    await send({ lines: [line(0)] }).expect(400);
    await send({}, 'W1').expect(403);
    // Another seller does not see it.
    await http().get(`/material-requests/${s.a}`).set(as('SALES2')).expect(404);
    expect(((await http().get('/material-requests').set(as('SALES2')).expect(200)).body.items as unknown[]).length).toBe(0);
  });

  it('Sales changes the worker (e.g. absent); only the assigned worker reads', async () => {
    const moved = (await http().post(`/material-requests/${s.a}/assignee`).set(as('SALES')).send({ assigneeId: U.W2 }).expect(200)).body as RequestBody;
    expect(moved.assignee.id).toBe(U.W2);
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: s.a, kind: 'MATERIAL_REQUEST' } })).assigneeId).toBe(U.W2);
    await http().post(`/material-requests/${s.a}/assignee`).set(as('SALES2')).send({ assigneeId: U.W1 }).expect(404);
    expect((await pick(s.a, { epc: s.epc1 }, 'W1').expect(403)).body.message).toMatch(/bodeguero asignado/);
  });

  it('reading an assigned bundle; what does not serve only warns; a card refuses a chip of another line; the exit needs every one', async () => {
    // Another colour, one reserved for another request and an opened one.
    const free = await register(10, 'NATIONAL', ids.finishB);
    const other = (await get(s.b)).number;
    const openedEpc = (await prisma.bundle.findUniqueOrThrow({ where: { id: s.opened } })).epc;
    for (const [chip, reason] of [[free.epc, /No coincide/], [s.epc3, new RegExp(`reservado para la solicitud ${other}`)], [openedEpc, /no está cerrado/]] as const) {
      expect((await pick(s.a, { epc: chip }, 'W2').expect(409)).body.message).toMatch(reason);
    }
    expect(await active({ materialRequestLine: { requestId: s.a } })).toBe(40);
    await pick(s.a, { epc: 'NOEXISTE' + S }, 'W2').expect(404);
    // Loose profiles are not taken any more (no chip, no bundle id).
    await pick(s.a, { bundleId: s.opened }, 'W2').expect(400);
    expect(await prisma.materialRequestPick.count({ where: { requestId: s.a } })).toBe(0);

    const first = (await pick(s.a, { epc: s.epc1.toLowerCase() }, 'W2').expect(200)).body as { message: string; request: RequestBody };
    expect(first.message).toMatch(/Coincide.*Faltan 1 paquete por leer/);
    expect(first.request).toMatchObject({ status: 'PREPARING', totals: { prepared: 20 } });
    expect(first.request.can.ship).toBe(false);
    // Still one reservation of the whole bundle.
    expect(await active({ bundleId: s.a1 })).toBe(20);
    expect((await pick(s.a, { epc: s.epc1 }, 'W2').expect(200)).body.message).toMatch(/ya está leído/);
    expect((await http().post(`/material-requests/${s.a}/ship`).set(as('W2')).send({ operationKey: randomUUID() }).expect(400)).body.message).toMatch(
      new RegExp(`Faltan por leer 1 paquete asignado: ${s.epc2}`),
    );
    // Undoing a reading keeps the bundle assigned.
    await http().post(`/material-requests/${s.a}/picks/${first.request.picks[0].id}/remove`).set(as('W2')).expect(200);
    expect(await active({ bundleId: s.a1 })).toBe(20);
    expect((await get(s.a)).status).toBe('SENT');
    await pick(s.a, { epc: s.epc1 }, 'W2').expect(200);
    const done = (await pick(s.a, { epc: s.epc2 }, 'W2').expect(200)).body as { message: string; request: RequestBody };
    expect(done.message).toMatch(/Renglón completo/);
    expect(done.request.lines[0]).toMatchObject({ requested: 30, prepared: 40, pending: 0 });
    expect(done.request.can.ship).toBe(true);

    // Two lines: the card of line 1 refuses the bundle of line 2.
    const extraA = await register(12);
    const extraB = await register(7, 'NATIONAL', ids.finishB);
    const two = (await send({ lines: [line(12), line(7, { finishId: ids.finishB })] }).expect(201)).body as RequestBody;
    const worker = two.assignee.id === U.W1 ? 'W1' : 'W2';
    expect((await pick(two.id, { epc: extraB.epc, lineId: two.lines[0].id }, worker).expect(409)).body.message).toMatch(/es del renglón 2/);
    await pick(two.id, { epc: extraA.epc, lineId: two.lines[0].id }, worker).expect(200);
    s.two = two.id;
  });

  it('any free closed bundle of the same reference and colour serves: it replaces the assigned ones it covers', async () => {
    const finish = (await prisma.finish.create({ data: { code: `MR-ANY-${S}`, description: `Cualquiera ${S}` } })).id;
    finishes.push(finish);
    const of = (quantity: number) => register(quantity, 'NATIONAL', finish);
    const [a, b] = [await of(20), await of(20)];
    const asked = (await send({ lines: [line(40, { finishId: finish })] }).expect(201)).body as RequestBody;
    const worker = asked.assignee.id === U.W1 ? 'W1' : 'W2';
    const reserved = async () => (await get(asked.id)).lines[0];
    const held = async () => Promise.all([a, b, same, small, big].map(async (x) => active({ bundleId: x.id })));
    const [same, small, big] = [await of(20), await of(5), await of(50)];

    // Same size: takes the place of one of the assigned.
    const first = (await pick(asked.id, { epc: same.epc, lineId: asked.lines[0].id }, worker).expect(200)).body as { message: string; request: RequestBody };
    expect(first.message).toMatch(/Reemplaza a .*queda libre.*Faltan 1 paquete/);
    expect(first.request.lines[0]).toMatchObject({ prepared: 20, assigned: 40, unassigned: 0 });
    expect(first.request.can.ship).toBe(false);
    expect((await pick(asked.id, { epc: same.epc }, worker).expect(200)).body.message).toMatch(/ya está leído/);

    // Smaller: what is missing keeps its assigned bundle.
    const second = (await pick(asked.id, { epc: small.epc }, worker).expect(200)).body as { message: string; request: RequestBody };
    expect(second.message).not.toMatch(/Reemplaza/);
    expect(second.request.lines[0]).toMatchObject({ prepared: 25, assigned: 45 });

    // Undone, it stays assigned; a bigger one covers all and says the excess.
    const smallPick = second.request.picks.find((p) => p.bundle.id === small.id)!;
    await http().post(`/material-requests/${asked.id}/picks/${smallPick.id}/remove`).set(as(worker)).expect(200);
    const third = (await pick(asked.id, { epc: big.epc }, worker).expect(200)).body as { message: string; request: RequestBody };
    expect(third.message).toMatch(/Renglón completo.*Van 30 perfiles más/);
    expect(third.request.can.ship).toBe(true);
    expect(await reserved()).toMatchObject({ prepared: 70, assigned: 70 });
    expect(await held()).toEqual([0, 0, 20, 0, 50]);

    // Enough already: one more is not added.
    expect((await pick(asked.id, { epc: a.epc }, worker).expect(409)).body.message).toMatch(/Ya están leídas/);
    await http().post(`/material-requests/${asked.id}/ship`).set(as(worker)).send({ operationKey: randomUUID() }).expect(200);
    const at = async (x: { id: string }) => (await prisma.bundle.findUniqueOrThrow({ where: { id: x.id } })).inventoryLocationId;
    expect([await at(same), await at(big), await at(a), await at(b), await at(small)]).toEqual([ids.store, ids.store, ids.bodega, ids.bodega, ids.bodega]);
    expect(await ledgerProblems(prisma, [a, b, same, small, big].map((x) => x.id))).toEqual([]);

    // Two requests for the same free bundle at once: only one gets it.
    const r1 = (await send({ lines: [line(20, { finishId: finish })] }).expect(201)).body as RequestBody;
    const r2 = (await send({ lines: [line(20, { finishId: finish })] }).expect(201)).body as RequestBody;
    const loose = await of(20);
    const race = await Promise.all([r1, r2].map((r) => pick(r.id, { epc: loose.epc }, r.assignee.id === U.W1 ? 'W1' : 'W2')));
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await active({ bundleId: loose.id })).toBe(20);
    for (const r of [r1, r2]) await http().post(`/material-requests/${r.id}/cancel`).set(as('SALES')).send({ reason: 'Fin de la prueba' }).expect(200);
  });

  // Testers, 23/12/2026: a reading by mistake, taken back, left its bundle
  // assigned; the request then asked to read a bundle nobody needed.
  describe('a mistaken reading never leaves the request stuck', () => {
    const setup = async (quantity: number, sizes: number[]) => {
      const finish = (await prisma.finish.create({ data: { code: `MR-ERR${finishes.length}-${S}`, description: `Error ${finishes.length} ${S}` } })).id;
      finishes.push(finish);
      const of = (size: number) => register(size, 'NATIONAL', finish);
      const assigned = [];
      for (const size of sizes) assigned.push(await of(size));
      const asked = (await send({ lines: [line(quantity, { finishId: finish })] }).expect(201)).body as RequestBody;
      const worker = asked.assignee.id === U.W1 ? 'W1' : 'W2';
      const now = () => get(asked.id, worker);
      return {
        id: asked.id,
        of,
        assigned,
        now,
        read: async (bundle: { epc: string }) => {
          const res = await pick(asked.id, { epc: bundle.epc }, worker);
          expect(res.status, JSON.stringify(res.body.message)).toBe(200);
          return res.body as { message: string; request: RequestBody };
        },
        undo: async (bundle: { id: string }) => {
          const row = (await now()).picks.find((p) => p.bundle.id === bundle.id)!;
          return (await http().post(`/material-requests/${asked.id}/picks/${row.id}/remove`).set(as(worker)).expect(200)).body as RequestBody;
        },
        ship: () => http().post(`/material-requests/${asked.id}/ship`).set(as(worker)).send({ operationKey: randomUUID() }).expect(200),
        at: async (bundle: { id: string }) => (await prisma.bundle.findUniqueOrThrow({ where: { id: bundle.id } })).inventoryLocationId,
      };
    };

    it('a smaller one read and taken back is free again; the assigned one completes the line', async () => {
      const r = await setup(37, [37]);
      const [right] = r.assigned;
      const wrong = await r.of(4);
      await r.read(wrong);
      const undone = await r.undo(wrong);
      expect(undone.status).toBe('SENT');
      expect(undone.lines[0].bundles.map((b) => b.epc)).toEqual([right.epc]);
      expect(await active({ bundleId: wrong.id })).toBe(0);
      const done = await r.read(right);
      expect(done.message).toMatch(/Renglón completo/);
      expect(done.request.can.ship).toBe(true);
      await r.ship();
      expect([await r.at(right), await r.at(wrong)]).toEqual([ids.store, ids.bodega]);
      expect(await ledgerProblems(prisma, [right.id, wrong.id])).toEqual([]);
    });

    it('small ones first, then the assigned one that covers all: the small ones can be taken back and none is asked again', async () => {
      const r = await setup(10, [10]);
      const [right] = r.assigned;
      const [x, y] = [await r.of(4), await r.of(4)];
      await r.read(x);
      await r.read(y);
      const full = await r.read(right);
      expect(full.message).toMatch(/Van 8 perfiles más/);
      expect(full.request.can.ship).toBe(true);
      await r.undo(x);
      const last = await r.undo(y);
      expect(last.lines[0]).toMatchObject({ prepared: 10, assigned: 10 });
      expect(last.can.ship).toBe(true);
      expect([await active({ bundleId: x.id }), await active({ bundleId: y.id })]).toEqual([0, 0]);
      await r.ship();
      expect([await r.at(right), await r.at(x), await r.at(y)]).toEqual([ids.store, ids.bodega, ids.bodega]);
    });

    it('a bigger one that replaced the assigned stays suggested when taken back, and another one can take its place', async () => {
      const r = await setup(40, [20, 20]);
      const big = await r.of(50);
      await r.read(big);
      const undone = await r.undo(big);
      expect(undone.lines[0]).toMatchObject({ prepared: 0, assigned: 50, unassigned: 0 });
      expect(undone.can.ship).toBe(false);
      // The two first ones, free since the big one was read, serve again.
      expect((await r.read(r.assigned[0])).request.can.ship).toBe(false);
      const done = await r.read(r.assigned[1]);
      expect(done.message).toMatch(new RegExp(`Reemplaza a ${big.epc}`));
      expect(done.request.can.ship).toBe(true);
      expect(await active({ bundleId: big.id })).toBe(0);
      await r.ship();
    });

    it('any order of readings and corrections ends covered, with nothing extra held', async () => {
      const r = await setup(30, [12, 9, 11]);
      const all = [...r.assigned, await r.of(5), await r.of(7), await r.of(30), await r.of(3)];
      // Repeatable «random» steps.
      let seed = 7;
      const next = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
      for (let step = 0; step < 40; step++) {
        const before = await r.now();
        const unread = all.filter((b) => !before.picks.some((p) => p.bundle.id === b.id));
        if (before.picks.length > 0 && (before.can.ship || next(3) === 0)) await r.undo(before.picks[next(before.picks.length)].bundle);
        else await r.read(unread[next(unread.length)]);
        const [state] = (await r.now()).lines;
        const left = state.bundles.filter((b) => !b.read);
        const info = JSON.stringify({ step, state });
        expect(state.assigned, info).toBeGreaterThanOrEqual(30);
        if (state.prepared >= 30) expect(left, info).toEqual([]);
        // Without any of the suggested ones the line would be short.
        else expect(state.assigned - Math.min(...left.map((b) => b.quantity)), info).toBeLessThan(30);
        expect(await active({ materialRequestLine: { requestId: r.id } }), info).toBe(state.assigned);
      }
      for (let guard = 0; guard < 8 && !(await r.now()).can.ship; guard++) {
        const suggested = (await r.now()).lines[0].bundles.find((b) => !b.read)!;
        await r.read({ epc: suggested.epc });
      }
      await r.ship();
      expect(await active({ bundleId: { in: all.map((b) => b.id) } })).toBe(0);
      expect(await ledgerProblems(prisma, all.map((b) => b.id))).toEqual([]);
    });
  });

  it('the shipment transfers each bundle to the store once, closed as it was; a repeated confirmation changes nothing', async () => {
    const key = randomUUID();
    const [one, two] = await Promise.all([
      http().post(`/material-requests/${s.a}/ship`).set(as('W2')).send({ operationKey: key }),
      http().post(`/material-requests/${s.a}/ship`).set(as('W2')).send({ operationKey: key }),
    ]);
    expect([one.status, two.status]).toEqual([200, 200]);
    const shipped = await get(s.a);
    expect(shipped).toMatchObject({ status: 'SHIPPED', totals: { requested: 30, prepared: 40, shipped: 40, bundles: 2 } });
    await http().post(`/material-requests/${s.a}/ship`).set(as('W2')).send({ operationKey: key }).expect(200);
    expect((await http().post(`/material-requests/${s.a}/ship`).set(as('W2')).send({ operationKey: randomUUID() }).expect(409)).body.message).toMatch(/ya fue despachada/);
    for (const id of [s.a1, s.a2]) {
      const bundle = await prisma.bundle.findUniqueOrThrow({ where: { id } });
      // A closed bundle arrives closed (17/12/2026).
      expect(bundle).toMatchObject({ inventoryLocationId: ids.store, rackId: null, quantity: 20, openedAt: null });
      const moves = await prisma.inventoryMovement.findMany({ where: { bundleId: id, materialRequestId: s.a } });
      expect(moves.map((m) => m.type)).toEqual(['TRANSFER']);
      // Available at the store from the shipment (no reservation left).
      expect(await active({ bundleId: id })).toBe(0);
    }
    expect(await prisma.stockReservation.count({ where: { materialRequestLine: { requestId: s.a }, status: 'CONSUMED' } })).toBe(2);
    expect(await ledgerProblems(prisma, [s.a1, s.a2])).toEqual([]);
    // Tasks: preparation done; reception for the store's staff. Notices to the store and the requester.
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: s.a, kind: 'MATERIAL_REQUEST' } })).completedAt).not.toBeNull();
    const reception = await prisma.task.findFirstOrThrow({ where: { materialRequestId: s.a, kind: 'MATERIAL_RECEPTION' } });
    expect(reception).toMatchObject({ assigneeId: U.STORE, completedAt: null });
    expect(reception.description).toMatch(/completos como estaban/);
    expect(await prisma.notificationOutbox.count({ where: { dedupeKey: { startsWith: `material-request-shipped:${s.a}` }, userId: { in: [U.STORE, U.SALES] } } })).toBe(2);
    // The generic route cannot close these tasks.
    await http().patch(`/tasks/${reception.id}/complete`).set(as('STORE')).expect(409);
  });

  it('the store marks it received (with a note); only its staff or ADMIN', async () => {
    await http().post(`/material-requests/${s.a}/receive`).set(as('W1')).send({}).expect(403);
    const received = (await http().post(`/material-requests/${s.a}/receive`).set(as('STORE')).send({ note: 'Llegó completo' }).expect(200)).body as RequestBody & {
      receptionNote: string;
      receivedBy: { id: string };
    };
    expect(received).toMatchObject({ status: 'RECEIVED', receptionNote: 'Llegó completo', receivedBy: { id: U.STORE } });
    await http().post(`/material-requests/${s.a}/receive`).set(as('STORE')).send({}).expect(200);
    // What is noticed after marking it is added, once, and the requester is told.
    await http().post(`/material-requests/${s.a}/receive`).set(as('W1')).send({ note: 'De otro' }).expect(403);
    for (let i = 0; i < 2; i += 1) {
      const late = (await http().post(`/material-requests/${s.a}/receive`).set(as('STORE')).send({ note: 'Faltan 2 perfiles' }).expect(200)).body;
      expect(late).toMatchObject({ status: 'RECEIVED', receptionNote: 'Llegó completo · Faltan 2 perfiles' });
    }
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: s.a, kind: 'MATERIAL_RECEPTION' } })).completedAt).not.toBeNull();
    expect(await prisma.notificationOutbox.count({ where: { kind: 'material-request-received', userId: U.SALES } })).toBe(2);
  });

  it('a request sent before 18/12/2026 (no assigned bundles) gets them when its worker opens it, once', async () => {
    // As an old request: it required an origin and had no reservations.
    await prisma.materialRequestLine.updateMany({ where: { requestId: s.b }, data: { origin: 'NATIONAL' } });
    await prisma.stockReservation.deleteMany({ where: { materialRequestLine: { requestId: s.b } } });
    const old = await get(s.b, 'W2');
    expect(old.lines[0]).toMatchObject({ assigned: 0, unassigned: 25, bundles: [] });
    await http().post(`/material-requests/${s.b}/assign`).set(as('W1')).expect(403);
    const assigned = (await http().post(`/material-requests/${s.b}/assign`).set(as('W2')).expect(200)).body as RequestBody;
    expect(assigned.lines[0]).toMatchObject({ assigned: 30, unassigned: 0 });
    expect(assigned.lines[0].bundles.map((b) => b.epc)).toEqual([s.epc3]);
    await http().post(`/material-requests/${s.b}/assign`).set(as('W2')).expect(200);
    expect(await active({ materialRequestLine: { requestId: s.b } })).toBe(30);
  });

  describe('assigned bundles corrected or opened meanwhile', () => {
    const material = async () => {
      const finish = (await prisma.finish.create({ data: { code: `MRX${finishes.length}-${S}` } })).id;
      finishes.push(finish);
      const bundle = await register(41, 'NATIONAL', finish);
      const request = (await send({ assigneeId: U.W1, lines: [{ referenceId: ids.ref, finishId: finish, quantity: 40 }] }).expect(201)).body as RequestBody;
      return { bundle, request, finish };
    };
    const adjust = (id: string, quantity: number) => http().post(`/inventory/bundles/${id}/adjustments`).set(as('ADMIN')).send({ operationKey: randomUUID(), type: 'ADJUSTMENT_IN', quantity, reason: 'Conteo' });

    it.each(['before', 'after'])('a count corrected %s reading it travels whole, and the extra is never sold apart', async (when) => {
      const { bundle, request } = await material();
      if (when === 'after') await pick(request.id, { epc: bundle.epc }, 'W1').expect(200);
      await adjust(bundle.id, 2).expect(201);
      expect(await active({ bundleId: bundle.id })).toBe(43);
      if (when === 'before') await pick(request.id, { epc: bundle.epc }, 'W1').expect(200);
      expect(await get(request.id)).toMatchObject({ totals: { prepared: 43 }, can: { cancel: true } });
      await http().post(`/material-requests/${request.id}/ship`).set(as('W1')).send({ operationKey: randomUUID() }).expect(200);
      expect(await prisma.bundle.findUniqueOrThrow({ where: { id: bundle.id } })).toMatchObject({ quantity: 43, inventoryLocationId: ids.store });
      expect(await active({ bundleId: bundle.id })).toBe(0);
      expect(await ledgerProblems(prisma, [bundle.id])).toEqual([]);
    });

    it('one adjusted by the previous version is read again, whole', async () => {
      const { bundle, request } = await material();
      await adjust(bundle.id, 2).expect(201);
      await prisma.stockReservation.updateMany({ where: { bundleId: bundle.id }, data: { quantity: 41 } });
      await pick(request.id, { epc: bundle.epc }, 'W1').expect(200);
      expect(await active({ bundleId: bundle.id })).toBe(43);
      await http().post(`/material-requests/${request.id}/ship`).set(as('W1')).send({ operationKey: randomUUID() }).expect(200);
    });

    it('an assigned bundle is not opened until the request leaves or is cancelled', async () => {
      const { bundle, request } = await material();
      const open = () => http().post(`/inventory/bundles/${bundle.id}/open`).set(as('W1')).send({ operationKey: randomUUID() });
      expect((await open().expect(409)).body.message).toContain(request.number);
      expect((await prisma.bundle.findUniqueOrThrow({ where: { id: bundle.id } })).openedAt).toBeNull();
      await http().post(`/material-requests/${request.id}/cancel`).set(as('SALES')).send({ reason: 'Ya no' }).expect(200);
      await open().expect(201);
    });
  });

  it('only the administrator sees origin and supplier of the stock', async () => {
    const bundle = await register(3, 'NATIONAL', ids.finishB);
    const lot = async (path: string, who: string) => (await http().get(path).set(as(who)).expect(200)).body;
    for (const who of ['SALES', 'W1']) {
      for (const path of [`/inventory/bundles/${bundle.id}`, `/inventory/bundles/epc/${bundle.epc}`]) {
        expect((await lot(path, who)).lot).toMatchObject({ code: expect.any(String), origin: null, supplier: null });
      }
      const list = await lot(`/inventory/bundles?referenceId=${ids.ref}&finishId=${ids.finishB}`, who);
      expect(list.items.every((b: { lot: { origin: unknown; supplier: unknown } }) => b.lot.origin === null && b.lot.supplier === null)).toBe(true);
      const read = (await http().post('/inventory/bundles/lookup').set(as(who)).send({ epcs: [bundle.epc] }).expect(200)).body;
      expect(read.bundles[0].lot).toMatchObject({ origin: null, supplier: null });
      await http().get(`/inventory/bundles?supplierId=${ids.n1}`).set(as(who)).expect(403);
      await http().get('/inventory/bundles?origin=NATIONAL').set(as(who)).expect(403);
      const stock = (await lot(`/sales/availability?referenceId=${ids.ref}&finishId=${ids.finishB}`, who)) as { origin: null; supplier: null; available: number }[];
      expect(stock).toHaveLength(1);
      expect(stock[0]).toMatchObject({ origin: null, supplier: null });
      const [full] = (await lot(`/sales/availability?referenceId=${ids.ref}&finishId=${ids.finishB}`, 'ADMIN')) as { available: number }[];
      expect(stock[0].available).toBe(full.available);
    }
    await http().get('/suppliers').set(as('SALES')).expect(403);
    expect((await lot(`/inventory/bundles/${bundle.id}`, 'ADMIN')).lot).toMatchObject({ origin: 'NATIONAL', supplier: { id: ids.n1 } });
    expect((await lot(`/sales/availability?referenceId=${ids.ref}&finishId=${ids.finishB}`, 'ADMIN'))[0]).toMatchObject({ origin: 'NATIONAL', supplier: { id: ids.n1 } });
    // The warehouse still says it when it registers.
    expect((await lot('/suppliers', 'W1')).some((x: { id: string }) => x.id === ids.n1)).toBe(true);
  });

  it('any origin serves; only the administrator requires one', async () => {
    ids.finishE = (await prisma.finish.create({ data: { code: `MR-E-${S}`, description: 'Prueba origen' } })).id;
    const national = await register(12, 'NATIONAL', ids.finishE);
    const asked = (extra: object = {}) => ({ lines: [line(12, { finishId: ids.finishE, ...extra })] });
    // The administrator asks for China: there is none.
    expect((await send(asked({ origin: 'CHINA' }), 'ADMIN').expect(409)).body.message).toMatch(/no hay paquetes cerrados disponibles/);
    // From a seller it is ignored (an application not updated yet sends it).
    const got = (await send(asked({ origin: 'CHINA', supplierId: ids.cn })).expect(201)).body as RequestBody & { lines: { origin: string | null }[] };
    expect(got.lines[0].bundles.map((b) => b.bundleId)).toEqual([national.id]);
    expect(got.lines[0].origin).toBeNull();
    expect(await prisma.materialRequestLine.findFirstOrThrow({ where: { requestId: got.id } })).toMatchObject({ origin: null, supplierId: null, supplierName: null });
    const worker = Object.entries(U).find(([, id]) => id === got.assignee.id)![0];
    expect((await pick(got.id, { epc: national.epc }, worker).expect(200)).body.message).toMatch(/^Coincide/);
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: got.id } })).description).not.toMatch(/China|Nacional/);
  });

  it('a line is taken out only without closed bundles (material in bundles without chip); with every line out the request is cancelled', async () => {
    // Two colours of their own, so no other closed bundle of them exists.
    ids.finishC = (await prisma.finish.create({ data: { code: `MR-C-${S}`, description: 'Bronce' } })).id;
    ids.finishD = (await prisma.finish.create({ data: { code: `MR-D-${S}`, description: 'Champaña' } })).id;
    const c1 = await register(5, 'NATIONAL', ids.finishC);
    const d1 = await register(6, 'NATIONAL', ids.finishD);
    const req = (await send({ lines: [line(5, { finishId: ids.finishC }), line(6, { finishId: ids.finishD })] }).expect(201)).body as RequestBody;
    const [first, second] = req.lines;
    expect([first.bundles.map((b) => b.bundleId), second.bundles.map((b) => b.bundleId)]).toEqual([[c1.id], [d1.id]]);
    // As an old request: line 2 got no bundle.
    await prisma.stockReservation.deleteMany({ where: { materialRequestLineId: second.id } });
    const worker = req.assignee.id === U.W1 ? 'W1' : 'W2';
    const other = worker === 'W1' ? 'W2' : 'W1';
    const remove = (lineId: string, body: object = {}, who = worker) => http().post(`/material-requests/${req.id}/lines/${lineId}/remove`).set(as(who)).send(body);
    expect((await remove(first.id).expect(409)).body.message).toMatch(/tiene paquetes asignados/);
    // A closed bundle of it is still in the warehouse: not removable.
    expect((await remove(second.id).expect(409)).body.message).toMatch(/Ya hay paquetes cerrados de ese material/);
    await http().post(`/inventory/bundles/${d1.id}/open`).set(as('ADMIN')).send({ operationKey: randomUUID() }).expect(201);
    await remove(second.id, {}, other).expect(403);
    await remove(second.id, {}, 'SALES').expect(403);
    const out = (await remove(second.id, { note: 'Está en la estiba de sin chip' }).expect(200)).body as { message: string; request: RequestBody & { status: string; lines: { removedLine: { note: string | null } | null; unassigned: number }[] } };
    expect(out.message).toMatch(/Renglón 2 quitado de la solicitud \(paquetes sin chip\)/);
    expect(out.request.status).toBe('SENT');
    expect(out.request.lines[1]).toMatchObject({ removedLine: { note: 'Está en la estiba de sin chip' }, unassigned: 0 });
    // Without a reviewer in the setting, the task goes to the requester.
    const task = await prisma.task.findFirstOrThrow({ where: { kind: 'INCOMPLETE_BUNDLE', title: `Renglón quitado en ${req.number}: paquetes sin chip` } });
    expect(task.assigneeId).toBe(U.SALES);
    expect(task.description).toMatch(/Renglón 2: .*pedidas 6 tiras\. En Bodega 116 no hay paquetes cerrados con chip de ese material: está en paquetes sin chip\. Nota: Está en la estiba/);
    expect(await prisma.notificationOutbox.count({ where: { userId: U.SALES, kind: 'material-request-line-removed' } })).toBe(1);
    expect((await remove(second.id).expect(200)).body.message).toMatch(/ya estaba quitado/);
    // The assignment does not fill it again.
    const again = (await http().post(`/material-requests/${req.id}/assign`).set(as(worker)).expect(200)).body as RequestBody;
    expect(again.lines[1].bundles).toEqual([]);
    // Line 1 the same way: nothing left, the request is cancelled.
    await prisma.stockReservation.deleteMany({ where: { materialRequestLineId: first.id } });
    await http().post(`/inventory/bundles/${c1.id}/open`).set(as('ADMIN')).send({ operationKey: randomUUID() }).expect(201);
    const last = (await remove(first.id).expect(200)).body as { message: string; request: RequestBody & { status: string; cancelReason: string } };
    expect(last.message).toMatch(/la solicitud se canceló/);
    expect(last.request).toMatchObject({ status: 'CANCELLED', cancelReason: 'Sin paquetes cerrados para ningún renglón' });
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: req.id, kind: 'MATERIAL_REQUEST' } })).cancelledAt).not.toBeNull();
    expect(await prisma.notificationOutbox.count({ where: { userId: U.SALES, kind: 'material-request-cancelled', dedupeKey: { startsWith: `material-request-cancelled:${req.id}` } } })).toBe(1);
    await remove(first.id).expect(409);
    // The database keeps who and when together.
    await expect(prisma.materialRequestLine.update({ where: { id: first.id }, data: { removedById: null } })).rejects.toThrow();
  });

  it('cancelling before the shipment releases the assigned bundles; nothing can be read afterwards', async () => {
    const view = await get(s.c);
    const [bundle] = view.lines[0].bundles;
    expect(await active({ bundleId: bundle.bundleId })).toBe(15);
    await http().post(`/material-requests/${s.c}/cancel`).set(as('SALES')).send({ reason: '' }).expect(400);
    const cancelled = (await http().post(`/material-requests/${s.c}/cancel`).set(as('SALES')).send({ reason: 'El cliente desistió' }).expect(200)).body as RequestBody;
    expect(cancelled.status).toBe('CANCELLED');
    expect(await active({ bundleId: bundle.bundleId })).toBe(0);
    expect((await prisma.task.findFirstOrThrow({ where: { materialRequestId: s.c } })).cancelledAt).not.toBeNull();
    await pick(s.c, { epc: bundle.epc }, 'W1').expect(409);
    await http().post(`/material-requests/${s.a}/cancel`).set(as('SALES')).send({ reason: 'Tarde' }).expect(409);
    for (const id of [s.b, s.two]) await http().post(`/material-requests/${id}/cancel`).set(as('SALES')).send({ reason: 'Fin de la prueba' }).expect(200);
    // The database refuses a reservation without a need or with two.
    await expect(prisma.stockReservation.create({ data: { bundleId: bundle.bundleId, quantity: 1, createdById: U.ADMIN } })).rejects.toThrow();
  });
});

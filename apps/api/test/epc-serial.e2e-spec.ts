import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Serialized chips remarked from the packing list: the EPC says reference,
// color, origin, profiles per package, print date and consecutive. The code
// tables translate it; a chip that names its material fully is registered
// only as that material. Factory chips keep the manual registration.
describe('Serialized EPC (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const hex = (bytes: number) => randomBytes(bytes).toString('hex').toUpperCase();
  // Codes of this run: a reference named by its code without leading zeros,
  // one with a chip code of its own (like S351 → 00E351), a color and an origin.
  const plainCode = `A${hex(2).slice(0, 3)}`; // e.g. A3F9 → chip 00A3F9
  const ownChip = `E${hex(2)}${hex(1).slice(0, 1)}`.padStart(6, '0').slice(0, 6);
  // Two characters are few: D_ is this suite's and E_ is serialized-batch's, so
  // they never meet each other, the real codes (B1, C1…) nor the unknown FF.
  const colorChip = `D${hex(1).slice(0, 1)}`;
  const originChip = `D${hex(1).slice(0, 1)}`;
  const ids = { plain: '', own: '', finish: '', other: '', loc: '', rack: '', national: '' };
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.97.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const chip = (reference: string, consecutive: number, color = colorChip, origin = originChip, quantity = '006', date = '011226') =>
    `${reference}${color}${origin}${quantity}${date}${String(consecutive).padStart(5, '0')}`;
  const decode = async (epc: string) => (await http().get(`/inventory/epc/${epc}/serial`).set(as('WAREHOUSE')).expect(200)).body.decoded;
  const register = (epc: string, body: Record<string, unknown> = {}) =>
    http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc,
        referenceId: ids.plain,
        finishId: ids.finish,
        quantity: 6,
        inventoryLocationId: ids.loc,
        rackId: ids.rack,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        ...body,
      });

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const [key, role] of [
      ['ADMIN', 'ADMIN'],
      ['WAREHOUSE', 'WAREHOUSE'],
      ['SALES', 'SALES'],
    ] as const) {
      const user = await createTestUser(app, role, `EPCS${S}${key}`);
      H[key] = user.headers;
      U[key] = user.id;
    }
    ids.plain = (await prisma.reference.create({ data: { code: plainCode, stockTracked: true } })).id;
    ids.own = (await prisma.reference.create({ data: { code: `S-${S}`, stockTracked: true } })).id;
    ids.finish = (await prisma.finish.create({ data: { code: `EPCS-${S}`, description: 'P.Black prueba' } })).id;
    ids.other = (await prisma.finish.create({ data: { code: `EPCS2-${S}`, description: 'Silver prueba' } })).id;
    const branch = await prisma.branch.create({ data: { code: `EPCS-${S}`, name: 'Chips' } });
    ids.loc = (await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `EPCS-${S}`, name: 'Bodega chips' } })).id;
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: ids.loc, number: 1 } });
    ids.rack = (await prisma.rack.create({ data: { aisleId: aisle.id, number: 1 } })).id;
    ids.national = (await prisma.supplier.create({ data: { code: `EPCS-${S}`, name: 'Nacional chips', origins: ['NATIONAL'] } })).id;
    // Codes of other runs could collide in the small 2-character space.
    await prisma.finish.updateMany({ where: { epcCode: colorChip }, data: { epcCode: null } });
    await prisma.epcOriginCode.deleteMany({ where: { code: originChip } });
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    if (prisma) {
      // Free the codes for other runs (the bundles keep their references).
      await prisma.finish.updateMany({ where: { id: { in: [ids.finish, ids.other] } }, data: { epcCode: null } });
      await prisma.reference.updateMany({ where: { id: { in: [ids.plain, ids.own] } }, data: { epcCode: null } });
      await prisma.epcOriginCode.deleteMany({ where: { code: originChip } });
    }
    await app?.close();
  });

  it('the administrator keeps the code tables; others only read them', async () => {
    await http().patch(`/catalog/finishes/${ids.finish}`).set(as('WAREHOUSE')).send({ epcCode: colorChip }).expect(403);
    expect((await http().patch(`/catalog/finishes/${ids.finish}`).set(as('ADMIN')).send({ epcCode: colorChip.toLowerCase() }).expect(200)).body.epcCode).toBe(colorChip);
    // A code belongs to one color only; a bad code is refused.
    expect((await http().patch(`/catalog/finishes/${ids.other}`).set(as('ADMIN')).send({ epcCode: colorChip }).expect(409)).body.message).toMatch(/otro color/);
    await http().patch(`/catalog/finishes/${ids.other}`).set(as('ADMIN')).send({ epcCode: 'C' }).expect(400);
    await http().patch(`/catalog/finishes/${ids.other}`).set(as('ADMIN')).send({ epcCode: 'G1' }).expect(400);
    // Reference with a chip code of its own.
    await http().patch(`/catalog/references/${ids.own}`).set(as('ADMIN')).send({ epcCode: ownChip }).expect(200);
    await http().patch(`/catalog/references/${ids.plain}`).set(as('ADMIN')).send({ epcCode: ownChip }).expect(409);
    await http().patch(`/catalog/references/${ids.plain}`).set(as('ADMIN')).send({ epcCode: '00E35' }).expect(400);
    // Origin codes.
    await http().patch(`/catalog/epc-origin-codes/${originChip}`).set(as('WAREHOUSE')).send({ origin: 'CHINA' }).expect(403);
    await http().patch(`/catalog/epc-origin-codes/${originChip}`).set(as('ADMIN')).send({ origin: 'CHINA' }).expect(200);
    await http().patch('/catalog/epc-origin-codes/ZZ').set(as('ADMIN')).send({ origin: 'CHINA' }).expect(400);
    await http().post('/catalog/epc-origin-codes/ZZ/remove').set(as('ADMIN')).send({}).expect(404);
    const origins = (await http().get('/catalog/epc-origin-codes').set(as('SALES')).expect(200)).body as { code: string; origin: string }[];
    expect(origins).toEqual(expect.arrayContaining([{ code: 'B1', origin: 'CHINA', createdAt: expect.any(String), updatedAt: expect.any(String) }]));
  });

  it('decodes a chip: own code first, otherwise the code without leading zeros; reports what is missing', async () => {
    const plain = await decode(chip(`00${plainCode}`, 3));
    expect(plain).toMatchObject({
      serial: { referenceCode: `00${plainCode}`, colorCode: colorChip, originCode: originChip, quantity: 6, arrival: { month: 11, half: 2, year: 2026 }, consecutive: 3 },
      reference: { id: ids.plain, code: plainCode },
      finish: { id: ids.finish },
      origin: 'CHINA',
      problems: [],
    });
    expect((await decode(chip(ownChip, 1))).reference.id).toBe(ids.own);
    // Unknown codes: decoded, with what is missing.
    const unknown = await decode(chip('00FFFF', 1, 'FF', 'FF'));
    expect(unknown).toMatchObject({ reference: null, finish: null, origin: null });
    expect(unknown.problems).toHaveLength(3);
    // Hexadecimal has no T nor U: D is read as T and C as U, for a reference
    // without its own chip code (created after the migration that loads them).
    const digits = String(10000 + (randomBytes(2).readUInt16BE() % 90000));
    const lettered = await prisma.reference.create({ data: { code: `T${digits}`, description: 'Perfil T de prueba' } });
    try {
      expect((await decode(chip(`D${digits}`, 1))).reference).toMatchObject({ id: lettered.id, code: `T${digits}` });
    } finally {
      await prisma.reference.delete({ where: { id: lettered.id } });
    }
    // Factory chips and badly written ones: not serialized.
    expect(await decode('E2806894000050361D5659CA')).toBeNull();
    expect(await decode('001101C5B10080112260E5CA')).toBeNull();
  });

  it('a bulk read tells what each unregistered serialized chip is', async () => {
    const serial = chip(`00${plainCode}`, 4);
    const read = async (who: 'SALES' | 'WAREHOUSE') => (await http().post('/inventory/bundles/lookup').set(as(who)).send({ epcs: [serial, 'E2806894000050361D5659CA'] }).expect(200)).body;
    const body = await read('WAREHOUSE');
    expect(body.missing).toEqual([serial, 'E2806894000050361D5659CA']);
    expect(body.decoded).toHaveLength(1);
    expect(body.decoded[0]).toMatchObject({ epc: serial, reference: { code: plainCode }, origin: 'CHINA' });
    // Sales see what it is, not where it comes from.
    expect((await read('SALES')).decoded[0]).toMatchObject({ epc: serial, reference: { code: plainCode }, origin: null, serial: { originCode: null } });
  });

  it('a chip that names its material is registered only as that material', async () => {
    const epc = chip(`00${plainCode}`, 5);
    expect((await register(epc, { finishId: ids.other }).expect(400)).body.message).toMatch(/no coincide color/);
    expect((await register(epc, { referenceId: ids.own }).expect(400)).body.message).toMatch(/no coincide referencia/);
    expect((await register(epc, { origin: 'NATIONAL', supplierId: ids.national }).expect(400)).body.message).toMatch(/no coincide origen/);
    // As it says: registered (the profiles may differ: an open package).
    await register(epc, { quantity: 4 }).expect(201);
    // Chips whose codes are not in the tables, and factory chips: by hand.
    await register(chip('00FFFF', 1 + Math.floor(Math.random() * 99998), 'FF', 'FF'), { finishId: ids.other }).expect(201);
    await register(`F${hex(11)}`, { finishId: ids.other }).expect(201);
  });
});

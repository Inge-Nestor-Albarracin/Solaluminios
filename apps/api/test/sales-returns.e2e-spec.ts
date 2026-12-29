import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { businessToday } from '../src/shared/db.js';
import { createE2eApp, createTestUser, uniqueSuffix } from './support/e2e.js';

// Sales returns (documento DV) on the real PostgreSQL test database:
// request (seller → chosen administrator, or an administrator directly),
// approval and rejection, reception by the warehouse (closed bundle read by
// chip, loose profiles, damaged ones), the value with and without VAT, the
// money (saldo a favor, reintegro, lower balance), the credit note of an
// invoiced order, saldo a favor as a payment (with its races), visibility by
// role, retries and the database rules. Each scenario uses its own finish so
// stock never mixes between them. Data: unique suffix, test database only.
interface ReturnBody {
  id: string;
  number: string;
  status: string;
  amount?: string | null;
  baseAmount?: string | null;
  settledAmount?: string | null;
  refundPending?: boolean;
  refund?: { medium: string; transferEntity: { id: string } | null } | null;
  creditNote: { number: string } | null;
  creditNotePending: boolean;
  lines: {
    id: string;
    quantity: number;
    goodQuantity: number | null;
    damagedQuantity: number | null;
    amount?: string | null;
    sources?: { epc: string; picked: number; closed: boolean }[];
    movements: { epc: string; quantity: number }[];
  }[];
}
interface OrderBody {
  id: string;
  number: string;
  total: string;
  paymentStatus: 'PENDING' | 'PAID' | null;
  lines: { id: string }[];
  returns: { number: string; status: string }[];
  paymentSummary?: { returned: string; settled: string; net: string; paid: string; balance: string };
  customerCredit?: string;
  payments?: { medium: string; amount: string }[];
}

describe('Sales returns (e2e)', () => {
  const S = uniqueSuffix();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const H: Record<string, Record<string, string>> = {};
  const U: Record<string, string> = {};
  const ids = { ref: '', supplier: '', customer: '', branch: '', loc: '', rack: '' };
  const finishes: Record<'F1' | 'F2' | 'F3' | 'F4', string> = { F1: '', F2: '', F3: '', F4: '' };
  let epcCounter = 0;
  let ip = 0;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => {
    ip += 1;
    return { ...H[who], 'X-Forwarded-For': `10.77.${Math.floor(ip / 250)}.${(ip % 250) + 1}` };
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  const bundle = async (finish: keyof typeof finishes, quantity: number) => {
    const epc = `DV${S}${String(++epcCounter).padStart(4, '0')}`;
    const res = await http()
      .post('/inventory/bundles')
      .set(as('WAREHOUSE'))
      .send({
        epc,
        referenceId: ids.ref,
        finishId: finishes[finish],
        quantity,
        inventoryLocationId: ids.loc,
        rackId: ids.rack,
        registrationType: 'ENTRY',
        arrivalDatePrecision: 'UNKNOWN',
        origin: 'NATIONAL',
        supplierId: ids.supplier,
      })
      .expect(201);
    return { id: res.body.id as string, epc };
  };

  // Price 10.000 per profile + VAT 19 % = 11.900.
  const order = async (finish: keyof typeof finishes, quantity: number, paymentMethod: string, extra: Record<string, unknown> = {}, status = 200) => {
    const quote = (
      await http()
        .post('/quotes')
        .set(as('SALES'))
        .send({ customerId: ids.customer, lines: [{ referenceId: ids.ref, finishId: finishes[finish], origin: 'NATIONAL', quantity, discountPercent: '0', taxRatePercent: '19' }] })
        .expect(201)
    ).body as { id: string };
    const res = await http().post(`/quotes/${quote.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID(), paymentMethod, ...extra });
    expect(res.status).toBe(status);
    return res.body as OrderBody & { message?: string };
  };

  // Reserve, dispatch everything and confirm the physical exit.
  const deliver = async (o: OrderBody, quantity: number, offcut?: number) => {
    await http().post(`/sales-orders/${o.id}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.loc }).expect(200);
    const dispatch = (
      await http()
        .post(`/sales-orders/${o.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(5), lines: [{ salesOrderLineId: o.lines[0].id, quantity }] })
        .expect(201)
    ).body as { id: string };
    if (offcut !== undefined) {
      const line = await prisma.dispatchLine.findFirstOrThrow({ where: { dispatchId: dispatch.id } });
      await http().post(`/dispatches/${dispatch.id}/lines/${line.id}/pieces`).set(as('WAREHOUSE')).send({ offcut }).expect(200);
    }
    const detail = (await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as { lines: { suggested: { epc: string }[] }[] };
    for (const suggestion of detail.lines[0].suggested) {
      expect((await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: suggestion.epc }).expect(200)).body.result).toBe('PREPARED');
    }
    await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
  };

  const getOrder = async (id: string, who = 'SALES') => (await http().get(`/sales-orders/${id}`).set(as(who)).expect(200)).body as OrderBody;
  const getReturn = (id: string, who: string) => http().get(`/sales-returns/${id}`).set(as(who));
  const requestReturn = (o: OrderBody, quantity: number, body: Record<string, unknown> = {}, who = 'SALES') =>
    http()
      .post(`/sales-orders/${o.id}/returns`)
      .set(as(who))
      .send({
        operationKey: randomUUID(),
        reason: 'SELLER_ERROR',
        settlement: 'CREDIT',
        lines: [{ salesOrderLineId: o.lines[0].id, quantity }],
        ...(who === 'SALES' ? { approverId: U.ADMIN } : {}),
        ...body,
      });
  const receive = (r: ReturnBody, good: number, damaged: number, extra: Record<string, unknown> = {}, who = 'WAREHOUSE') =>
    http()
      .post(`/sales-returns/${r.id}/receive`)
      .set(as(who))
      .send({ operationKey: randomUUID(), lines: [{ lineId: r.lines[0].id, good, damaged }], ...extra });
  const bundleRow = (id: string) => prisma.bundle.findUniqueOrThrow({ where: { id }, select: { quantity: true, openedAt: true } });
  const credit = async () => Number((await getOrder(firstOrder.id)).customerCredit);

  let firstOrder: OrderBody;

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    for (const role of ['ADMIN', 'SALES', 'SALES2', 'WAREHOUSE', 'BILLING'] as const) {
      const user = await createTestUser(app, role === 'SALES2' ? 'SALES' : role, `DV${role}${S}`);
      H[role] = user.headers;
      U[role] = user.id;
    }
    const branch = await prisma.branch.create({ data: { code: `E2E-DV-${S}`, name: 'Sucursal devoluciones' } });
    ids.branch = branch.id;
    const loc = await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `E2E-DV-${S}`, name: 'Bodega devoluciones' } });
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: loc.id, number: 1 } });
    ids.loc = loc.id;
    ids.rack = (await prisma.rack.create({ data: { aisleId: aisle.id, number: 1 } })).id;
    await prisma.user.update({ where: { id: U.WAREHOUSE }, data: { defaultInventoryLocationId: ids.loc } });
    ids.ref = (await prisma.reference.create({ data: { stockTracked: true, code: `DV-REF-${S}`, description: 'Fixture devoluciones' } })).id;
    for (const key of ['F1', 'F2', 'F3', 'F4'] as const) finishes[key] = (await prisma.finish.create({ data: { code: `DV${key}-${S}` } })).id;
    ids.supplier = (await prisma.supplier.create({ data: { code: `DV-${S}`, name: 'Proveedor devoluciones', origins: ['NATIONAL'] } })).id;
    ids.customer = (
      await prisma.customer.create({
        data: { name: `Cliente devoluciones ${S}`, taxId: `7${S.replace(/\D/g, '').padEnd(8, '3').slice(0, 8)}`, email: `dv-${S.toLowerCase()}@test.local`, createdById: U.SALES },
      })
    ).id;
    const purchase = await http()
      .post('/purchases')
      .set(as('ADMIN'))
      .send({
        supplierId: ids.supplier,
        documentNumber: `DV-${S}`,
        documentDate: '2026-11-03',
        lines: (['F1', 'F2', 'F3', 'F4'] as const).map((key) => ({
          referenceId: ids.ref,
          finishId: finishes[key],
          origin: 'NATIONAL',
          quantity: 10,
          grossAmount: '80000',
          discountPercent: '0',
          taxRatePercent: '0',
        })),
      })
      .expect(201);
    const confirmed = (await http().post(`/purchases/${purchase.body.id}/confirm`).set(as('ADMIN')).expect(200)).body as { lines: { id: string }[] };
    for (const line of confirmed.lines) {
      await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: purchase.body.id, purchaseLineId: line.id, markupPercent: '25', enabled: true }).expect(201);
    }
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await app?.close();
  });

  it('contado: seller asks, administrator approves, a closed bundle comes back closed and the value becomes saldo a favor', async () => {
    const closed = await bundle('F1', 10);
    firstOrder = await order('F1', 10, 'CASH');
    expect(Number(firstOrder.total)).toBe(119000);

    // Nothing delivered yet: nothing to return.
    expect((await http().get(`/sales-orders/${firstOrder.id}/returnable`).set(as('SALES')).expect(200)).body.lines[0]).toMatchObject({ delivered: 0, returnable: 0 });
    expect((await requestReturn(firstOrder, 1).expect(400)).body.message).toMatch(/no tiene perfiles entregados/);
    await deliver(firstOrder, 10);
    expect(await bundleRow(closed.id)).toMatchObject({ quantity: 0, openedAt: null });

    // Another seller does not see the order; more than delivered is refused;
    // a seller must choose an administrator.
    await http().get(`/sales-orders/${firstOrder.id}/returnable`).set(as('SALES2')).expect(404);
    await requestReturn(firstOrder, 1, {}, 'SALES2').expect(404);
    expect((await requestReturn(firstOrder, 11).expect(400)).body.message).toMatch(/hasta 10 perfiles/);
    await requestReturn(firstOrder, 1, { approverId: undefined }).expect(400);

    // Same key twice: one return.
    const key = randomUUID();
    const asked = (await requestReturn(firstOrder, 10, { operationKey: key }).expect(201)).body as ReturnBody;
    const again = (await requestReturn(firstOrder, 10, { operationKey: key }).expect(201)).body as ReturnBody;
    expect(again.id).toBe(asked.id);
    expect(asked.status).toBe('REQUESTED');
    expect(asked.number).toMatch(/^DV-\d{6}$/);
    expect(await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'RETURN_APPROVAL' } })).toMatchObject({ assigneeId: U.ADMIN, completedAt: null });
    // Its profiles are held while it is in process.
    expect((await requestReturn(firstOrder, 1).expect(400)).body.message).toMatch(/en trámite 10/);
    // Not yet approved: the warehouse does not see it; the seller cannot approve.
    await getReturn(asked.id, 'WAREHOUSE').expect(404);
    await http().post(`/sales-returns/${asked.id}/approve`).set(as('SALES')).send({}).expect(403);

    const approved = (await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({ note: 'Ok' }).expect(200)).body as ReturnBody;
    expect(approved.status).toBe('APPROVED');
    expect(await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'RETURN_APPROVAL' } })).toMatchObject({ completedAt: expect.any(Date) });
    expect(await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'RETURN_RECEPTION' } })).toMatchObject({ assigneeId: U.WAREHOUSE, completedAt: null });

    // The warehouse sees where it left from, without money.
    const seen = (await getReturn(asked.id, 'WAREHOUSE').expect(200)).body as ReturnBody;
    expect(seen.amount).toBeUndefined();
    expect(seen.lines[0].amount).toBeUndefined();
    expect(seen.lines[0].sources).toEqual([{ bundleId: closed.id, epc: closed.epc, picked: 10, returned: 0, closed: true }]);

    // A chip that did not leave in this order is refused.
    const other = await bundle('F1', 3);
    expect((await receive(approved, 10, 0, { sealedEpcs: [other.epc] }).expect(400)).body.message).toMatch(/no salió en esta orden/);

    const received = (await receive(approved, 10, 0, { sealedEpcs: [closed.epc.toLowerCase()] }).expect(200)).body as ReturnBody;
    // The warehouse answer carries no money; the seller sees the value.
    expect(received).toMatchObject({ status: 'RECEIVED' });
    expect(received.amount).toBeUndefined();
    const done = (await getReturn(asked.id, 'SALES').expect(200)).body as ReturnBody;
    expect(done).toMatchObject({ status: 'RECEIVED', amount: '119000.00', baseAmount: '100000.00', settledAmount: '119000.00' });
    expect(done.lines[0]).toMatchObject({ goodQuantity: 10, damagedQuantity: 0, amount: '119000.00' });
    expect(done.lines[0].movements).toEqual([expect.objectContaining({ epc: closed.epc, quantity: 10 })]);
    // Back closed, in the same place, with a RETURN movement.
    expect(await bundleRow(closed.id)).toMatchObject({ quantity: 10, openedAt: null });
    expect(await prisma.inventoryMovement.count({ where: { bundleId: closed.id, type: 'RETURN' } })).toBe(1);
    expect(await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'RETURN_RECEPTION' } })).toMatchObject({ completedAt: expect.any(Date) });
    expect(await prisma.notificationOutbox.count({ where: { userId: U.SALES, kind: 'return-received' } })).toBe(1);

    // Order: the value came back; net 0; the customer has 119.000 in favour.
    const after = await getOrder(firstOrder.id);
    expect(after.paymentSummary).toMatchObject({ returned: '119000.00', settled: '119000.00', net: '0.00', paid: '119000.00', balance: '0.00' });
    expect(after.returns).toEqual([expect.objectContaining({ number: asked.number, status: 'RECEIVED' })]);
    expect(after.customerCredit).toBe('119000.00');
    // Everything delivered already came back.
    expect((await requestReturn(firstOrder, 1).expect(400)).body.message).toMatch(/hasta 0 perfiles/);

    // A received return never changes (database rule).
    await expect(prisma.salesReturn.update({ where: { id: asked.id }, data: { amount: '1.00' } })).rejects.toThrow();
  });

  it('saldo a favor pays new orders: once, never more than the customer has (also in a race)', async () => {
    // Two conversions racing for 100.000 each of the 119.000: one wins.
    const quotes = await Promise.all(
      [1, 2].map(async () =>
        (
          await http()
            .post('/quotes')
            .set(as('SALES'))
            .send({ customerId: ids.customer, lines: [{ referenceId: ids.ref, finishId: finishes.F1, origin: 'NATIONAL', quantity: 10, discountPercent: '0', taxRatePercent: '19' }] })
            .expect(201)
        ).body as { id: string },
      ),
    );
    const results = await Promise.all(
      quotes.map((q) => http().post(`/quotes/${q.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID(), paymentMethod: 'CASH', creditAmount: '100000' })),
    );
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
    const won = results.find((r) => r.status === 200)!.body as OrderBody;
    expect(won.payments!.map((p) => [p.medium, Number(p.amount)])).toEqual([
      ['CREDIT_BALANCE', 100000],
      ['CASH', 19000],
    ]);
    expect(await credit()).toBe(19000);

    expect((await order('F1', 5, 'CASH', { creditAmount: '20000' }, 400)).message).toMatch(/19\.000 de saldo a favor/);
    // Abono order: the saldo a favor is its first abono; the rest from the order.
    const abono = await order('F1', 5, 'PARTIAL', { creditAmount: '19000' });
    expect(abono.payments!.map((p) => [p.medium, Number(p.amount)])).toEqual([['CREDIT_BALANCE', 19000]]);
    expect(abono.paymentStatus).toBe('PENDING');
    expect(await credit()).toBe(0);
    // Nothing left: neither an abono nor a direct insert can use more.
    const add = await http()
      .post(`/sales-orders/${abono.id}/payments`)
      .set(as('SALES'))
      .send({ operationKey: randomUUID(), medium: 'CREDIT_BALANCE', amount: '1000', paidOn: businessToday() })
      .expect(400);
    expect(add.body.message).toMatch(/no tiene saldo a favor/);
    await expect(
      prisma.salesOrderPayment.create({
        data: { salesOrderId: abono.id, medium: 'CREDIT_BALANCE', amount: '1000', paidOn: new Date(`${businessToday()}T00:00:00Z`), operationKey: randomUUID(), createdById: U.SALES },
      }),
    ).rejects.toThrow();
  });

  it('abono: an administrator returns part as loose profiles (some damaged); the balance drops first and the rest is refunded', async () => {
    const source = await bundle('F2', 15);
    const o = await order('F2', 10, 'PARTIAL');
    await http().post(`/sales-orders/${o.id}/payments`).set(as('SALES')).send({ operationKey: randomUUID(), medium: 'CASH', amount: '100000', paidOn: businessToday() }).expect(201);
    await deliver(o, 10);
    expect(await bundleRow(source.id)).toMatchObject({ quantity: 5, openedAt: expect.any(Date) });

    // An administrator's request is approved at once (task to the warehouse).
    const asked = (await requestReturn(o, 6, { settlement: 'REFUND', reason: 'CUSTOMER_ERROR' }, 'ADMIN').expect(201)).body as ReturnBody;
    expect(asked.status).toBe('APPROVED');
    expect(await prisma.task.count({ where: { salesReturnId: asked.id, kind: 'RETURN_APPROVAL' } })).toBe(0);

    // More than requested, or nothing at all, is refused.
    await receive(asked, 6, 1).expect(400);
    expect((await receive(asked, 0, 0).expect(400)).body.message).toMatch(/cancela la devolución/);
    // An opened bundle cannot come back «closed».
    expect((await receive(asked, 4, 1, { sealedEpcs: [source.epc] }).expect(400)).body.message).toMatch(/salió abierto/);

    // 4 good + 1 damaged of 6: value of 5 profiles (59.500); only the good
    // ones go back to stock (as loose profiles).
    await receive(asked, 4, 1).expect(200);
    const done = (await getReturn(asked.id, 'ADMIN').expect(200)).body as ReturnBody;
    expect(done).toMatchObject({ amount: '59500.00', baseAmount: '50000.00' });
    expect(await bundleRow(source.id)).toMatchObject({ quantity: 9 });
    // Paid 100.000; new net 59.500: 40.500 goes back as reintegro, balance 0.
    expect(done).toMatchObject({ settledAmount: '40500.00', refundPending: true });
    const after = await getOrder(o.id);
    expect(after.paymentStatus).toBe('PAID');
    expect(after.paymentSummary).toMatchObject({ net: '59500.00', paid: '100000.00', settled: '40500.00', balance: '0.00' });
    await http().post(`/sales-orders/${o.id}/payments`).set(as('SALES')).send({ operationKey: randomUUID(), medium: 'CASH', amount: '1', paidOn: businessToday() }).expect(400);
    // The rest (one profile not brought) can still be returned.
    expect((await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200)).body.lines[0]).toMatchObject({ delivered: 10, returned: 5, returnable: 5 });

    // The seller records the refund: a transfer says from which entity.
    const refund = (body: Record<string, unknown>) => http().post(`/sales-returns/${asked.id}/refund`).set(as('SALES')).send({ refundedOn: businessToday(), ...body });
    await refund({ medium: 'TRANSFER' }).expect(400);
    const refunded = (await refund({ medium: 'TRANSFER', transferEntityId: 'NEQUI' }).expect(200)).body as ReturnBody;
    expect(refunded).toMatchObject({ refundPending: false, refund: { medium: 'TRANSFER', transferEntity: { id: 'NEQUI' } } });
    await refund({ medium: 'TRANSFER', transferEntityId: 'NEQUI' }).expect(200);
    await refund({ medium: 'CASH' }).expect(409);
  });

  it('cartera of an invoiced order: rejection, approval, retried reception and the credit note for billing', async () => {
    await bundle('F3', 5);
    const o = await order('F3', 2, 'CREDIT', { requiresBilling: true });
    await http().post(`/sales-orders/${o.id}/invoice`).set(as('BILLING')).send({ invoiceNumber: `FE-${S}` }).expect(200);
    await deliver(o, 2);

    const first = (await requestReturn(o, 2).expect(201)).body as ReturnBody;
    await http().post(`/sales-returns/${first.id}/reject`).set(as('ADMIN')).send({ reason: 'x' }).expect(400);
    const rejected = (await http().post(`/sales-returns/${first.id}/reject`).set(as('ADMIN')).send({ reason: 'No aplica la garantía' }).expect(200)).body as ReturnBody;
    expect(rejected.status).toBe('REJECTED');
    expect(await prisma.notificationOutbox.count({ where: { userId: U.SALES, kind: 'return-rejected' } })).toBe(1);

    // Rejected ones free their profiles; an approved one can still be cancelled.
    const cancelled = (await requestReturn(o, 2).expect(201)).body as ReturnBody;
    await http().post(`/sales-returns/${cancelled.id}/approve`).set(as('ADMIN')).send({}).expect(200);
    await http().post(`/sales-returns/${cancelled.id}/cancel`).set(as('SALES')).send({ reason: 'El cliente se quedó con el material' }).expect(200);
    expect(await prisma.task.findFirst({ where: { salesReturnId: cancelled.id, kind: 'RETURN_RECEPTION' } })).toMatchObject({ cancelledAt: expect.any(Date) });
    // The warehouse no longer sees it; nobody can receive it.
    await receive(cancelled, 2, 0).expect(404);
    await receive(cancelled, 2, 0, {}, 'ADMIN').expect(409);

    const asked = (await requestReturn(o, 2).expect(201)).body as ReturnBody;
    await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({}).expect(200);
    // The same reception sent twice at once: recorded once.
    const key = randomUUID();
    const both = await Promise.all(
      [1, 2].map(() => http().post(`/sales-returns/${asked.id}/receive`).set(as('WAREHOUSE')).send({ operationKey: key, lines: [{ lineId: asked.lines[0].id, good: 2, damaged: 0 }] })),
    );
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.inventoryMovement.count({ where: { type: 'RETURN', salesReturnLine: { salesReturnId: asked.id } } })).toBe(1);
    await receive(asked, 2, 0).expect(409);

    // Cartera without payments: the value only lowers what was owed.
    const after = await getOrder(o.id);
    expect(after.paymentSummary).toMatchObject({ returned: '23800.00', settled: '0.00', net: '0.00', balance: '0.00' });
    expect(after.paymentStatus).toBe('PAID');

    // Invoiced: billing gets the credit note task and records its number.
    const task = await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'CREDIT_NOTE' } });
    // In turn among the active billing users of the database.
    expect(task).toMatchObject({ completedAt: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: task!.assigneeId } })).role).toBe('BILLING');
    const seen = (await getReturn(asked.id, 'BILLING').expect(200)).body as ReturnBody;
    expect(seen).toMatchObject({ creditNotePending: true, amount: '23800.00' });
    await http().post(`/sales-returns/${asked.id}/credit-note`).set(as('SALES')).send({ number: 'NC-1' }).expect(403);
    const noted = (await http().post(`/sales-returns/${asked.id}/credit-note`).set(as('BILLING')).send({ number: `NC-${S}` }).expect(200)).body as ReturnBody;
    expect(noted).toMatchObject({ creditNote: { number: `NC-${S}` }, creditNotePending: false });
    await http().post(`/sales-returns/${asked.id}/credit-note`).set(as('BILLING')).send({ number: `NC-${S}` }).expect(200);
    await http().post(`/sales-returns/${asked.id}/credit-note`).set(as('BILLING')).send({ number: 'OTRA' }).expect(409);
    expect(await prisma.task.findFirst({ where: { salesReturnId: asked.id, kind: 'CREDIT_NOTE' } })).toMatchObject({ completedAt: expect.any(Date) });
    // Billing lists only received returns of orders sent to billing.
    const listed = (await http().get('/sales-returns?pageSize=100').set(as('BILLING')).expect(200)).body as { items: { id: string; status: string }[] };
    expect(listed.items.map((i) => i.id)).toContain(asked.id);
    expect(listed.items.every((i) => i.status === 'RECEIVED')).toBe(true);
  });

  it('the seller summary and the Excel subtract the received returns', async () => {
    const summary = (await http().get(`/sales-orders/summary?sellerId=${U.SALES}`).set(as('ADMIN')).expect(200)).body as { returned: { returns: number; base: string } }[];
    // 100.000 + 50.000 + 20.000 of base without VAT.
    expect(summary[0].returned).toEqual({ returns: 3, base: '170000.00', total: '202300.00' });
    const file = await http().get(`/sales-orders/export?sellerId=${U.SALES}`).set(as('ADMIN')).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((file.body as Buffer).length).toBeGreaterThan(1000);
  });

  it.each(['RETAIL', 'OFFCUT'] as const)('%s: cut pieces refund their proportional value without restoring stock', async (saleType) => {
    const cut = saleType === 'RETAIL';
    const pack = cut ? await bundle('F4', 2) : null;
    const saved = await http().post('/quotes').set(as('SALES')).send({
      customerId: ids.customer, paymentMethod: 'CASH', saleType,
      lines: [{ referenceId: ids.ref, finishId: finishes.F4, quantity: 2, lengthMeters: cut ? '3' : '1.5', discountPercent: '0', taxRatePercent: '19' }],
    }).expect(201);
    const quoteId = (saved.body as { id: string }).id;
    const o = (await http().post(`/quotes/${quoteId}/convert`).set(as('SALES')).send({ operationKey: randomUUID() }).expect(200)).body as OrderBody;
    if (cut) {
      await deliver(o, 2, 0);
    } else {
      await http().post(`/sales-orders/${o.id}/confirm`).set(as('SALES')).send({ branchId: ids.branch }).expect(200);
      await http().post(`/sales-orders/${o.id}/untracked-delivery`).set(as('WAREHOUSE')).expect(200);
    }
    const asked = (await requestReturn(o, 1, {}, 'ADMIN').expect(201)).body as ReturnBody;
    expect(asked.lines[0].sources).toBeUndefined();
    if (pack) {
      const invalid = await receive(asked, 1, 0, { sealedEpcs: [pack.epc] }).expect(400);
      expect((invalid.body as { message: string }).message).toMatch(/piezas cortadas/);
    }
    await receive(asked, 1, 0).expect(200);
    const result = await getReturn(asked.id, 'ADMIN').expect(200);
    expect(result.body).toMatchObject({ status: 'RECEIVED', amount: cut ? '5950.00' : '2975.00', lines: [{ movements: [] }] });
    if (pack) expect((await bundleRow(pack.id)).quantity).toBe(0);
    const remaining = await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200);
    expect(remaining.body).toMatchObject({ lines: [{ delivered: 2, returned: 1, returnable: 1, lengthMeters: cut ? '3' : '1.5' }] });
  });

  // --- Money that never came in, or that came back twice (testers, 23/12/2026) ---

  const newCustomer = async (label: string) =>
    (await prisma.customer.create({ data: { name: `${label} ${S}`, createdById: U.SALES } })).id;
  const orderFor = async (customerId: string, quantity: number, paymentMethod: string, extra: Record<string, unknown> = {}) => {
    const quote = (
      await http()
        .post('/quotes')
        .set(as('SALES'))
        .send({ customerId, lines: [{ referenceId: ids.ref, finishId: finishes.F4, origin: 'NATIONAL', quantity, discountPercent: '0', taxRatePercent: '19' }] })
        .expect(201)
    ).body as { id: string };
    const res = await http().post(`/quotes/${quote.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID(), paymentMethod, ...extra });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as OrderBody;
  };
  const creditOf = async (customerId: string) => Number((await http().get(`/customers/${customerId}/credit`).set(as('SALES')).expect(200)).body.available);
  // The whole delivery comes back in good state.
  const returnAll = async (o: OrderBody, quantity: number, settlement = 'CREDIT') => {
    const asked = (await requestReturn(o, quantity, { settlement }, 'ADMIN').expect(201)).body as ReturnBody;
    await receive(asked, quantity, 0).expect(200);
    return (await getReturn(asked.id, 'ADMIN').expect(200)).body as ReturnBody;
  };
  // Dispatches with what the plan chose: chips and loose profiles.
  const deliverAny = async (o: OrderBody, quantity: number) => {
    await http().post(`/sales-orders/${o.id}/confirm`).set(as('SALES')).send({ inventoryLocationId: ids.loc }).expect(200);
    const dispatch = (
      await http()
        .post(`/sales-orders/${o.id}/dispatches`)
        .set(as('SALES'))
        .send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(5), lines: [{ salesOrderLineId: o.lines[0].id, quantity }] })
        .expect(201)
    ).body as { id: string };
    const detail = async () =>
      (await http().get(`/dispatches/${dispatch.id}`).set(as('WAREHOUSE')).expect(200)).body as { lines: { id: string; suggested: { epc: string }[]; loose: { toTake: number } }[] };
    for (const suggestion of (await detail()).lines[0].suggested) {
      await http().post(`/dispatches/${dispatch.id}/scan`).set(as('WAREHOUSE')).send({ epc: suggestion.epc }).expect(200);
    }
    const [line] = (await detail()).lines;
    if (line.loose.toTake > 0) {
      await http().post(`/dispatches/${dispatch.id}/loose/prepare`).set(as('WAREHOUSE')).send({ lines: [{ dispatchLineId: line.id, quantity: line.loose.toTake }] }).expect(200);
    }
    const sent = await http().post(`/dispatches/${dispatch.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  };
  // The order stays open, so it can be cancelled afterwards.
  const deliverPart = async (o: OrderBody, quantity: number) => {
    await deliverAny(o, quantity);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('CONFIRMED');
  };
  const cancelOrder = (o: OrderBody) => http().post(`/sales-orders/${o.id}/cancel`).set(as('SALES')).send({ reason: 'El cliente desistió' });
  // A customer with 119.000 of saldo a favor (10 profiles paid and returned).
  const withCredit = async (label: string) => {
    const customerId = await newCustomer(label);
    await bundle('F4', 10);
    const paid = await orderFor(customerId, 10, 'CASH');
    await deliverAny(paid, 10);
    await returnAll(paid, 10);
    expect(await creditOf(customerId)).toBe(119000);
    return customerId;
  };

  it('an order is never marked paid by hand: only its payments say it, so a return gives back nothing that was not paid', async () => {
    for (const method of ['CREDIT', 'PARTIAL']) {
      const customerId = await newCustomer(`Sin pagos ${method}`);
      await bundle('F4', 4);
      const o = await orderFor(customerId, 4, method);
      await deliverAny(o, 4);
      for (const who of ['SALES', 'ADMIN']) {
        const refused = await http().patch(`/sales-orders/${o.id}/payment-status`).set(as(who)).send({ status: 'PAID' }).expect(409);
        expect(refused.body.message).toMatch(/Agregar abono/);
      }
      expect((await getOrder(o.id)).paymentStatus).toBe('PENDING');
      expect(await returnAll(o, 4)).toMatchObject({ amount: '47600.00', settledAmount: '0.00' });
      expect(await creditOf(customerId)).toBe(0);
      expect((await getOrder(o.id)).paymentSummary).toMatchObject({ net: '0.00', paid: '0.00', balance: '0.00' });
    }
  });

  it('an old order marked paid by hand returns nothing until its payments are recorded', async () => {
    const customerId = await newCustomer('Pagada a mano');
    await bundle('F4', 6);
    const o = await orderFor(customerId, 6, 'CREDIT');
    await deliverAny(o, 6);
    const asked = (await requestReturn(o, 1).expect(201)).body as ReturnBody;
    const approved = (await requestReturn(o, 1, {}, 'ADMIN').expect(201)).body as ReturnBody;
    // As the previous version left it.
    await prisma.salesOrder.update({ where: { id: o.id }, data: { paymentStatus: 'PAID', paymentStatusAt: new Date(), paymentStatusById: U.SALES } });

    expect((await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200)).body.problem).toMatch(/sin pagos registrados/);
    expect((await requestReturn(o, 1).expect(409)).body.message).toMatch(/sin pagos registrados/);
    expect((await http().post(`/sales-returns/${asked.id}/approve`).set(as('ADMIN')).send({}).expect(409)).body.message).toMatch(/sin pagos registrados/);
    expect((await receive(approved, 1, 0).expect(409)).body.message).toMatch(/sin pagos registrados/);
    expect(await creditOf(customerId)).toBe(0);

    // Back to pending, its real payment is recorded and the return goes on.
    await http().patch(`/sales-orders/${o.id}/payment-status`).set(as('SALES')).send({ status: 'PENDING' }).expect(200);
    await http().post(`/sales-orders/${o.id}/payments`).set(as('SALES')).send({ operationKey: randomUUID(), medium: 'CASH', amount: '71400', paidOn: businessToday() }).expect(201);
    expect((await getOrder(o.id)).paymentStatus).toBe('PAID');
    await receive(approved, 1, 0).expect(200);
    expect(await creditOf(customerId)).toBe(11900);
  });

  it('cancelling after a return gives the saldo a favor back once, and it can be used again', async () => {
    const customerId = await withCredit('Cancela con saldo');
    // Paid with it, half delivered and returned, then cancelled.
    await bundle('F4', 10);
    const o = await orderFor(customerId, 10, 'CASH', { creditAmount: '119000' });
    expect(await creditOf(customerId)).toBe(0);
    await deliverPart(o, 5);
    expect(await returnAll(o, 5)).toMatchObject({ settledAmount: '59500.00' });
    expect(await creditOf(customerId)).toBe(59500);
    await cancelOrder(o).expect(200);
    expect(await creditOf(customerId)).toBe(119000);
    await cancelOrder(o).expect(200); // a retry changes nothing
    expect(await creditOf(customerId)).toBe(119000);
    // The whole of it pays another order (the database agrees), and no more.
    const next = await orderFor(customerId, 10, 'CASH', { creditAmount: '119000' });
    expect(next.payments!.map((p) => [p.medium, Number(p.amount)])).toEqual([['CREDIT_BALANCE', 119000]]);
    expect(await creditOf(customerId)).toBe(0);
    await cancelOrder(next).expect(200);
    expect(await creditOf(customerId)).toBe(119000);
  });

  it('cancelling an order paid with saldo a favor and cash never gives back more than was paid', async () => {
    for (const settlement of ['CREDIT', 'REFUND']) {
      const customerId = await withCredit(`Mixto ${settlement}`);
      await bundle('F4', 10);
      // 119.000 = 40.000 of saldo a favor + 79.000 in cash.
      const o = await orderFor(customerId, 10, 'CASH', { creditAmount: '40000' });
      expect(await creditOf(customerId)).toBe(79000);
      await deliverPart(o, 8);
      const back = Number((await returnAll(o, 8, settlement)).settledAmount);
      expect(back).toBe(95200);
      await cancelOrder(o).expect(200);
      // Of the 119.000 paid, 95.200 already went back: only 23.800 is left.
      const asCredit = settlement === 'CREDIT' ? back : 0;
      expect(await creditOf(customerId)).toBe(79000 + asCredit + 23800);
    }
  });

  it('a return sent again with the same key and other data is refused, asking and receiving', async () => {
    const customerId = await newCustomer('Misma clave');
    await bundle('F4', 6);
    const o = await orderFor(customerId, 6, 'CASH');
    await deliverAny(o, 6);
    const key = randomUUID();
    const lines = (quantity: number) => ({ operationKey: key, lines: [{ salesOrderLineId: o.lines[0].id, quantity }] });
    const asked = (await requestReturn(o, 0, lines(1), 'ADMIN').expect(201)).body as ReturnBody & { number: string };
    expect((await requestReturn(o, 0, lines(3), 'ADMIN').expect(409)).body.message).toContain(asked.number);
    expect((await requestReturn(o, 0, { ...lines(1), settlement: 'REFUND' }, 'ADMIN').expect(409)).body.message).toMatch(/no se aplicó/);
    expect((await requestReturn(o, 0, lines(1), 'ADMIN').expect(201)).body.id).toBe(asked.id);
    expect(await prisma.salesReturn.count({ where: { salesOrderId: o.id } })).toBe(1);
    const receiveKey = { operationKey: randomUUID() };
    await receive(asked, 1, 0, receiveKey).expect(200);
    expect((await receive(asked, 0, 1, receiveKey).expect(409)).body.message).toMatch(/no se aplicó/);
    expect((await receive(asked, 1, 0, receiveKey).expect(200)).body.lines[0]).toMatchObject({ goodQuantity: 1, damagedQuantity: 0 });
  });

  it('«Mostrador» neither keeps nor spends saldo a favor: its money is given back', async () => {
    const customerId = await newCustomer('Mostrador de prueba');
    // One counter customer in the whole system: the shared database may have
    // its own, so this one takes its place only during the test.
    const real = await prisma.customer.findFirst({ where: { counter: true } });
    if (real) await prisma.customer.update({ where: { id: real.id }, data: { counter: false } });
    try {
      await bundle('F4', 12);
      const o = await orderFor(customerId, 4, 'CASH');
      await deliverAny(o, 4);
      // Asked before the rule, when it was a customer like any other.
      const older = (await requestReturn(o, 1, {}, 'ADMIN').expect(201)).body as ReturnBody;
      const kept = (await requestReturn(o, 1, {}, 'ADMIN').expect(201)).body as ReturnBody;
      await receive(kept, 1, 0).expect(200);
      expect(await creditOf(customerId)).toBe(11900);
      await prisma.customer.update({ where: { id: customerId }, data: { counter: true } });

      expect(await creditOf(customerId)).toBe(0);
      expect((await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200)).body).toMatchObject({ customerCredit: '0.00', order: { customer: { counter: true } } });
      expect((await requestReturn(o, 1).expect(400)).body.message).toMatch(/Mostrador.*Reintegro/);
      const refund = (await requestReturn(o, 1, { settlement: 'REFUND' }, 'ADMIN').expect(201)).body as ReturnBody;
      await receive(refund, 1, 0).expect(200);
      expect((await getReturn(refund.id, 'ADMIN').expect(200)).body).toMatchObject({ settledAmount: '11900.00', refundPending: true });
      // The older request becomes a refund instead of lost money.
      await receive(older, 1, 0).expect(200);
      expect((await getReturn(older.id, 'ADMIN').expect(200)).body).toMatchObject({ settlement: 'REFUND', settledAmount: '11900.00', refundPending: true });

      // Somebody else at the counter cannot pay with it, buying or as abono.
      const quote = (await http().post('/quotes').set(as('SALES')).send({ customerId, lines: [{ referenceId: ids.ref, finishId: finishes.F4, origin: 'NATIONAL', quantity: 1, discountPercent: '0', taxRatePercent: '19' }] }).expect(201)).body as { id: string };
      const buy = await http().post(`/quotes/${quote.id}/convert`).set(as('SALES')).send({ operationKey: randomUUID(), paymentMethod: 'CASH', creditAmount: '11900' }).expect(400);
      expect(buy.body.message).toMatch(/no tiene saldo a favor/);
      const owed = await orderFor(customerId, 1, 'CREDIT');
      const paid = await http().post(`/sales-orders/${owed.id}/payments`).set(as('SALES')).send({ operationKey: randomUUID(), medium: 'CREDIT_BALANCE', amount: '11900', paidOn: businessToday() }).expect(400);
      expect(paid.body.message).toMatch(/no tiene saldo a favor/);
    } finally {
      await prisma.customer.update({ where: { id: customerId }, data: { counter: false } });
      if (real) await prisma.customer.update({ where: { id: real.id }, data: { counter: true } });
    }
  });

  it('the rest of the bundle is in another branch by now: what comes back stays here without chip, and is sold again', async () => {
    const S2 = `${S}M`;
    const branch = await prisma.branch.create({ data: { code: `DV2-${S}`, name: 'Otra sucursal devoluciones' } });
    const far = await prisma.inventoryLocation.create({ data: { branchId: branch.id, code: `DV2-${S2}`, name: 'Bodega lejana' } });
    const aisle = await prisma.aisle.create({ data: { inventoryLocationId: far.id, number: 1 } });
    const rack = await prisma.rack.create({ data: { aisleId: aisle.id, number: 1 } });
    // A material of its own: which bundle it leaves from is known.
    const finish = (await prisma.finish.create({ data: { code: `DVG-${S}` } })).id;
    const price = await http().post('/purchases').set(as('ADMIN')).send({ supplierId: ids.supplier, documentNumber: `DVG-${S}`, documentDate: '2026-11-03', lines: [{ referenceId: ids.ref, finishId: finish, origin: 'NATIONAL', quantity: 10, grossAmount: '80000', discountPercent: '0', taxRatePercent: '0' }] }).expect(201);
    const confirmed = (await http().post(`/purchases/${price.body.id}/confirm`).set(as('ADMIN')).expect(200)).body as { lines: { id: string }[] };
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: price.body.id, purchaseLineId: confirmed.lines[0].id, markupPercent: '25', enabled: true }).expect(201);
    const before = finishes.F4;
    finishes.F4 = finish;
    try {
      const customerId = await newCustomer('Paquete trasladado');
      const source = await bundle('F4', 10);
      const o = await orderFor(customerId, 5, 'CASH');
      await deliverAny(o, 5);
      const asked = (await requestReturn(o, 3, {}, 'ADMIN').expect(201)).body as ReturnBody;
      await http().post(`/inventory/bundles/${source.id}/transfer`).set(as('ADMIN')).send({ operationKey: randomUUID(), inventoryLocationId: far.id, rackId: rack.id, reason: 'Prueba' }).expect(201);
      const total = async () => (await prisma.bundle.aggregate({ where: { finishId: finish }, _sum: { quantity: true } }))._sum.quantity;
      expect(await total()).toBe(5);

      await receive(asked, 3, 0).expect(200);
      expect(await total()).toBe(8);
      const original = await prisma.bundle.findUniqueOrThrow({ where: { id: source.id } });
      expect(original).toMatchObject({ quantity: 5, inventoryLocationId: far.id });
      const [here] = await prisma.bundle.findMany({ where: { finishId: finish, chipless: true }, include: { movements: { orderBy: { type: 'asc' } } } });
      expect(here).toMatchObject({ quantity: 3, inventoryLocationId: ids.loc, rackId: ids.rack, lotId: original.lotId });
      expect(here.epc).toMatch(/^SC-/);
      expect(here.movements.map((m) => [m.type, m.quantityBefore, m.quantityAfter]).sort((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual([['OPENING', 3, 3], ['RETURN', 0, 3]]);
      expect(await creditOf(customerId)).toBe(35700);

      // Only one of the two left comes back good; nothing more fits.
      const rest = (await requestReturn(o, 2, {}, 'ADMIN').expect(201)).body as ReturnBody;
      await receive(rest, 1, 1).expect(200);
      expect(await total()).toBe(9);
      await requestReturn(o, 1, {}, 'ADMIN').expect(400);

      // It is stock like any other: sold and dispatched from here.
      const next = await orderFor(customerId, 4, 'CASH');
      await deliverAny(next, 4);
      expect(await total()).toBe(5);
    } finally {
      finishes.F4 = before;
    }
  });

  it('a closed bundle that covered several lines comes back closed; only part of it, as loose', async () => {
    const customerId = await newCustomer('Paquete compartido');
    const finish = (await prisma.finish.create({ data: { code: `DVH-${S}` } })).id;
    const price = await http().post('/purchases').set(as('ADMIN')).send({ supplierId: ids.supplier, documentNumber: `DVH-${S}`, documentDate: '2026-11-03', lines: [{ referenceId: ids.ref, finishId: finish, origin: 'NATIONAL', quantity: 10, grossAmount: '80000', discountPercent: '0', taxRatePercent: '0' }] }).expect(201);
    const priced = (await http().post(`/purchases/${price.body.id}/confirm`).set(as('ADMIN')).expect(200)).body as { lines: { id: string }[] };
    await http().post('/sale-prices').set(as('ADMIN')).send({ purchaseId: price.body.id, purchaseLineId: priced.lines[0].id, markupPercent: '25', enabled: true }).expect(201);
    const before = finishes.F4;
    finishes.F4 = finish;
    try {
      const sharedOrder = async (epc: string) => {
        const line = (quantity: number) => ({ referenceId: ids.ref, finishId: finish, quantity, discountPercent: '0', taxRatePercent: '19' });
        const quote = (await http().post('/quotes').set(as('ADMIN')).send({ customerId, lines: [line(3), line(4), line(3)] }).expect(201)).body as { id: string };
        const o = (await http().post(`/quotes/${quote.id}/convert`).set(as('ADMIN')).send({ operationKey: randomUUID(), paymentMethod: 'CASH' }).expect(200)).body as OrderBody;
        await http().post(`/sales-orders/${o.id}/confirm`).set(as('ADMIN')).send({ inventoryLocationId: ids.loc }).expect(200);
        const d = (await http().post(`/sales-orders/${o.id}/dispatches`).set(as('ADMIN')).send({ operationKey: randomUUID(), assigneeId: U.WAREHOUSE, dueAt: inHours(5), lines: o.lines.map((l, i) => ({ salesOrderLineId: l.id, quantity: [3, 4, 3][i] })) }).expect(201)).body as { id: string };
        await http().post(`/dispatches/${d.id}/scan`).set(as('WAREHOUSE')).send({ epc }).expect(200);
        await http().post(`/dispatches/${d.id}/confirm`).set(as('WAREHOUSE')).send({ operationKey: randomUUID() }).expect(200);
        return o;
      };
      const ask = async (o: OrderBody, which: number[]) =>
        (await requestReturn(o, 0, { lines: which.map((i) => ({ salesOrderLineId: o.lines[i].id, quantity: [3, 4, 3][i] })) }, 'ADMIN').expect(201)).body as ReturnBody;
      const take = (r: ReturnBody, epcs: string[]) =>
        http().post(`/sales-returns/${r.id}/receive`).set(as('WAREHOUSE')).send({ operationKey: randomUUID(), lines: r.lines.map((l) => ({ lineId: l.id, good: l.quantity, damaged: 0 })), sealedEpcs: epcs });

      const b = await bundle('F4', 10);
      const whole = await ask(await sharedOrder(b.epc), [0, 1, 2]);
      await take(whole, [b.epc]).expect(200);
      expect(await prisma.bundle.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ quantity: 10, openedAt: null });

      // Sold again: two of its three lines are not the whole bundle.
      const part = await ask(await sharedOrder(b.epc), [0, 1]);
      expect((await take(part, [b.epc]).expect(400)).body.message).toMatch(/salió con 10 perfiles.*trae 7/);
      await take(part, []).expect(200);
      const opened = await prisma.bundle.findUniqueOrThrow({ where: { id: b.id } });
      expect(opened.quantity).toBe(7);
      expect(opened.openedAt).not.toBeNull();
    } finally {
      finishes.F4 = before;
    }
  });

  it('a mixed order gives back its profiles although its accessories left from another place', async () => {
    const customerId = await newCustomer('Orden mixta');
    await bundle('F4', 4);
    const o = await orderFor(customerId, 4, 'CASH');
    await deliverAny(o, 4);
    // Its accessories, delivered from their own warehouse.
    const family = await prisma.productFamily.create({ data: { code: `DVA-${S}`, name: 'Accesorios devoluciones', kind: 'ACCESSORY' } });
    const accessory = await prisma.reference.create({ data: { code: `DVA-${S}`, familyId: family.id, stockTracked: true } });
    const warehouse = await prisma.inventoryLocation.create({ data: { branchId: ids.branch, code: `DVA-${S}`, name: 'Bodega de accesorios', type: 'ACCESSORY_WAREHOUSE' } });
    const profile = await prisma.salesOrderLine.findUniqueOrThrow({ where: { id: o.lines[0].id } });
    const { id: _id, ...copy } = profile;
    const line = await prisma.salesOrderLine.create({ data: { ...copy, lineNo: 2, referenceId: accessory.id, referenceCode: accessory.code, quantity: 7 } });
    await prisma.dispatch.create({
      data: { number: `DVA-${S}`, salesOrderId: o.id, inventoryLocationId: warehouse.id, assigneeId: U.ADMIN, dueAt: new Date(), status: 'CONFIRMED', createOperationKey: randomUUID(), createdById: U.SALES, confirmedAt: new Date(), confirmedById: U.ADMIN, confirmOperationKey: randomUUID(), lines: { create: [{ salesOrderLineId: line.id, quantity: 7, dispatchedQuantity: 7 }] } },
    });
    const form = (await http().get(`/sales-orders/${o.id}/returnable`).set(as('SALES')).expect(200)).body;
    expect(form).toMatchObject({ problem: null, location: { id: ids.loc } });
    expect(form.lines).toMatchObject([
      { accessory: false, returnable: 4, locations: ['Bodega devoluciones'] },
      { accessory: true, delivered: 7, returnable: 0 },
    ]);
    const asked = (await requestReturn(o, 4, {}, 'ADMIN').expect(201)).body as ReturnBody;
    await receive(asked, 4, 0).expect(200);
  });
});

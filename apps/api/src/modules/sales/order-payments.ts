import { BadRequestException } from '@nestjs/common';
import type { PaymentMedium, PaymentMethod, Prisma } from '../../generated/prisma/client.js';
import { businessToday, type Tx } from '../../shared/db.js';
import { ZERO, dec, money, type Decimal } from '../../shared/money.js';

// Pure rules of the payments of sales orders (shared by the conversion of a
// quote and OrderPaymentsService).

export const CONTADO: readonly PaymentMethod[] = ['CASH', 'TRANSFER', 'CASH_TRANSFER', 'MIXED'];
export const COLLECTED_LATER: readonly PaymentMethod[] = ['PARTIAL', 'CREDIT'];

export const MEDIUM_LABEL: Record<PaymentMedium, string> = { CASH: 'Efectivo', REDEBAN: 'Redeban', TRANSFER: 'Transferencia', CREDIT_BALANCE: 'Saldo a favor' };

// «Efectivo, Nequi»: with what an order was paid, each method once. Orders
// from before the payments were recorded only say their old kind of contado.
export function methodsText(payments: { medium: PaymentMedium; transferEntity?: { name: string } | null }[], method: PaymentMethod | null) {
  const names = payments.map((payment) => (payment.medium === 'TRANSFER' ? payment.transferEntity?.name ?? MEDIUM_LABEL.TRANSFER : MEDIUM_LABEL[payment.medium]));
  if (names.length === 0) {
    if (method === 'CASH' || method === 'CASH_TRANSFER') names.push(MEDIUM_LABEL.CASH);
    if (method === 'TRANSFER' || method === 'CASH_TRANSFER') names.push(MEDIUM_LABEL.TRANSFER);
  }
  return [...new Set(names)].join(', ');
}

export const pesos = (value: Decimal) => `$${Number(value.toFixed(2)).toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;

export const ENTITY_REQUIRED = 'Indica dónde se recibió la transferencia (la entidad de Solaluminios que recibió el dinero)';

type PartInput = { medium: PaymentMedium; amount: string; transferEntityId?: string };

export function paymentPart(input: PartInput) {
  const transferEntityId = input.transferEntityId || null;
  if (input.medium === 'TRANSFER' && !transferEntityId) throw new BadRequestException(ENTITY_REQUIRED);
  if (input.medium !== 'TRANSFER' && transferEntityId) throw new BadRequestException('Solo una transferencia lleva entidad');
  const amount = money(dec(input.amount));
  if (!amount.gt(ZERO)) throw new BadRequestException('Cada valor recibido debe ser mayor que cero');
  return { medium: input.medium, amount, transferEntityId };
}

// How the money received with a new order is split. Throws when it does not
// add up.
// - Saldo a favor (`creditAmount`, from the customer's returns) may pay part
//   or all of any order; the caller checks the customer has it.
// - Contado: the rest (total − saldo a favor) in cash, transfer or both,
//   adding up exactly. The transferred part carries the entity where it was
//   received (checked against the list by requireTransferEntity).
// - MIXED: one or more parts cover the rest. PARTIAL allows an optional first
//   collection; CREDIT none (user, 23/12/2026). Later ones, on the order.
export function contadoSplit(
  method: PaymentMethod,
  total: Decimal,
  amounts: { paymentParts?: PartInput[]; cashAmount?: string; transferAmount?: string; transferEntityId?: string; creditAmount?: string },
): { medium: PaymentMedium; amount: Decimal; transferEntityId: string | null }[] {
  const credit = amounts.creditAmount !== undefined ? money(dec(amounts.creditAmount)) : ZERO;
  if (credit.gt(total)) {
    throw new BadRequestException(`El saldo a favor usado (${pesos(credit)}) supera el total de la orden (${pesos(total)})`);
  }
  // Cartera owes everything: its payments are recorded later, on the order.
  if (method === 'CREDIT' && (credit.gt(ZERO) || (amounts.paymentParts?.length ?? 0) > 0)) {
    throw new BadRequestException('En cartera no se registra ningún pago al vender: elige «Abono» si el cliente paga una parte hoy');
  }
  const creditPart = credit.gt(ZERO) ? [{ medium: 'CREDIT_BALANCE' as const, amount: credit, transferEntityId: null }] : [];
  if (amounts.paymentParts !== undefined || method === 'MIXED') {
    if (method !== 'MIXED' && !COLLECTED_LATER.includes(method)) throw new BadRequestException('Los métodos de pago van con «Pago total» o «Abono»');
    if (amounts.cashAmount !== undefined || amounts.transferAmount !== undefined || amounts.transferEntityId !== undefined) {
      throw new BadRequestException('No combines dos formatos de pago');
    }
    const parts = (amounts.paymentParts ?? []).map(paymentPart);
    if (parts.some((p) => p.medium === 'CREDIT_BALANCE')) throw new BadRequestException('Indica el saldo a favor por separado');
    const rest = total.minus(parts.reduce((paid, p) => paid.plus(p.amount), credit));
    if (rest.lt(ZERO)) throw new BadRequestException(`Los pagos superan el total por ${pesos(rest.negated())}`);
    if (method === 'MIXED' && rest.gt(ZERO)) throw new BadRequestException(`Faltan ${pesos(rest)} para completar el pago total`);
    return [...creditPart, ...parts];
  }
  if (!CONTADO.includes(method)) {
    if (amounts.cashAmount !== undefined || amounts.transferAmount !== undefined || amounts.transferEntityId !== undefined) {
      throw new BadRequestException('El reparto en efectivo y transferencia solo aplica al contado; los abonos se registran desde la orden');
    }
    return creditPart;
  }
  const entity = amounts.transferEntityId || null;
  const cash = amounts.cashAmount !== undefined ? money(dec(amounts.cashAmount)) : null;
  const transfer = amounts.transferAmount !== undefined ? money(dec(amounts.transferAmount)) : null;
  if (total.lte(ZERO)) return [];
  const rest = total.minus(credit);
  if (rest.lte(ZERO)) {
    if ((cash && cash.gt(ZERO)) || (transfer && transfer.gt(ZERO)) || entity) {
      throw new BadRequestException('El saldo a favor cubre todo el total: no se registra efectivo ni transferencia');
    }
    return creditPart;
  }
  if (method === 'CASH' && entity) throw new BadRequestException('Un pago en efectivo no lleva entidad de transferencia');
  if (method !== 'CASH' && !entity) throw new BadRequestException(ENTITY_REQUIRED);
  const target = credit.gt(ZERO) ? `lo que queda después del saldo a favor (${pesos(rest)})` : `el total de la orden (${pesos(rest)})`;
  if (method === 'CASH' || method === 'TRANSFER') {
    const own = method === 'CASH' ? cash : transfer;
    const other = method === 'CASH' ? transfer : cash;
    if (other && other.gt(ZERO)) {
      throw new BadRequestException('Si el cliente paga con efectivo y transferencia, reparte el valor entre los dos métodos');
    }
    if (own && !own.equals(rest)) {
      throw new BadRequestException(`El pago total debe cubrir ${target}. Si solo recibió una parte, elige «Abono» y registra lo recibido desde la orden`);
    }
    return [...creditPart, { medium: method, amount: rest, transferEntityId: method === 'TRANSFER' ? entity : null }];
  }
  if (!cash || !transfer || cash.lte(ZERO) || transfer.lte(ZERO)) {
    throw new BadRequestException(
      'Indica cuánto se pagó en efectivo y cuánto por transferencia (ambos mayores que cero). Si fue uno solo, indícalo como único método',
    );
  }
  const given = cash.plus(transfer);
  if (!given.equals(rest)) {
    const gap = rest.minus(given);
    throw new BadRequestException(
      gap.gt(ZERO)
        ? `Efectivo y transferencia suman ${pesos(given)}: faltan ${pesos(gap)} para ${target}. Si solo recibió una parte, elige «Abono»`
        : `Efectivo y transferencia suman ${pesos(given)}: sobran ${pesos(gap.negated())} sobre ${target}`,
    );
  }
  return [
    ...creditPart,
    { medium: 'CASH', amount: cash, transferEntityId: null },
    { medium: 'TRANSFER', amount: transfer, transferEntityId: entity },
  ];
}

// The customer's saldo a favor: credited by received returns (CREDIT) minus
// what was already paid with it. What a cancelled order used goes back, less
// what its returns already gave back. The rule lives in the database
// (customer_credit_available), shared with the trigger that refuses to use
// more. Lock the customer row first when it is about to be used. «Mostrador»
// is many different people: nobody spends there what another one returned.
export async function customerCredit(client: Pick<Tx, '$queryRaw'>, customerId: string): Promise<Decimal> {
  const [row] = await client.$queryRaw<{ available: Decimal }[]>`
    SELECT CASE WHEN counter THEN 0 ELSE customer_credit_available(id) END AS available FROM "customers" WHERE id = ${customerId}`;
  return dec(row.available);
}

export async function lockCustomer(tx: Tx, customerId: string) {
  await tx.$queryRaw`SELECT id FROM "customers" WHERE id = ${customerId} FOR UPDATE`;
}

// An abono / cartera order that says «Pagada» without a single payment: the
// previous version let the seller mark it by hand. Nobody knows what the
// customer paid, so nothing is given back until its payments are recorded.
// (An order returned in full owes nothing: that one is right.)
export async function paidWithoutPayments(
  client: Pick<Tx, 'salesReturn' | 'salesOrderPayment'>,
  order: { id: string; total: Decimal; paymentMethod: PaymentMethod | null; paymentStatus: 'PENDING' | 'PAID' | null },
) {
  if (!order.paymentMethod || !COLLECTED_LATER.includes(order.paymentMethod) || order.paymentStatus !== 'PAID') return false;
  if ((await client.salesOrderPayment.count({ where: { salesOrderId: order.id } })) > 0) return false;
  return order.total.gt((await orderReturns(client, order.id)).returned);
}

// Order money with received returns (see returns.ts orderMoney).
export async function orderReturns(client: Pick<Tx, 'salesReturn'>, orderId: string) {
  const totals = await client.salesReturn.aggregate({ where: { salesOrderId: orderId, status: 'RECEIVED' }, _sum: { amount: true, settledAmount: true } });
  return { returned: dec(totals._sum.amount), settled: dec(totals._sum.settledAmount) };
}

// The entity must be one of the list and active (inactive ones stay only for
// the history of payments already recorded).
export async function requireTransferEntity(tx: Tx, id: string) {
  const entity = await tx.transferEntity.findUnique({ where: { id } });
  if (!entity?.active) throw new BadRequestException('La entidad de la transferencia no existe o ya no se usa: elige una de la lista');
  return entity;
}

// A business day as a Date at UTC midnight (the column is a DATE). Never in
// the future.
export function parsePaymentDay(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < '2020-01-01') {
    throw new BadRequestException('La fecha del pago no es válida');
  }
  if (value > businessToday()) throw new BadRequestException('La fecha del pago no puede ser posterior a hoy');
  return date;
}

export const day = (date: Date) => date.toISOString().slice(0, 10);

export type PaymentRow = Prisma.SalesOrderPaymentGetPayload<object>;
export const snapshot = (p: Pick<PaymentRow, 'amount' | 'medium' | 'paidOn' | 'note' | 'transferEntityId'>) => ({
  amount: p.amount.toFixed(2),
  medium: p.medium,
  transferEntityId: p.transferEntityId ?? null,
  paidOn: day(p.paidOn),
  note: p.note ?? null,
});

import { BadRequestException, ConflictException } from '@nestjs/common';
import type { SalesOrder } from '../../generated/prisma/client.js';
import { type Tx } from '../../shared/db.js';
import { Decimal } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { enqueue } from '../notifications/outbox.js';

// «$ 1.234.567,89» (Colombian format) for task texts.
const formatPesos = (value: Decimal) => {
  const amount = Number(value.toString());
  const decimals = Number.isInteger(amount) ? 0 : 2;
  return `$ ${amount.toLocaleString('es-CO', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
};

// The customer must have what an electronic invoice needs.
export async function requireBillingData(tx: Tx, customerId: string) {
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { name: true, taxId: true, email: true } });
  const missing = [!customer.taxId?.trim() ? 'NIT o cédula' : null, !customer.email?.trim() ? 'correo electrónico' : null].filter(Boolean);
  if (missing.length > 0) {
    throw new BadRequestException(`Para enviarla a facturación, el cliente «${customer.name}» necesita ${missing.join(' y ')}. Complétalos y vuelve a intentarlo.`);
  }
}

// Active BILLING user (in turn if there are several). Without one, the
// oldest active administrator, so the request is never lost.
export async function billingAssignee(tx: Tx): Promise<{ id: string; fallback: boolean }> {
  const users = await tx.user.findMany({ where: { active: true, role: 'BILLING' }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (users.length === 1) return { id: users[0].id, fallback: false };
  if (users.length > 1) {
    const last = await tx.task.findFirst({ where: { kind: 'BILLING' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { assigneeId: true } });
    const index = last ? users.findIndex((u) => u.id === last.assigneeId) : -1;
    return { id: users[(index + 1) % users.length].id, fallback: false };
  }
  const admin = await tx.user.findFirst({ where: { active: true, role: 'ADMIN' }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (!admin) throw new ConflictException('No hay un usuario de facturación ni un administrador activo para recibir la orden');
  return { id: admin.id, fallback: true };
}

// Creates the BILLING task of the order, or reopens it (requested again
// after being unmarked), and notifies the billing user.
export async function openBillingTask(tx: Tx, order: { id: string; number: string; customerName: string; total: Decimal }, user: SafeUser) {
  const assignee = await billingAssignee(tx);
  const now = new Date();
  const data = {
    title: `Facturar ${order.number}`,
    description:
      `${order.customerName} · total ${formatPesos(order.total)}. Descarga el PDF de la orden, genera la factura en el software de facturación y registra aquí su número.` +
      (assignee.fallback ? ' (No hay un usuario de Facturación activo: la recibe un administrador.)' : ''),
    dueAt: new Date(now.getTime() + 24 * 3_600_000),
    assigneeId: assignee.id,
    createdById: user.id,
  };
  const existing = await tx.task.findUnique({ where: { salesOrderId_kind: { salesOrderId: order.id, kind: 'BILLING' } }, select: { id: true } });
  if (existing) await tx.task.update({ where: { id: existing.id }, data: { ...data, completedAt: null, cancelledAt: null } });
  else await tx.task.create({ data: { ...data, kind: 'BILLING', salesOrderId: order.id } });
  await enqueue(tx, [{ userId: assignee.id, kind: 'billing-requested', dedupeKey: `billing-requested:${order.id}:${now.getTime()}` }]);
}

// Cancelling an order sent to billing: the pending task is cancelled; if
// it was already invoiced, billing gets a task to void the invoice.
export async function billingAfterCancel(tx: Tx, order: SalesOrder, reason: string, user: SafeUser) {
  const task = await tx.task.findUnique({ where: { salesOrderId_kind: { salesOrderId: order.id, kind: 'BILLING' } } });
  if (!order.billedAt) {
    if (task && !task.completedAt && !task.cancelledAt) {
      await tx.task.update({ where: { id: task.id }, data: { cancelledAt: new Date() } });
      await enqueue(tx, [{ userId: task.assigneeId, kind: 'billing-cancelled', dedupeKey: `billing-cancelled:${order.id}:${Date.now()}` }]);
    }
    return;
  }
  const assigneeId = order.billedById ?? task?.assigneeId ?? (await billingAssignee(tx)).id;
  await tx.task.create({
    data: {
      title: `Anular factura ${order.invoiceNumber} (${order.number} cancelada)`,
      description: `La orden ${order.number} de ${order.customerName} se canceló después de facturarse. Motivo: ${reason}. Haz la anulación o nota crédito en el software de facturación y marca esta tarea como completada.`,
      dueAt: new Date(Date.now() + 3 * 24 * 3_600_000),
      assigneeId,
      createdById: user.id,
    },
  });
  await enqueue(tx, [{ userId: assigneeId, kind: 'billing-void-needed', dedupeKey: `billing-void-needed:${order.id}` }]);
}

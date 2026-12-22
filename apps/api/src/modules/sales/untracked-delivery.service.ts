import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, setLockTimeout, type Tx } from '../../shared/db.js';
import type { SaleType } from '../../generated/prisma/client.js';
import type { SafeUser } from '../auth/auth.types.js';
import { sameScopeAs } from '../locations/branch-scope.js';
import { enqueue } from '../notifications/outbox.js';
import { completeOrderIfDelivered } from './order-completion.js';

// Hours the warehouse has to deliver a sale without inventory.
const DELIVERY_HOURS = 24;

// «Venta sin inventario»: order lines of references not counted in the
// inventory are never reserved nor dispatched by RFID. When the order is
// confirmed, a warehouse user of its location (in turn) gets a task listing
// them; marking it delivered records who and when, and completes the order
// if nothing else is pending. No stock moves: that material was never in the
// inventory. «Retal» (docs/bitacora.md#venta-por-medida) uses the same delivery:
// pieces found loose, never in the stock.
@Injectable()
export class UntrackedDeliveryService {
  constructor(private readonly prisma: PrismaService) {}

  // Active WAREHOUSE user of the location's branch (any of its warehouses
  // and stores, docs/bitacora.md#ordenes-y-reservas), in turn after the last
  // delivery task there. Without one: any active WAREHOUSE user in turn, then the
  // oldest active administrator, so the delivery is never lost.
  private async assignee(tx: Tx, inventoryLocationId: string): Promise<{ id: string; note: string | null }> {
    const inTurn = async (users: { id: string }[]) => {
      const last = await tx.task.findFirst({
        where: { kind: 'UNTRACKED_DELIVERY', assigneeId: { in: users.map((u) => u.id) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { assigneeId: true },
      });
      const index = last ? users.findIndex((u) => u.id === last.assigneeId) : -1;
      return users[(index + 1) % users.length].id;
    };
    const order = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
    const local = await tx.user.findMany({ where: { active: true, role: 'WAREHOUSE', defaultInventoryLocation: sameScopeAs(inventoryLocationId) }, select: { id: true }, orderBy: order });
    if (local.length > 0) return { id: await inTurn(local), note: null };
    const anyWarehouse = await tx.user.findMany({ where: { active: true, role: 'WAREHOUSE' }, select: { id: true }, orderBy: order });
    if (anyWarehouse.length > 0) return { id: await inTurn(anyWarehouse), note: 'No hay un usuario de bodega en esa sucursal: la recibe otro de bodega.' };
    const admin = await tx.user.findFirst({ where: { active: true, role: 'ADMIN' }, select: { id: true }, orderBy: order });
    if (!admin) throw new ConflictException('No hay un usuario de bodega ni un administrador activo para entregar la venta sin inventario');
    return { id: admin.id, note: 'No hay un usuario de bodega activo: la recibe un administrador.' };
  }

  // Called when the order is confirmed (its location chosen): opens the
  // delivery task if lines sold without inventory wait to be delivered and
  // no task is open. The caller holds the order's lock.
  async openTask(tx: Tx, order: { id: string; number: string; customerName: string; saleType?: SaleType }, inventoryLocationId: string, user: SafeUser) {
    const lines = await tx.salesOrderLine.findMany({
      where: { salesOrderId: order.id, stockTracked: false, deliveredAt: null },
      orderBy: { lineNo: 'asc' },
      select: { lineNo: true, referenceCode: true, referenceDescription: true, finishCode: true, finishDescription: true, quantity: true, lengthMeters: true },
    });
    if (lines.length === 0) return;
    const existing = await tx.task.findUnique({ where: { salesOrderId_kind: { salesOrderId: order.id, kind: 'UNTRACKED_DELIVERY' } } });
    if (existing && !existing.completedAt && !existing.cancelledAt) return;
    const assignee = await this.assignee(tx, inventoryLocationId);
    const location = await tx.inventoryLocation.findUniqueOrThrow({ where: { id: inventoryLocationId }, select: { name: true } });
    const now = new Date();
    const detail = lines
      .map(
        (line) =>
          `Renglón ${line.lineNo}: ${line.quantity} × ${line.referenceCode}${line.referenceDescription ? ` ${line.referenceDescription}` : ''} · ${line.finishDescription ?? line.finishCode}` +
          (line.lengthMeters ? ` · pedazos de ${line.lengthMeters.toFixed(2).replace('.', ',')} m` : ''),
      )
      .join('\n');
    const offcut = order.saleType === 'OFFCUT';
    const data = {
      title: offcut ? `Entregar retal · ${order.number}` : `Entregar venta sin inventario · ${order.number}`,
      description:
        (offcut
          ? `${order.customerName} · ${location.name}. Pedazos de retal (no están en el inventario, no se escanean): entrégalos y márcalos como entregados.\n${detail}`
          : `${order.customerName} · ${location.name}. Material vendido sin inventario (no se escanea): entrégalo y márcalo como entregado.\n${detail}`) +
        (assignee.note ? `\n(${assignee.note})` : ''),
      dueAt: new Date(now.getTime() + DELIVERY_HOURS * 3_600_000),
      assigneeId: assignee.id,
      createdById: user.id,
    };
    if (existing) await tx.task.update({ where: { id: existing.id }, data: { ...data, completedAt: null, cancelledAt: null } });
    else await tx.task.create({ data: { ...data, kind: 'UNTRACKED_DELIVERY', salesOrderId: order.id } });
    await enqueue(tx, [{ userId: assignee.id, kind: 'untracked-delivery', dedupeKey: `untracked-delivery:${order.id}:${now.getTime()}` }]);
  }

  // The order was cancelled: its open delivery task is withdrawn.
  async cancelTask(tx: Tx, orderId: string) {
    await tx.task.updateMany({
      where: { salesOrderId: orderId, kind: 'UNTRACKED_DELIVERY', completedAt: null, cancelledAt: null },
      data: { cancelledAt: new Date() },
    });
  }

  // The assignee of the open task (or an administrator) marks every line
  // sold without inventory as delivered. Repeating it changes nothing.
  async deliver(orderId: string, user: SafeUser) {
    return this.prisma.$transaction(async (tx) => {
      await setLockTimeout(tx);
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "sales_orders" WHERE id = ${orderId} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException('La orden no existe');
      const task = await tx.task.findUnique({ where: { salesOrderId_kind: { salesOrderId: orderId, kind: 'UNTRACKED_DELIVERY' } } });
      // Same answer for "does not exist" and "not yours".
      if (!task || (user.role !== 'ADMIN' && task.assigneeId !== user.id)) throw new NotFoundException('La orden no existe');
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId } });
      const pending = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, stockTracked: false, deliveredAt: null }, select: { id: true, lineNo: true, quantity: true } });
      if (pending.length === 0) return { delivered: 0, orderCompleted: order.status === 'COMPLETED' };
      if (order.status === 'CANCELLED') throw new ConflictException('La orden está cancelada: no se entrega');
      if (!['CONFIRMED', 'PENDING_SUPPLY'].includes(order.status)) throw new ConflictException('La orden aún no está confirmada');
      if (task.cancelledAt) throw new ForbiddenException('La tarea de entrega fue retirada');
      const now = new Date();
      await tx.salesOrderLine.updateMany({ where: { id: { in: pending.map((line) => line.id) } }, data: { deliveredAt: now, deliveredById: user.id } });
      await tx.task.update({ where: { id: task.id }, data: { completedAt: now } });
      const orderCompleted = await completeOrderIfDelivered(tx, orderId, now);
      await audit(tx, {
        entity: 'SalesOrder',
        entityId: orderId,
        action: 'UNTRACKED_DELIVERED',
        userId: user.id,
        data: { lines: pending.map((line) => ({ lineNo: line.lineNo, quantity: line.quantity })), orderCompleted },
      });
      await enqueue(tx, [{ userId: order.createdById, kind: 'untracked-delivered', dedupeKey: `untracked-delivered:${orderId}` }]);
      return { delivered: pending.length, orderCompleted };
    });
  }
}
